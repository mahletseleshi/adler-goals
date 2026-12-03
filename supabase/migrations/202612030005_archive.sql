create unique index archive_batch_identity on import_batches(org_id,kind,file_hash) where state<>'undone';

create function begin_archive(archive_kind text,name text,hash text) returns uuid
language plpgsql security definer set search_path=public as $$
declare batch uuid;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  if hash !~ '^[a-f0-9]{64}$' or length(name)>250 then raise exception 'INVALID_FILE'; end if;
  insert into import_batches(org_id,kind,file_name,file_hash,created_by)
    values(my_org(),archive_kind,name,hash,me())
    on conflict(org_id,kind,file_hash) where state<>'undone' do nothing;
  select id into batch from import_batches where org_id=my_org() and kind=archive_kind and file_hash=hash and state<>'undone';
  return batch;
end $$;

create function archive_chunk(batch uuid,cells jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare row import_batches; count_added int;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into row from import_batches where id=batch and org_id=my_org() and state in ('preview','archived') for update;
  if not found or jsonb_typeof(cells) is distinct from 'array' or jsonb_array_length(cells)>250 then raise exception 'INVALID_BATCH'; end if;
  if exists(select 1 from jsonb_to_recordset(cells) i(sheet_name text,cell text,raw_text text)
    where length(i.sheet_name) not between 1 and 255 or i.cell !~ '^[A-Z]{1,3}[1-9][0-9]*$' or length(i.raw_text)>50000) then
    raise exception 'INVALID_CELL';
  end if;
  insert into import_rows(batch_id,org_id,file_hash,sheet_name,cell,raw_text)
  select batch,row.org_id,row.file_hash,i.sheet_name,i.cell,i.raw_text
  from jsonb_to_recordset(cells) i(sheet_name text,cell text,raw_text text)
  on conflict(org_id,file_hash,sheet_name,cell) do nothing;
  get diagnostics count_added = row_count;
  return count_added;
end $$;

create function finish_archive(batch uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  update import_batches set state='archived', report=(
    select jsonb_build_object('cells',count(*),'sheets',coalesce(jsonb_agg(distinct sheet_name),'[]'))
    from import_rows where batch_id=batch)
  where id=batch and org_id=my_org() and state in ('preview','archived');
  if not found then raise exception 'FORBIDDEN'; end if;
  insert into audit_log(org_id,actor_id,action,entity,entity_id)
  values(my_org(),me(),'archive_commit','import_batch',batch::text);
end $$;

create function release_archive_sheet(batch uuid,sheet text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  perform 1 from import_batches where id=batch and org_id=my_org() and state='archived' for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  update import_rows set released=true where batch_id=batch and sheet_name=sheet;
  if not found then raise exception 'SHEET_NOT_FOUND'; end if;
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail)
  values(my_org(),me(),'archive_release','import_batch',batch::text,jsonb_build_object('sheet',sheet));
end $$;

create function undo_archive(batch uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  perform 1 from import_batches where id=batch and org_id=my_org() and state<>'undone' for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if exists(select 1 from import_rows where batch_id=batch and released) then raise exception 'A sheet from this archive was released.'; end if;
  delete from import_rows where batch_id=batch;
  update import_batches set state='undone' where id=batch;
  insert into audit_log(org_id,actor_id,action,entity,entity_id)
  values(my_org(),me(),'archive_undo','import_batch',batch::text);
end $$;

revoke all on function begin_archive(text,text,text), archive_chunk(uuid,jsonb), finish_archive(uuid), release_archive_sheet(uuid,text), undo_archive(uuid) from public, anon;
grant execute on function begin_archive(text,text,text), archive_chunk(uuid,jsonb), finish_archive(uuid), release_archive_sheet(uuid,text), undo_archive(uuid) to authenticated;

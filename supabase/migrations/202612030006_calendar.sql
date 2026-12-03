create table private.calendar_oauth_states (
  hash text primary key check(hash ~ '^[a-f0-9]{64}$'), member_id uuid not null references public.members,
  expires_at timestamptz not null default now()+interval '10 minutes'
);
alter table private.calendar_tokens add column last_sync_at timestamptz;
create function begin_calendar_oauth(state_hash text) returns void language plpgsql security definer set search_path=public as $$
begin
  if me() is null then raise exception 'FORBIDDEN'; end if;
  delete from private.calendar_oauth_states where expires_at<now() or member_id=me();
  insert into private.calendar_oauth_states(hash,member_id) values(state_hash,me());
end $$;
create function redeem_calendar_oauth(state_hash text) returns uuid language sql security definer set search_path=public as $$
  delete from private.calendar_oauth_states s where s.hash=state_hash and s.expires_at>=now()
    and exists(select 1 from members m where m.id=s.member_id and m.active) returning s.member_id
$$;
create function save_calendar_token(person uuid, encrypted text, granted_scope text) returns void language sql security definer set search_path=public as $$
  insert into private.calendar_tokens(member_id,ciphertext,scopes)
  select id,decode(encrypted,'base64'),granted_scope from members where id=person and active
  on conflict(member_id) do update set ciphertext=excluded.ciphertext,scopes=excluded.scopes,last_sync_at=null
$$;
create function calendar_status() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from private.calendar_tokens where member_id=me())
$$;
create function disconnect_calendar() returns void language plpgsql security definer set search_path=public as $$
begin
  if me() is null then raise exception 'FORBIDDEN'; end if;
  delete from private.calendar_oauth_states where member_id=me();
  delete from private.calendar_tokens where member_id=me();
  delete from away_periods where member_id=me() and source='google';
end $$;
create function due_calendars(only_member uuid default null) returns table(member_id uuid,encrypted text)
language sql security definer set search_path=public as $$
  with due as (
    select t.member_id from private.calendar_tokens t join members m on m.id=t.member_id and m.active
    where case when only_member is null then t.last_sync_at is null or t.last_sync_at<now()-interval '59 minutes'
      else t.member_id=only_member end
    order by t.last_sync_at nulls first,t.member_id limit 5 for update of t skip locked
  )
  update private.calendar_tokens t set last_sync_at=now() from due where t.member_id=due.member_id
  returning t.member_id,encode(t.ciphertext,'base64')
$$;
create function replace_calendar_periods(person uuid, from_at timestamptz, until_at timestamptz, events jsonb)
returns void language plpgsql security definer set search_path=public as $$
begin
  perform 1 from private.calendar_tokens t join members m on m.id=t.member_id and m.active where t.member_id=person for update of t;
  if not found then return; end if;
  delete from away_periods where member_id=person and source='google' and starts_at<until_at and ends_at>from_at;
  insert into away_periods(member_id,starts_at,ends_at,source,external_id)
  select person,x.starts_at,x.ends_at,'google',x.external_id
  from jsonb_to_recordset(events) as x(starts_at timestamptz,ends_at timestamptz,external_id text)
  where x.starts_at<x.ends_at and x.starts_at<until_at and x.ends_at>from_at
  on conflict(member_id,source,external_id) do update set starts_at=excluded.starts_at,ends_at=excluded.ends_at;
end $$;
revoke all on function begin_calendar_oauth(text), calendar_status(), disconnect_calendar() from public,anon;
grant execute on function begin_calendar_oauth(text), calendar_status(), disconnect_calendar() to authenticated;
revoke all on function redeem_calendar_oauth(text), save_calendar_token(uuid,text,text), due_calendars(uuid), replace_calendar_periods(uuid,timestamptz,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function redeem_calendar_oauth(text), save_calendar_token(uuid,text,text), due_calendars(uuid), replace_calendar_periods(uuid,timestamptz,timestamptz,jsonb) to service_role;

create function promote_archived_cells(rows jsonb) returns integer
language plpgsql security definer set search_path=public as $$
declare row record; total integer := 0;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 reviewed rows.';
  end if;
  for row in select * from jsonb_to_recordset(rows) as r(raw bigint,person uuid,work_day date,goal_title text) order by raw loop
    perform promote_archived_cell(row.raw,row.person,row.work_day,row.goal_title);
    total := total+1;
  end loop;
  return total;
end $$;
revoke all on function promote_archived_cells(jsonb) from public,anon;
grant execute on function promote_archived_cells(jsonb) to authenticated;

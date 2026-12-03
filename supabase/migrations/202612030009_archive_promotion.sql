create table private.archive_promotions (
  raw_id bigint primary key references public.import_rows,
  target_id uuid not null, target_kind text not null, promoted_by uuid not null references public.members,
  promoted_at timestamptz not null default now()
);

create function promote_archived_cell(raw bigint, person uuid, work_day date, goal_title text default null, goal_priority smallint default 1)
returns uuid language plpgsql security definer set search_path=public as $$
declare entry import_rows; batch_kind text; m members; policy cycle_policies; target_week uuid; target_plan uuid; result uuid;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into entry from import_rows where id=raw and org_id=my_org() and released for update;
  if not found then raise exception 'Review and release the sheet before promoting a cell.'; end if;
  select target_id into result from private.archive_promotions where raw_id=raw;
  if found then return result; end if;
  select * into m from members where id=person and org_id=my_org();
  if not found or work_day is null or work_day >= current_date then raise exception 'Choose a member and a historical date.'; end if;
  select kind into batch_kind from import_batches where id=entry.batch_id;
  if batch_kind='weekly_goals' then
    select * into policy from cycle_policies where org_id=my_org() and effective_from<=work_day order by effective_from desc limit 1;
    if not found then
      select * into policy from cycle_policies where org_id=my_org() order by effective_from limit 1;
    end if;
    if not found or extract(isodow from work_day)<>policy.week_start_isodow then
      raise exception 'Enter the start date for the organization week.';
    end if;
    if nullif(btrim(goal_title),'') is null or length(btrim(goal_title))>300 then raise exception 'Enter a goal title up to 300 characters.'; end if;
    insert into weeks(org_id,week_start,timezone,lock_at,status_due_at,meeting_at,final_due_at,meeting_link)
    values(my_org(),work_day,policy.timezone,
      week_deadline(work_day,policy.lock_offset_days,policy.lock_time,policy.timezone),
      week_deadline(work_day,policy.status_offset_days,policy.status_time,policy.timezone),
      null,null,null)
    on conflict(org_id,week_start) do nothing;
    select id into target_week from weeks where org_id=my_org() and week_start=work_day and lock_at<now();
    if not found then raise exception 'Choose a locked historical week.'; end if;
    insert into weekly_plans(org_id,week_id,member_id) values(my_org(),target_week,person)
      on conflict(week_id,member_id) do nothing;
    select id into target_plan from weekly_plans where week_id=target_week and member_id=person;
    insert into goals(org_id,plan_id,owner_id,title,details,priority)
    values(my_org(),target_plan,person,btrim(goal_title),entry.raw_text,goal_priority) returning id into result;
  elsif batch_kind='work_log' then
    insert into daily_logs(org_id,member_id,work_date,timezone,state,objectives)
    values(my_org(),person,work_day,m.timezone,'closed',entry.raw_text)
      on conflict(member_id,work_date) do nothing returning id into result;
    if result is null then raise exception 'This member already has a log on that date.'; end if;
  else raise exception 'INVALID_ARCHIVE_KIND';
  end if;
  insert into private.archive_promotions(raw_id,target_id,target_kind,promoted_by)
  values(raw,result,batch_kind,me());
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail)
  values(my_org(),me(),'archive_promote',batch_kind,result::text,jsonb_build_object('cell_id',raw));
  return result;
end $$;
revoke all on function promote_archived_cell(bigint,uuid,date,text,smallint) from public,anon;
grant execute on function promote_archived_cell(bigint,uuid,date,text,smallint) to authenticated;

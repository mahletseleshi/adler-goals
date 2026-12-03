alter table cycle_policies add column meeting_link text check (meeting_link ~* '^https://');
alter table weeks add column meeting_link text check (meeting_link ~* '^https://');

create function app_profile() returns jsonb language sql stable security definer set search_path=public as $$
  select to_jsonb(m) - 'auth_user_id' || jsonb_build_object('approver', o.approver_id = m.id,
    'delegate', current_delegate(m.org_id) = m.id)
  from members m join organizations o on o.id=m.org_id where m.id=me()
$$;

create function ensure_plan(w date) returns uuid language plpgsql security definer set search_path=public as $$
declare policy cycle_policies; wanted weeks; result uuid;
begin
  if me() is null or w is null then raise exception 'FORBIDDEN'; end if;
  if abs(w - current_date) > 370 then raise exception 'WEEK_OUT_OF_RANGE'; end if;
  select * into wanted from weeks where org_id=my_org() and week_start=w;
  if not found then
    select * into policy from cycle_policies where org_id=my_org() and effective_from<=w order by effective_from desc limit 1;
    if not found then raise exception 'NO_CYCLE_POLICY'; end if;
    if extract(isodow from w) <> policy.week_start_isodow then raise exception 'INVALID_WEEK_START'; end if;
    insert into weeks(org_id, week_start, timezone, lock_at, status_due_at, meeting_at, final_due_at, meeting_link)
    values(my_org(), w, policy.timezone,
      week_deadline(w,policy.lock_offset_days,policy.lock_time,policy.timezone),
      week_deadline(w,policy.status_offset_days,policy.status_time,policy.timezone),
      week_deadline(w,policy.meeting_offset_days,policy.meeting_time,policy.timezone),
      week_deadline(w,policy.meeting_offset_days,policy.meeting_time,policy.timezone)-make_interval(mins=>policy.final_lead_minutes),policy.meeting_link)
    on conflict (org_id,week_start) do nothing;
    select * into wanted from weeks where org_id=my_org() and week_start=w;
  end if;
  insert into weekly_plans(org_id, week_id, member_id) values(my_org(),wanted.id,me())
    on conflict (week_id, member_id) do nothing;
  select id into result from weekly_plans where week_id=wanted.id and member_id=me();
  return result;
end $$;

create function submit_review(p uuid, finish boolean) returns void language plpgsql security definer set search_path=public as $$
begin
  if not owns_plan(p) then raise exception 'FORBIDDEN'; end if;
  perform 1 from weekly_plans where id=p and submitted for update;
  if not found then raise exception 'SUBMIT_PLAN_FIRST'; end if;
  if not exists(select 1 from goals where plan_id=p and dropped_at is null)
    or exists(select 1 from goals where plan_id=p and dropped_at is null and
      (status='not_started' or (finish and status='in_progress'))) then raise exception 'REVIEW_INCOMPLETE'; end if;
  update weekly_plans set status_submitted=true, final=final or finish where id=p;
  insert into plan_timings(plan_id, member_id, status_submitted_at, finalized_at)
    values(p,me(),now(),case when finish then now() end)
    on conflict(plan_id) do update set status_submitted_at=coalesce(plan_timings.status_submitted_at,excluded.status_submitted_at),
      finalized_at=coalesce(plan_timings.finalized_at,excluded.finalized_at);
end $$;

create function withdraw_change(req uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  update change_requests set state='withdrawn', decided_at=now(), decided_by=me()
  where id=req and requester_id=me() and state='pending';
  if not found then raise exception 'REQUEST_NOT_PENDING'; end if;
  update notification_outbox set state='cancelled' where dedupe_key='change:'||req and state='queued';
  insert into audit_log(org_id,actor_id,action,entity,entity_id)
  values(my_org(),me(),'change_withdrawn','change_request',req::text);
end $$;

create function carry_goal(source uuid, target uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare old_goal goals; result uuid;
begin
  if not owns_plan(target) or plan_locked(target) then raise exception 'PLAN_UNAVAILABLE'; end if;
  select * into old_goal from goals where id=source and owner_id=me() and plan_id<>target
    and (status='x' or dropped_at is not null);
  if not found then raise exception 'GOAL_NOT_ELIGIBLE'; end if;
  perform 1 from weekly_plans where id=target for update;
  select id into result from goals where plan_id=target and carried_from_id=source;
  if result is not null then return result; end if;
  insert into goals(org_id,plan_id,owner_id,title,details,priority,project,effort_hours,carried_from_id)
  values(my_org(),target,me(),old_goal.title,old_goal.details,old_goal.priority,old_goal.project,old_goal.effort_hours,source)
  returning id into result;
  return result;
end $$;

create function queue_goal_comment() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  select org_id,'comment:'||new.id,'slack',owner_id::text,'comment',
    jsonb_build_object('goal_id',id,'author_id',new.author_id,'excerpt',left(new.body,200))
  from goals where id=new.goal_id and owner_id<>new.author_id;
  return new;
end $$;
create trigger comment_notification after insert on goal_comments for each row execute function queue_goal_comment();

grant insert, update on team_weeks to authenticated;
create policy team_dri_write on team_weeks for all to authenticated
using (exists(select 1 from teams t where t.id=team_id and t.dri_id=me()))
with check (exists(select 1 from teams t join weeks w on w.org_id=t.org_id
  where t.id=team_id and t.dri_id=me() and w.id=week_id));

revoke all on function app_profile(), ensure_plan(date), submit_review(uuid,boolean), withdraw_change(uuid), carry_goal(uuid,uuid), queue_goal_comment() from public, anon;
grant execute on function app_profile(), ensure_plan(date), submit_review(uuid,boolean), withdraw_change(uuid), carry_goal(uuid,uuid) to authenticated;

create function save_daily_log(log_id uuid, planned_date date, fields jsonb, task_rows jsonb, removed uuid[], action text)
returns void language plpgsql security definer set search_path=public as $$
declare person members; row daily_logs; task log_tasks; local_day date; message jsonb;
begin
  select * into person from members where id=me() for update;
  if not found or log_id is null or planned_date is null then raise exception 'FORBIDDEN'; end if;
  if action is not null and action not in ('start','end') then raise exception 'BAD_ACTION'; end if;
  local_day := (now() at time zone person.timezone)::date;
  select * into row from daily_logs where id=save_daily_log.log_id for update;
  if row.id is not null and row.member_id<>person.id then raise exception 'FORBIDDEN'; end if;
  if action='start' and row.state in ('open','closed') or action='end' and row.state='closed' then return; end if;
  if action='end' and row.state is distinct from 'open' then raise exception 'NO_OPEN_LOG'; end if;
  if action='start' and exists(select 1 from daily_logs where member_id=person.id and state='open' and id<>save_daily_log.log_id)
    then raise exception 'Close your earlier log first.'; end if;
  if row.id is null then
    if planned_date<>local_day and action is distinct from 'start' then raise exception 'INVALID_WORK_DATE'; end if;
    insert into daily_logs(id,org_id,member_id,work_date,timezone)
    values(log_id,person.org_id,person.id,local_day,person.timezone)
    returning * into row;
  end if;
  if action='start' then
    update daily_logs set work_date=local_day,timezone=person.timezone where id=save_daily_log.log_id;
  end if;
  update daily_logs set objectives=fields->>'objectives',improvement=fields->>'improvement',notes=fields->>'notes',
    long_term_goals=fields->>'long_term_goals' where id=save_daily_log.log_id;
  delete from log_tasks t where t.log_id=save_daily_log.log_id and t.id=any(removed);
  for task in select * from jsonb_populate_recordset(null::log_tasks,task_rows) loop
    if nullif(btrim(task.body),'') is null then raise exception 'EMPTY_TASK'; end if;
    if task.goal_id is not null and not exists(select 1 from log_tasks existing
      where existing.id=task.id and existing.log_id=row.id and existing.goal_id=task.goal_id)
      and not (owns_goal(task.goal_id) or
      (goal_in_org(task.goal_id) and exists(select 1 from goal_collaborators c where c.goal_id=task.goal_id and c.member_id=person.id)))
      then raise exception 'INVALID_GOAL_LINK'; end if;
    if task.carried_from_id is not null and not exists(select 1 from log_tasks t join daily_logs l on l.id=t.log_id
      where t.id=task.carried_from_id and l.member_id=person.id and l.id<>row.id and l.work_date<row.work_date and l.state='closed' and t.result<>'o')
      then raise exception 'INVALID_CARRY_SOURCE'; end if;
    insert into log_tasks(id,log_id,body,goal_id,result,result_note,position,carried_from_id)
    values(task.id,row.id,task.body,task.goal_id,task.result,task.result_note,task.position,task.carried_from_id)
    on conflict(id) do update set body=excluded.body,goal_id=excluded.goal_id,result=excluded.result,
      result_note=excluded.result_note,position=excluded.position where log_tasks.log_id=row.id;
    if not found then raise exception 'INVALID_TASK'; end if;
  end loop;
  if action='start' then perform start_work(row.id); elsif action='end' then perform end_work(row.id); end if;
  if action is not null then
    select jsonb_build_object('log_id',row.id,'member',person.display_name,
      'objectives',case when action='start' then fields->>'objectives' end,
      'improvement',case when action='end' then fields->>'improvement' end,
      'tasks',coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('body',t.body,
        'result',case when action='end' then t.result end,
        'note',case when action='end' then t.result_note end)) order by t.position,t.id),'[]'))
    into message from log_tasks t where t.log_id=row.id;
    update notification_outbox set payload=message where dedupe_key=action||':'||row.id;
  end if;
end $$;

create function add_away_dates(starts date, ends date) returns void language plpgsql security definer set search_path=public as $$
declare tz text;
begin
  select timezone into tz from members where id=me();
  if tz is null then raise exception 'FORBIDDEN'; end if;
  insert into away_periods(member_id,starts_at,ends_at)
  values(me(),starts::timestamp at time zone tz,ends::timestamp at time zone tz);
end $$;

create function audit_export(kind text, from_date date, to_date date) returns void language plpgsql security definer set search_path=public as $$
begin
  if me() is null or kind not in ('goals','logs') or from_date>to_date then raise exception 'FORBIDDEN'; end if;
  insert into audit_log(org_id,actor_id,action,entity,detail)
  values(my_org(),me(),'export',kind,jsonb_build_object('from',from_date,'through',to_date));
end $$;

create function admin_add_member(person jsonb) returns void language plpgsql security definer set search_path=public as $$
declare person_id uuid;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  if nullif(btrim(person->>'display_name'),'') is null or person->>'email' !~* '^[^@ ]+@[^@ ]+$'
    or person->>'slack_user_id' !~ '^[UW][A-Z0-9]+$' then raise exception 'INVALID_MEMBER'; end if;
  insert into members(org_id,display_name,email,slack_user_id)
  values(my_org(),btrim(person->>'display_name'),lower(btrim(person->>'email')),person->>'slack_user_id') returning id into person_id;
  insert into audit_log(org_id,actor_id,action,entity,entity_id) values(my_org(),me(),'invite','member',person_id::text);
end $$;

create function admin_add_team(team_name text,dri uuid) returns void language plpgsql security definer set search_path=public as $$
declare team_id uuid;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  if nullif(btrim(team_name),'') is null or dri is not null and not exists(select 1 from members where id=dri and org_id=my_org() and active)
    then raise exception 'INVALID_TEAM'; end if;
  insert into teams(org_id,name,dri_id) values(my_org(),btrim(team_name),dri) returning id into team_id;
  if dri is not null then insert into team_members values(team_id,dri,not exists(select 1 from team_members where member_id=dri and is_primary)); end if;
  insert into audit_log(org_id,actor_id,action,entity,entity_id) values(my_org(),me(),'create','team',team_id::text);
end $$;

create function admin_set_policy(effective date, lock_time time, status_time time, meeting_day int, meeting_time time, meeting_link text,
  week_day smallint default 1, lock_day int default -2, status_day int default 6)
returns void language plpgsql security definer set search_path=public as $$
declare policy_id uuid; updated_policy cycle_policies; existing weeks;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  if effective <= (now() at time zone 'Asia/Seoul')::date or extract(isodow from effective)<>week_day
    or week_day not between 1 and 7 or lock_day not between -7 and 0 or status_day not between 0 and 6
    or meeting_day not between 0 and 6 or (meeting_day is null)<>(meeting_time is null) then raise exception 'INVALID_POLICY'; end if;
  perform 1 from organizations where id=my_org() for update;
  if week_deadline(effective,lock_day,lock_time,'Asia/Seoul')<=now() then raise exception 'Choose an effective week whose new deadline is still in the future.'; end if;
  insert into cycle_policies(org_id,effective_from,lock_time,status_time,meeting_offset_days,meeting_time,meeting_link,
    week_start_isodow,lock_offset_days,status_offset_days)
  values(my_org(),effective,lock_time,status_time,meeting_day,meeting_time,meeting_link,week_day,lock_day,status_day)
  on conflict(org_id,effective_from) do update set lock_time=excluded.lock_time,status_time=excluded.status_time,
    meeting_offset_days=excluded.meeting_offset_days,meeting_time=excluded.meeting_time,meeting_link=excluded.meeting_link,
    week_start_isodow=excluded.week_start_isodow,lock_offset_days=excluded.lock_offset_days,status_offset_days=excluded.status_offset_days
  returning id into policy_id;
  for existing in select * from weeks where org_id=my_org() and week_start>=effective and lock_at>now() for update loop
    select * into updated_policy from cycle_policies where org_id=my_org() and effective_from<=existing.week_start order by effective_from desc limit 1;
    if extract(isodow from existing.week_start)<>updated_policy.week_start_isodow then
      if exists(select 1 from weekly_plans where week_id=existing.id) or exists(select 1 from team_weeks where week_id=existing.id) then
        raise exception 'Choose a later week to change the boundary. This week already has plans or team updates.';
      end if;
      delete from weeks where id=existing.id;
    else
      update weeks set
        lock_at=week_deadline(existing.week_start,updated_policy.lock_offset_days,updated_policy.lock_time,updated_policy.timezone),
        status_due_at=week_deadline(existing.week_start,updated_policy.status_offset_days,updated_policy.status_time,updated_policy.timezone),
        meeting_at=week_deadline(existing.week_start,updated_policy.meeting_offset_days,updated_policy.meeting_time,updated_policy.timezone),
        final_due_at=week_deadline(existing.week_start,updated_policy.meeting_offset_days,updated_policy.meeting_time,updated_policy.timezone)
          -make_interval(mins=>updated_policy.final_lead_minutes),
        meeting_link=updated_policy.meeting_link where id=existing.id;
    end if;
  end loop;
  insert into audit_log(org_id,actor_id,action,entity,entity_id) values(my_org(),me(),'update','cycle_policy',policy_id::text);
end $$;
revoke all on function save_daily_log(uuid,date,jsonb,jsonb,uuid[],text), add_away_dates(date,date), audit_export(text,date,date),
  admin_add_member(jsonb), admin_add_team(text,uuid), admin_set_policy(date,time,time,int,time,text,smallint,int,int) from public, anon;
grant execute on function save_daily_log(uuid,date,jsonb,jsonb,uuid[],text), add_away_dates(date,date), audit_export(text,date,date),
  admin_add_member(jsonb), admin_add_team(text,uuid), admin_set_policy(date,time,time,int,time,text,smallint,int,int) to authenticated;

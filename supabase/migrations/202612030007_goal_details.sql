alter table change_requests add column before_values jsonb;
alter table goals add column edited_after_final boolean not null default false;

create function capture_request_values() returns trigger language plpgsql security definer set search_path=public as $$
declare old_goal goals; proposed_goal goals;
begin
  if jsonb_typeof(new.proposed) is distinct from 'object' then raise exception 'INVALID_PROPOSAL'; end if;
  if new.goal_id is not null then
    select * into old_goal from goals where id=new.goal_id for share;
    new.base_version := old_goal.version;
    new.before_values := jsonb_build_object('title',old_goal.title,'details',old_goal.details,'priority',old_goal.priority,
      'project',old_goal.project,'due_date',old_goal.due_date,'effort_hours',old_goal.effort_hours,'team_id',old_goal.team_id);
  end if;
  if new.kind='drop' then return new; end if;
  proposed_goal := jsonb_populate_record(old_goal,new.proposed);
  if proposed_goal.title is null or length(btrim(proposed_goal.title)) not between 1 and 300
    or proposed_goal.priority is null or proposed_goal.priority not between 0 and 2 or proposed_goal.effort_hours<0 then
    raise exception 'INVALID_PROPOSAL';
  end if;
  if proposed_goal.team_id is not null and (new.kind='add' or proposed_goal.team_id is distinct from old_goal.team_id)
    and not exists(select 1 from team_members tm join teams t on t.id=tm.team_id
      where tm.member_id=new.requester_id and t.id=proposed_goal.team_id and t.org_id=new.org_id) then
    raise exception 'NOT_IN_TEAM';
  end if;
  return new;
end $$;
create trigger request_capture before insert on change_requests for each row execute function capture_request_values();
revoke all on function capture_request_values() from public,anon,authenticated;

create function record_post_final_edit() returns trigger language plpgsql as $$
begin
  new.edited_after_final := old.edited_after_final or exists(
    select 1 from weekly_plans p join weeks w on w.id=p.week_id where p.id=new.plan_id
      and (p.final or (w.final_due_at is not null and now()>=w.final_due_at))
  );
  return new;
end $$;
create trigger goal_post_final before update on goals for each row execute function record_post_final_edit();

create function correct_local_work_times(log uuid, start_at timestamp, end_at timestamp) returns void
language plpgsql security definer set search_path=public as $$
declare tz text;
begin
  select timezone into tz from daily_logs where id=log and member_id=me();
  if not found then raise exception 'FORBIDDEN'; end if;
  perform correct_work_times(log,start_at at time zone tz,end_at at time zone tz);
end $$;

create function reorder_goals(p uuid, first_goal uuid, second_goal uuid) returns void
language plpgsql security definer set search_path=public as $$
declare a goals; b goals;
begin
  if not owns_plan(p) or first_goal=second_goal then raise exception 'FORBIDDEN'; end if;
  perform 1 from weekly_plans where id=p for update;
  select * into a from goals where id=first_goal and plan_id=p and dropped_at is null for update;
  select * into b from goals where id=second_goal and plan_id=p and dropped_at is null for update;
  if a.id is null or b.id is null or a.priority<>b.priority then raise exception 'INVALID_GOAL_ORDER'; end if;
  if a.position=b.position then
    update goals set position=position+1 where plan_id=p and priority=a.priority and position>=a.position and id<>a.id;
    update goals set position=a.position where id=b.id;
    update goals set position=a.position+1 where id=a.id;
  else
    update goals set position=case when id=a.id then b.position else a.position end where id in (a.id,b.id);
  end if;
end $$;

revoke all on function correct_local_work_times(uuid,timestamp,timestamp), reorder_goals(uuid,uuid,uuid) from public,anon;
grant execute on function correct_local_work_times(uuid,timestamp,timestamp), reorder_goals(uuid,uuid,uuid) to authenticated;

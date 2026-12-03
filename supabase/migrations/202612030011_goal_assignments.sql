create function private.validate_goal_assignees(o uuid, patch jsonb) returns void
language plpgsql security definer set search_path=public as $$
begin
  if patch ? 'owner_id' and not exists(select 1 from members where id=(patch->>'owner_id')::uuid and org_id=o and active) then
    raise exception 'INVALID_OWNER';
  end if;
  if patch ? 'collaborator_ids' then
    if jsonb_typeof(patch->'collaborator_ids') is distinct from 'array' or jsonb_array_length(patch->'collaborator_ids')>50
      then raise exception 'INVALID_COLLABORATORS'; end if;
    if exists(select 1 from jsonb_array_elements_text(patch->'collaborator_ids') person
      where not exists(select 1 from members where id=person::uuid and org_id=o and active))
      then raise exception 'INVALID_COLLABORATORS'; end if;
  end if;
end $$;

create function private.apply_goal_assignees(g uuid, patch jsonb, actor uuid, request_id uuid default null) returns void
language plpgsql security definer set search_path=public as $$
declare original goals; updated goals; next_owner uuid; target_week uuid; target_plan uuid; target_team uuid;
  before_collabs jsonb; after_collabs jsonb;
begin
  select * into original from goals where id=g and dropped_at is null for update;
  if not found then raise exception 'GOAL_UNAVAILABLE'; end if;
  perform private.validate_goal_assignees(original.org_id,patch);
  next_owner := coalesce((patch->>'owner_id')::uuid,original.owner_id);
  select coalesce(jsonb_agg(member_id order by member_id),'[]') into before_collabs from goal_collaborators where goal_id=g;
  select coalesce(jsonb_agg(person order by person),'[]') into after_collabs
  from (select distinct person::uuid from jsonb_array_elements_text(coalesce(patch->'collaborator_ids',before_collabs)) person
    where person::uuid<>next_owner) u;
  if original.owner_id is distinct from next_owner then
    select week_id into target_week from weekly_plans where id=original.plan_id;
    insert into weekly_plans(org_id,week_id,member_id) values(original.org_id,target_week,next_owner)
      on conflict(week_id,member_id) do nothing;
    select id into target_plan from weekly_plans where week_id=target_week and member_id=next_owner;
    select tm.team_id into target_team from team_members tm join teams t on t.id=tm.team_id and t.org_id=original.org_id
      where tm.member_id=next_owner and tm.is_primary order by t.position,t.id limit 1;
    update goals set owner_id=next_owner,plan_id=target_plan,team_id=target_team where id=g returning * into updated;
  else
    updated := original;
  end if;
  if before_collabs is distinct from after_collabs then
    delete from goal_collaborators where goal_id=g;
    insert into goal_collaborators(goal_id,member_id)
      select g,person::uuid from jsonb_array_elements_text(after_collabs) person;
    update goals set updated_at=now() where id=g returning * into updated;
    delete from goal_revisions where goal_id=g and version=updated.version;
    insert into goal_revisions(goal_id,version,actor_id,change_request_id,before,after)
    values(g,updated.version,actor,request_id,
      to_jsonb(original)||jsonb_build_object('collaborator_ids',before_collabs),
      to_jsonb(updated)||jsonb_build_object('collaborator_ids',after_collabs));
  end if;
end $$;
revoke all on function private.validate_goal_assignees(uuid,jsonb), private.apply_goal_assignees(uuid,jsonb,uuid,uuid) from public,anon,authenticated;

create function set_goal_assignees(g uuid, patch jsonb) returns void
language plpgsql security definer set search_path=public as $$
declare row goals;
begin
  select * into row from goals where id=g and owner_id=me() and dropped_at is null for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if plan_locked(row.plan_id) then raise exception 'PLAN_LOCKED'; end if;
  perform private.apply_goal_assignees(g,patch,me());
end $$;
revoke all on function set_goal_assignees(uuid,jsonb) from public,anon;
grant execute on function set_goal_assignees(uuid,jsonb) to authenticated;

create or replace function request_change(p uuid, g uuid, k change_kind, patch jsonb, why text) returns uuid
language plpgsql security definer set search_path=public as $$
declare rid uuid; v int;
begin
  if not owns_plan(p) then raise exception 'FORBIDDEN'; end if;
  if not plan_locked(p) then raise exception 'NOT_LOCKED_EDIT_DIRECTLY'; end if;
  if (k='add') <> (g is null) then raise exception 'BAD_REQUEST'; end if;
  if g is not null then
    select version into v from goals where id=g and plan_id=p and owner_id=me() and dropped_at is null;
    if not found then raise exception 'FORBIDDEN'; end if;
  end if;
  if exists (select 1 from jsonb_object_keys(patch) key where key not in
      ('title','details','priority','project','due_date','effort_hours','team_id','owner_id','collaborator_ids')) then raise exception 'FIELD_NOT_ALLOWED'; end if;
  if patch ? 'owner_id' or patch ? 'collaborator_ids' then
    if k<>'edit' then raise exception 'ASSIGNMENTS_REQUIRE_EXISTING_GOAL'; end if;
    perform private.validate_goal_assignees(my_org(),patch);
  end if;
  insert into change_requests(org_id,plan_id,goal_id,kind,base_version,proposed,reason,requester_id)
  values (my_org(),p,g,k,v,patch,why,me()) returning id into rid;
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (my_org(),'change:'||rid,'slack','approval_route','change_request',jsonb_build_object('request_id',rid));
  return rid;
end $$;


create or replace function private.decide(req uuid, approve boolean, note text, actor uuid) returns request_state
language plpgsql security definer set search_path=public as $$
declare r change_requests; boss uuid; deleg uuid; g goals; selfok boolean := false; result request_state;
begin
  select * into r from change_requests where id=req for update;
  if not found or not exists (select 1 from members where id=actor and org_id=r.org_id and active) then raise exception 'FORBIDDEN'; end if;
  select approver_id into boss from organizations where id=r.org_id;
  deleg := current_delegate(r.org_id);
  if actor is distinct from boss and actor is distinct from deleg then raise exception 'FORBIDDEN'; end if;
  if actor = r.requester_id then
    if actor = boss and deleg is null then selfok := true; else raise exception 'SELF_APPROVAL'; end if;
  end if;
  if r.state <> 'pending' then return r.state; end if;     -- second click changes nothing
  if not approve and nullif(btrim(note),'') is null then raise exception 'NOTE_REQUIRED'; end if;
  result := case when approve then 'approved' else 'rejected' end::request_state;
  if approve then
    perform set_config('app.change_request', r.id::text, true);
    perform set_config('app.decision_actor', actor::text, true);
    if r.kind='add' then
      insert into goals(org_id,plan_id,owner_id,team_id,title,details,priority,project,due_date,effort_hours)
      select r.org_id,r.plan_id,r.requester_id,x.team_id,x.title,x.details,x.priority,x.project,x.due_date,x.effort_hours
      from jsonb_populate_record(null::goals,r.proposed) x returning * into g;
      r.goal_id := g.id;
    else
      select * into g from goals where id=r.goal_id for update;
      -- compare locked fields only, so progress updates do not make a request stale
      if exists (select 1 from goal_revisions v where v.goal_id=g.id and v.version > r.base_version and
          (v.before->'title',v.before->'details',v.before->'priority',v.before->'project',v.before->'due_date',v.before->'effort_hours',v.before->'team_id',v.before->'dropped_at',v.before->'owner_id',v.before->'collaborator_ids')
          is distinct from
          (v.after->'title',v.after->'details',v.after->'priority',v.after->'project',v.after->'due_date',v.after->'effort_hours',v.after->'team_id',v.after->'dropped_at',v.after->'owner_id',v.after->'collaborator_ids')) then
        result := 'stale';
      elsif r.kind='drop' then update goals set dropped_at=now() where id=g.id;
      else
        g := jsonb_populate_record(g, r.proposed - 'owner_id' - 'collaborator_ids');
        update goals set title=g.title,details=g.details,priority=g.priority,project=g.project,due_date=g.due_date,
          effort_hours=g.effort_hours,team_id=g.team_id where id=r.goal_id;
        if r.proposed ? 'owner_id' or r.proposed ? 'collaborator_ids' then
          perform private.apply_goal_assignees(r.goal_id,r.proposed,actor,r.id);
        end if;
      end if;
    end if;
    perform set_config('app.change_request','',true);
    perform set_config('app.decision_actor','',true);
  end if;
  update change_requests set state=result, goal_id=r.goal_id, decided_by=actor, decided_at=now(), decision_note=note, self_approved=selfok where id=req;
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail) values (r.org_id,actor,'change_'||result,'change_request',req::text,jsonb_build_object('self',selfok));
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (r.org_id,'decision:'||req,'slack',r.requester_id::text,'decision',jsonb_build_object('request_id',req,'state',result));
  return result;
end $$;

create or replace function record_revision() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if exists (select 1 from weekly_plans where id=new.plan_id and (submitted or plan_locked(id))) then
    insert into goal_revisions(goal_id,version,actor_id,change_request_id,before,after)
    values (new.id,new.version,coalesce(nullif(current_setting('app.decision_actor',true),'')::uuid,me()),nullif(current_setting('app.change_request',true),'')::uuid,
            case when tg_op='UPDATE' then to_jsonb(old) end, to_jsonb(new));
  end if;
  return null;
end $$;

create or replace function capture_request_values() returns trigger language plpgsql security definer set search_path=public as $$
declare old_goal goals; proposed_goal goals;
begin
  if jsonb_typeof(new.proposed) is distinct from 'object' then raise exception 'INVALID_PROPOSAL'; end if;
  if new.goal_id is not null then
    select * into old_goal from goals where id=new.goal_id for share;
    new.base_version := old_goal.version;
    new.before_values := jsonb_build_object('title',old_goal.title,'details',old_goal.details,'priority',old_goal.priority,
      'project',old_goal.project,'due_date',old_goal.due_date,'effort_hours',old_goal.effort_hours,'team_id',old_goal.team_id,
      'owner_id',old_goal.owner_id,'collaborator_ids',coalesce((select jsonb_agg(c.member_id order by c.member_id)
        from goal_collaborators c where c.goal_id=old_goal.id),'[]'));
  end if;
  if new.kind='drop' then return new; end if;
  proposed_goal := jsonb_populate_record(old_goal,new.proposed - 'owner_id' - 'collaborator_ids');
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
revoke insert,update,delete on goal_collaborators from authenticated;

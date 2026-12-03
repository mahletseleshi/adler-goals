-- Adler Goals: core migration (PostgreSQL 15+ / Supabase)
create schema if not exists private;

create type goal_status as enum ('not_started','in_progress','will_o','will_x','o','x');
create type health      as enum ('red','yellow','green');
create type task_result as enum ('pending','ing','o','x');
create type change_kind as enum ('add','edit','drop');
create type request_state as enum ('pending','approved','rejected','withdrawn','stale');

-- 1. People and rules ----------------------------------------------------
create table organizations (
  id uuid primary key default gen_random_uuid(), name text not null,
  approver_id uuid, slack_team_id text unique, created_at timestamptz not null default now());

create table members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations,
  auth_user_id uuid unique, slack_user_id text, email text not null,
  display_name text not null, timezone text not null default 'Africa/Addis_Ababa',
  workdays smallint[] not null default '{1,2,3,4,5}', usual_start time not null default '09:00',
  quiet_from time, quiet_to time,
  reminder_channel text not null default 'slack' check (reminder_channel in ('slack','email')),
  long_term_goals text, is_admin boolean not null default false, active boolean not null default true,
  unique (org_id, email), unique (org_id, slack_user_id));
alter table organizations add foreign key (approver_id) references members;

create table teams (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  name text not null, dri_id uuid references members, position int not null default 0, unique (org_id,name));
create table team_members (team_id uuid references teams on delete cascade, member_id uuid references members,
  is_primary boolean not null default false, primary key (team_id, member_id));
create table reviewer_assignments (reviewer_id uuid references members, employee_id uuid references members,
  primary key (reviewer_id, employee_id), check (reviewer_id <> employee_id));
create table approval_delegations (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  delegate_id uuid not null references members, starts_at timestamptz not null, ends_at timestamptz not null, check (ends_at > starts_at));

-- Offsets are days from week_start (-2 = Saturday before a Monday start).
create table cycle_policies (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  effective_from date not null, timezone text not null default 'Asia/Seoul', week_start_isodow smallint not null default 1 check (week_start_isodow between 1 and 7),
  lock_offset_days int not null default -2, lock_time time not null default '05:00',
  status_offset_days int not null default 6, status_time time not null default '05:00',
  meeting_offset_days int, meeting_time time, final_lead_minutes int not null default 60,
  unique (org_id, effective_from));
create table weeks (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  week_start date not null, timezone text not null, lock_at timestamptz not null, status_due_at timestamptz not null,
  meeting_at timestamptz, final_due_at timestamptz, unique (org_id, week_start));

-- 2. Goals ---------------------------------------------------------------
create table weekly_plans (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  week_id uuid not null references weeks, member_id uuid not null references members,
  submitted boolean not null default false, status_submitted boolean not null default false, final boolean not null default false,
  unique (week_id, member_id));
-- Exact submission times are performance data, so they live apart.
create table plan_timings (plan_id uuid primary key references weekly_plans on delete cascade,
  member_id uuid not null references members, plan_submitted_at timestamptz, status_submitted_at timestamptz, finalized_at timestamptz);

create table goals (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  plan_id uuid not null references weekly_plans, owner_id uuid not null references members, team_id uuid references teams,
  title text not null check (length(btrim(title)) between 1 and 300), details text,
  priority smallint not null check (priority between 0 and 2), project text, due_date date,
  effort_hours numeric(5,1) check (effort_hours >= 0), position int not null default 0,
  status goal_status not null default 'not_started', progress_note text, health health,
  success_factors text, miss_reason text, corrective_action text, agenda_note text,
  carried_from_id uuid references goals, dropped_at timestamptz, version int not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (status <> 'o' or nullif(btrim(success_factors),'') is not null),
  check (status <> 'x' or (nullif(btrim(miss_reason),'') is not null and nullif(btrim(corrective_action),'') is not null)),
  check (status <> 'will_x' or nullif(btrim(miss_reason),'') is not null));
create index on goals (plan_id); create index on goals (org_id, owner_id);
create table goal_collaborators (goal_id uuid references goals on delete cascade, member_id uuid references members, primary key (goal_id, member_id));
create table goal_evidence (id uuid primary key default gen_random_uuid(), goal_id uuid not null references goals on delete cascade,
  label text, url text not null check (url ~* '^https://'));
create table goal_comments (id uuid primary key default gen_random_uuid(), goal_id uuid not null references goals on delete cascade,
  author_id uuid not null references members, body text not null, created_at timestamptz not null default now());
create table team_weeks (team_id uuid references teams, week_id uuid references weeks, health health, agenda text, primary key (team_id, week_id));
create table goal_revisions (id bigint generated always as identity primary key, goal_id uuid not null references goals on delete cascade,
  version int not null, actor_id uuid references members, change_request_id uuid, before jsonb, after jsonb not null,
  created_at timestamptz not null default now());
create table change_requests (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  plan_id uuid not null references weekly_plans, goal_id uuid references goals, kind change_kind not null,
  base_version int, proposed jsonb not null default '{}', reason text not null check (btrim(reason) <> ''),
  state request_state not null default 'pending', requester_id uuid not null references members,
  decided_by uuid references members, decided_at timestamptz, decision_note text, self_approved boolean not null default false,
  created_at timestamptz not null default now(), check ((kind='add') = (goal_id is null) or state='approved'));
create unique index one_pending_per_goal on change_requests (goal_id) where state='pending';

-- 3. Daily logs ----------------------------------------------------------
create table daily_logs (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  member_id uuid not null references members, work_date date not null, timezone text not null,
  state text not null default 'draft' check (state in ('draft','open','closed')),
  objectives text, improvement text, notes text, long_term_goals text, unique (member_id, work_date));
create unique index one_open_log on daily_logs (member_id) where state='open';
create table work_sessions (log_id uuid primary key references daily_logs on delete cascade, member_id uuid not null references members,
  started_at timestamptz not null, ended_at timestamptz, edited boolean not null default false, check (ended_at is null or ended_at >= started_at));
create table log_tasks (id uuid primary key default gen_random_uuid(), log_id uuid not null references daily_logs on delete cascade,
  body text not null, goal_id uuid references goals on delete set null, result task_result not null default 'pending',
  result_note text, position int not null default 0, carried_from_id uuid references log_tasks);

-- 4. Operations ----------------------------------------------------------
create table away_periods (id uuid primary key default gen_random_uuid(), member_id uuid not null references members,
  starts_at timestamptz not null, ends_at timestamptz not null, source text not null default 'manual' check (source in ('manual','google')),
  external_id text, unique (member_id, source, external_id), check (ends_at > starts_at));  -- no reason column, by design
create table reminder_rules (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  kind text not null check (kind in ('plan','status','final','log_start','log_end')), offset_minutes int not null, enabled boolean not null default true);
create table notification_outbox (id bigint generated always as identity primary key, org_id uuid not null references organizations,
  dedupe_key text not null unique, channel text not null check (channel in ('slack','email')), recipient text not null,
  kind text not null, payload jsonb not null, state text not null default 'queued' check (state in ('queued','sending','sent','failed','uncertain','cancelled')),
  attempts int not null default 0, next_attempt_at timestamptz not null default now(), provider_message_id text, last_error text);
create index on notification_outbox (state, next_attempt_at);
create table integrations (org_id uuid references organizations, kind text, config jsonb not null default '{}', secret_ref text, primary key (org_id, kind));
create table private.calendar_tokens (member_id uuid primary key references public.members, ciphertext bytea not null, scopes text not null);
create table audit_log (id bigint generated always as identity primary key, org_id uuid not null references organizations,
  actor_id uuid references members, action text not null, entity text not null, entity_id text, detail jsonb, created_at timestamptz not null default now());
create table import_batches (id uuid primary key default gen_random_uuid(), org_id uuid not null references organizations,
  kind text not null check (kind in ('weekly_goals','work_log')), file_name text not null, file_hash text not null,
  state text not null default 'preview', report jsonb, created_by uuid references members, created_at timestamptz not null default now());
create table import_rows (id bigint generated always as identity primary key, batch_id uuid not null references import_batches on delete cascade,
  org_id uuid not null references organizations, file_hash text not null, sheet_name text not null, cell text not null,
  raw_text text not null, released boolean not null default false, unique (org_id, file_hash, sheet_name, cell));

-- 5. Helper functions ----------------------------------------------------
create function me() returns uuid language sql stable security definer set search_path=public as
$$ select id from members where auth_user_id = auth.uid() and active $$;
create function my_org() returns uuid language sql stable security definer set search_path=public as
$$ select org_id from members where auth_user_id = auth.uid() and active $$;
create function is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select coalesce((select is_admin from members where auth_user_id = auth.uid() and active), false) $$;
create function can_see_private(target uuid) returns boolean language sql stable security definer set search_path=public as
$$ select me() = target or exists (select 1 from reviewer_assignments where reviewer_id = me() and employee_id = target) $$;
create function current_delegate(o uuid) returns uuid language sql stable security definer set search_path=public as
$$ select delegate_id from approval_delegations where org_id=o and now() >= starts_at and now() < ends_at order by starts_at desc limit 1 $$;
create function owns_plan(p uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from weekly_plans where id=p and member_id=me()) $$;
create function owns_goal(g uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from goals where id=g and owner_id=me()) $$;
create function goal_in_org(g uuid) returns boolean language sql stable security definer set search_path=public as
$$ select exists (select 1 from goals where id=g and org_id=my_org()) $$;
create function plan_locked(p uuid) returns boolean language sql stable security definer set search_path=public as
$$ select now() >= w.lock_at from weekly_plans wp join weeks w on w.id=wp.week_id where wp.id=p $$;
create function goal_locked(g uuid) returns boolean language sql stable security definer set search_path=public as
$$ select plan_locked(plan_id) from goals where id=g $$;

-- 6. Lock and history ----------------------------------------------------
-- SECURITY INVOKER on purpose: current_user is 'authenticated' for direct API writes,
-- and the function owner inside approved SQL functions. A client cannot fake this.
create function guard_goal() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if current_user = 'authenticated' and (plan_locked(old.plan_id) or exists(select 1 from weekly_plans where id=old.plan_id and submitted))
      then raise exception 'GOAL_NOT_DELETABLE'; end if;
    return old;
  end if;
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      if plan_locked(new.plan_id) then raise exception 'PLAN_LOCKED'; end if;
      new.version := 1;
    else
      if (new.org_id,new.plan_id,new.owner_id,new.carried_from_id,new.version) is distinct from
         (old.org_id,old.plan_id,old.owner_id,old.carried_from_id,old.version) then raise exception 'IMMUTABLE_FIELD'; end if;
      if plan_locked(old.plan_id) and
         (new.title,new.details,new.priority,new.project,new.due_date,new.effort_hours,new.team_id,new.dropped_at) is distinct from
         (old.title,old.details,old.priority,old.project,old.due_date,old.effort_hours,old.team_id,old.dropped_at)
        then raise exception 'PLAN_LOCKED'; end if;
    end if;
  end if;
  if not exists (select 1 from weekly_plans p where p.id=new.plan_id and p.member_id=new.owner_id and p.org_id=new.org_id)
    then raise exception 'PLAN_OWNER_MISMATCH'; end if;
  if new.team_id is not null and (tg_op='INSERT' or new.team_id is distinct from old.team_id)
     and not exists (select 1 from team_members where team_id=new.team_id and member_id=new.owner_id)
    then raise exception 'NOT_IN_TEAM'; end if;
  if tg_op = 'UPDATE' then new.version := old.version + 1; new.updated_at := now(); end if;
  return new;
end $$;
create trigger goals_guard before insert or update or delete on goals for each row execute function guard_goal();

create function record_revision() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if exists (select 1 from weekly_plans where id=new.plan_id and (submitted or plan_locked(id))) then
    insert into goal_revisions(goal_id,version,actor_id,change_request_id,before,after)
    values (new.id,new.version,me(),nullif(current_setting('app.change_request',true),'')::uuid,
            case when tg_op='UPDATE' then to_jsonb(old) end, to_jsonb(new));
  end if;
  return null;
end $$;
create trigger goals_history after insert or update on goals for each row execute function record_revision();

-- 7. State changes -------------------------------------------------------
create function submit_plan(p uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if not owns_plan(p) then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from goals where plan_id=p and dropped_at is null) then raise exception 'EMPTY_PLAN'; end if;
  update weekly_plans set submitted=true where id=p and not submitted;
  if not found then return; end if;                       -- idempotent
  insert into plan_timings(plan_id,member_id,plan_submitted_at) values (p,me(),now())
    on conflict (plan_id) do update set plan_submitted_at=coalesce(plan_timings.plan_submitted_at,now());
  insert into goal_revisions(goal_id,version,actor_id,after) select id,version,me(),to_jsonb(g) from goals g where plan_id=p
    and not exists (select 1 from goal_revisions r where r.goal_id=g.id and r.version=g.version);
end $$;

create function request_change(p uuid, g uuid, k change_kind, patch jsonb, why text) returns uuid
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
      ('title','details','priority','project','due_date','effort_hours','team_id')) then raise exception 'FIELD_NOT_ALLOWED'; end if;
  insert into change_requests(org_id,plan_id,goal_id,kind,base_version,proposed,reason,requester_id)
  values (my_org(),p,g,k,v,patch,why,me()) returning id into rid;
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (my_org(),'change:'||rid,'slack','approval_route','change_request',jsonb_build_object('request_id',rid));
  return rid;
end $$;

-- 'actor' lets the Slack function (service role) act for a verified Slack user.
create function private.decide(req uuid, approve boolean, note text, actor uuid) returns request_state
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
    if r.kind='add' then
      insert into goals(org_id,plan_id,owner_id,team_id,title,details,priority,project,due_date,effort_hours)
      select r.org_id,r.plan_id,r.requester_id,x.team_id,x.title,x.details,x.priority,x.project,x.due_date,x.effort_hours
      from jsonb_populate_record(null::goals,r.proposed) x returning * into g;
      r.goal_id := g.id;
    else
      select * into g from goals where id=r.goal_id for update;
      -- compare locked fields only, so progress updates do not make a request stale
      if exists (select 1 from goal_revisions v where v.goal_id=g.id and v.version > r.base_version and
          (v.before->'title',v.before->'details',v.before->'priority',v.before->'project',v.before->'due_date',v.before->'effort_hours',v.before->'team_id',v.before->'dropped_at')
          is distinct from
          (v.after->'title',v.after->'details',v.after->'priority',v.after->'project',v.after->'due_date',v.after->'effort_hours',v.after->'team_id',v.after->'dropped_at')) then
        result := 'stale';
      elsif r.kind='drop' then update goals set dropped_at=now() where id=g.id;
      else
        g := jsonb_populate_record(g, r.proposed);
        update goals set title=g.title,details=g.details,priority=g.priority,project=g.project,due_date=g.due_date,
          effort_hours=g.effort_hours,team_id=g.team_id where id=r.goal_id;
      end if;
    end if;
    perform set_config('app.change_request','',true);
  end if;
  update change_requests set state=result, goal_id=r.goal_id, decided_by=actor, decided_at=now(), decision_note=note, self_approved=selfok where id=req;
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail) values (r.org_id,actor,'change_'||result,'change_request',req::text,jsonb_build_object('self',selfok));
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (r.org_id,'decision:'||req,'slack',r.requester_id::text,'decision',jsonb_build_object('request_id',req,'state',result));
  return result;
end $$;
create function decide_change(req uuid, approve boolean, note text default null) returns request_state
language sql security definer set search_path=public as $$ select private.decide(req,approve,note,me()) $$;

create function start_work(log uuid) returns void language plpgsql security definer set search_path=public as $$
declare l daily_logs;
begin
  select * into l from daily_logs where id=log and member_id=me() for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if l.state <> 'draft' then return; end if;
  update daily_logs set state='open' where id=log;        -- one_open_log index blocks a second open log
  insert into work_sessions(log_id,member_id,started_at) values (log,me(),now());
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (l.org_id,'start:'||log,'slack','log_channel','start_work',jsonb_build_object('log_id',log));
end $$;
create function end_work(log uuid) returns void language plpgsql security definer set search_path=public as $$
declare l daily_logs;
begin
  select * into l from daily_logs where id=log and member_id=me() for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if l.state <> 'open' then return; end if;
  update daily_logs set state='closed' where id=log;
  update work_sessions set ended_at=now() where log_id=log;
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  values (l.org_id,'end:'||log,'slack','log_channel','end_work',jsonb_build_object('log_id',log));
end $$;

create function away_now() returns table(member_id uuid) language sql stable security definer set search_path=public as
$$ select distinct a.member_id from away_periods a join members m on m.id=a.member_id
   where m.org_id=my_org() and now() >= a.starts_at and now() < a.ends_at $$;

-- 8. Row-level security --------------------------------------------------
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname='public' loop execute format('alter table %I enable row level security',t); end loop;
end $$;
revoke all on all tables in schema public from anon, authenticated;
revoke all on schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

grant select on organizations, teams, team_members, cycle_policies, weeks, weekly_plans, plan_timings, goals, goal_collaborators,
  goal_evidence, goal_comments, goal_revisions, team_weeks, change_requests, daily_logs, work_sessions, log_tasks, away_periods,
  reviewer_assignments, approval_delegations, reminder_rules, audit_log, import_batches, import_rows to authenticated;
-- members: column grants keep contact settings and is_admin protected
grant select (id,org_id,display_name,slack_user_id,timezone,active) on members to authenticated;
grant update (timezone,workdays,usual_start,quiet_from,quiet_to,reminder_channel,long_term_goals) on members to authenticated;
create policy own_row on members for update to authenticated using (id=me()) with check (id=me());
create policy read on members for select to authenticated using (org_id=my_org());

create policy read on organizations for select to authenticated using (id=my_org());
do $$ declare t text; begin
  foreach t in array array['teams','cycle_policies','weeks','weekly_plans','goals','change_requests','daily_logs','reminder_rules','approval_delegations'] loop
    execute format('create policy read on %I for select to authenticated using (org_id=my_org())',t); end loop;
end $$;
create policy read on team_members for select to authenticated using (exists(select 1 from teams t where t.id=team_id and t.org_id=my_org()));
create policy read on team_weeks   for select to authenticated using (exists(select 1 from teams t where t.id=team_id and t.org_id=my_org()));
create policy read on reviewer_assignments for select to authenticated using (reviewer_id=me() or employee_id=me() or (is_admin() and exists(select 1 from members m where m.id=employee_id and m.org_id=my_org())));
create policy read on goal_collaborators for select to authenticated using (goal_in_org(goal_id));
create policy read on goal_evidence for select to authenticated using (goal_in_org(goal_id));
create policy read on goal_comments for select to authenticated using (goal_in_org(goal_id));
create policy read on goal_revisions for select to authenticated using (goal_in_org(goal_id));
create policy read on log_tasks for select to authenticated using (exists(select 1 from daily_logs l where l.id=log_id and l.org_id=my_org()));
-- restricted data
create policy private_read on plan_timings  for select to authenticated using (can_see_private(member_id));
create policy private_read on work_sessions for select to authenticated using (can_see_private(member_id));
create policy own_read on away_periods for select to authenticated using (member_id=me());
create policy admin_read on audit_log for select to authenticated using (is_admin() and org_id=my_org());
create policy admin_read on import_batches for select to authenticated using (is_admin() and org_id=my_org());
create policy read on import_rows for select to authenticated using (org_id=my_org() and (released or is_admin()));

-- owner writes
grant insert, update, delete on goals, goal_collaborators, goal_evidence, log_tasks, away_periods to authenticated;
create policy ins on goals for insert to authenticated with check (org_id=my_org() and owner_id=me() and owns_plan(plan_id) and status='not_started' and dropped_at is null and carried_from_id is null);
create policy upd on goals for update to authenticated using (owner_id=me()) with check (owner_id=me() and org_id=my_org());
create policy del on goals for delete to authenticated using (owner_id=me());
create policy ins on goal_collaborators for insert to authenticated with check (owns_goal(goal_id) and not goal_locked(goal_id) and exists(select 1 from members m where m.id=member_id and m.org_id=my_org()));
create policy del on goal_collaborators for delete to authenticated using (owns_goal(goal_id) and not goal_locked(goal_id));
create policy own on goal_evidence for all to authenticated using (owns_goal(goal_id)) with check (owns_goal(goal_id));
grant insert on goal_comments to authenticated;
create policy ins on goal_comments for insert to authenticated with check (author_id=me() and goal_in_org(goal_id));
grant insert (id,org_id,member_id,work_date,timezone,objectives,improvement,notes,long_term_goals), update (objectives,improvement,notes,long_term_goals) on daily_logs to authenticated;
create policy ins on daily_logs for insert to authenticated with check (member_id=me() and org_id=my_org());
create policy upd on daily_logs for update to authenticated using (member_id=me()) with check (member_id=me());
create policy own on log_tasks for all to authenticated
  using (exists(select 1 from daily_logs l where l.id=log_id and l.member_id=me()))
  with check (exists(select 1 from daily_logs l where l.id=log_id and l.member_id=me())
    and (goal_id is null or owns_goal(goal_id) or exists(select 1 from goal_collaborators c where c.goal_id=log_tasks.goal_id and c.member_id=me())));
create policy own_ins on away_periods for insert to authenticated with check (member_id=me() and source='manual');
create policy own_upd on away_periods for update to authenticated using (member_id=me() and source='manual') with check (member_id=me() and source='manual');
create policy own_del on away_periods for delete to authenticated using (member_id=me() and source='manual');
revoke execute on function submit_plan(uuid), request_change(uuid,uuid,change_kind,jsonb,text), decide_change(uuid,boolean,text), start_work(uuid), end_work(uuid), away_now() from public, anon;
grant execute on function submit_plan(uuid), request_change(uuid,uuid,change_kind,jsonb,text), decide_change(uuid,boolean,text), start_work(uuid), end_work(uuid), away_now() to authenticated;

-- 9. Deadline math and the Slack entry point ------------------------------
create function week_deadline(week_start date, offset_days int, at_time time, tz text) returns timestamptz
language sql stable as $$ select ((week_start + offset_days) + at_time) at time zone tz $$;
-- Only the Edge Function (service role) may call this, after verifying Slack's signature.
create function slack_decide(req uuid, approve boolean, note text, actor uuid) returns request_state
language sql security definer set search_path=public as $$ select private.decide(req,approve,note,actor) $$;
revoke execute on function slack_decide(uuid,boolean,text,uuid) from public, anon, authenticated;
grant execute on function slack_decide(uuid,boolean,text,uuid) to service_role;

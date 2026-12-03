\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
create table public.t_results(n serial, name text, ok boolean); grant all on t_results to authenticated; grant usage on sequence t_results_n_seq to authenticated;
create function public.t_fails(sql text, expect text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when others then return position(expect in sqlerrm)>0; end $$;
create function public.t_rows(sql text) returns int language plpgsql as $$ declare n int; begin execute sql; get diagnostics n = row_count; return n; end $$;
insert into organizations(id,name) values ('00000000-0000-0000-0000-000000000001','Demo Co');
insert into members(id,org_id,auth_user_id,email,display_name,is_admin) select ('00000000-0000-0000-0000-0000000000a'||i)::uuid,'00000000-0000-0000-0000-000000000001',('00000000-0000-0000-0000-0000000000f'||i)::uuid,'p'||i||'@example.test',n, i=5
 from unnest(array['Member','Peer','Approver','Reviewer','Admin','Delegate']) with ordinality u(n,i);
update organizations set approver_id='00000000-0000-0000-0000-0000000000a3';
insert into reviewer_assignments values ('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a1');
insert into weeks(id,org_id,week_start,timezone,lock_at,status_due_at) values ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-000000000001','2030-01-07','Asia/Seoul',now()+interval '1 day',now()+interval '8 day');
insert into weekly_plans(id,org_id,week_id,member_id) values ('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a1');
\set as_member 'set role authenticated; set test.uid = ''00000000-0000-0000-0000-0000000000f1'';'
\set as_peer 'set role authenticated; set test.uid = ''00000000-0000-0000-0000-0000000000f2'';'
\set as_boss 'set role authenticated; set test.uid = ''00000000-0000-0000-0000-0000000000f3'';'
:as_member
insert into goals(id,org_id,plan_id,owner_id,title,priority) values ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1','Design onboarding',1);
update goals set title='Design onboarding v2' where id='00000000-0000-0000-0000-0000000000d1';
select submit_plan('00000000-0000-0000-0000-0000000000b1'); select submit_plan('00000000-0000-0000-0000-0000000000b1');
insert into t_results(name,ok) select 'owner can edit before lock; history starts at submit', count(*)>=1 from goal_revisions;
insert into t_results(name,ok) select 'submitted goal cannot be deleted', t_fails($q$delete from goals$q$,'GOAL_NOT_DELETABLE');
insert into t_results(name,ok) select 'O needs success factors', t_fails($q$update goals set status='o'$q$,'check constraint');
insert into t_results(name,ok) select 'client cannot mark plan final directly', t_fails($q$update weekly_plans set final=true$q$,'permission denied');
insert into t_results(name,ok) select 'client cannot make itself admin', t_fails($q$update members set is_admin=true$q$,'permission denied');
insert into t_results(name,ok) select 'client cannot read outbox', t_fails($q$select * from notification_outbox$q$,'permission denied');
insert into t_results(name,ok) select 'client cannot call private.decide', t_fails($q$select private.decide(gen_random_uuid(),true,null,gen_random_uuid())$q$,'permission denied');
:as_peer
insert into t_results(name,ok) select 'peer sees the goal', count(*)=1 from goals;
insert into t_results(name,ok) select 'peer cannot edit it', t_rows($q$update goals set title='hack'$q$)=0;
insert into t_results(name,ok) select 'peer cannot read submission times', count(*)=0 from plan_timings;
reset role; update weeks set lock_at=now()-interval '1 minute';
:as_member
insert into t_results(name,ok) select 'locked title is rejected', t_fails($q$update goals set title='sneaky'$q$,'PLAN_LOCKED');
insert into t_results(name,ok) select 'locked add is rejected', t_fails($q$insert into goals(org_id,plan_id,owner_id,title,priority) values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000a1','late',2)$q$,'PLAN_LOCKED');
insert into t_results(name,ok) select 'status field cannot be smuggled into a request', t_fails($q$select request_change('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000d1','edit','{"status":"o"}','x')$q$,'FIELD_NOT_ALLOWED');
select request_change('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000d1','edit','{"title":"Design onboarding v3"}','scope changed') as rid \gset
update goals set status='in_progress', progress_note='halfway';
insert into t_results(name,ok) select 'progress stays editable after lock', status='in_progress' from goals;
insert into t_results(name,ok) select 'requester cannot approve own request', t_fails(format('select decide_change(%L,true)',:'rid'),'FORBIDDEN');
:as_boss
insert into t_results(name,ok) select 'reject needs a note', t_fails(format('select decide_change(%L,false)',:'rid'),'NOTE_REQUIRED');
insert into t_results(name,ok) select 'approval applies even after a progress update', decide_change(:'rid',true)='approved';
insert into t_results(name,ok) select 'second decision changes nothing', decide_change(:'rid',false,'late click')='approved';
insert into t_results(name,ok) select 'new title is live and history links the request', (select title from goals)='Design onboarding v3' and exists(select 1 from goal_revisions where change_request_id=:'rid'::uuid);
:as_member
select request_change('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000d1','edit','{"priority":0}','urgent') as rid2 \gset
reset role; update goals set title='changed by another approved path';
:as_boss
insert into t_results(name,ok) select 'locked-field change makes request stale', decide_change(:'rid2',true)='stale';
:as_member
select request_change('00000000-0000-0000-0000-0000000000b1',null,'add','{"title":"New urgent goal","priority":0}','client ask') as rid3 \gset
:as_boss
select decide_change(:'rid3',true) as r3 \gset
insert into t_results(name,ok) select 'approved add creates a goal', :'r3'='approved' and count(*)=2 from goals;
:as_member
insert into daily_logs(id,org_id,member_id,work_date,timezone) values ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000a1','2030-01-07','Africa/Addis_Ababa'),('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000a1','2030-01-08','Africa/Addis_Ababa');
insert into log_tasks(log_id,body) values ('00000000-0000-0000-0000-0000000000e1','task without a goal');
select start_work('00000000-0000-0000-0000-0000000000e1'); select start_work('00000000-0000-0000-0000-0000000000e1');
insert into t_results(name,ok) select 'only one open log per person', t_fails($q$select start_work('00000000-0000-0000-0000-0000000000e2')$q$,'one_open_log');
insert into t_results(name,ok) select 'client cannot set log state', t_fails($q$update daily_logs set state='closed'$q$,'permission denied');
insert into t_results(name,ok) select 'owner sees own work times', count(*)=1 from work_sessions;
:as_peer
insert into t_results(name,ok) select 'peer sees log text but no work times', (select count(*) from daily_logs)=2 and (select count(*) from work_sessions)=0;
set test.uid='00000000-0000-0000-0000-0000000000f4';
insert into t_results(name,ok) select 'assigned reviewer sees times', (select count(*) from work_sessions)=1 and (select count(*) from plan_timings)=1;
set test.uid='00000000-0000-0000-0000-0000000000f5';
insert into t_results(name,ok) select 'admin alone does not see times', (select count(*) from work_sessions)=0 and (select count(*) from plan_timings)=0;
set test.uid='00000000-0000-0000-0000-000000000999';
insert into t_results(name,ok) select 'unmatched account sees nothing', (select count(*) from goals)=0 and (select count(*) from daily_logs)=0 and (select count(*) from organizations)=0;
reset role;
insert into t_results(name,ok) select 'one Slack post per start despite double click', count(*)=1 from notification_outbox where dedupe_key like 'start:%';
insert into t_results(name,ok) select 'every public table has row security', not exists(select 1 from pg_class c join pg_namespace n on n.oid=relnamespace where nspname='public' and relkind='r' and relname<>'t_results' and not relrowsecurity);
-- delegation and self-approval
insert into weekly_plans(id,org_id,week_id,member_id) values ('00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000a3');
insert into approval_delegations(org_id,delegate_id,starts_at,ends_at) values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000a6',now()-interval '1 hour',now()+interval '1 hour');
:as_boss
select request_change('00000000-0000-0000-0000-0000000000b3',null,'add','{"title":"Approver late goal","priority":1}','new') as rid4 \gset
insert into t_results(name,ok) select 'approver cannot self-approve while a delegate is active', t_fails(format('select decide_change(%L,true)',:'rid4'),'SELF_APPROVAL');
set test.uid='00000000-0000-0000-0000-0000000000f6';
select decide_change(:'rid4',true) as r4 \gset
insert into t_results(name,ok) select 'active delegate can approve', :'r4'='approved';
reset role;
insert into organizations(id,name) values ('00000000-0000-0000-0000-000000000002','Other Co');
insert into members(id,org_id,auth_user_id,email,display_name) values ('00000000-0000-0000-0000-0000000000a9','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000f9','x@other.test','Outsider');
set role authenticated; set test.uid='00000000-0000-0000-0000-0000000000f9';
insert into t_results(name,ok) select 'another company sees none of the goals, history or comments', (select count(*) from goals)=0 and (select count(*) from goal_revisions)=0 and (select count(*) from log_tasks)=0;
insert into t_results(name,ok) select 'authenticated user cannot use the Slack decision entry point', t_fails($q$select slack_decide(gen_random_uuid(),true,null,gen_random_uuid())$q$,'permission denied');
reset role;
insert into t_results(name,ok) select 'Saturday 05:00 KST is Friday 23:00 in Addis Ababa', (week_deadline('2030-01-07',-2,'05:00','Asia/Seoul') at time zone 'Africa/Addis_Ababa') = timestamp '2030-01-04 23:00';
select case when ok then 'PASS ' else 'FAIL ' end||name from t_results order by n;
select count(*) filter (where ok)||' of '||count(*)||' passed' from t_results;

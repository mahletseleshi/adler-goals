insert into cycle_policies(org_id,effective_from) values('00000000-0000-0000-0000-000000000001','2020-01-01');
set role authenticated;
set test.uid='00000000-0000-0000-0000-0000000000f2';
select ensure_plan(date_trunc('week',current_date)::date);
do $$
declare date_today date := (now() at time zone 'Africa/Addis_Ababa')::date;
  id uuid := '00000000-0000-0000-0000-000000000777';
  session_count integer;
begin
  perform save_daily_log(id,date_today,'{"objectives":"한국어 and English","notes":"private Slack exclusion"}',
    '[{"id":"00000000-0000-0000-0000-000000000778","body":"Review goal","result":"pending","position":0}]','{}','start');
  perform save_daily_log(id,date_today,'{}','[]','{}','start');
  select count(*) into session_count from work_sessions where log_id=id;
  if session_count<>1 then raise exception 'Expected one session'; end if;
  perform save_daily_log(id,date_today,'{"objectives":"한국어 and English","improvement":"Simplify handoff"}','[]','{}','end');
  if not exists(select 1 from work_sessions where log_id=id and ended_at is not null) then raise exception 'End was not saved'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from notification_outbox where dedupe_key in ('start:00000000-0000-0000-0000-000000000777','end:00000000-0000-0000-0000-000000000777'))<>2 then
    raise exception 'Expected one queued message per action';
  end if;
  if exists(select 1 from notification_outbox where payload::text like '%private Slack exclusion%') then raise exception 'Notes leaked'; end if;
end $$;
do $$ begin
  perform queue_due_reminders();
  perform claim_delivery(2);
end $$;

set role authenticated;
set test.uid='00000000-0000-0000-0000-0000000000f5';
do $$
declare b uuid; cell_id bigint; first uuid; again uuid; archive_day date;
begin
  b := begin_archive('weekly_goals','fictional.xlsx',repeat('a',64));
  if archive_chunk(b,'[{"sheet_name":"W1","cell":"A1","raw_text":"목표"}]')<>1 then raise exception 'Archive expected a new cell'; end if;
  if archive_chunk(b,'[{"sheet_name":"W1","cell":"A1","raw_text":"목표"}]')<>0 then raise exception 'Archive rerun duplicated the cell'; end if;
  perform finish_archive(b);
  perform release_archive_sheet(b,'W1');
  select id into cell_id from import_rows where batch_id=b and released;
  if cell_id is null then raise exception 'Release failed'; end if;
  archive_day := date_trunc('week',current_date)::date-21;
  first := promote_archived_cell(cell_id,'00000000-0000-0000-0000-0000000000a2',archive_day,'Imported goal');
  again := promote_archived_cell(cell_id,'00000000-0000-0000-0000-0000000000a2',archive_day,'Imported goal');
  if first is distinct from again or not exists(select 1 from goals where id=first and details='목표') then raise exception 'Archive promotion failed'; end if;

end $$;
reset role;

update organizations set slack_team_id='TTEST' where name='Demo Co';
insert into members(org_id, email, display_name, slack_user_id)
  select id,'invited@example.test','Invited','UTEST' from organizations where name='Demo Co';
insert into auth.identities(user_id,provider,provider_id,identity_data)
values('00000000-0000-0000-0000-000000000bd1','slack_oidc','UTEST',
  '{"https://slack.com/team_id":"TWRONG","email":"invited@example.test","email_verified":true}'),
  ('00000000-0000-0000-0000-000000000bd2','slack_oidc','UTEST',
  '{"https://slack.com/team_id":"TTEST","email":"invited@example.test","email_verified":true}');
set role authenticated;
set test.uid='00000000-0000-0000-0000-000000000bd1';
select link_slack_invitation();
do $$ begin if app_profile() is not null then raise exception 'Wrong Slack workspace linked an invitation'; end if; end $$;
set test.uid='00000000-0000-0000-0000-000000000bd2';
select link_slack_invitation();
do $$ begin if app_profile()->>'display_name' is distinct from 'Invited' then raise exception 'Matching invitation was not linked'; end if; end $$;
reset role;

set role authenticated;
set test.uid='00000000-0000-0000-0000-0000000000f5';
do $$
declare next_tuesday date := date_trunc('week',current_date)::date+15;
begin
  perform admin_set_policy(next_tuesday,'04:30'::time,'09:00'::time,null,null,null,2::smallint,-2,5);
  perform ensure_plan(next_tuesday);
  if not exists(select 1 from weeks where week_start=next_tuesday
    and lock_at=week_deadline(next_tuesday,-2,'04:30','Asia/Seoul')
    and status_due_at=week_deadline(next_tuesday,5,'09:00','Asia/Seoul')) then
    raise exception 'Future week deadline policy did not apply';
  end if;
end $$;
reset role;

set role authenticated;
set test.uid='00000000-0000-0000-0000-0000000000f1';
select request_change('00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000d1','edit',
  '{"owner_id":"00000000-0000-0000-0000-0000000000a2","collaborator_ids":["00000000-0000-0000-0000-0000000000a4"]}','handoff');
set test.uid='00000000-0000-0000-0000-0000000000f3';
do $$
declare req uuid; g uuid := '00000000-0000-0000-0000-0000000000d1';
begin
  select id into req from change_requests where goal_id=g and state='pending';
  if decide_change(req,true) <> 'approved' then raise exception 'Ownership request did not apply'; end if;
  if not exists(select 1 from goals where id=g and owner_id='00000000-0000-0000-0000-0000000000a2') then raise exception 'Goal owner was not transferred'; end if;
  if not exists(select 1 from goal_collaborators where goal_id=g and member_id='00000000-0000-0000-0000-0000000000a4') then raise exception 'Collaborator was not added'; end if;
  if not exists(select 1 from goal_revisions where goal_id=g and change_request_id=req and after ? 'collaborator_ids') then raise exception 'Assignment history was not recorded'; end if;
end $$;
reset role;

set role authenticated;
set test.uid='00000000-0000-0000-0000-0000000000f5';
do $$
declare batch uuid; first_raw bigint; second_raw bigint; date_of_week date := date_trunc('week',current_date)::date-28;
  employee uuid := '00000000-0000-0000-0000-0000000000a2'; rows jsonb;
begin
  batch := begin_archive('weekly_goals','bulk-fixture.xlsx',repeat('d',64));
  perform archive_chunk(batch,'[{"sheet_name":"Goals","cell":"B2","raw_text":"목표 one"},{"sheet_name":"Goals","cell":"B3","raw_text":"목표 two"}]');
  perform finish_archive(batch);
  perform release_archive_sheet(batch,'Goals');
  select id into first_raw from import_rows where batch_id=batch and cell='B2';
  select id into second_raw from import_rows where batch_id=batch and cell='B3';
  rows := jsonb_build_array(jsonb_build_object('raw',first_raw,'person',employee,'work_day',date_of_week,'goal_title','Bulk fixture one'),
    jsonb_build_object('raw',second_raw,'person',employee,'work_day',date_of_week+1,'goal_title','Bulk fixture two'));
  begin
    perform promote_archived_cells(rows);
    raise exception 'Invalid mapped date was accepted';
  exception when others then
    if sqlerrm <> 'Enter the start date for the organization week.' then raise; end if;
  end;
  if exists(select 1 from goals where title='Bulk fixture one') then raise exception 'Partial bulk promotion escaped rollback'; end if;
  rows := jsonb_set(rows,'{1,work_day}',to_jsonb(date_of_week));
  perform promote_archived_cells(rows);
  perform promote_archived_cells(rows);
  if (select count(*) from goals where title like 'Bulk fixture %') <> 2 then raise exception 'Bulk retry created duplicates'; end if;
end $$;
reset role;

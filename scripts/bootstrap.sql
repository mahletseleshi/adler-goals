-- psql -v slack_workspace=T... -v admin_slack_user=U... -v admin_email=... -v admin_name=... -f scripts/bootstrap.sql
\set ON_ERROR_STOP on
begin;
insert into organizations(name,slack_team_id) values ('Adler', :'slack_workspace')
  on conflict(slack_team_id) do update set name=excluded.name returning id as org \gset
insert into cycle_policies(org_id,effective_from) values (:'org','2020-01-01')
  on conflict(org_id,effective_from) do nothing;
insert into members(org_id,email,display_name,slack_user_id,is_admin)
  values (:'org',lower(:'admin_email'),:'admin_name',:'admin_slack_user',true)
  on conflict(org_id,slack_user_id) do nothing;
commit;

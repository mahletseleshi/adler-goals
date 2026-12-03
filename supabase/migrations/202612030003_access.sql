-- Only OAuth provider-supplied identity data participates in matching an invitation.
create function link_slack_invitation() returns void language plpgsql security definer set search_path=public as $$
declare actor uuid := auth.uid(); match_id uuid; matches int;
begin
  if actor is null or exists(select 1 from members where auth_user_id=actor) then return; end if;
  select count(*), min(m.id::text)::uuid into matches,match_id
  from members m join organizations o on o.id=m.org_id
  where m.active and m.auth_user_id is null and exists(
    select 1 from auth.identities i where i.user_id=actor and i.provider='slack_oidc'
      and i.provider_id=m.slack_user_id and i.identity_data->>'https://slack.com/team_id'=o.slack_team_id
      and lower(i.identity_data->>'email')=lower(m.email)
      and i.identity_data->>'email_verified'='true');
  if matches<>1 then return; end if;
  update members set auth_user_id=actor where id=match_id and active and auth_user_id is null;
  if found then
    insert into audit_log(org_id,actor_id,action,entity,entity_id)
    select org_id,id,'link_slack','member',id::text from members where id=match_id;
  end if;
end $$;
revoke all on function link_slack_invitation() from public, anon;
grant execute on function link_slack_invitation() to authenticated;

create function admin_member_access(person uuid, enabled boolean) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() or person=me() then raise exception 'FORBIDDEN'; end if;
  update members set active=enabled where id=person and org_id=my_org();
  if not found then raise exception 'FORBIDDEN'; end if;
  insert into audit_log(org_id,actor_id,action,entity,entity_id)
  values(my_org(),me(),case when enabled then 'reactivate' else 'deactivate' end,'member',person::text);
end $$;

create function admin_assign(access_kind text, person uuid, target uuid, starts timestamptz default null, ends timestamptz default null)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() or not exists(select 1 from members where id=person and active and org_id=my_org()) then raise exception 'FORBIDDEN'; end if;
  case access_kind
  when 'member' then
    if not exists(select 1 from teams where id=target and org_id=my_org()) then raise exception 'FORBIDDEN'; end if;
    update team_members set is_primary=false where member_id=person and is_primary;
    insert into team_members values(target,person,true) on conflict(team_id,member_id) do update set is_primary=true;
  when 'dri' then
    update teams set dri_id=person where id=target and org_id=my_org();
    if not found then raise exception 'FORBIDDEN'; end if;
  when 'reviewer' then
    if not exists(select 1 from members where id=target and active and org_id=my_org()) then raise exception 'FORBIDDEN'; end if;
    insert into reviewer_assignments values(person,target) on conflict do nothing;
  when 'remove_reviewer' then
    if not exists(select 1 from members where id=target and org_id=my_org()) then raise exception 'FORBIDDEN'; end if;
    delete from reviewer_assignments where reviewer_id=person and employee_id=target;
  when 'approver' then
    update organizations set approver_id=person where id=my_org();
  when 'delegate' then
    if starts is null or ends is null or starts>=ends then raise exception 'INVALID_WINDOW'; end if;
    insert into approval_delegations(org_id,delegate_id,starts_at,ends_at) values(my_org(),person,starts,ends);
  else raise exception 'INVALID_ACCESS_KIND';
  end case;
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail)
  values(my_org(),me(),'assign_'||access_kind,'member',person::text,jsonb_build_object('target',target,'starts',starts,'ends',ends));
end $$;
revoke all on function admin_member_access(uuid,boolean), admin_assign(text,uuid,uuid,timestamptz,timestamptz) from public, anon;
grant execute on function admin_member_access(uuid,boolean), admin_assign(text,uuid,uuid,timestamptz,timestamptz) to authenticated;

create or replace function current_delegate(o uuid) returns uuid language sql stable security definer set search_path=public as $$
  select d.delegate_id from approval_delegations d join members m on m.id=d.delegate_id and m.org_id=d.org_id
  where d.org_id=o and m.active and now()>=d.starts_at and now()<d.ends_at order by d.starts_at desc,d.id limit 1
$$;

create function correct_work_times(log uuid, start_at timestamptz, end_at timestamptz) returns void
language plpgsql security definer set search_path=public as $$
declare before_row work_sessions;
begin
  select * into before_row from work_sessions where log_id=log and member_id=me() for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if start_at is null or start_at>now() or end_at>now() or end_at<start_at
     or before_row.ended_at is not null and end_at is null then raise exception 'INVALID_WORK_TIMES'; end if;
  update work_sessions set started_at=start_at,ended_at=end_at,edited=true where log_id=log;
  if end_at is not null then update daily_logs set state='closed' where id=log; end if;
  insert into audit_log(org_id,actor_id,action,entity,entity_id,detail)
  values(my_org(),me(),'correct_work_times','daily_log',log::text,
    jsonb_build_object('edited',true));
  insert into private.work_time_audit(log_id,member_id,before_start,before_end,after_start,after_end)
  values(log,me(),before_row.started_at,before_row.ended_at,start_at,end_at);
end $$;
create table private.work_time_audit (
  id bigint generated always as identity primary key, log_id uuid not null references public.daily_logs,
  member_id uuid not null references public.members, before_start timestamptz, before_end timestamptz,
  after_start timestamptz, after_end timestamptz, changed_at timestamptz not null default now()
);
revoke all on function correct_work_times(uuid,timestamptz,timestamptz) from public, anon;
grant execute on function correct_work_times(uuid,timestamptz,timestamptz) to authenticated;

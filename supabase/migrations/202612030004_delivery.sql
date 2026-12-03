-- Keep queued messages idempotent and stop retrying an ambiguous provider send.
alter table notification_outbox add column claimed_at timestamptz;
alter table notification_outbox add column created_at timestamptz not null default now();

create function queue_due_reminders() returns integer language plpgsql security definer set search_path=public as $$
declare inserted integer;
begin
  insert into weeks(org_id,week_start,timezone,lock_at,status_due_at,meeting_at,final_due_at,meeting_link)
  select o.id,dates.start_date,p.timezone,
    week_deadline(dates.start_date,p.lock_offset_days,p.lock_time,p.timezone),
    week_deadline(dates.start_date,p.status_offset_days,p.status_time,p.timezone),
    week_deadline(dates.start_date,p.meeting_offset_days,p.meeting_time,p.timezone),
    week_deadline(dates.start_date,p.meeting_offset_days,p.meeting_time,p.timezone)-make_interval(mins=>p.final_lead_minutes),
    p.meeting_link
  from organizations o cross join lateral
    (select ((now() at time zone 'Asia/Seoul')::date+n) start_date from generate_series(-6,14) n) dates
  cross join lateral (select * from cycle_policies where org_id=o.id and effective_from<=dates.start_date order by effective_from desc limit 1) p
  where extract(isodow from dates.start_date)=p.week_start_isodow
  on conflict(org_id,week_start) do nothing;

  with eligible as (
    select m.*, (now() at time zone m.timezone)::date as work_day,
      (now() at time zone m.timezone)::time as clock
    from members m where m.active and m.auth_user_id is not null
    and not exists(select 1 from away_periods a where a.member_id=m.id and now()>=a.starts_at and now()<a.ends_at)
  ), deadlines as (
    select m.org_id,m.id,m.reminder_channel,m.email,m.slack_user_id,m.timezone,k.kind,k.offset_min,k.deadline,
      w.week_start::text as period,m.quiet_from,m.quiet_to
    from eligible m join weeks w on w.org_id=m.org_id
    left join weekly_plans p on p.week_id=w.id and p.member_id=m.id
    cross join lateral (values
      ('plan',1440,w.lock_at,coalesce(p.submitted,false)),('plan',120,w.lock_at,coalesce(p.submitted,false)),
      ('status',180,w.status_due_at,coalesce(p.status_submitted,false)),('final',180,w.final_due_at,coalesce(p.final,false))
    ) k(kind,offset_min,deadline,fulfilled)
    where k.deadline>now() and not k.fulfilled
    union all
    select m.org_id,m.id,m.reminder_channel,m.email,m.slack_user_id,m.timezone,'log_start',0,
      ((m.work_day+m.usual_start) at time zone m.timezone)+interval '60 minutes',m.work_day::text,m.quiet_from,m.quiet_to
    from eligible m where extract(isodow from m.work_day)=any(m.workdays)
      and not exists(select 1 from daily_logs l where l.member_id=m.id and (l.state='open' or l.work_date=m.work_day and l.state='closed'))
    union all
    select m.org_id,m.id,m.reminder_channel,m.email,m.slack_user_id,m.timezone,'log_end',0,
      s.started_at+interval '9 hours',l.id::text,m.quiet_from,m.quiet_to
    from eligible m join daily_logs l on l.member_id=m.id and l.state='open' join work_sessions s on s.log_id=l.id
  ), times as (
    select *,deadline-make_interval(mins=>offset_min) as nominal from deadlines
    where deadline is not null
  ), localized as (
    select *,nominal at time zone timezone as local_send from times
  ), adjusted as (
    select *,case when quiet_from<>quiet_to and
      (case when quiet_from<quiet_to then local_send::time>=quiet_from and local_send::time<quiet_to
        else local_send::time>=quiet_from or local_send::time<quiet_to end)
      then case when kind in ('log_start','log_end')
        then ((local_send::date+case when quiet_from>quiet_to and local_send::time>=quiet_from then 1 else 0 end)+quiet_to) at time zone timezone
        else ((local_send::date-case when quiet_from>quiet_to and local_send::time<quiet_to then 1 else 0 end)+quiet_from-interval '1 minute') at time zone timezone end
      else nominal end as scheduled
    from localized
  )
  insert into notification_outbox(org_id,dedupe_key,channel,recipient,kind,payload)
  select distinct org_id,'reminder:'||id||':'||kind||':'||period||':'||offset_min,
    case when reminder_channel='slack' and slack_user_id is not null then 'slack' else 'email' end,id::text,'reminder',
    jsonb_build_object('kind',kind,'deadline',deadline,'timezone',timezone,'period',period)
  from adjusted where now()>=scheduled and now()<scheduled+interval '5 minutes'
  on conflict(dedupe_key) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end $$;

create function claim_delivery(batch_size integer default 8) returns setof notification_outbox
language plpgsql security definer set search_path=public as $$
begin
  update notification_outbox set state='uncertain',last_error='Worker stopped during provider request'
    where state='sending' and claimed_at<now()-interval '3 minutes';
  update notification_outbox set state='cancelled'
    where state='queued' and kind='reminder' and created_at<now()-interval '30 minutes';
  return query
    with upcoming as (
      select n.id from notification_outbox n where n.state='queued' and n.next_attempt_at<=now()
      order by n.next_attempt_at,n.id limit least(greatest(batch_size,1),10) for update skip locked
    )
    update notification_outbox n set state='sending',claimed_at=now(),attempts=n.attempts+1
    from upcoming where n.id=upcoming.id returning n.*;
end $$;

create function delivery_member(o uuid, person text) returns table(email text, slack_user_id text, display_name text)
language sql stable security definer set search_path=public as $$
  select m.email,m.slack_user_id,m.display_name from members m where m.org_id=o and m.active and m.id::text=person
$$;
create function delivery_approver(request_uuid uuid) returns table(email text, slack_user_id text, display_name text)
language sql stable security definer set search_path=public as $$
  select m.email,m.slack_user_id,m.display_name
  from change_requests r join organizations o on o.id=r.org_id
  join members m on m.id=case when r.requester_id=o.approver_id or not exists(
    select 1 from members a where a.id=o.approver_id and a.active and not exists(select 1 from away_periods p where p.member_id=a.id and now()>=p.starts_at and now()<p.ends_at))
    then coalesce(current_delegate(o.id),o.approver_id) else o.approver_id end
  where r.id=request_uuid and r.state='pending' and m.active and m.org_id=o.id
$$;
create function slack_actor(workspace text, slack_id text) returns uuid language sql stable security definer set search_path=public as $$
  select m.id from members m join organizations o on o.id=m.org_id where m.active and o.slack_team_id=workspace and m.slack_user_id=slack_id
$$;
create function admin_delivery() returns table(kind text,state text,attempts int,last_error text,created_at timestamptz)
language sql stable security definer set search_path=public as $$
  select o.kind,o.state,o.attempts,o.last_error,o.created_at from notification_outbox o where is_admin() and o.org_id=my_org()
    order by o.id desc limit 50
$$;

revoke all on function queue_due_reminders(), claim_delivery(integer), delivery_member(uuid,text), delivery_approver(uuid), slack_actor(text,text), admin_delivery() from public, anon, authenticated;
grant execute on function queue_due_reminders(), claim_delivery(integer), delivery_member(uuid,text), delivery_approver(uuid), slack_actor(text,text) to service_role;
grant execute on function admin_delivery() to authenticated;
grant select,update on notification_outbox to service_role;
grant select on change_requests,goals,organizations to service_role;

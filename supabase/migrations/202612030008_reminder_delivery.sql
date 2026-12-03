create function reminder_still_needed(person text, rule text, period text) returns boolean
language plpgsql stable security definer set search_path=public as $$
declare m members;
begin
  select * into m from members where id::text=person and active and auth_user_id is not null;
  if not found or exists(select 1 from away_periods a where a.member_id=m.id
    and now()>=a.starts_at and now()<a.ends_at) then return false; end if;
  case rule
    when 'plan', 'status', 'final' then
      return exists(select 1 from weeks w left join weekly_plans p on p.week_id=w.id and p.member_id=m.id
        where w.org_id=m.org_id and w.week_start::text=period and case rule
          when 'plan' then now()<w.lock_at and not coalesce(p.submitted,false)
          when 'status' then now()<w.status_due_at and not coalesce(p.status_submitted,false)
          else now()<w.final_due_at and not coalesce(p.final,false) end);
    when 'log_start' then
      return (now() at time zone m.timezone)::date::text=period
        and not exists(select 1 from daily_logs l where l.member_id=m.id and
          (l.state='open' or (l.work_date::text=period and l.state='closed')));
    when 'log_end' then
      return exists(select 1 from daily_logs l where l.member_id=m.id and l.id::text=period and l.state='open');
    else return false;
  end case;
end $$;
revoke all on function reminder_still_needed(text,text,text) from public,anon,authenticated;
grant execute on function reminder_still_needed(text,text,text) to service_role;

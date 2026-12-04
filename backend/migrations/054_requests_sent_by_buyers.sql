-- Requests buyers had to send themselves: run in the Supabase SQL editor,
-- after 053. Safe to run again.
--
-- With no email for the agent, a viewing request is handed to the buyer to
-- send (Copy message and open Rightmove, Share, or Copy). This records how
-- they sent it, and /admin -> "Requests buyers sent themselves" lists them
-- by agent, so the agent's email can go into the directory and the next
-- buyer asking that agent never has to leave the app.

alter table viewing_requests add column if not exists shared_via text
  check (shared_via in ('share', 'copy', 'copy_open'));
alter table viewing_requests add column if not exists shared_at timestamptz;

-- The buyer's app calls this when they send it themselves.
create or replace function mark_request_shared(p_request uuid, p_via text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_via not in ('share', 'copy', 'copy_open') then
    return;
  end if;
  update viewing_requests
     set shared_via = p_via, shared_at = coalesce(shared_at, now())
   where id = p_request
     and household_id = current_household_id()
     and agent_email is null;
end;
$$;

revoke execute on function mark_request_shared(uuid, text) from public, anon;
grant execute on function mark_request_shared(uuid, text) to authenticated;

-- /admin: the last p_days of requests, how many reached the agent by our
-- email, and the agents buyers had to contact themselves, busiest first,
-- with whether we now know an email for them.
create or replace function admin_requests_sent_by_buyers(p_days integer default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(days => greatest(coalesce(p_days, 90), 1));
  v_result jsonb;
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  with reqs as (
    select r.id, r.created_at, r.status, r.agent_email, r.shared_via, r.responded_at,
           coalesce(nullif(trim(n.estate_agent), ''), nullif(trim(r.agent_name), '')) as agent_name,
           p.address, p.listing_url, listing_key(p.listing_url) as listing
    from viewing_requests r
    join properties p on p.id = r.property_id
    left join property_notes n on n.property_id = r.property_id
    where r.created_at >= v_since
  ),
  diy as (
    select q.*, agent_name_key(q.agent_name) as name_key from reqs q where q.agent_email is null
  ),
  agents as (
    select coalesce(d.name_key, 'unknown:' || d.id::text) as k,
           max(d.agent_name) as agent_name,
           max(d.name_key) as name_key,
           count(*) as requests,
           count(*) filter (where d.shared_via is not null) as sent,
           count(*) filter (where d.status in ('confirmed', 'proposed', 'declined')) as answered,
           max(d.created_at) as last_at,
           jsonb_agg(jsonb_build_object(
             'id', d.id, 'at', d.created_at, 'address', d.address, 'listing_url', d.listing_url,
             'status', d.status, 'shared_via', d.shared_via) order by d.created_at desc) as homes
    from diy d
    group by 1
  )
  select jsonb_build_object(
    'days', greatest(coalesce(p_days, 90), 1),
    'total', (select count(*) from reqs),
    'emailed', (select count(*) from reqs where agent_email is not null),
    'sent_by_buyer', (select count(*) from reqs where agent_email is null),
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'agent_name', a.agent_name,
        'requests', a.requests,
        'sent', a.sent,
        'answered', a.answered,
        'last_at', a.last_at,
        'homes', a.homes,
        'directory_id', dir.id,
        'directory_email', dir.email,
        'directory_phone', dir.phone,
        -- An email ViewPal has learned since (answered requests, 051/053).
        'known_email', coalesce(dir.email,
          (select ac.email from agent_contacts ac where ac.name_key = a.name_key
            order by cardinality(ac.households) desc, ac.last_answered_at desc limit 1),
          (select lc.email from listing_agent_contacts lc where lc.name_key = a.name_key
            order by lc.last_answered_at desc limit 1))
      ) order by (dir.email is null and a.name_key is not null) desc, a.requests desc, a.last_at desc)
      from agents a
      left join agent_directory dir on dir.name_key = a.name_key
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

revoke execute on function admin_requests_sent_by_buyers(integer) from public, anon;
grant execute on function admin_requests_sent_by_buyers(integer) to authenticated;

-- Check
select count(*) filter (where agent_email is null) as sent_by_buyers, count(*) as all_requests
from viewing_requests where created_at > now() - interval '90 days';

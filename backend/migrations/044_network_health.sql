-- Run once in the Supabase SQL editor (after 043). Safe to run more than once.
--
-- Network health for /admin (1 Dec 2026). North star: active buyers
-- connected to 2+ estate agencies.
--
-- Definitions (all leave out your own household, as admin_metrics does):
--   connection  a buyer household and an agent branch that have dealt with
--               each other through ViewPal: a viewing booked on the branch's
--               times, a viewing request to one of its agents, an offer on
--               its listing, the buyer inviting one of its agents (and the
--               agent joining), or the household joining through one of its
--               agents' links or booking pages. Homes sent to a buyer
--               automatically don't count on their own: nobody acted yet.
--   agency      the agency name (the branch code's, else the agent's own),
--               so two branches of one agency count as one agency.
--   active buyer  a household still searching (not paused or found) that
--               signed in, saved a home, booked or reported an offer in the
--               last 30 days.
--   active branch  branch_report() says active for the 30 days.
--
-- 1. network_snapshots: the north star once a day (written when /admin
--    opens), for the trend line.
-- 2. admin_network_health(): everything for the card, admins only.

-- 1. Daily snapshot --------------------------------------------------------------------------

create table if not exists network_snapshots (
  day date primary key,
  active_buyers integer not null,
  multi_agency_buyers integer not null,
  connected_buyers integer not null,
  active_branches integer not null,
  created_at timestamptz not null default now()
);
alter table network_snapshots enable row level security;
-- No policies: read and written only through admin_network_health().

-- 2. The figures -------------------------------------------------------------------------------

create or replace function admin_network_health()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  result jsonb;
  since timestamptz := now() - interval '30 days';
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  with
  hh as (
    select h.id, household_is_searching(h) as searching
    from households h
    where not h.is_original
  ),
  members as (
    select m.household_id, m.user_id, u.last_sign_in_at
    from household_members m
    join hh on hh.id = m.household_id
    join auth.users u on u.id = m.user_id
  ),
  -- Each agent's branch and agency.
  agent_branch as (
    select a.user_id as agent_id,
           coalesce(a.signup_code, 'agent:' || a.user_id) as branch_key,
           lower(btrim(coalesce(c.agency, a.agency))) as agency_key,
           coalesce(nullif(concat_ws(' · ', c.agency, c.branch), ''), concat_ws(' · ', a.agency, a.branch)) as label
    from agents a
    left join agent_invite_codes c on c.code = a.signup_code
  ),
  branches as (
    select branch_key, min(label) as label, min(agency_key) as agency_key
    from agent_branch group by branch_key
  ),
  links as (
    select m.household_id, s.agent_id, 'booking' as kind, b.created_at as at
    from viewing_bookings b
    join viewing_slots s on s.id = b.slot_id
    join household_members m on m.user_id = b.buyer_id
    union all
    select r.household_id, a.user_id, 'request', r.created_at
    from viewing_requests r
    join agents a on lower(a.email) = lower(r.agent_email)
    where r.status <> 'cancelled'
    union all
    select o.household_id, l.agent_id, 'offer', o.reported_at
    from offers o
    join agent_listings l on l.id = o.agent_listing_id
    where o.status <> 'withdrawn'
    union all
    select i.household_id, i.used_by, 'buyer_invite', i.used_at
    from agent_invites i
    where i.used_by is not null
    union all
    select h.id, h.referred_by_agent, 'agent_invite', h.referred_at
    from households h
    where h.referred_by_agent is not null
  ),
  conn as (
    select l.household_id, ab.branch_key, ab.agency_key, min(l.at) as first_at
    from links l
    join agent_branch ab on ab.agent_id = l.agent_id
    join hh on hh.id = l.household_id
    group by l.household_id, ab.branch_key, ab.agency_key
  ),
  active as (
    select hh.id
    from hh
    where hh.searching
      and (
        exists (select 1 from members m where m.household_id = hh.id and m.last_sign_in_at > since)
        or exists (select 1 from properties p where p.household_id = hh.id and p.created_at > since)
        or exists (select 1 from offers o where o.household_id = hh.id and o.reported_at > since)
        or exists (select 1 from viewing_bookings b join members m on m.user_id = b.buyer_id
                   where m.household_id = hh.id and b.created_at > since)
      )
  ),
  per_buyer as (
    select a.id,
           count(distinct c.branch_key)::int as branches,
           count(distinct c.agency_key)::int as agencies
    from active a
    left join conn c on c.household_id = a.id
    group by a.id
  ),
  -- Per branch: its active buyers, time saved and whether it was active
  -- this 30 days and the 30 before (retention).
  branch_rows as (
    select b.branch_key, b.label,
           (select count(distinct c.household_id)::int from conn c
              join active a on a.id = c.household_id
              where c.branch_key = b.branch_key) as active_buyers,
           (select count(distinct c.household_id)::int from conn c
              where c.branch_key = b.branch_key) as all_buyers,
           branch_report(b.branch_key, since, now()) as now_report,
           branch_report(b.branch_key, since - interval '30 days', since) as prev_report
    from branches b
  ),
  branch_stats as (
    select branch_key, label, active_buyers, all_buyers,
           coalesce((now_report ->> 'active')::boolean, false) as active_now,
           coalesce((prev_report ->> 'active')::boolean, false) as active_prev,
           coalesce((now_report ->> 'minutes_saved')::int, 0) as minutes_saved,
           coalesce((now_report ->> 'bookings')::int, 0) as bookings
    from branch_rows
  ),
  -- Postcode districts where active branches have live listings.
  districts as (
    select postcode_district(l.postcode) as district,
           count(distinct ab.branch_key)::int as branches
    from agent_listings l
    join agent_branch ab on ab.agent_id = l.agent_id
    join branch_stats bs on bs.branch_key = ab.branch_key and bs.active_now
    where l.is_active and l.postcode is not null and postcode_district(l.postcode) is not null
    group by 1
  ),
  invites as (
    select
      (select count(*)::int from agent_invites i join hh on hh.id = i.household_id
         where i.created_at > since) as buyer_sent_30d,
      (select count(*)::int from agent_invites i join hh on hh.id = i.household_id
         where i.used_at > since) as buyer_joined_30d,
      -- Conversion: of invites sent 7 to 90 days ago (old enough to judge),
      -- how many brought the agent in.
      (select count(*)::int from agent_invites i join hh on hh.id = i.household_id
         where i.created_at between now() - interval '90 days' and now() - interval '7 days') as buyer_judged,
      (select count(*)::int from agent_invites i join hh on hh.id = i.household_id
         where i.created_at between now() - interval '90 days' and now() - interval '7 days'
           and i.used_at is not null) as buyer_judged_joined,
      (select count(*)::int from households h
         where not h.is_original and h.referred_at > since) as agent_joined_30d,
      (select count(*)::int from households h
         where not h.is_original and h.referred_at > since and h.referral_source = 'agent_link') as agent_link_30d,
      (select count(*)::int from households h
         where not h.is_original and h.referred_at > since and h.referral_source = 'booking') as agent_booking_30d,
      (select count(*)::int from households h
         where not h.is_original and h.referred_by_agent is not null) as agent_joined_all
  ),
  viewings as (
    select
      (select count(*)::int from viewing_bookings b
         where b.status = 'confirmed' and b.created_at > since
           and (b.buyer_id is null or b.buyer_id not in (
             select m.user_id from household_members m join households h on h.id = m.household_id where h.is_original))) as booked_30d,
      (select count(*)::int from viewing_bookings b
         where b.status = 'confirmed' and b.created_at > since and b.buyer_id is null) as guest_30d,
      (select count(*)::int from viewing_requests r join hh on hh.id = r.household_id
         where r.status = 'confirmed' and r.created_at > since) as requests_30d
  ),
  totals as (
    select
      (select count(*)::int from per_buyer) as active_buyers,
      (select count(*)::int from per_buyer where branches >= 1) as connected_buyers,
      (select count(*)::int from per_buyer where agencies >= 2) as multi_agency_buyers,
      (select round(avg(branches), 2) from per_buyer) as avg_branches,
      (select round(avg(branches), 2) from per_buyer where branches >= 1) as avg_branches_connected,
      (select count(*)::int from branch_stats where active_now) as active_branches,
      (select count(*)::int from branch_stats where active_prev) as prev_active_branches,
      (select count(*)::int from branch_stats where active_prev and active_now) as retained_branches,
      (select coalesce(sum(minutes_saved), 0)::int from branch_stats where active_now) as minutes_saved,
      (select count(*)::int from branches) as all_branches
  )
  select jsonb_build_object(
    'generated_at', now(),
    'north_star', t.multi_agency_buyers,
    'active_buyers', t.active_buyers,
    'connected_buyers', t.connected_buyers,
    'multi_agency_buyers', t.multi_agency_buyers,
    'avg_branches_per_buyer', coalesce(t.avg_branches, 0),
    'avg_branches_per_connected_buyer', coalesce(t.avg_branches_connected, 0),
    'buyers_by_agencies', (
      select coalesce(jsonb_agg(jsonb_build_object('agencies', k, 'buyers', n) order by k), '[]'::jsonb)
      from (select least(agencies, 3) as k, count(*)::int as n from per_buyer group by 1) x
    ),
    'invites', to_jsonb(i),
    'viewings', to_jsonb(v),
    'branches', jsonb_build_object(
      'all', t.all_branches,
      'active', t.active_branches,
      'active_prev', t.prev_active_branches,
      'retained', t.retained_branches,
      'minutes_saved', t.minutes_saved
    ),
    'branch_rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'branch_key', branch_key, 'label', label, 'active_buyers', active_buyers,
        'all_buyers', all_buyers, 'active_now', active_now, 'active_prev', active_prev,
        'minutes_saved', minutes_saved, 'bookings', bookings
      ) order by active_buyers desc, minutes_saved desc, label), '[]'::jsonb)
      from branch_stats
    ),
    'districts', (
      select coalesce(jsonb_agg(jsonb_build_object('district', district, 'branches', branches)
                                order by branches desc, district), '[]'::jsonb)
      from districts
    )
  )
  into result
  from totals t, invites i, viewings v;

  -- Today's north star for the trend line.
  insert into network_snapshots (day, active_buyers, multi_agency_buyers, connected_buyers, active_branches)
  values (
    (now() at time zone 'Europe/London')::date,
    (result ->> 'active_buyers')::int,
    (result ->> 'multi_agency_buyers')::int,
    (result ->> 'connected_buyers')::int,
    (result -> 'branches' ->> 'active')::int
  )
  on conflict (day) do update set
    active_buyers = excluded.active_buyers,
    multi_agency_buyers = excluded.multi_agency_buyers,
    connected_buyers = excluded.connected_buyers,
    active_branches = excluded.active_branches,
    created_at = now();

  return result || jsonb_build_object('trend', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'day', day, 'active_buyers', active_buyers, 'multi_agency_buyers', multi_agency_buyers,
      'connected_buyers', connected_buyers, 'active_branches', active_branches
    ) order by day), '[]'::jsonb)
    from network_snapshots
    where day > current_date - 180
  ));
end;
$$;

revoke all on function admin_network_health() from public, anon;
grant execute on function admin_network_health() to authenticated;

-- Check: the snapshot table exists and the function is there.
select
  to_regclass('public.network_snapshots') is not null as snapshots_table,
  exists (select 1 from pg_proc where proname = 'admin_network_health') as health_function;

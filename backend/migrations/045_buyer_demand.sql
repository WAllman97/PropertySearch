-- Run once in the Supabase SQL editor (after 044). Safe to run more than once.
--
-- Buyer demand for agents (network effect point 4, 1 Dec 2026). The agent
-- portal's "Buyer demand" card: anonymous totals of active buyers looking in
-- a postcode district, never who they are.
--
--   active buyer  a household still searching (not paused or found), with an
--                 active search covering the district (by postcode, radius or
--                 map area, as matching works), that signed in, saved a home,
--                 booked or reported an offer in the last 30 days. Your own
--                 household is left out, as on /admin.
--   filters       bedrooms / type: buyers whose search would take that home
--                 (e.g. a 3-bed house), the same test as sending homes.
--
-- Privacy: counts are shown as they are; anything finer (typical budget,
-- share ready to proceed, viewing feedback) only once 5+ buyers or answers
-- stand behind it, so no one buyer's budget or position can be read off.
-- Buying positions count only where the buyer shares them with agents.
--
-- 1. search_covers_district(): does a search look in a district?
-- 2. agent_buyer_demand(): the figures, for agents only.

-- 1. Coverage -----------------------------------------------------------------------------------

create or replace function search_covers_district(s buyer_searches, p_district text)
returns boolean
language sql
stable
set search_path = public
as $$
  select s.areas && array[p_district, postcode_area(p_district)]
    or exists (
      select 1
      from postcode_locations l
      where l.postcode = p_district
        and (
          (s.radius_m is not null and distance_m(l.lat, l.lng, s.center_lat, s.center_lng) <= s.radius_m + 1000)
          or (s.polygon is not null and distance_to_polygon_m(l.lat, l.lng, s.polygon) <= 1000)
        )
    );
$$;

-- 2. Demand ---------------------------------------------------------------------------------------

create or replace function agent_buyer_demand(
  p_district text default null,
  p_bedrooms integer default null,
  p_type text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me agents;
  v_branch text;
  districts text[];
  d text;
  min_n constant integer := 5;
  since constant timestamptz := now() - interval '30 days';
  result jsonb;
begin
  select * into me from agents where user_id = auth.uid();
  if me.user_id is null then
    raise exception 'agents only' using errcode = '42501';
  end if;
  if p_type is not null and p_type not in ('house', 'flat', 'bungalow') then
    raise exception 'unknown property type' using errcode = '22023';
  end if;
  if p_bedrooms is not null and (p_bedrooms < 0 or p_bedrooms > 10) then
    raise exception 'bedrooms out of range' using errcode = '22023';
  end if;
  v_branch := coalesce(me.signup_code, 'agent:' || me.user_id);

  -- The branch's districts: where its live listings are, busiest first.
  select coalesce(array_agg(x.district order by x.n desc, x.district), '{}')
  into districts
  from (
    select postcode_district(l.postcode) as district, count(*) as n
    from agent_listings l
    join agents a on a.user_id = l.agent_id
    where coalesce(a.signup_code, 'agent:' || a.user_id) = v_branch
      and l.is_active and postcode_district(l.postcode) is not null
    group by 1
  ) x;

  d := coalesce(postcode_district(p_district), districts[1]);
  if d is null then
    return jsonb_build_object('district', null, 'districts', to_jsonb(districts), 'min_n', min_n);
  end if;

  with
  hh as (
    select h.id
    from households h
    join household_members m on m.household_id = h.id
    left join auth.users u on u.id = m.user_id
    where not h.is_original
      and household_is_searching(h)
    group by h.id
    having bool_or(u.last_sign_in_at > since)
        or exists (select 1 from properties p where p.household_id = h.id and p.created_at > since)
        or exists (select 1 from offers o where o.household_id = h.id and o.reported_at > since)
        or exists (select 1 from viewing_bookings b join household_members bm on bm.user_id = b.buyer_id
                   where bm.household_id = h.id and b.created_at > since)
  ),
  matching as (
    select m.household_id, s.*
    from buyer_searches s
    join household_members m on m.user_id = s.user_id
    join hh on hh.id = m.household_id
    where s.is_active
      and search_covers_district(s, d)
      and (p_bedrooms is null or s.min_bedrooms is null or s.min_bedrooms <= p_bedrooms)
      and (p_type is null or s.property_types is null or p_type = any (s.property_types))
  ),
  -- One row per household, however many of its searches match.
  buyers as (
    select mt.household_id,
           coalesce(
             case when bool_and(mt.max_price is not null) then max(mt.max_price) end,
             max(pos.max_budget)
           ) as budget,
           min(coalesce(mt.min_bedrooms, 0)) as beds,
           bool_or(mt.property_types is null or 'house' = any (mt.property_types)) as house,
           bool_or(mt.property_types is null or 'flat' = any (mt.property_types)) as flat,
           bool_or(mt.property_types is null or 'bungalow' = any (mt.property_types)) as bungalow,
           bool_or(pos.share_with_agents) as shares,
           bool_or(pos.share_with_agents and position_is_proceedable(pos)) as ready
    from matching mt
    left join buyer_positions pos on pos.household_id = mt.household_id
    group by mt.household_id
  ),
  bands as (
    select band, sort, count(b.household_id)::int as buyers
    from (values
      ('Under £300k', 1, 0, 300000),
      ('£300k–£500k', 2, 300000, 500000),
      ('£500k–£750k', 3, 500000, 750000),
      ('£750k–£1m', 4, 750000, 1000000),
      ('£1m–£1.5m', 5, 1000000, 1500000),
      ('£1.5m+', 6, 1500000, 2147483647)
    ) as v(band, sort, lo, hi)
    left join buyers b on b.budget >= v.lo and b.budget < v.hi
    group by band, sort
  ),
  -- Viewing feedback on homes in the district (any agent's), last 90 days.
  feedback as (
    select f.answer
    from viewing_feedback f
    join viewing_bookings b on b.id = f.booking_id
    join viewing_slots s on s.id = b.slot_id
    join agent_listings l on l.id = s.listing_id
    join households h on h.id = f.household_id and not h.is_original
    where postcode_district(l.postcode) = d
      and f.created_at > now() - interval '90 days'
  ),
  n as (
    select
      (select count(*)::int from buyers) as buyers,
      (select count(*)::int from buyers where budget is not null) as with_budget,
      (select percentile_cont(0.5) within group (order by budget) from buyers where budget is not null) as median_budget,
      (select count(*)::int from buyers where shares) as sharing,
      (select count(*)::int from buyers where ready) as ready,
      (select count(*)::int from feedback) as answers
  )
  select jsonb_build_object(
    'district', d,
    'districts', to_jsonb(districts),
    'filters', jsonb_build_object('bedrooms', p_bedrooms, 'type', p_type),
    'min_n', min_n,
    'buyers', n.buyers,
    'no_budget', n.buyers - n.with_budget,
    'budget_bands', (select jsonb_agg(jsonb_build_object('band', band, 'buyers', buyers) order by sort) from bands),
    -- Rounded to £5k, and only with enough buyers behind it.
    'median_budget', case when n.with_budget >= min_n then round(n.median_budget / 5000) * 5000 end,
    'bedrooms', jsonb_build_object(
      'any', (select count(*)::int from buyers where beds <= 0),
      '1', (select count(*)::int from buyers where beds = 1),
      '2', (select count(*)::int from buyers where beds = 2),
      '3', (select count(*)::int from buyers where beds = 3),
      '4+', (select count(*)::int from buyers where beds >= 4)
    ),
    'types', jsonb_build_object(
      'house', (select count(*)::int from buyers where house),
      'flat', (select count(*)::int from buyers where flat),
      'bungalow', (select count(*)::int from buyers where bungalow)
    ),
    'sharing_position', n.sharing,
    'ready_pct', case when n.sharing >= min_n then round(100.0 * n.ready / n.sharing) end,
    'feedback_answers', n.answers,
    'feedback', case when n.answers >= min_n then jsonb_build_object(
      'not_for_us', (select count(*)::int from feedback where answer = 'not_for_us'),
      'maybe', (select count(*)::int from feedback where answer = 'maybe'),
      'second_look', (select count(*)::int from feedback where answer = 'second_look')
    ) end
  )
  into result
  from n;

  return result;
end;
$$;

revoke all on function agent_buyer_demand(text, integer, text) from public, anon;
grant execute on function agent_buyer_demand(text, integer, text) to authenticated;
revoke all on function search_covers_district(buyer_searches, text) from public, anon, authenticated;

-- Check: both functions are there.
select
  exists (select 1 from pg_proc where proname = 'search_covers_district') as coverage_function,
  exists (select 1 from pg_proc where proname = 'agent_buyer_demand') as demand_function;

-- Run once in the Supabase SQL editor (after 048). Safe to run more than once.
--
-- Buyer demand by postcode district (2 Dec 2026), the number to sell to
-- agents with: "N active buyers searching SW18, X% ready to proceed".
--
--   A. /admin → Buyer demand: every district with active buyers, busiest
--      first, with how many could proceed, share that with agents, and have
--      proof uploaded.
--   B. /agents (public, before sign-up): look up a district. Called only by
--      the API (/api/lookup, action "demand", rate-limited per address) with
--      the service role; nobody can call it from the browser directly.
--
-- "Active buyer" is the same rule as the agents' demand card (045): a
-- household still searching, not the original household, that signed in,
-- saved a home, booked or reported an offer in the last 30 days. A buyer
-- counts in a district when one of its active searches covers it
-- (search_covers_district, 045: postcode, postcode area, radius or map area).
--
-- Privacy on the public page: a district shows a count only with 5+ buyers
-- behind it ("fewer than 5" otherwise), and the share ready to proceed only
-- with 5+ buyers sharing their position. No budgets or anything per buyer.
--
-- Limit: a radius or map search only reaches districts with a row in
-- postcode_locations, as for the agent card.

-- 1. Active buyers (the 045 rule, as a reusable set) ----------------------------------------

create or replace function active_buyer_households()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select h.id
  from households h
  join household_members m on m.household_id = h.id
  left join auth.users u on u.id = m.user_id
  where not h.is_original
    and household_is_searching(h)
  group by h.id
  having bool_or(u.last_sign_in_at > now() - interval '30 days')
      or exists (select 1 from properties p where p.household_id = h.id and p.created_at > now() - interval '30 days')
      or exists (select 1 from offers o where o.household_id = h.id and o.reported_at > now() - interval '30 days')
      or exists (select 1 from viewing_bookings b join household_members bm on bm.user_id = b.buyer_id
                 where bm.household_id = h.id and b.created_at > now() - interval '30 days');
$$;

-- 2. Districts worth counting: named in a search, where agents list, or known
--    to the postcode cache. ------------------------------------------------------------------

create or replace function demand_candidate_districts()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select distinct x
  from (
    select unnest(areas) as x from buyer_searches where is_active
    union all
    select postcode_district(postcode) from agent_listings where is_active
    union all
    select postcode from postcode_locations
  ) c
  where x ~ '^[A-Z]{1,2}[0-9][0-9A-Z]?$';
$$;

-- 3. Counts per district ------------------------------------------------------------------------

create or replace function buyer_demand_rows(p_districts text[])
returns table (district text, buyers integer, ready integer, sharing integer, ready_shared integer, proof integer)
language sql
stable
security definer
set search_path = public
as $$
  with
  hh as (select a.id from active_buyer_households() as a(id)),
  pairs as (
    select distinct d.district, m.household_id
    from unnest(p_districts) as d(district)
    join buyer_searches s on s.is_active and search_covers_district(s, d.district)
    join household_members m on m.user_id = s.user_id
    join hh on hh.id = m.household_id
  )
  select p.district,
         count(*)::int,
         count(*) filter (where position_is_proceedable(pos))::int,
         count(*) filter (where pos.share_with_agents)::int,
         count(*) filter (where pos.share_with_agents and position_is_proceedable(pos))::int,
         count(*) filter (where pos.proof_path is not null)::int
  from pairs p
  left join buyer_positions pos on pos.household_id = p.household_id
  group by p.district;
$$;

-- A. Admin ----------------------------------------------------------------------------------------

create or replace function admin_buyer_demand()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  with
  hh as (select a.id from active_buyer_households() as a(id)),
  rows as (
    select r.*
    from buyer_demand_rows(array(select demand_candidate_districts())) r
    order by r.buyers desc, r.district
    limit 60
  )
  select jsonb_build_object(
    'active_buyers', (select count(*)::int from hh),
    'with_search', (
      select count(distinct m.household_id)::int
      from buyer_searches s
      join household_members m on m.user_id = s.user_id
      join hh on hh.id = m.household_id
      where s.is_active
    ),
    'districts', coalesce((select jsonb_agg(to_jsonb(rows) order by rows.buyers desc, rows.district) from rows), '[]')
  )
  into result;

  return result;
end;
$$;

-- B. Public lookup (service role only, via /api/lookup) ---------------------------------------

create or replace function public_buyer_demand(p_district text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  min_n constant integer := 5;
  d text := postcode_district(p_district);
  r record;
  total integer;
  top jsonb;
begin
  if p_district is not null and btrim(p_district) <> '' and d is null then
    raise exception 'not a postcode district' using errcode = '22023';
  end if;

  select count(*)::int into total from active_buyer_households();

  select coalesce(jsonb_agg(jsonb_build_object('district', t.district, 'buyers', t.buyers)
                            order by t.buyers desc, t.district), '[]')
  into top
  from (
    select x.district, x.buyers
    from buyer_demand_rows(array(select demand_candidate_districts())) x
    where x.buyers >= min_n
    order by x.buyers desc, x.district
    limit 6
  ) t;

  if d is not null then
    select * into r from buyer_demand_rows(array[d]);
  end if;

  return jsonb_build_object(
    'min_n', min_n,
    'total', case when total >= min_n then total end,
    'top', top,
    'district', d,
    'buyers', case when coalesce(r.buyers, 0) >= min_n then r.buyers end,
    'fewer_than_min', d is not null and coalesce(r.buyers, 0) < min_n,
    'ready_pct', case when coalesce(r.sharing, 0) >= min_n then round(100.0 * r.ready_shared / r.sharing) end
  );
end;
$$;

-- Grants ----------------------------------------------------------------------------------------

revoke all on function active_buyer_households() from public, anon, authenticated;
revoke all on function demand_candidate_districts() from public, anon, authenticated;
revoke all on function buyer_demand_rows(text[]) from public, anon, authenticated;
revoke all on function admin_buyer_demand() from public, anon;
grant execute on function admin_buyer_demand() to authenticated;
revoke all on function public_buyer_demand(text) from public, anon, authenticated;
grant execute on function public_buyer_demand(text) to service_role;

-- Check: all five functions are there.
select
  exists (select 1 from pg_proc where proname = 'active_buyer_households') as active_buyers,
  exists (select 1 from pg_proc where proname = 'buyer_demand_rows') as demand_rows,
  exists (select 1 from pg_proc where proname = 'admin_buyer_demand') as admin_demand,
  exists (select 1 from pg_proc where proname = 'public_buyer_demand') as public_demand;

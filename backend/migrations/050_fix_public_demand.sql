-- Run once in the Supabase SQL editor (after 049). Safe to run more than once.
--
-- Fix (2 Dec 2026): public_buyer_demand() with no district (the /agents page
-- on load) failed with 'record "r" is not assigned yet', so the "Buyers
-- searching your area" section never showed. The district's counts now go
-- into plain variables that start at 0. Otherwise as in 049.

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
  n_buyers integer := 0;
  n_sharing integer := 0;
  n_ready_shared integer := 0;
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
    select coalesce(max(x.buyers), 0), coalesce(max(x.sharing), 0), coalesce(max(x.ready_shared), 0)
    into n_buyers, n_sharing, n_ready_shared
    from buyer_demand_rows(array[d]) x;
  end if;

  return jsonb_build_object(
    'min_n', min_n,
    'total', case when total >= min_n then total end,
    'top', top,
    'district', d,
    'buyers', case when n_buyers >= min_n then n_buyers end,
    'fewer_than_min', d is not null and n_buyers < min_n,
    'ready_pct', case when n_sharing >= min_n then round(100.0 * n_ready_shared / n_sharing) end
  );
end;
$$;

revoke all on function public_buyer_demand(text) from public, anon, authenticated;
grant execute on function public_buyer_demand(text) to service_role;

-- Check: with no district this now returns figures instead of an error.
select public_buyer_demand() ? 'top' as works_without_district;

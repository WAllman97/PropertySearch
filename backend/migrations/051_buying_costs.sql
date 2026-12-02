-- Run once in the Supabase SQL editor (after 050). Safe to run more than once.
--
-- The household's own estimates of the other costs of buying, for the cost
-- breakdown on each home ("Total cash needed"): solicitor, survey, mortgage
-- fee, searches and removals, in whole pounds, e.g.
--   {"solicitor": 1500, "survey": 750}
-- A missing key (or a null column) means the app's typical figure
-- (TYPICAL_FEES in frontend/src/utils/homeCosts.js). Set in Settings →
-- Buying position. Private to the household, like the 036 cost fields:
-- agent_buyer_positions() and the viewing-request emails don't include it.
--
-- Before this runs the app works as before, using the typical figures, and
-- Settings saves everything else.

alter table buyer_positions
  add column if not exists buying_costs jsonb;

alter table buyer_positions
  drop constraint if exists buyer_positions_buying_costs_check;

-- An object of known keys, each a whole number of pounds from 0 to 100,000.
-- (A function, because a check constraint can't contain a subquery.)
create or replace function valid_buying_costs(costs jsonb)
returns boolean
language sql
immutable
as $$
  select costs is null
    or (
      jsonb_typeof(costs) = 'object'
      and not exists (
        select 1
        from jsonb_each(costs) as fee(key, value)
        where fee.key not in ('solicitor', 'survey', 'arrangement', 'searches', 'removals')
           or jsonb_typeof(fee.value) <> 'number'
           or (fee.value)::text::numeric < 0
           or (fee.value)::text::numeric > 100000
           or (fee.value)::text::numeric <> trunc((fee.value)::text::numeric)
      )
    );
$$;

alter table buyer_positions
  add constraint buyer_positions_buying_costs_check check (valid_buying_costs(buying_costs));

-- PostgREST: pick up the new column straight away.
notify pgrst, 'reload schema';

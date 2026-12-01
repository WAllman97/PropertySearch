-- Run once in the Supabase SQL editor (after 042). Safe to run more than once.
--
-- Stripe billing per branch (test mode first; 30 Nov 2026):
--
-- 1. branch_billing gets the Stripe customer and subscription, its status,
--    how often it's paid (month / quarter / year), when it renews and
--    whether it's set to cancel. Written only by the server
--    (frontend/api/_lib/billing.js), from Stripe. plan follows Stripe:
--    active, trialing or past_due -> 'paying'; ended -> 'cancelled'.
-- 2. slot_blocked(): an agent whose free trial ended can take bookings again
--    once they pay for themselves ('agent:<id>' branch paying), without a
--    branch code. Otherwise as in 039.
-- 3. my_branch_billing(): the calling agent's plan, for the portal.
-- 4. Founder rate: branches ticked on /admin (branch_billing.founder) get
--    3 months free, then £100 a month until month 12, then the normal £149
--    a month. Once per branch (founder_started_at). admin_set_branch_founder
--    ticks it; admin_branch_billing lists founders and Stripe status for /admin.

-- 1. Stripe fields ---------------------------------------------------------------------

alter table branch_billing
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_status text,
  add column if not exists billing_interval text check (billing_interval in ('month', 'quarter', 'year')),
  add column if not exists current_period_end timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists billing_synced_at timestamptz,
  add column if not exists founder boolean not null default false,
  add column if not exists founder_started_at timestamptz;
create unique index if not exists branch_billing_stripe_customer on branch_billing (stripe_customer_id)
  where stripe_customer_id is not null;

-- 3. The calling agent's plan ---------------------------------------------------------------

-- Dropped first: an earlier draft of this migration made it with fewer
-- columns, and Postgres can't change a function's columns in place.
drop function if exists my_branch_billing();
create or replace function my_branch_billing()
returns table (
  branch_key text,
  plan text,
  stripe_status text,
  billing_interval text,
  current_period_end timestamptz,
  cancel_at_period_end boolean,
  has_customer boolean,
  trial_ends_at timestamptz,
  founder boolean,
  founder_started_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select k.key,
         coalesce(bb.plan, case when a.signup_code is null and a.trial_ends_at is not null then 'trial' else 'pilot' end),
         bb.stripe_status, bb.billing_interval, bb.current_period_end,
         coalesce(bb.cancel_at_period_end, false),
         bb.stripe_customer_id is not null,
         a.trial_ends_at,
         coalesce(bb.founder, false),
         bb.founder_started_at
  from agents a
  cross join lateral (select coalesce(a.signup_code, 'agent:' || a.user_id) as key) k
  left join branch_billing bb on bb.branch_key = k.key
  where a.user_id = auth.uid();
$$;

revoke all on function my_branch_billing() from public, anon;
grant execute on function my_branch_billing() to authenticated;

-- 4. Founder rate, set on /admin ---------------------------------------------------------

create or replace function admin_set_branch_founder(p_branch text, p_on boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  if not (
    exists (select 1 from agent_invite_codes where code = p_branch)
    or exists (select 1 from agents where 'agent:' || user_id = p_branch)
  ) then
    raise exception 'no such branch' using errcode = '22023';
  end if;
  insert into branch_billing (branch_key, founder, updated_at)
  values (p_branch, coalesce(p_on, false), now())
  on conflict (branch_key) do update set founder = excluded.founder, updated_at = now();
end;
$$;

revoke all on function admin_set_branch_founder(text, boolean) from public, anon;
grant execute on function admin_set_branch_founder(text, boolean) to authenticated;

-- Stripe details per branch for /admin (admin_metrics has the plan and fee).
drop function if exists admin_branch_billing();
create or replace function admin_branch_billing()
returns table (
  branch_key text,
  founder boolean,
  founder_started_at timestamptz,
  stripe_status text,
  billing_interval text,
  current_period_end timestamptz,
  cancel_at_period_end boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  return query
  select bb.branch_key, bb.founder, bb.founder_started_at, bb.stripe_status, bb.billing_interval,
         bb.current_period_end, bb.cancel_at_period_end
  from branch_billing bb;
end;
$$;

revoke all on function admin_branch_billing() from public, anon;
grant execute on function admin_branch_billing() to authenticated;

-- 2. Paying trial agents aren't blocked (otherwise as in 039) -------------------------

create or replace function slot_blocked(p_slot uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from viewing_slots s
    left join agent_availability av on av.agent_id = s.agent_id
    where s.id = p_slot
      and (
        (s.from_pattern
          and s.starts_at < now() + make_interval(hours => coalesce(av.notice_hours, 0)))
        -- The agent is off that day (any slot, including ones added by hand).
        or exists (
          select 1
          from agent_time_off t
          where t.agent_id = s.agent_id
            and (s.starts_at at time zone 'Europe/London')::date between t.starts_on and t.ends_on
        )
        -- The agent's free trial has ended and they have no branch code yet,
        -- and (new in 043) they aren't paying for themselves either.
        or exists (
          select 1
          from agents ta
          where ta.user_id = s.agent_id
            and ta.trial_ends_at is not null
            and ta.trial_ends_at < now()
            and ta.signup_code is null
            and not exists (
              select 1 from branch_billing bb
              where bb.branch_key = 'agent:' || ta.user_id and bb.plan = 'paying'
            )
        )
        or exists (
          select 1
          from viewing_slots o
          join viewing_bookings b on b.slot_id = o.id and b.status = 'confirmed'
          where o.agent_id = s.agent_id
            and o.id <> s.id
            and o.cancelled_at is null
            -- Since 039: only slots that could overlap (uses the
            -- (agent_id, starts_at) index instead of the whole history).
            and o.starts_at > s.starts_at - interval '5 hours'
            and o.starts_at < s.ends_at + case when o.listing_id <> s.listing_id
                  then make_interval(mins => coalesce(av.travel_minutes, 0)) else interval '0' end
            and o.ends_at + case when o.listing_id <> s.listing_id
                  then make_interval(mins => coalesce(av.travel_minutes, 0)) else interval '0' end > s.starts_at
        )
      )
  );
$$;

revoke all on function slot_blocked(uuid) from public, anon, authenticated;
grant execute on function slot_blocked(uuid) to service_role;

-- Check: the new columns exist (expect 9).
select count(*) as stripe_columns
from information_schema.columns
where table_name = 'branch_billing'
  and column_name in ('stripe_customer_id', 'stripe_subscription_id', 'stripe_status', 'billing_interval',
                      'current_period_end', 'cancel_at_period_end', 'billing_synced_at',
                      'founder', 'founder_started_at');

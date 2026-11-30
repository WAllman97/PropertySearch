-- Run once in the Supabase SQL editor (after 040). Safe to run more than once.
--
-- Agent-led buyer sign-ups (network effect 3, 30 Nov 2026):
--
-- 1. agents.buyer_invite_token: each agent's personal sign-up link for
--    buyers, /invite/<token>, to paste into their own emails to their buyer
--    list. Anyone with it can only sign up; it never shows the agent's data.
-- 2. households.referred_by_agent / referral_source / referred_at: which
--    agent brought a new household to ViewPal, through that link
--    ('agent_link') or by creating an account from a guest booking made on
--    the agent's booking link ('booking'). Set once, by /api/buyer-signup.
-- 3. my_buyer_invite(): the calling agent's link token and how many
--    households joined through them (counts only, never who).
-- 4. branch_report(): adds buyers_joined, for the monthly email and card.

-- 1. Invite link per agent -----------------------------------------------------------

alter table agents add column if not exists buyer_invite_token uuid not null default gen_random_uuid();
create unique index if not exists agents_buyer_invite_token on agents (buyer_invite_token);

-- 2. Who brought each household ----------------------------------------------------------

alter table households
  add column if not exists referred_by_agent uuid references agents (user_id) on delete set null,
  add column if not exists referral_source text check (referral_source in ('agent_link', 'booking')),
  add column if not exists referred_at timestamptz;
create index if not exists households_referred_by_agent on households (referred_by_agent, referred_at);

-- 3. The calling agent's link and count ----------------------------------------------------

create or replace function my_buyer_invite()
returns table (token uuid, joined integer, joined_this_month integer)
language sql
stable
security definer
set search_path = public
as $$
  select a.buyer_invite_token,
         (select count(*)::int from households h where h.referred_by_agent = a.user_id),
         (select count(*)::int from households h
            where h.referred_by_agent = a.user_id
              and h.referred_at >= date_trunc('month', now() at time zone 'Europe/London') at time zone 'Europe/London')
  from agents a
  where a.user_id = auth.uid();
$$;

revoke all on function my_buyer_invite() from public, anon;
grant execute on function my_buyer_invite() to authenticated;

-- 4. Branch figures, now with buyers joined (otherwise as in 040) -------------------------

create or replace function branch_report(p_branch text, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with branch as (
    select a.user_id
    from agents a
    where coalesce(a.signup_code, 'agent:' || a.user_id) = p_branch
  ),
  bk as (
    select b.*, s.starts_at, s.ends_at
    from viewing_bookings b
    join viewing_slots s on s.id = b.slot_id
    where s.agent_id in (select user_id from branch)
  ),
  booked as (
    select * from bk
    where bk.status = 'confirmed' and bk.created_at >= p_from and bk.created_at < p_to
  ),
  -- Buyers (app accounts) who booked this month, and whether their household
  -- shares its buying position with agents (015) and with this branch (030).
  buyers as (
    select distinct m.household_id
    from booked
    join household_members m on m.user_id = booked.buyer_id
  ),
  ready as (
    select count(*)::int as households
    from buyers x
    join buyer_positions p on p.household_id = x.household_id
    where p.share_with_agents
      and (p.proof_path is not null
           or p.buying_with = 'cash'
           or (p.mortgage_status in ('aip', 'offer')
               and (p.aip_expires is null or p.aip_expires >= p_from::date)))
      and not exists (
        select 1 from buyer_agent_prefs ap
        where ap.household_id = x.household_id
          and ap.agent_id in (select user_id from branch)
          and not ap.share_info
      )
  ),
  n as (
    select
      (select count(*)::int from branch) as agents,
      (select count(*)::int from booked) as bookings,
      (select count(distinct coalesce(booked.buyer_id::text, lower(booked.buyer_email)))::int
         from booked) as buyers,
      (select households from ready) as buyers_ready,
      (select count(*)::int from bk
        where bk.status = 'confirmed' and bk.ends_at >= p_from and bk.ends_at < least(p_to, now()))
        as viewings_held,
      -- Cancelled by the buyer before the viewing started: the time was freed
      -- and everyone told without a call.
      (select count(*)::int from bk
        where bk.cancelled_by = 'buyer' and bk.cancelled_at >= p_from and bk.cancelled_at < p_to
          and bk.cancelled_at < bk.starts_at) as cancelled_with_notice,
      (select count(*)::int from viewing_feedback f
        join bk on bk.id = f.booking_id
        where f.created_at >= p_from and f.created_at < p_to) as feedback,
      (select count(*)::int from listing_sends x join agent_listings l on l.id = x.listing_id
        where l.agent_id in (select user_id from branch)
          and x.sent_at >= p_from and x.sent_at < p_to) as homes_sent,
      (select count(*)::int from offers o join agent_listings l on l.id = o.agent_listing_id
        where l.agent_id in (select user_id from branch)
          and o.reported_at >= p_from and o.reported_at < p_to
          and o.status <> 'withdrawn') as offers,
      (select count(*)::int from offers o join agent_listings l on l.id = o.agent_listing_id
        where l.agent_id in (select user_id from branch)
          and o.agent_responded_at >= p_from and o.agent_responded_at < p_to) as offers_answered,
      (select coalesce(sum(a.count), 0)::int from agent_activity a
        where a.agent_id in (select user_id from branch) and a.kind = 'buyers_skipped'
          and a.created_at >= p_from and a.created_at < p_to) as skipped,
      (select count(*)::int from agent_listings l
        where l.agent_id in (select user_id from branch) and l.is_active) as live_listings,
      -- New in 041: households that joined ViewPal through the branch's
      -- invite link or from a guest booking with the branch.
      (select count(*)::int from households h
        where h.referred_by_agent in (select user_id from branch)
          and h.referred_at >= p_from and h.referred_at < p_to) as buyers_joined
  )
  select jsonb_build_object(
    'agents', agents,
    'bookings', bookings,
    'buyers', buyers,
    'buyers_ready', buyers_ready,
    'viewings_held', viewings_held,
    'cancelled_with_notice', cancelled_with_notice,
    'feedback', feedback,
    'homes_sent', homes_sent,
    'offers', offers,
    'offers_answered', offers_answered,
    'buyers_skipped', skipped,
    'live_listings', live_listings,
    'buyers_joined', buyers_joined,
    -- The same estimates as agent_time_saved (030) and branch_stats (037).
    'minutes_saved', bookings * 10 + cancelled_with_notice * 5 + homes_sent * 2
                     + offers_answered * 5 + skipped * 3,
    'active', (bookings + viewings_held + cancelled_with_notice + feedback + homes_sent + offers
               + buyers_joined) > 0
  )
  from n;
$$;

revoke all on function branch_report(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function branch_report(text, timestamptz, timestamptz) to service_role;

-- Check: every agent has a link; the report has the new figure.
select
  (select count(*) from agents where buyer_invite_token is null) as agents_without_link,
  (select branch_report(coalesce(signup_code, 'agent:' || user_id), date_trunc('month', now()), now()) ? 'buyers_joined'
     from agents limit 1) as report_has_buyers_joined;

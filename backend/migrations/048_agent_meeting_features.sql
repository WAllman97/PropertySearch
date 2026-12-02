-- Run once in the Supabase SQL editor (after 047). Safe to run more than once.
--
-- Agent meeting features (built 2 Dec 2026 for the 4 Dec meeting), both
-- switched OFF for everyone except admins until the agents confirm them:
--
--   A. Feature switches: app_features, turned on and off from /admin.
--   B. Vendor feedback extras (brief #2):
--      - interest on four levels: Not for us / Maybe / Very interested /
--        Likely to offer (the old "Want a second look" still reads fine)
--      - the buyer's view on price: Below / About right / Above asking
--      - one reminder 24 hours after the first ask (the hourly job)
--   C. Valuation leads (brief #1): a buyer whose position says "Need to sell,
--      not listed yet" is asked once per agent they deal with, "Would you like
--      a free valuation from {agency}?" On a yes the branch gets a lead (by
--      email, from the hourly job, and in the agent portal). Consent is
--      recorded with the wording shown; the buyer can withdraw it in Settings.
--      Defaults until the meeting says otherwise: the lead goes to the whole
--      branch; the area is the postcode district; we ask on the Dashboard
--      after a booking and in Settings, never in the middle of booking.
--   D. The agents' demand card counts the new keen answers with "second look".

-- A. Feature switches -------------------------------------------------------------------------

create table if not exists app_features (
  key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into app_features (key) values ('valuation_leads'), ('feedback_extras') on conflict (key) do nothing;
alter table app_features enable row level security;
-- No policies: read through feature_on() / my_features(), set by admin_set_feature().

-- On for everyone, or for admins while it's being tried out.
create or replace function feature_on(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from app_features where key = p_key), false)
      or coalesce(is_app_admin(), false);
$$;

create or replace function my_features()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'valuation_leads', feature_on('valuation_leads'),
    'feedback_extras', feature_on('feedback_extras')
  );
$$;

create or replace function admin_features()
returns table (key text, enabled boolean, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  return query select f.key, f.enabled, f.updated_at from app_features f order by f.key;
end;
$$;

create or replace function admin_set_feature(p_key text, p_on boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  update app_features set enabled = coalesce(p_on, false), updated_at = now() where key = p_key;
  if not found then
    raise exception 'unknown feature' using errcode = '22023';
  end if;
end;
$$;

revoke all on function feature_on(text) from public, anon;
grant execute on function feature_on(text) to authenticated, service_role;
revoke all on function my_features() from public, anon;
grant execute on function my_features() to authenticated;
revoke all on function admin_features() from public, anon;
grant execute on function admin_features() to authenticated;
revoke all on function admin_set_feature(text, boolean) from public, anon;
grant execute on function admin_set_feature(text, boolean) to authenticated;

-- B. Vendor feedback extras ----------------------------------------------------------------------

alter table viewing_feedback drop constraint if exists viewing_feedback_answer_check;
alter table viewing_feedback add constraint viewing_feedback_answer_check
  check (answer in ('not_for_us', 'maybe', 'second_look', 'very_interested', 'likely_to_offer'));
alter table viewing_feedback
  add column if not exists price_view text check (price_view in ('below', 'about_right', 'above'));
alter table viewing_bookings add column if not exists feedback_reminded_at timestamptz;

-- The new version, with the view on price (null leaves it as it was).
create or replace function save_viewing_feedback(
  p_property uuid,
  p_viewing_at timestamptz,
  p_answer text,
  p_note text,
  p_price_view text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  hh uuid := current_household_id();
  found_booking uuid;
  saved uuid;
begin
  if hh is null then
    raise exception 'NOT_ALLOWED';
  end if;
  if p_answer not in ('not_for_us', 'maybe', 'second_look', 'very_interested', 'likely_to_offer') then
    raise exception 'BAD_ANSWER';
  end if;
  if p_price_view is not null and p_price_view not in ('below', 'about_right', 'above') then
    raise exception 'BAD_PRICE_VIEW';
  end if;
  if not exists (select 1 from properties where id = p_property and household_id = hh) then
    raise exception 'NOT_FOUND';
  end if;
  if p_viewing_at is null or p_viewing_at > now() then
    raise exception 'NOT_YET';
  end if;

  -- The app booking for this viewing, made by anyone in the household.
  select b.id into found_booking
  from viewing_bookings b
  join viewing_slots s on s.id = b.slot_id
  join household_members m on m.user_id = b.buyer_id and m.household_id = hh
  where b.property_id = p_property
    and b.status = 'confirmed'
    and abs(extract(epoch from (s.starts_at - p_viewing_at))) < 3600
  order by abs(extract(epoch from (s.starts_at - p_viewing_at)))
  limit 1;

  insert into viewing_feedback (household_id, property_id, booking_id, viewing_at, answer, note, price_view)
  values (hh, p_property, found_booking, p_viewing_at, p_answer,
          nullif(left(btrim(coalesce(p_note, '')), 140), ''), p_price_view)
  on conflict (household_id, property_id, viewing_at) do update
    set answer = excluded.answer,
        note = excluded.note,
        price_view = coalesce(excluded.price_view, viewing_feedback.price_view),
        booking_id = coalesce(excluded.booking_id, viewing_feedback.booking_id),
        updated_at = now()
  returning id into saved;

  return saved;
end;
$$;

-- The old four-argument version (older app builds) now goes through the new one.
create or replace function save_viewing_feedback(
  p_property uuid,
  p_viewing_at timestamptz,
  p_answer text,
  p_note text
)
returns uuid
language sql
security definer
set search_path = public
as $$
  select save_viewing_feedback(p_property, p_viewing_at, p_answer, p_note, null::text);
$$;

revoke all on function save_viewing_feedback(uuid, timestamptz, text, text, text) from public, anon;
grant execute on function save_viewing_feedback(uuid, timestamptz, text, text, text) to authenticated;
revoke all on function save_viewing_feedback(uuid, timestamptz, text, text) from public, anon;
grant execute on function save_viewing_feedback(uuid, timestamptz, text, text) to authenticated;

-- Agents' feedback list, now with the view on price.
drop function if exists agent_viewing_feedback();
create or replace function agent_viewing_feedback()
returns table (
  booking_id uuid,
  listing_id uuid,
  buyer_id uuid,
  buyer_name text,
  buyer_email text,
  viewing_at timestamptz,
  answer text,
  note text,
  answered_at timestamptz,
  price_view text
)
language sql
stable
security definer
set search_path = public
as $$
  select f.booking_id, s.listing_id, b.buyer_id, b.buyer_name, b.buyer_email,
         s.starts_at, f.answer, f.note, f.updated_at, f.price_view
  from viewing_feedback f
  join viewing_bookings b on b.id = f.booking_id
  join viewing_slots s on s.id = b.slot_id
  where s.agent_id = auth.uid()
  order by f.updated_at desc
  limit 500;
$$;

revoke all on function agent_viewing_feedback() from public, anon;
grant execute on function agent_viewing_feedback() to authenticated;

-- C. Valuation leads ---------------------------------------------------------------------------------

create table if not exists valuation_leads (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households (id) on delete cascade,
  agent_id uuid not null references agents (user_id) on delete cascade,
  -- Copied at consent so the branch keeps the lead if the agent leaves.
  branch_key text not null,
  -- 'yes' shares the lead; 'not_now' is remembered so we don't ask again.
  answer text not null check (answer in ('yes', 'not_now')),
  -- What the buyer saw and when (UK GDPR record of consent).
  consent_text text,
  consented_by uuid references auth.users (id) on delete set null,
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  -- What is shared (shown to the buyer before they say yes).
  contact_name text,
  contact_email text,
  contact_phone text,
  sell_area text,
  timeframe text,
  status text not null default 'new' check (status in ('new', 'contacted', 'booked', 'instructed', 'lost')),
  status_changed_at timestamptz,
  source text not null check (source in ('booking', 'position_screen')),
  -- The branch email (hourly job); null until sent.
  emailed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (household_id, agent_id)
);
create index if not exists valuation_leads_branch on valuation_leads (branch_key, created_at desc);
alter table valuation_leads enable row level security;
drop policy if exists household_read on valuation_leads;
create policy household_read on valuation_leads
  for select to authenticated using (household_id = current_household_id());

-- The household's selling position counts: "Need to sell, not listed yet".
create or replace function household_needs_valuation(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from buyer_positions p where p.household_id = p_household and p.selling_status = 'not_listed'
  );
$$;
revoke all on function household_needs_valuation(uuid) from public, anon, authenticated;

-- Agents to ask: ones this household deals with (my_agents) and hasn't
-- answered yet. Empty unless the switch is on and they need to sell.
create or replace function valuation_candidates()
returns table (agent_id uuid, first_name text, agency text, branch text, booked boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  hh uuid := current_household_id();
begin
  if hh is null or not feature_on('valuation_leads') or not household_needs_valuation(hh) then
    return;
  end if;
  return query
  select m.agent_id,
         split_part(btrim(a.name), ' ', 1),
         coalesce(c.agency, a.agency),
         coalesce(c.branch, a.branch),
         m.viewings > 0
  from my_agents() m
  join agents a on a.user_id = m.agent_id
  left join agent_invite_codes c on c.code = a.signup_code
  where not exists (select 1 from valuation_leads v where v.household_id = hh and v.agent_id = m.agent_id)
  order by m.last_contact desc nulls last;
end;
$$;
revoke all on function valuation_candidates() from public, anon;
grant execute on function valuation_candidates() to authenticated;

-- Yes or Not now, for one agent. The wording is set here, not by the app.
create or replace function answer_valuation(
  p_agent uuid,
  p_answer text,
  p_source text,
  p_sell_area text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  hh uuid := current_household_id();
  ag agents;
  agency_name text;
  me auth.users;
  phone text;
  saved uuid;
begin
  if hh is null then
    raise exception 'NOT_ALLOWED';
  end if;
  if not feature_on('valuation_leads') then
    raise exception 'NOT_AVAILABLE';
  end if;
  if p_answer not in ('yes', 'not_now') or p_source not in ('booking', 'position_screen') then
    raise exception 'BAD_ANSWER';
  end if;
  if not exists (select 1 from my_agents() m where m.agent_id = p_agent) then
    raise exception 'NOT_YOUR_AGENT';
  end if;

  select * into ag from agents where user_id = p_agent;
  select coalesce(c.agency, ag.agency) into agency_name from (select 1) x
    left join agent_invite_codes c on c.code = ag.signup_code;

  if p_answer = 'not_now' then
    insert into valuation_leads (household_id, agent_id, branch_key, answer, source)
    values (hh, p_agent, coalesce(ag.signup_code, 'agent:' || ag.user_id), 'not_now', p_source)
    on conflict (household_id, agent_id) do nothing
    returning id into saved;
    return saved;
  end if;

  select * into me from auth.users where id = auth.uid();
  select b.buyer_phone into phone
  from viewing_bookings b
  join household_members m on m.user_id = b.buyer_id and m.household_id = hh
  where b.buyer_phone is not null
  order by b.created_at desc
  limit 1;

  insert into valuation_leads (
    household_id, agent_id, branch_key, answer, consent_text, consented_by, consented_at,
    contact_name, contact_email, contact_phone, sell_area, timeframe, source
  )
  values (
    hh, p_agent, coalesce(ag.signup_code, 'agent:' || ag.user_id), 'yes',
    format('Would you like a free valuation from %s? If you say yes, we share your name, email, phone and the area of the home you''re selling with %s so they can contact you. You can withdraw this in Settings.', agency_name, agency_name),
    auth.uid(), now(),
    coalesce(nullif(me.raw_user_meta_data ->> 'name', ''), me.email), me.email, phone,
    postcode_district(p_sell_area),
    (select p.move_timeframe from buyer_positions p where p.household_id = hh),
    p_source
  )
  on conflict (household_id, agent_id) do update set
    answer = 'yes',
    consent_text = excluded.consent_text,
    consented_by = excluded.consented_by,
    consented_at = now(),
    withdrawn_at = null,
    contact_name = excluded.contact_name,
    contact_email = excluded.contact_email,
    contact_phone = excluded.contact_phone,
    sell_area = coalesce(excluded.sell_area, valuation_leads.sell_area),
    timeframe = excluded.timeframe,
    source = excluded.source,
    -- A fresh yes (first time, or after Not now / withdrawing) is a new lead.
    status = case when valuation_leads.answer = 'yes' and valuation_leads.withdrawn_at is null
                  then valuation_leads.status else 'new' end,
    emailed_at = case when valuation_leads.answer = 'yes' and valuation_leads.withdrawn_at is null
                      then valuation_leads.emailed_at end
  returning id into saved;
  return saved;
end;
$$;
revoke all on function answer_valuation(uuid, text, text, text) from public, anon;
grant execute on function answer_valuation(uuid, text, text, text) to authenticated;

-- The household's valuation requests (Settings: see and withdraw).
create or replace function my_valuations()
returns table (agent_id uuid, agency text, first_name text, answer text, consented_at timestamptz, withdrawn_at timestamptz, sell_area text)
language sql
stable
security definer
set search_path = public
as $$
  select v.agent_id, coalesce(c.agency, a.agency), split_part(btrim(a.name), ' ', 1),
         v.answer, v.consented_at, v.withdrawn_at, v.sell_area
  from valuation_leads v
  join agents a on a.user_id = v.agent_id
  left join agent_invite_codes c on c.code = a.signup_code
  where v.household_id = current_household_id()
  order by v.consented_at desc;
$$;
revoke all on function my_valuations() from public, anon;
grant execute on function my_valuations() to authenticated;

create or replace function withdraw_valuation(p_agent uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update valuation_leads set withdrawn_at = now()
  where household_id = current_household_id() and agent_id = p_agent and answer = 'yes' and withdrawn_at is null;
$$;
revoke all on function withdraw_valuation(uuid) from public, anon;
grant execute on function withdraw_valuation(uuid) to authenticated;

-- The agent's branch's leads: yes, not withdrawn.
create or replace function agent_valuation_leads()
returns table (
  id uuid, for_agent text, contact_name text, contact_email text, contact_phone text,
  sell_area text, timeframe text, status text, consented_at timestamptz, status_changed_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select v.id, a.name, v.contact_name, v.contact_email, v.contact_phone,
         v.sell_area, v.timeframe, v.status, v.consented_at, v.status_changed_at
  from valuation_leads v
  join agents a on a.user_id = v.agent_id
  where v.answer = 'yes' and v.withdrawn_at is null
    and v.branch_key = (select coalesce(me.signup_code, 'agent:' || me.user_id) from agents me where me.user_id = auth.uid())
  order by v.consented_at desc;
$$;
revoke all on function agent_valuation_leads() from public, anon;
grant execute on function agent_valuation_leads() to authenticated;

create or replace function set_valuation_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_status not in ('new', 'contacted', 'booked', 'instructed', 'lost') then
    raise exception 'BAD_STATUS';
  end if;
  update valuation_leads v set status = p_status, status_changed_at = now()
  where v.id = p_id and v.answer = 'yes' and v.withdrawn_at is null
    and v.branch_key = (select coalesce(me.signup_code, 'agent:' || me.user_id) from agents me where me.user_id = auth.uid());
  if not found then
    raise exception 'NOT_FOUND';
  end if;
end;
$$;
revoke all on function set_valuation_status(uuid, text) from public, anon;
grant execute on function set_valuation_status(uuid, text) to authenticated;

-- /admin: leads by branch, for the sales story.
create or replace function admin_valuation_counts()
returns table (branch_key text, label text, leads integer, open_leads integer, instructed integer, not_now integer)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  return query
  select v.branch_key,
         min(coalesce(nullif(concat_ws(' · ', c.agency, c.branch), ''), concat_ws(' · ', a.agency, a.branch))),
         (count(*) filter (where v.answer = 'yes'))::int,
         (count(*) filter (where v.answer = 'yes' and v.withdrawn_at is null and v.status in ('new', 'contacted', 'booked')))::int,
         (count(*) filter (where v.answer = 'yes' and v.status = 'instructed'))::int,
         (count(*) filter (where v.answer = 'not_now'))::int
  from valuation_leads v
  join agents a on a.user_id = v.agent_id
  left join agent_invite_codes c on c.code = a.signup_code
  group by v.branch_key
  order by 3 desc;
end;
$$;
revoke all on function admin_valuation_counts() from public, anon;
grant execute on function admin_valuation_counts() to authenticated;

-- D. Demand card: keen answers count together ---------------------------------------------------
-- agent_buyer_demand() as in 045, except 'second_look' now also counts
-- "Very interested" and "Likely to offer".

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
      -- Keen: "Want a second look" (before 048), "Very interested" or "Likely to offer".
      'second_look', (select count(*)::int from feedback where answer in ('second_look', 'very_interested', 'likely_to_offer'))
    ) end
  )
  into result
  from n;

  return result;
end;
$$;

revoke all on function agent_buyer_demand(text, integer, text) from public, anon;
grant execute on function agent_buyer_demand(text, integer, text) to authenticated;

-- Check: both switches are off, and the new pieces are there.
select
  (select json_object_agg(key, enabled) from app_features) as switches,
  exists (select 1 from pg_proc where proname = 'answer_valuation') as valuation_leads,
  exists (select 1 from information_schema.columns where table_name = 'viewing_feedback' and column_name = 'price_view') as price_view;

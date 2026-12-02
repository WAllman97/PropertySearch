-- Run once in the Supabase SQL editor (after 045). Safe to run more than once.
--
-- Personal welcome for buyers an agent brought to ViewPal (2 Dec 2026).
-- my_household() gains 'invited_by': the agent who brought this household
-- (households.referred_by_agent, migration 041), so the first-run welcome can
-- say "Fiona at Foxtons invited you". Only what the buyer already knows: the
-- agent's first name, agency and branch, and how they joined ('agent_link':
-- the agent's invite link; 'booking': an account made after booking a viewing
-- with them). Null for everyone else, or if that agent has since left.
-- Otherwise exactly as in 029.

create or replace function my_household()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'id', h.id,
    'name', h.name,
    'is_original', h.is_original,
    'invite_code', h.invite_code,
    'search_status', household_search_status(h),
    'paused_until', case when household_is_searching(h) then null else h.paused_until end,
    'search_status_at', h.search_status_at,
    'members', (
      select coalesce(json_agg(json_build_object(
        'email', u.email,
        'name', u.raw_user_meta_data ->> 'name',
        'is_me', u.id = auth.uid(),
        'joined_at', m.added_at
      ) order by m.added_at), '[]'::json)
      from household_members m
      join auth.users u on u.id = m.user_id
      where m.household_id = h.id
    ),
    'invited_by', (
      select json_build_object(
        'first_name', split_part(btrim(a.name), ' ', 1),
        'agency', coalesce(c.agency, a.agency),
        'branch', coalesce(c.branch, a.branch),
        'source', h.referral_source
      )
      from agents a
      left join agent_invite_codes c on c.code = a.signup_code
      where a.user_id = h.referred_by_agent
    )
  )
  from households h
  where h.id = current_household_id();
$$;

revoke all on function my_household() from public, anon;
grant execute on function my_household() to authenticated;

-- Check: the function now returns invited_by (null when not invited).
select exists (
  select 1 from pg_proc where proname = 'my_household' and prosrc like '%invited_by%'
) as has_invited_by;

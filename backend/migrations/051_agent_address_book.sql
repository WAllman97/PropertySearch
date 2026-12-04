-- Shared agent address book: run in the Supabase SQL editor, after 050.
-- Safe to run again.
--
-- Portals' link previews give only the agent's name ("Foxtons, Battersea"),
-- never an email, so a buyer asking for a viewing had to go and find it.
-- Now the request form fills it in from:
--   1. an agent on ViewPal at that agency and branch, or
--   2. an address that has answered a ViewPal viewing request for that agent
--      (the agent pressed confirm, suggest or decline on the link we emailed
--      it). A free-mail address (gmail, hotmail...) needs answers to two
--      different households first; a company address needs one.
-- Addresses that asked for no more requests (the link at the foot of each
-- request email) are never offered.
--
-- Only the API (service role) writes it, from /api/viewings. Buyers only
-- ever get one address back, for a name they ask about.

-- "Foxtons Estate Agents, Battersea" -> "foxtons battersea"
create or replace function agent_name_key(p_name text)
returns text
language sql
immutable
as $$
  select nullif(trim(regexp_replace(
           regexp_replace(
             regexp_replace(lower(replace(coalesce(p_name, ''), '&', ' and ')), '[^a-z0-9]+', ' ', 'g'),
             '(^| )(estate agents?|lettings? agents?|ltd|limited|llp|plc)( |$)', ' ', 'g'),
           '\s+', ' ', 'g')), '')
$$;

create or replace function is_free_mail(p_email text)
returns boolean
language sql
immutable
as $$
  select split_part(lower(coalesce(p_email, '')), '@', 2) ~
    '^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|btinternet|btopenworld|sky|virginmedia|talktalk|protonmail|proton|gmx|mail|zoho)\.'
$$;

create table if not exists agent_contacts (
  name_key text not null check (char_length(name_key) between 1 and 200),
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  agent_label text check (char_length(agent_label) <= 100),
  -- Different households whose requests this address answered (up to 20).
  households uuid[] not null default '{}',
  first_answered_at timestamptz not null default now(),
  last_answered_at timestamptz not null default now(),
  primary key (name_key, email)
);

alter table agent_contacts enable row level security;
-- No policies: only the API (service role) and the functions below use it.
revoke all on agent_contacts from anon, authenticated;

-- Called by /api/viewings when an agent answers a request we emailed them.
create or replace function record_agent_contact(p_name text, p_email text, p_household uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_key text := agent_name_key(p_name);
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if v_key is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then
    return;
  end if;
  insert into agent_contacts (name_key, email, agent_label, households)
  values (v_key, v_email, left(trim(p_name), 100), case when p_household is null then '{}' else array[p_household] end)
  on conflict (name_key, email) do update
    set households = case
          when p_household is null or p_household = any (agent_contacts.households)
            or cardinality(agent_contacts.households) >= 20
          then agent_contacts.households
          else agent_contacts.households || p_household end,
        agent_label = coalesce(excluded.agent_label, agent_contacts.agent_label),
        last_answered_at = now();
end;
$$;

revoke execute on function record_agent_contact(text, text, uuid) from public, anon, authenticated;
grant execute on function record_agent_contact(text, text, uuid) to service_role;

-- For the request form: the best address for an agent's name, or nothing.
-- source: 'viewpal' (an agent on ViewPal at that branch) or 'answered'.
create or replace function lookup_agent_contact(p_name text)
returns table (email text, phone text, source text, label text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_key text := agent_name_key(p_name);
begin
  if auth.uid() is null or current_household_id() is null or v_key is null then
    return;
  end if;

  return query
    select lower(a.email), a.phone, 'viewpal'::text,
           left(a.name || ' at ' || coalesce(c.agency, a.agency), 100)
    from agents a
    left join agent_invite_codes c on c.code = a.signup_code
    where agent_name_key(coalesce(c.agency, a.agency) || ' ' || coalesce(c.branch, a.branch, '')) = v_key
      and not exists (select 1 from viewing_request_opt_outs o where o.email = lower(a.email))
    order by a.created_at
    limit 1;
  if found then
    return;
  end if;

  return query
    select ac.email, null::text, 'answered'::text, ac.agent_label
    from agent_contacts ac
    where ac.name_key = v_key
      and not exists (select 1 from viewing_request_opt_outs o where o.email = ac.email)
      and (cardinality(ac.households) >= 2
           or (cardinality(ac.households) >= 1 and not is_free_mail(ac.email)))
    order by cardinality(ac.households) desc, ac.last_answered_at desc
    limit 1;
end;
$$;

revoke execute on function lookup_agent_contact(text) from public, anon;
grant execute on function lookup_agent_contact(text) to authenticated;

-- Check
select agent_name_key('Foxtons Estate Agents, Battersea') as key,
       (select count(*) from agent_contacts) as agent_contacts;

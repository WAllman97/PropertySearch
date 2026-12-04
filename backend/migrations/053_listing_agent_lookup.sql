-- The agent running each home: run in the Supabase SQL editor, after 052.
-- Safe to run again.
--
-- At the big chains each home is run by one negotiator, and the branch has
-- no shared inbox. So the viewing request form now looks up the home before
-- the branch:
--   1. the agent who listed this exact home on ViewPal (same portal listing
--      id), even if they have no free viewing times;
--   2. an address that answered a buyer's request for this exact listing
--      (company address after one household, free-mail after two, as 051);
--   3. the branch, as before (lookup_agent_contact: ViewPal agents at the
--      branch, answered addresses, then the agent directory).
-- /admin -> Agent directory also lists the negotiators who answered requests
-- for each branch's homes.

create table if not exists listing_agent_contacts (
  listing_key text not null check (char_length(listing_key) between 3 and 60),
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  -- The branch name the home showed ("Hamptons, Clapham"), for the directory.
  name_key text check (char_length(name_key) <= 200),
  agent_label text check (char_length(agent_label) <= 100),
  households uuid[] not null default '{}',
  first_answered_at timestamptz not null default now(),
  last_answered_at timestamptz not null default now(),
  primary key (listing_key, email)
);

create index if not exists listing_agent_contacts_name on listing_agent_contacts (name_key);

alter table listing_agent_contacts enable row level security;
-- No policies: only the API (service role) and the functions below use it.
revoke all on listing_agent_contacts from anon, authenticated;

-- Called by /api/viewings when an agent answers a request we emailed them.
create or replace function record_listing_contact(p_listing_url text, p_email text, p_household uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_listing text := listing_key(p_listing_url);
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if v_listing is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(v_email) > 254 then
    return;
  end if;
  insert into listing_agent_contacts (listing_key, email, name_key, agent_label, households)
  values (v_listing, v_email, agent_name_key(p_name), left(nullif(trim(p_name), ''), 100),
          case when p_household is null then '{}' else array[p_household] end)
  on conflict (listing_key, email) do update
    set households = case
          when p_household is null or p_household = any (listing_agent_contacts.households)
            or cardinality(listing_agent_contacts.households) >= 20
          then listing_agent_contacts.households
          else listing_agent_contacts.households || p_household end,
        name_key = coalesce(excluded.name_key, listing_agent_contacts.name_key),
        agent_label = coalesce(excluded.agent_label, listing_agent_contacts.agent_label),
        last_answered_at = now();
end;
$$;

revoke execute on function record_listing_contact(text, text, uuid, text) from public, anon, authenticated;
grant execute on function record_listing_contact(text, text, uuid, text) to service_role;

-- For the request form: the best address for one of the household's homes.
-- source: 'listing_agent', 'listing_answered', or what lookup_agent_contact
-- gives for the home's agent name ('viewpal', 'answered', 'directory').
create or replace function lookup_agent_contact_for_home(p_property uuid)
returns table (email text, phone text, source text, label text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_listing text;
  v_name text;
begin
  if auth.uid() is null or current_household_id() is null then
    return;
  end if;
  select listing_key(p.listing_url), n.estate_agent
    into v_listing, v_name
  from properties p
  left join property_notes n on n.property_id = p.id
  where p.id = p_property and p.household_id = current_household_id();
  if not found then
    return;
  end if;

  if v_listing is not null then
    -- 1. The agent who listed it on ViewPal (an active listing first).
    return query
      select lower(a.email), a.phone, 'listing_agent'::text,
             left(a.name || ' at ' || coalesce(c.agency, a.agency), 100)
      from agent_listings l
      join agents a on a.user_id = l.agent_id
      left join agent_invite_codes c on c.code = a.signup_code
      where l.listing_key = v_listing
        and not exists (select 1 from viewing_request_opt_outs o where o.email = lower(a.email))
      order by l.is_active desc, l.created_at desc
      limit 1;
    if found then
      return;
    end if;

    -- 2. Whoever answered a request for this listing.
    return query
      select lc.email,
             (select d.phone from agent_directory d where d.name_key = lc.name_key),
             'listing_answered'::text, lc.agent_label
      from listing_agent_contacts lc
      where lc.listing_key = v_listing
        and not exists (select 1 from viewing_request_opt_outs o where o.email = lc.email)
        and (cardinality(lc.households) >= 2
             or (cardinality(lc.households) >= 1 and not is_free_mail(lc.email)))
      order by lc.last_answered_at desc
      limit 1;
    if found then
      return;
    end if;
  end if;

  -- 3. The branch.
  if v_name is not null then
    return query select * from lookup_agent_contact(v_name);
  end if;
end;
$$;

revoke execute on function lookup_agent_contact_for_home(uuid) from public, anon;
grant execute on function lookup_agent_contact_for_home(uuid) to authenticated;

-- /admin -> Agent directory: add the negotiators who answered requests for
-- each branch's homes. The return type changes, so drop it first.
drop function if exists admin_agent_directory();
create function admin_agent_directory()
returns table (
  id uuid, agency text, branch text, address text, postcode text, district text,
  phone text, email text, website text, source_url text, company_type text, services text,
  research_notes text, checked_on date, status text, outreach_notes text, last_contacted_at timestamptz,
  on_viewpal boolean, buyer_requests integer, answered_email text, negotiator_emails text[]
)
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
    select d.id, d.agency, d.branch, d.address, d.postcode, d.district,
           d.phone, d.email, d.website, d.source_url, d.company_type, d.services,
           d.research_notes, d.checked_on, d.status, d.outreach_notes, d.last_contacted_at,
           exists (
             select 1 from agents a left join agent_invite_codes c on c.code = a.signup_code
             where agent_name_key(coalesce(c.agency, a.agency) || ' ' || coalesce(c.branch, a.branch, '')) = d.name_key
                or (d.email is not null and lower(a.email) = d.email)
           ),
           (select count(*)::integer from viewing_requests r
             where (d.email is not null and lower(r.agent_email) = d.email)
                or agent_name_key(r.agent_name) = d.name_key),
           (select ac.email from agent_contacts ac where ac.name_key = d.name_key
             order by cardinality(ac.households) desc, ac.last_answered_at desc limit 1),
           coalesce((select array_agg(x.email order by x.last desc)
                     from (select lc.email, max(lc.last_answered_at) as last
                           from listing_agent_contacts lc
                           where lc.name_key = d.name_key and lc.email is distinct from d.email
                           group by lc.email) x), '{}')
    from agent_directory d
    order by d.district nulls last, d.agency, d.branch;
end;
$$;

revoke execute on function admin_agent_directory() from public, anon;
grant execute on function admin_agent_directory() to authenticated;

-- Check
select (select count(*) from listing_agent_contacts) as listing_contacts;

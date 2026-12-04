-- Agent directory: run in the Supabase SQL editor, after 051. Safe to run
-- again.
--
-- Estate agent branches in the areas we sell to (SW4, SW8, SW11, SW12, SW17,
-- SW18 first), with their published branch phone and general email, from
-- the agencies' own websites (never the portals). Two uses:
--   1. A third place the viewing request form finds an agent's email (after
--      ViewPal agents and addresses that have answered requests, 051).
--   2. /admin -> Agent directory: the contact list for selling ViewPal, with
--      a status per branch and notes.
-- Only general branch addresses (clapham@..., sales@...), never named
-- people's. Admins only; buyers just get one address back from
-- lookup_agent_contact.
--
-- The rows themselves come from 052b_agent_directory_data.sql.

create table if not exists agent_directory (
  id uuid primary key default gen_random_uuid(),
  agency text not null check (char_length(agency) between 1 and 100),
  branch text check (char_length(branch) <= 100),
  name_key text generated always as (agent_name_key(agency || ' ' || coalesce(branch, ''))) stored,
  address text check (char_length(address) <= 200),
  postcode text check (char_length(postcode) <= 10),
  district text generated always as (postcode_district(postcode)) stored,
  phone text check (char_length(phone) <= 40),
  email text check (email = lower(email) and char_length(email) <= 254),
  website text check (char_length(website) <= 500),
  source_url text check (char_length(source_url) <= 500),
  -- PECR: emailing a company (ltd/llp/plc) needs an opt-out in each email;
  -- sole traders and partnerships need consent first.
  company_type text check (company_type in ('ltd', 'llp', 'plc', 'sole_or_partnership', 'unknown')),
  services text check (services in ('sales', 'lettings', 'both')),
  research_notes text check (char_length(research_notes) <= 500),
  checked_on date,
  -- Selling ViewPal to them.
  status text not null default 'not_contacted'
    check (status in ('not_contacted', 'contacted', 'replied', 'demo_booked', 'trial', 'customer', 'not_interested', 'do_not_contact')),
  outreach_notes text check (char_length(outreach_notes) <= 2000),
  last_contacted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists agent_directory_name on agent_directory (name_key);
create index if not exists agent_directory_district on agent_directory (district);

alter table agent_directory enable row level security;
-- No policies: admins use the functions below.
revoke all on agent_directory from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin

-- Every branch, with whether it's on ViewPal and how often buyers asked it
-- for a viewing (useful when selling).
create or replace function admin_agent_directory()
returns table (
  id uuid, agency text, branch text, address text, postcode text, district text,
  phone text, email text, website text, source_url text, company_type text, services text,
  research_notes text, checked_on date, status text, outreach_notes text, last_contacted_at timestamptz,
  on_viewpal boolean, buyer_requests integer, answered_email text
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
             order by cardinality(ac.households) desc, ac.last_answered_at desc limit 1)
    from agent_directory d
    order by d.district nulls last, d.agency, d.branch;
end;
$$;

-- Add or change a branch. p: {id?, agency, branch, address, postcode, phone,
-- email, website, source_url, company_type, services, research_notes,
-- status, outreach_notes, contacted (true: stamps last_contacted_at)}.
-- Fields left out keep their value.
create or replace function admin_save_directory_entry(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_email text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  if v_email is not null and v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'That email doesn''t look right' using errcode = '22023';
  end if;

  if v_id is null then
    if coalesce(trim(p ->> 'agency'), '') = '' then
      raise exception 'Agency is needed' using errcode = '22023';
    end if;
    insert into agent_directory (agency, branch, address, postcode, phone, email, website, source_url,
                                 company_type, services, research_notes, status, outreach_notes, checked_on)
    values (trim(p ->> 'agency'), nullif(trim(p ->> 'branch'), ''), nullif(trim(p ->> 'address'), ''),
            nullif(upper(trim(p ->> 'postcode')), ''), nullif(trim(p ->> 'phone'), ''), v_email,
            nullif(trim(p ->> 'website'), ''), nullif(trim(p ->> 'source_url'), ''),
            coalesce(nullif(p ->> 'company_type', ''), 'unknown'), nullif(p ->> 'services', ''),
            nullif(trim(p ->> 'research_notes'), ''), coalesce(nullif(p ->> 'status', ''), 'not_contacted'),
            nullif(trim(p ->> 'outreach_notes'), ''), current_date)
    returning id into v_id;
    return v_id;
  end if;
  -- (A duplicate name raises below as "already in the directory".)

  update agent_directory d set
    agency = case when p ? 'agency' and trim(p ->> 'agency') <> '' then trim(p ->> 'agency') else d.agency end,
    branch = case when p ? 'branch' then nullif(trim(p ->> 'branch'), '') else d.branch end,
    address = case when p ? 'address' then nullif(trim(p ->> 'address'), '') else d.address end,
    postcode = case when p ? 'postcode' then nullif(upper(trim(p ->> 'postcode')), '') else d.postcode end,
    phone = case when p ? 'phone' then nullif(trim(p ->> 'phone'), '') else d.phone end,
    email = case when p ? 'email' then v_email else d.email end,
    website = case when p ? 'website' then nullif(trim(p ->> 'website'), '') else d.website end,
    company_type = case when p ? 'company_type' then coalesce(nullif(p ->> 'company_type', ''), 'unknown') else d.company_type end,
    services = case when p ? 'services' then nullif(p ->> 'services', '') else d.services end,
    status = case when p ? 'status' then p ->> 'status' else d.status end,
    outreach_notes = case when p ? 'outreach_notes' then nullif(trim(p ->> 'outreach_notes'), '') else d.outreach_notes end,
    last_contacted_at = case when (p ->> 'contacted')::boolean is true then now() else d.last_contacted_at end,
    updated_at = now()
  where d.id = v_id;
  if not found then
    raise exception 'Branch not found' using errcode = '22023';
  end if;
  return v_id;
exception
  when unique_violation then
    raise exception 'That branch is already in the directory' using errcode = '23505';
end;
$$;

create or replace function admin_delete_directory_entry(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_app_admin() then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  delete from agent_directory where id = p_id;
end;
$$;

revoke execute on function admin_agent_directory() from public, anon;
revoke execute on function admin_save_directory_entry(jsonb) from public, anon;
revoke execute on function admin_delete_directory_entry(uuid) from public, anon;
grant execute on function admin_agent_directory() to authenticated;
grant execute on function admin_save_directory_entry(jsonb) to authenticated;
grant execute on function admin_delete_directory_entry(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The request form: the directory becomes the third source, after ViewPal
-- agents and addresses that have answered requests (051).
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
    select ac.email, (select d.phone from agent_directory d where d.name_key = v_key), 'answered'::text, ac.agent_label
    from agent_contacts ac
    where ac.name_key = v_key
      and not exists (select 1 from viewing_request_opt_outs o where o.email = ac.email)
      and (cardinality(ac.households) >= 2
           or (cardinality(ac.households) >= 1 and not is_free_mail(ac.email)))
    order by cardinality(ac.households) desc, ac.last_answered_at desc
    limit 1;
  if found then
    return;
  end if;

  -- The directory: its email if it has one (and it hasn't opted out),
  -- otherwise just the phone.
  return query
    select x.email, x.phone, 'directory'::text, x.label
    from (
      select case when exists (select 1 from viewing_request_opt_outs o where o.email = d.email) then null else d.email end as email,
             d.phone, left(d.agency || coalesce(', ' || d.branch, ''), 100) as label
      from agent_directory d
      where d.name_key = v_key
    ) x
    where x.email is not null or x.phone is not null
    limit 1;
end;
$$;

revoke execute on function lookup_agent_contact(text) from public, anon;
grant execute on function lookup_agent_contact(text) to authenticated;

-- Check
select (select count(*) from agent_directory) as branches,
       (select count(*) from agent_directory where email is not null) as with_email;

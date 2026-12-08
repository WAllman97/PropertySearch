-- 058: match portal agent names to the directory as tightly as possible
-- (8 Dec 2026). Complete on its own: replaces 057's functions, so 057 needn't be run.
--
-- We checked the exact Rightmove name of every directory branch that has an
-- email (71). 057's looser name match missed three kinds:
--   1. A generic place instead of the branch: "Douglas and Gordon, London"
--      (one Rightmove account for every D&G branch), "John Thorogood,
--      London", "Tate Residential Ltd, London", "Loney Miller Limited, London".
--   2. A shorter or different branch name: "Credential, Tooting" (Tooting
--      Bec), "Rampton Baseley, Wandsworth" (Wandsworth Common), "Chelwood
--      Partners, Wandsworth" (Northcote Road).
--   3. Extra words: "Andrews Letting and Management", "Wilfords London",
--      "Next Step Estates (South West) Ltd".
--
-- Directory lookup order now (each step only within the same agency after
-- step 2), taking the first that gives an email:
--   1. the exact name (as before)
--   2. the looser name (057, now also ignoring "London" and "Management")
--   3. the same agency, one branch name starting with the other
--      ("Tooting" / "Tooting Bec")
--   4. the same agency, a branch in the postcode district of the
--      household's home(s) with this agent name
--   5. the same agency, if it has only one branch with an email
-- A sales address is preferred over lettings (ViewPal is for buying). If no
-- step gives an email, the exact branch's phone as before.
--
-- Simulated on all 70 Rightmove names found: every one reaches its branch's
-- email; agencies with no email in the directory, and unknown agents, get
-- nothing. No app update needed.

create or replace function agent_match_key(p_name text)
returns text
language sql
immutable
as $$
  select nullif(trim(regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 lower(replace(regexp_replace(coalesce(p_name, ''), '\([^)]*\)', ' ', 'g'), '&', ' and ')),
                 '[^a-z0-9]+', ' ', 'g'),
               '\mkfh\M', 'kinleigh folkard hayward', 'g'),
             '\m(estate|agents?|sales?|lettings?|lets|management|residential|and|the|co|ltd|limited|llp|plc|branch|office|london)\M', ' ', 'g'),
           '\s+', ' ', 'g')), '')
$$;

-- The agency part of a portal name: before the first comma or " - "
-- ("Kinleigh Folkard & Hayward - Sales, Battersea" -> Kinleigh Folkard & Hayward).
create or replace function agent_agency_key(p_name text)
returns text
language sql
immutable
as $$
  select agent_match_key((regexp_split_to_array(coalesce(p_name, ''), ',| - '))[1])
$$;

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
  v_loose text := agent_match_key(p_name);
  v_agency text := agent_agency_key(p_name);
  v_districts text[];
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

  -- Where the household's homes from this agent are.
  select array_agg(distinct postcode_district(p.postcode))
    into v_districts
  from properties p
  join property_notes n on n.property_id = p.id
  where p.household_id = current_household_id()
    and agent_name_key(n.estate_agent) = v_key
    and postcode_district(p.postcode) is not null;

  -- The directory (steps above).
  return query
    with d as (
      select d.*,
             agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) as loose,
             agent_match_key(d.agency) as agency_key,
             case when exists (select 1 from viewing_request_opt_outs o where o.email = d.email) then null else d.email end as usable_email
      from agent_directory d
    ),
    ranked as (
      select d.*,
             case
               when d.name_key = v_key then 1
               when v_loose is not null and d.loose = v_loose then 2
               when v_agency is not null and d.agency_key = v_agency and v_loose <> v_agency
                    and (d.loose like v_loose || ' %' or v_loose like d.loose || ' %') then 3
               when v_agency is not null and d.agency_key = v_agency and d.district = any(v_districts) then 4
               when v_agency is not null and d.agency_key = v_agency
                    and (select count(*) from d d2 where d2.agency_key = v_agency and d2.usable_email is not null) = 1 then 5
             end as step,
             (coalesce(d.email, '') ~* 'letting' or coalesce(d.branch, '') ~* 'letting' or d.services = 'lettings') as lettings
      from d
    )
    select r.usable_email, r.phone, 'directory'::text, left(r.agency || coalesce(', ' || r.branch, ''), 100)
    from ranked r
    where r.step is not null
      and (r.usable_email is not null or (r.step = 1 and r.phone is not null))
    order by (r.usable_email is not null) desc, r.step, r.lettings, r.agency, r.branch
    limit 1;
end;
$$;

revoke execute on function lookup_agent_contact(text) from public, anon;
grant execute on function lookup_agent_contact(text) to authenticated;

-- Check 1: every Rightmove-style name should show its branch's email. (The
-- area step needs a household's home, so the "London" names are shown with
-- the district used in the simulation.)
with t(portal_name, district) as (values
  ('Kinleigh Folkard & Hayward - Sales, Battersea', 'SW11'),
  ('Kinleigh Folkard & Hayward - Sales, Battersea Park', 'SW11'),
  ('Kinleigh Folkard & Hayward - Sales, Balham', 'SW12'),
  ('Kinleigh Folkard & Hayward - Sales, Earlsfield', 'SW18'),
  ('Kinleigh Folkard & Hayward - Sales, Clapham Common', 'SW4'),
  ('Douglas and Gordon, London', 'SW11'),
  ('Douglas and Gordon, London', 'SW4'),
  ('John Thorogood, London', 'SW11'),
  ('Credential, Tooting', 'SW17'),
  ('Rampton Baseley, Wandsworth', 'SW17'),
  ('Chelwood Partners, Wandsworth', 'SW11'),
  ('Andrews Letting and Management, Balham', 'SW12'),
  ('Wilfords London, Wandsworth', 'SW11'),
  ('Tate Residential Ltd, London', 'SW8'),
  ('Noble Estates, London', 'SW4')
)
select t.portal_name, t.district,
       (select d.email from agent_directory d
         where d.email is not null and (
               agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) = agent_match_key(t.portal_name)
            or (agent_match_key(d.agency) = agent_agency_key(t.portal_name)
                and (agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) like agent_match_key(t.portal_name) || ' %'
                     or agent_match_key(t.portal_name) like agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) || ' %'
                     or d.district = t.district
                     or (select count(*) from agent_directory d2
                          where agent_match_key(d2.agency) = agent_agency_key(t.portal_name) and d2.email is not null) = 1)))
         order by (agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) = agent_match_key(t.portal_name)) desc,
                  (d.email ~* 'letting'), d.email
         limit 1) as directory_email
from t;

-- Check 2: the agent names buyers have actually saved, busiest first, and
-- the email the directory gives them (steps 1, 2 and 4; a few more find one
-- through steps 3 and 5). Names with no email are worth researching next.
-- The SQL editor shows only the last result: select Check 1 alone and run
-- it to see that one.
with saved as (
  select n.estate_agent as name, min(postcode_district(p.postcode)) as district, count(*) as homes
  from property_notes n
  join properties p on p.id = n.property_id
  where n.estate_agent is not null
  group by n.estate_agent
)
select s.name as saved_agent_name, s.district, s.homes,
       (select d.email from agent_directory d
         where d.email is not null
           and (d.name_key = agent_name_key(s.name)
                or agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) = agent_match_key(s.name)
                or (agent_match_key(d.agency) = agent_agency_key(s.name) and d.district = s.district))
         order by (d.email ~* 'letting'), d.email
         limit 1) as directory_email
from saved s
order by s.homes desc
limit 200;

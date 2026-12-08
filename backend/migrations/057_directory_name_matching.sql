-- 057: looser name matching for the agent directory (8 Dec 2026).
--
-- Why: the request form looks a home's agent up in the directory by its
-- portal name, and the match was exact. Rightmove names branches like
-- "Kinleigh Folkard & Hayward - Sales, Battersea" while the directory has
-- "Kinleigh Folkard & Hayward (KFH)" + "Battersea", so KFH's emails (and
-- any branch named with "Sales"/"Lettings" or a bracketed note) never
-- filled in.
--
-- agent_match_key() ignores bracketed notes, "sales"/"lettings", "and",
-- "the", "& Co" and company endings, and reads "KFH" as Kinleigh Folkard &
-- Hayward. lookup_agent_contact() tries the exact name first (as before),
-- then this looser key against the directory, preferring a sales address
-- when a branch has sales and lettings rows. Nothing else changes; no app
-- update needed.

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
             '\m(estate|agents?|sales?|lettings?|lets|residential|and|the|co|ltd|limited|llp|plc|branch|office)\M', ' ', 'g'),
           '\s+', ' ', 'g')), '')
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

  -- The directory: the exact name first, then the looser match. Its email
  -- if it has one (and it hasn't opted out), otherwise just the phone.
  return query
    select x.email, x.phone, 'directory'::text, x.label
    from (
      select case when exists (select 1 from viewing_request_opt_outs o where o.email = d.email) then null else d.email end as email,
             d.phone, left(d.agency || coalesce(', ' || d.branch, ''), 100) as label,
             (d.name_key = v_key) as exact,
             (coalesce(d.email, '') ~* 'letting' or coalesce(d.branch, '') ~* 'letting' or d.services = 'lettings') as lettings
      from agent_directory d
      where d.name_key = v_key
         or (v_loose is not null and agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) = v_loose)
    ) x
    where x.email is not null or x.phone is not null
    order by x.exact desc, (x.email is not null) desc, x.lettings, x.label
    limit 1;
end;
$$;

revoke execute on function lookup_agent_contact(text) from public, anon;
grant execute on function lookup_agent_contact(text) to authenticated;

-- Check: how portal-style names now match (each should show an email)
select n as portal_name, agent_match_key(n) as match_key,
       (select d.email from agent_directory d
         where agent_match_key(d.agency || ' ' || coalesce(d.branch, '')) = agent_match_key(n)
         order by (coalesce(d.email, '') ~* 'letting'), d.email nulls last limit 1) as directory_email
from unnest(array[
  'Kinleigh Folkard & Hayward - Sales, Battersea',
  'KFH - Sales, Balham',
  'Kinleigh Folkard & Hayward, Earlsfield',
  'Kinleigh Folkard & Hayward - Sales, Clapham Common',
  'Foxtons, Battersea',
  'Douglas & Gordon - Battersea'
]) as n;

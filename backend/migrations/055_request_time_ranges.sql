-- Viewing requests with time ranges: run in the Supabase SQL editor, after
-- 054. Safe to run again.
--
-- 1. A buyer can offer "Thu 11:00-15:00" instead of one exact time. Each
--    option keeps its start in options[] and its end in option_ends[] (same
--    position). An end of null, or no option_ends at all, means that option
--    is one exact time, as before. The agent picks the exact time within a
--    range on their reply page.
-- 2. "Send again" for a request the buyer sent themselves (no agent email):
--    the buyer can't read request tokens (032), so this hands back the link
--    for their own household's request only, and only when we didn't email
--    the agent (the buyer was given that link when they made it anyway).

alter table viewing_requests add column if not exists option_ends timestamptz[];

alter table viewing_requests drop constraint if exists viewing_requests_option_ends_check;
alter table viewing_requests add constraint viewing_requests_option_ends_check
  check (option_ends is null or cardinality(option_ends) = cardinality(options));

-- 032 grants buyers named columns only: add the new one.
grant select (option_ends) on viewing_requests to authenticated;

create or replace function my_request_link(p_request uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select r.token
    from viewing_requests r
   where r.id = p_request
     and r.household_id = current_household_id()
     and r.agent_email is null
     and r.status in ('pending', 'proposed');
$$;

revoke all on function my_request_link(uuid) from public, anon;
grant execute on function my_request_link(uuid) to authenticated;

-- Check
select has_column_privilege('authenticated', 'public.viewing_requests', 'option_ends', 'select') as buyers_read_option_ends,
       has_column_privilege('authenticated', 'public.viewing_requests', 'token', 'select') as buyers_read_token_should_be_false;

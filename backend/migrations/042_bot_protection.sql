-- Run once in the Supabase SQL editor (after 041). Safe to run more than once.
--
-- Bot protection (scaling review items 14 and 15, 30 Nov 2026):
--
-- anon_usage: rate limits for requests with no login (guest bookings,
-- sign-ups), keyed by a one-way hash of the sender's network address, never
-- the address itself. Written only by the API (_lib/bot-check.js) with the
-- service role. cleanup_old_rows() (039) now also clears it after 2 days.

create table if not exists anon_usage (
  id bigint generated always as identity primary key,
  key_hash text not null check (char_length(key_hash) <= 80),
  action text not null check (char_length(action) <= 40),
  created_at timestamptz not null default now()
);
create index if not exists anon_usage_lookup on anon_usage (key_hash, action, created_at desc);
create index if not exists anon_usage_created on anon_usage (created_at);

-- Server only (no policies).
alter table anon_usage enable row level security;

-- Clean-up, now including anon_usage (otherwise as in 039) -----------------------------

create or replace function cleanup_old_rows(p_batch integer default 5000)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slots integer := 0;
  v_usage integer := 0;
  n integer;
begin
  loop
    delete from viewing_slots s
    where s.id in (
      select o.id
      from viewing_slots o
      where o.ends_at < now() - interval '1 day'
        and not exists (select 1 from viewing_bookings b where b.slot_id = o.id)
      limit p_batch
    );
    get diagnostics n = row_count;
    v_slots := v_slots + n;
    exit when n < p_batch or v_slots >= p_batch * 20;
  end loop;

  -- Rate limits look back at most a day (_lib/household.js underRateLimit,
  -- _lib/bot-check.js for anon_usage).
  delete from api_usage where created_at < now() - interval '2 days';
  get diagnostics v_usage = row_count;
  delete from anon_usage where created_at < now() - interval '2 days';

  return jsonb_build_object('slots', v_slots, 'api_usage', v_usage);
end;
$$;

revoke all on function cleanup_old_rows(integer) from public, anon, authenticated;
grant execute on function cleanup_old_rows(integer) to service_role;

-- Check: the table exists and the clean-up runs.
select (select count(*) from anon_usage) as anon_usage_rows, cleanup_old_rows(100) as cleaned;

-- 056: app_failures, for the daily summary email (7 Dec 2026).
--
-- When a sign-up, booking, viewing-request email or push fails for someone,
-- the API notes what failed and the error text here (frontend/api/_lib/
-- failures.js). backend/jobs/daily_health_summary.py emails us a summary each
-- morning if anything did, and deletes rows older than 30 days.
--
-- No names, emails, network addresses or anything about what people do: only
-- the kind of failure and the error message. Written and read only with the
-- service role (no policies). Until this is run, the API skips the notes.

create table if not exists app_failures (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('signup', 'signup_email', 'booking', 'request_email', 'push')),
  detail text check (char_length(detail) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists app_failures_created on app_failures (created_at desc);

-- Server only (no policies).
alter table app_failures enable row level security;

-- On time each morning (as 047 does for the other jobs; GitHub's own timer
-- is the backup). Skipped if 047 hasn't been run.
do $$
begin
  if exists (select 1 from pg_proc where proname = 'dispatch_workflow')
     and exists (select 1 from pg_namespace where nspname = 'cron') then
    if exists (select 1 from cron.job where jobname = 'viewpal-daily-failure-summary') then
      perform cron.unschedule('viewpal-daily-failure-summary');
    end if;
    perform cron.schedule('viewpal-daily-failure-summary', '0 7 * * *',
      'select public.dispatch_workflow(''daily-health-summary.yml'')');
  end if;
end;
$$;

-- Check
select count(*) as failures_noted from app_failures;

-- Run once in the Supabase SQL editor (after 046). Safe to run more than once.
--
-- Jobs on time (2 Dec 2026). GitHub's own timer started our scheduled
-- workflows 8-21 hours late (viewing reminders ran once in 20 hours). GitHub
-- starts a workflow straight away when asked to, so Supabase's scheduler
-- (pg_cron, to the minute) now asks it, on each job's timetable. The
-- workflows don't change; their own GitHub timers stay on as a backup (every
-- job is safe to run twice).
--
-- Before running this:
--   1. Database -> Extensions: switch on pg_cron and pg_net.
--   2. A GitHub fine-grained token: repository WAllman97/PropertySearch only,
--      permission "Actions: Read and write". Put it in Supabase's Vault (it
--      never touches a file):
--        select vault.create_secret('<paste token>', 'github_dispatch_token');
--      To replace it later (it expires):
--        select vault.update_secret(
--          (select id from vault.secrets where name = 'github_dispatch_token'), '<new token>');
--
-- 1. scheduler_log: each request to GitHub and its answer (204 = started).
-- 2. dispatch_workflow(): ask GitHub to run one workflow now.
-- 3. The timetable (UTC, as the workflows' own).
-- 4. admin_scheduler_status(): the last request per job, for /admin.

-- 1. Log ------------------------------------------------------------------------------------------

create table if not exists scheduler_log (
  id bigint generated always as identity primary key,
  workflow text not null,
  request_id bigint,
  called_at timestamptz not null default now(),
  status_code integer,
  error text
);
create index if not exists scheduler_log_workflow on scheduler_log (workflow, called_at desc);
alter table scheduler_log enable row level security;
-- No policies: written by dispatch_workflow(), read through admin_scheduler_status().

-- 2. Ask GitHub to run a workflow ----------------------------------------------------------------

create or replace function dispatch_workflow(p_workflow text, p_inputs jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  request bigint;
begin
  -- Fill in GitHub's answers to earlier requests (pg_net keeps them ~6 hours).
  update scheduler_log l
  set status_code = r.status_code,
      error = coalesce(r.error_msg, case when r.status_code >= 300 then left(r.content::text, 300) end)
  from net._http_response r
  where r.id = l.request_id and l.status_code is null and l.error is null;
  delete from scheduler_log where called_at < now() - interval '30 days';

  select decrypted_secret into token from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
  if token is null then
    insert into scheduler_log (workflow, error) values (p_workflow, 'No github_dispatch_token in Vault');
    return null;
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/WAllman97/PropertySearch/actions/workflows/' || p_workflow || '/dispatches',
    body := jsonb_build_object('ref', 'main', 'inputs', coalesce(p_inputs, '{}'::jsonb)),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'viewpal-scheduler',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 10000
  ) into request;

  insert into scheduler_log (workflow, request_id) values (p_workflow, request);
  return request;
end;
$$;

revoke all on function dispatch_workflow(text, jsonb) from public, anon, authenticated;

-- 3. Timetable -------------------------------------------------------------------------------------
-- Same times as each workflow's own GitHub timer (UTC). Re-running this file
-- replaces them.

do $$
declare
  job record;
begin
  for job in
    select * from (values
      ('viewpal-viewing-reminders', '0 * * * *', 'viewing-reminders.yml'),
      ('viewpal-nightly-backup', '30 2 * * *', 'nightly-backup.yml'),
      ('viewpal-sold-price-comps', '0 6 * * *', 'sold-price-comps.yml'),
      ('viewpal-billing-sync', '30 6 * * *', 'billing-sync.yml'),
      ('viewpal-monthly-report', '0 8 1-3 * *', 'monthly-value-report.yml'),
      ('viewpal-agent-trial-emails', '0 9 * * *', 'agent-trial-emails.yml')
    ) as t(name, schedule, workflow)
  loop
    if exists (select 1 from cron.job where jobname = job.name) then
      perform cron.unschedule(job.name);
    end if;
    perform cron.schedule(job.name, job.schedule, format('select public.dispatch_workflow(%L)', job.workflow));
  end loop;
end;
$$;

-- 4. For /admin -------------------------------------------------------------------------------------

create or replace function admin_scheduler_status()
returns table (
  workflow text,
  schedule text,
  active boolean,
  last_called timestamptz,
  status_code integer,
  error text,
  calls_24h integer,
  failures_24h integer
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
  select j.workflow,
         c.schedule::text,
         coalesce(c.active, false),
         lc.called_at,
         coalesce(lc.status_code, r.status_code),
         coalesce(lc.error, r.error_msg),
         (select count(*)::int from scheduler_log l where l.workflow = j.workflow and l.called_at > now() - interval '24 hours'),
         (select count(*)::int from scheduler_log l
            left join net._http_response lr on lr.id = l.request_id
            where l.workflow = j.workflow and l.called_at > now() - interval '24 hours'
              and (l.error is not null or coalesce(l.status_code, lr.status_code) >= 300))
  from (values
    ('viewing-reminders.yml', 'viewpal-viewing-reminders'),
    ('nightly-backup.yml', 'viewpal-nightly-backup'),
    ('sold-price-comps.yml', 'viewpal-sold-price-comps'),
    ('billing-sync.yml', 'viewpal-billing-sync'),
    ('monthly-value-report.yml', 'viewpal-monthly-report'),
    ('agent-trial-emails.yml', 'viewpal-agent-trial-emails')
  ) as j(workflow, jobname)
  left join cron.job c on c.jobname = j.jobname
  left join lateral (
    select * from scheduler_log l where l.workflow = j.workflow order by l.called_at desc limit 1
  ) lc on true
  left join net._http_response r on r.id = lc.request_id;
end;
$$;

revoke all on function admin_scheduler_status() from public, anon;
grant execute on function admin_scheduler_status() to authenticated;

-- Check: six jobs on the timetable, and whether the token is in Vault.
select
  (select count(*) from cron.job where jobname like 'viewpal-%') as jobs_scheduled,
  exists (select 1 from vault.secrets where name = 'github_dispatch_token') as token_in_vault;

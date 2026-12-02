-- Run once in the Supabase SQL editor (after 051). Safe to run more than once.
--
-- "Questions for the agent" at a viewing: the answers the buyer notes for
-- each home (chain, why they're selling, time on the market, offers so far,
-- council tax band, EPC, tenure, and for flats the lease and the service
-- charge and ground rent), stored with the home's notes as
--   {"chain": "No onward chain", "council_tax": "D"}
-- Keys are AGENT_QUESTIONS in frontend/src/components/AgentQuestions.jsx.
-- Private to the household like the rest of property_notes (its existing
-- row-level security applies); agents never see them.
--
-- Before this runs the app works as before and the questions don't show.

alter table property_notes
  add column if not exists agent_answers jsonb;

-- An object of known keys, each a short piece of text (up to 200 characters).
-- (A function, because a check constraint can't contain a subquery.)
create or replace function valid_agent_answers(answers jsonb)
returns boolean
language sql
immutable
as $$
  select answers is null
    or (
      jsonb_typeof(answers) = 'object'
      and not exists (
        select 1
        from jsonb_each(answers) as a(key, value)
        where a.key not in ('chain', 'reason', 'on_market', 'offers', 'council_tax', 'epc',
                            'tenure', 'lease', 'service_charge')
           or jsonb_typeof(a.value) <> 'string'
           or length(a.value #>> '{}') > 200
      )
    );
$$;

alter table property_notes
  drop constraint if exists property_notes_agent_answers_check;

alter table property_notes
  add constraint property_notes_agent_answers_check check (valid_agent_answers(agent_answers));

-- PostgREST: pick up the new column straight away.
notify pgrst, 'reload schema';

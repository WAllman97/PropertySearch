-- 052c: 11 more branch emails for the agent directory (8 Dec 2026).
-- Researched from the agencies' own pages, brochures and profiles (general
-- branch addresses only, never named people). Fills only empty emails: an
-- email you've typed on /admin is never replaced. Safe to run again.

update agent_directory set email = 'battersea@barnardmarcus.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from Barnard Marcus brochures on Rightmove (search snippets, 8 Dec)'), 500)
  where agency = 'Barnard Marcus' and branch = 'Battersea' and email is null;
update agent_directory set email = 'batterseasales@ramptonbaseley.com', research_notes = left(concat_ws('; ', research_notes, 'Email from RB brochure on OnTheMarket (8 Dec)'), 500)
  where agency = 'Rampton Baseley' and branch = 'Northcote Road' and email is null;
update agent_directory set email = 'info@winchester-white.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Company-wide email from their Trustpilot profile only (weak, 8 Dec)'), 500)
  where agency = 'Winchester White' and branch = 'Battersea' and email is null;
update agent_directory set email = 'sales@tateresidential.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from own branch page (8 Dec); also lettings@ and info@'), 500)
  where agency = 'Tate Residential' and branch = 'Battersea Park Road' and email is null;
update agent_directory set email = 'tooting@barnardmarcus.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from Barnard Marcus brochures on Rightmove (search snippets, 8 Dec)'), 500)
  where agency = 'Barnard Marcus' and branch = 'Tooting' and email is null;
update agent_directory set email = 'tooting.lettings@haart.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from Rightmove branch page snippet, page since gone (re-check, 8 Dec)'), 500)
  where agency = 'haart' and branch = 'Upper Tooting Lettings' and email is null;
update agent_directory set email = 'info@residenzapropertiesltd.com', research_notes = left(concat_ws('; ', research_notes, 'Email from own contact page (8 Dec)'), 500)
  where agency = 'Residenza Properties' and branch = 'Tooting' and email is null;
update agent_directory set email = 'wandsworthsales@ramptonbaseley.com', research_notes = left(concat_ws('; ', research_notes, 'Email from own branch page (search snippet, site 403, 8 Dec)'), 500)
  where agency = 'Rampton Baseley' and branch = 'Wandsworth Common' and email is null;
update agent_directory set email = 'earlsfield@barnardmarcus.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from Barnard Marcus brochure on Rightmove (search snippet, 8 Dec)'), 500)
  where agency = 'Barnard Marcus' and branch = 'Earlsfield' and email is null;
update agent_directory set email = 'southfields@barnardmarcus.co.uk', research_notes = left(concat_ws('; ', research_notes, 'Email from Barnard Marcus brochures on Rightmove (search snippets, 8 Dec)'), 500)
  where agency = 'Barnard Marcus' and branch = 'Southfields' and email is null;
update agent_directory set email = 'info@castle-estates.london', research_notes = left(concat_ws('; ', research_notes, 'Email from their reviews.io profile (8 Dec)'), 500)
  where agency = 'Castle Estates' and branch = 'Wandsworth' and email is null;

-- KFH Battersea and Battersea Park are in 052b already; these fill them in
-- if the directory was loaded before they were added.
update agent_directory set email = 'battersea.sales@kfh.co.uk'
  where agency = 'Kinleigh Folkard & Hayward (KFH)' and branch = 'Battersea' and email is null;
update agent_directory set email = 'batterseapark.sales@kfh.co.uk'
  where agency = 'Kinleigh Folkard & Hayward (KFH)' and branch = 'Battersea Park' and email is null;

-- Check: how many branches now have an email
select count(*) filter (where email is not null) as with_email, count(*) as branches from agent_directory;

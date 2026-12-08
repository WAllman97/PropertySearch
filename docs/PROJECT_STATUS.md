# ViewPal: project status

_Reconstructed on 22 Nov 2026 from the git history. The Claude chats for 12–20 Nov were lost when the work PC was restored to an 11 Nov image; the code and commits were not affected. Last commit: 20 Nov, `03dab2a` (main = `fix/review-findings`, identical trees)._

## What the product is now

A house-hunting app for buyers, with a portal for estate agents, heading for the iPhone App Store.

- **Buyers** save homes, see a filtered and scored view, book calls and viewings, track offers, and share all of it with a partner.
- **Agents** publish viewing times, send listings to buyers whose searches match, confirm offers, and are billed per branch.
- **No scraping.** The original single-user tool's daily portal scrape, daily email and AI scoring were removed on 23 Nov 2026 ahead of App Store submission. Nothing reads a portal on a schedule; see `docs/DATA_SOURCES.md`.

## Timeline of what was built

### Up to 11 Nov (PR #2)
AI triage scoring; the agent call/viewing booking page (`/book/<slug>`); the security lockdown (row-level security allow-list, API rate limits); the BST viewing-time fix; forgot password; commutes for the preferred mode only.

### 12–13 Nov: market data and agent viewings
- **Commutes:** stop routing when Google rejects the API key (401/403), as well as on quota (429).
- **Price data (migration 005):** asking-price history, reduction dates, time on market, off-market status; Rightmove sold prices matched on bedrooms, with an HM Land Registry fallback. Shown as card badges and filters, and in the daily email.
- **Agent accounts (`/agent`, migration 006):** agents publish viewing slots, buyers book in two clicks, either side can cancel, calendar invites both ways.
- **Guest booking (migration 007):** public page per listing (`/viewings/<id>`), so buyers can book without an account and cancel by email link.
- **Viewing reminders fixed (migration 008):** the missing `reminder_sent_at` column meant no reminders had ever been sent.

### 17–18 Nov: iPhone app, buyer searches, multi-household
- **iPhone app:** Capacitor iOS project, bundle ID `com.wallman97.propertysearch`, icons and launch screen, `/privacy` page, in-app account deletion (an Apple requirement). See `docs/IOS_APP.md`.
- **Buyer searches (migration 009):** postcodes, price, beds, type, garden. The first step towards replacing scraping.
- **Agent → buyer matching (migration 010):** agents see "N buyers match" and send a listing to them, with each buyer claimed once.
- **Save by pasting a link:** `/api/lookup` fills in the details from a shared cache (migration 011). Zoopla falls back to typing the details in.
- **Push notifications (migration 012):** new matches, viewing reminders, price drops, booking requests. They need the `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` secrets.
- **Households (migrations 013 and 014):**
  - Sign-up is open, and each account gets its own household. A partner joins through an invite link.
  - Every API route and job filters data by household itself, because the service role bypasses row-level security.
  - Migration 014 dropped the old dashboard policies that left all homes open.

### 19 Nov: buying position, maps, admin, agent onboarding, mobile UI
- **Buying position and offers (migration 015):** buyers declare funding, chain, solicitor and timeframe. An offer counts as "accepted" once the agent confirms it.
- **Search by area (migration 016):** "within X miles of a place" or a shape drawn on a map, using postcodes.io and Leaflet.
- **Proof documents (migration 017):** one private upload per household (agreement in principle, mortgage offer or proof of funds). Agents can view it only if they have a booking or offer with the buyer and the buyer has sharing on.
- **Admin dashboard (`/admin`, migration 018):** launch KPIs against quarterly targets. Only accounts in `app_admins` can see it.
- **Agent onboarding (migrations 019 to 021):** a public `/agents` page; sign-up codes per branch (e.g. `BROOKS-WANDSWORTH-7F3A2`) with a set number of seats; billing per branch.
- **TestFlight:** the `ios-testflight.yml` workflow builds the app on a cloud Mac and signs it with an App Store Connect API key.
- **Vercel's 12-function limit:** the place and postcode lookups merged into `/api/lookup`, and the build fails if `api/` goes over 12 again.
- **UX:**
  - Dashboard is now a "what needs my attention" page.
  - "Tidy up" archives sold and off-market homes, with undo.
  - Properties and Watchlist show compact flip tiles.
  - Phone layout: bottom tab bar, agenda-style calendar, sections that collapse.
  - New buyers get a getting-started checklist.

### 20 Nov: App Store readiness
- **Agent weekly hours (migration 022):** agents set their viewing hours once and bookable slots are generated from them, allowing travel time between homes.
- **Email confirmation:** required for new accounts, with branded emails sent through Resend (`/confirm`). The password-reset template is in `docs/email-templates/`.
- **App Review:** demo accounts from `scripts/seed-demo.mjs` (passwords are in the git-ignored `docs/app-review-logins.local.md`), plus 9 screenshots in `docs/app-store/screenshots`.
- **Nightly backups:** `nightly-backup.yml` dumps the database and stored files, encrypted with `BACKUP_PASSPHRASE`, kept for 30 days. See `docs/BACKUPS.md`.
- **Viewing requests to agents not on the app (migration 023):** the agent confirms a time through a private link at `/request/<token>`, with no account needed.
- **Saving homes from other apps:** an iPhone share extension, plus a Paste button in Add Property.
- **Watchlist sorting:** date, price, score, progress, price cut, time on market.
- **Portal policy:** portals are read only as link previews of a page the buyer pastes. Price cuts for app users come from agents updating prices in the agent portal.

### 24 Nov: must-haves and viewing notes
- **Must-haves (migration 031):** Settings → "Your must-haves" is the household's dealbreaker list. At each viewing the buyer ticks every one ✓ / ✗ (stored in `property_notes.checklist`), with free-text viewing notes. Watchlist tiles show "✗ 1 must-have missing" or "✓ 4 of 5".
- **Viewing notes tidied:** a home's notes page shows the booked viewing (date, agent, phone, email, filled in by the booking) as a summary with "Change", instead of empty boxes; then must-haves and notes, the score, and pros/cons. Saving notes no longer writes over the viewing details unless they were changed by hand.
- **Calendar → notes:** tapping a viewing shows the must-have ticks and notes inline (to fill in during the viewing) and a "Notes & scoring" button that opens that home. The Dashboard's "How did it go?" opens the home too.

### 25 Nov: renamed to ViewPal
- The product is now **ViewPal** (was PropertySearch). Name checks on 25 Nov: no "ViewPal" company at Companies House (only VIEWPALM LIMITED); the only trade mark worldwide in WIPO's database is GE Healthcare's in Japan (class 9, medical imaging); no ViewPal app on the UK or US App Store. viewpal.com belongs to someone else (a holding page). Will owns **viewpal.app** (main address) and **viewpal.co.uk** (redirects to it and also receives email).
- **iPhone:** the bundle ID stays `com.wallman97.propertysearch` (decided 25 Nov: users never see it, and keeping it avoids a new App Store Connect record and TestFlight reinstalls). Only the names changed: the identifier's name in the developer portal, and the app's name in App Store Connect. URL scheme `viewpal://` (the app still accepts `propertysearch://`).
- **Web address:** code defaults now point at `https://viewpal.app`. The iPhone app calls the API there, so `viewpal.app` must be live on Vercel before the next iPhone build. Universal links and the app keep accepting the old `property-search-4jcc.vercel.app` links already in people's inboxes.
- **Email:** the contact address is `hello@viewpal.app`; addresses at either domain are treated as ours. The demo App Review accounts stay on `@viewpal.co.uk`.
- **To do for the rename:**
  - Vercel: add `viewpal.app` and `www.viewpal.app`, plus `viewpal.co.uk` as a redirect.
  - Supabase Auth: set the Site URL and redirect URLs to `viewpal.app`.
  - Resend: verify `viewpal.app`, then set `FROM_EMAIL` (e.g. `ViewPal <bookings@viewpal.app>`) in both Vercel and GitHub.
  - Google Workspace for the inboxes.
  - Rename the GitHub repo and the Vercel project if you want.

### 26 Nov: agents book their own setup call
- **Setup calls (migration 038):** trial agents tap "Book your setup call" on the trial banner (or "Book a call" in the trial emails, which opens `/agent?call=1`), pick a day and time, choose phone or video, and it's booked. They can move or cancel it from the banner. "Ask us to ring you" (the old request-a-call form) stays as a fallback.
- **Free times** = the hours on `/admin` → Setup calls (weekdays 9:00–17:30 to start, 15-minute calls, 2 hours' notice, 14 days ahead), minus calls already booked, minus anything busy in Will's ViewPal Google calendar. The calendar is read from its secret iCal address in the Vercel variable `CALL_CALENDAR_ICS_URL` (`frontend/api/_lib/calendar-feed.js`, using `ical.js`; repeating meetings are expanded, events marked Free are ignored). If the link is set but can't be read, agents see no times rather than risk a clash.
- **Emails:** each booking, move and cancel emails the agent and `ADMIN_EMAIL` (or hello@) with a calendar invite. The hourly reminders job emails and notifies the agent up to 3 hours before the call.
- **Video calls:** offered only when a Google Meet link is saved on `/admin`.
- **To switch it on:** run migration 038; add `CALL_CALENDAR_ICS_URL` in Vercel and redeploy; check `/admin` → Setup calls says "Linked".

### 26-27 Nov: scaling fixes and the monthly branch report
- **Scaling review (`docs/SCALING_REVIEW.md`):** 12 fix-now items done. Migration 039 adds a daily clean-up of past unbooked slots, a faster clash check and the missing indexes. Six items are waiting on decisions.
- **Monthly "what ViewPal did for you" email (migration 040):**
  - Each branch is emailed on the 1st for the month before.
  - The agent portal has a matching card on Today.
  - `/admin` → Monthly reports shows who was emailed, marks branches with no activity as a churn risk, previews any branch's email and has "Send test to me".
  - Live: migration 040 is run. The workflow proves itself with GitHub's own signed token, so there is no shared secret. Details are in `docs/AGENT_VALUE_FEATURES.md`.
- **Valuation leads and vendor feedback:** designed in `docs/AGENT_VALUE_FEATURES.md`. The build waits for the agent meeting on 4 Dec.

### 30 Nov: agents bring their buyers (migration 041)
- **Company details:** VIEWPAL LTD (17608989) is on the privacy policy, which now covers every feature.
- **Guest bookings become accounts.**
  - Booking through an agent's link without an account now ends with "Keep this viewing in ViewPal". The confirmation email links to the same card (`/viewings/<listing>?join=<token>`).
  - A password creates the account with the email they booked with. Already have one? They can log in, or tap "Add to my ViewPal" if signed in.
  - The home is saved, the viewing goes in their calendar, and the booking is linked to their account, so feedback is asked for and the agent sees their buying position if shared.
- **Invite your buyers.**
  - Each agent has a personal sign-up link (`/invite/<token>`), with "Copy link" and "Copy an email to send" on the portal's Today tab.
  - The sign-up page shows "Invited by …".
- **Counting.**
  - New households remember which agent brought them (`households.referred_by_agent`, from the link or a kept booking).
  - Agents see how many joined (never who). It's in the monthly report too, as "buyers joined ViewPal through you".
- **To switch it on:** run migration 041. Until then the invite card stays hidden and the rest works without counting.
- **Code:** `api/_lib/buyer-referrals.js`, `api/_lib/saved-homes.js` (shared with send-listing), `components/KeepInViewPal.jsx`.

### 30 Nov: bot protection (migration 042)
- **What it does.** Cloudflare Turnstile on the public web forms: guest booking, "Keep this viewing in ViewPal" and buyer sign-up. It's invisible for almost everyone; suspicious visitors get a tick box.
  - The server checks each token with Cloudflare (`api/_lib/bot-check.js`).
  - Per-address limits use a one-way hash of the network address, never the address itself (`anon_usage`): 10 guest bookings and 10 sign-ups an hour, and 3 an hour for sign-ups without the widget.
  - The iPhone app can't show the widget, so its sign-ups use the stricter limit. The app-wide 30 an hour cap now only applies to those, so bots can't block web sign-ups.
- **Off until set up.** With no keys set, nothing changes.
- **To switch it on** (keys are pasted from the Cloudflare tab into the Vercel tab, never saved on a computer):
  1. Run migration 042.
  2. dash.cloudflare.com → Turnstile → Add widget: name ViewPal, hostnames `viewpal.app` and `property-search-4jcc.vercel.app`, mode Managed.
  3. Vercel → Settings → Environment Variables:
     - `VITE_TURNSTILE_SITE_KEY` = the site key
     - `TURNSTILE_SECRET_KEY` = the secret key
  4. Redeploy. Both keys are needed together: the site key is built into the page.

### 7 Dec: App Store 1.0 release prep
- **Target:** submit 14–16 Dec under Will's individual Apple account (D-U-N-S still pending), UK only, free, no in-app purchases.
- **Company details:** VIEWPAL LTD, company number 17608989, registered office 5 The Green, Diseworth, DE74 2QN (no county, as Will confirmed), ICO registration ZC318788. They're kept in `frontend/src/lib/company.js` and used by the privacy policy and the footers. There's no terms page, so Apple's standard licence agreement applies.
- **Pre-submission check:**
  - Export compliance flag set (`ITSAppUsesNonExemptEncryption` NO).
  - Version 1.0; the build number comes from the workflow date.
  - Account deletion is in place for buyers and agents.
  - Both demo accounts are confirmed and have data. Re-run seed-demo on submission day, because the dates are relative.
  - App Privacy answers still match: the newer features (viewing requests, agent directory) add no new data types.
- **iPhone plan card:** it now shows only the plan's status. No prices, subscribe or manage steps, and no "sign in on the website to subscribe" line (guideline 3.1.1).
- **Screenshots:** 02 (booking), 06, 07 and 10 (Settings, regrouped since 26 Nov) and 09 (agent listing tiles) retaken 7 Dec from the seed's demo data rendered locally, without signing in. All ten match the app.
- **Account deletion easier to find:** the buyer's Settings row "Signed in" is now "Log out or delete account". The review notes, support page and privacy policy now give the current paths (they still said "Settings → Delete Account" and "Where you are").
- **Tested locally on demo data (7 Dec):**
  - sign-up through to "Check your inbox", and the log-in error
  - booking a viewing (correct request), save-a-link (details, save, commute)
  - household invite link, and account deletion (confirm step, then the delete call)
  - Settings, agent Listings, Today and Calendar at phone width
  - builds, all 12 API functions, and the backend jobs compile
  - iPhone project: permission texts, export flag, icon, share extension, iPhone only
  - Not testable here: real email, push, and the live database; check those in TestFlight.

### 8 Dec: submitted 1.0; agent emails fill in more often (052c, 057, 058)
- **Submitted** to App Review on 8 Dec (UK only, free), after testing the TestFlight build: logins, booking, Add to calendar.
- **052c:** 11 more branch emails in the agent directory (71 of 137 branches now have one). The other 66 publish no general address, mostly the big chains with contact forms only.
- **Matching a home's agent to the directory (057, then 058):** the request form looked the agent up by exact name, so Rightmove's "Kinleigh Folkard & Hayward - Sales, Battersea" never found "Kinleigh Folkard & Hayward (KFH), Battersea". We found the exact Rightmove name of every branch with an email. The lookup now tries:
  1. the exact name;
  2. a looser name that ignores brackets, Sales/Lettings, "London", Ltd and so on, and reads KFH;
  3. the same agency with a branch name that starts with the other's;
  4. the same agency's branch in the district of the buyer's home (for "Douglas and Gordon, London" and the like);
  5. the agency's only branch with an email.
  It prefers sales addresses. In a simulation on all 70 Rightmove names, each reached its branch. 058 includes 057, so only 058 needs running.
- **Agent name from a link:** it was cut at the first full stop, so "John D Wood & Co., Battersea" became "John D Wood & Co". It now reads to the end of the sentence (`api/_lib/listing-page.js`). Homes saved before this keep their old name.
- **To do:** run `052c_agent_directory_emails.sql` and `058_directory_matching_by_area.sql`. 058's second check lists the agent names buyers have actually saved, with the email each now gets; research the busiest names without one next.

### 7 Dec (evening): polish before submitting (migration 056)
Will chose to do the polish list before submitting rather than in 1.1.
- **Calendar:** the app no longer shows "Google Calendar" (its "Add to calendar" opens the iPhone's New Event screen). On the website, Safari on an iPhone opens the calendar file as a page with Apple's own "Add to Calendar" screen; other iPhone browsers keep the share sheet, and computers and Android download the file. Not yet tried on a real iPhone.
- **Agent edit boxes:** address, photo link and note grow to show the whole value instead of scrolling inside a one-line box.
- **Empty calendars:** the buyer's has **Open your Watchlist**; the agent's has **Add a listing** or **Set viewing hours**. The other first-use screens already had one clear step.
- **Request access:** /agents → "Get your branch's code" is now a form (name, work email, agency, branch, phone, how many people). It emails hello@viewpal.app (or ADMIN_EMAIL), reply-to the agent; nothing is saved. Robot check on the website, honeypot, 3 per network address an hour. `/api/agent-signup` action `request_access`.
- **The agent's viewing-request email:** headed "Pick a time for this viewing", "Tap the time that suits you … No account or log-in needed", and one line on why agents join.
- **Link previews:** index.html has title, description and a 1200×630 picture (`public/share-image.png`, from `scripts/make-share-image.mjs`), so every ViewPal link shows the logo and a line in WhatsApp and iMessage. The same preview for every page: one per home or agent would need the server to fill the tags in.
- **Faster first load:** the pages people reach from links (agent portal, /agents, booking and request pages, privacy, support) load only when opened. The main file went from over 500 kB to 416 kB.
- **Daily failure summary (migration 056):** the API notes failed sign-ups, unsent confirmation emails, failed bookings, unsent viewing-request emails and pushes Apple refused in `app_failures` (kind and error text only). `daily-health-summary.yml` emails a summary at 07:00 UTC only when something failed, and deletes rows after 30 days.
- **To do:** run `056_app_failures.sql` (until then the API skips the notes and the job does nothing). Optionally set the repo variable `ADMIN_EMAIL`.
- **Tested locally:** the build; the Request access form (fields sent, thank-you shown); the server's request_access answers (missing fields, honeypot, rate limit) and that a failed note never breaks a reply; the summary email's layout. The calendar and agent screens need a login, so they were only built, not looked at.

### 1.1 (after the App Store release)
Non-blockers from testing go here; only crashes and broken sign-up, log-in, household join, save-a-link, booking or push are fixed before 1.0.
- Move the repo out of the SharePoint folder (after submission).
- **Web filters (not code):** office filters block viewpal.app as a "suspicious" new domain (Options IT here, 7 Dec), and agency chains likely run the same. Submit it for categorisation (real estate / business) to Zscaler, Netskope, Forcepoint and Cisco. It takes days to weeks, so start soon.
- **Email deliverability (not code; do before submitting):** check SPF, DKIM and DMARC on viewpal.app and viewpal.co.uk, so confirmations and agent requests don't land in spam.
- **Link previews per page:** the address and photo for a booking page, the agent's name for an invite.
- **Story cards for organic growth:** at offer accepted, SSTC and keys collected (and maybe first viewing booked), offer a share card on the home's page when its stage changes, never as a pop-up.
  - **Card:** 9:16, ViewPal style. It shows the milestone in big type, the area ("Clapham, SW4"), how many homes they viewed and how many weeks it took, and "Found with ViewPal · viewpal.app".
  - **Sharing:** the image is made on the phone and goes out through the iPhone share sheet (Instagram, WhatsApp, anything), with no Instagram integration.
  - **Not the listing photo:** it's Rightmove's or the agent's copyright. The illustration is the default, with "Use your own photo" (camera roll or camera) for any milestone. The photo stays on the phone: it's only drawn into the image, never uploaded, so App Privacy doesn't change.
  - **Getting the app:** text in a story image can't be tapped, so the card says "viewpal.app/get" and the share step suggests adding Instagram's link sticker with that address. `/get` sends iPhones to the App Store page and everyone else to the website. Also add Apple's Smart App Banner (`apple-itunes-app` meta tag) for Safari visitors (it doesn't show inside Instagram's browser). Both need the App Store ID once the app is live.
  - Mockup (8 Dec): the illustration version and the own-photo version inside a story.
  - **Area only by default;** the full address is opt-in, since it tells people where and when they're moving.
  - A "referred by" link to count sign-ups from cards would be tracking: check App Privacy first. Ship the plain card first.
- Show the daily failure summary job on /admin → Scheduled jobs (`admin_scheduler_status` lists the 047 jobs only).

### 4 Dec: Time ranges in viewing requests (migration 055)
- **Buyer:** for each day picked, a "from" and "to" time, e.g. Thu 11am to 3pm. The defaults are 11am–3pm at weekends and 5:30–8pm on weekdays, and "only then" gives one exact time.
- **Agent:** the email shows each range as one button. On the reply page the agent picks the exact time in it, every 15 minutes, leaving room for the whole viewing.
- **Data:** `viewing_requests.option_ends` holds an end for each option, or null for an exact time. Requests with only exact times still work before 055 is run.
- **Also fixed:**
  - "Send again" never showed, because buyers can't read request links. It now gets the link from `my_request_link`, only for the household's own request sent without an agent email.
  - Office names no longer give a "Hi Hamptons,," greeting.
  - Phone layout: dates no longer stretch a home's page, and Compare fits two homes.
- **To do:** run 055 before pushing the app.

### 4 Dec: Requests buyers send themselves (migration 054)
- **Buyer:** with no agent email, the ready request has one main button, **Copy message and open Rightmove** (or Zoopla or OnTheMarket). It copies the message and opens the listing, so the buyer pastes it into the portal's "Email agent" box. Share and Copy stay as other options. Decided against ViewPal sending these by hand: too much manual work, and too easy to miss one.
- **Tracking:** `viewing_requests.shared_via` / `shared_at` record how the buyer sent it (`mark_request_shared`).
- **/admin → Requests buyers sent themselves:**
  - the share of requests the buyer had to send, over 30 or 90 days or a year
  - each agent, busiest first, starting with those still needing an email, with their homes, whether each request was sent and whether the agent answered
  - **Save to directory** adds the agent's email (and phone), and it's pre-filled when an agent there has since answered a buyer. The next buyer asking that agent then gets the email filled in and never leaves the app.
- **To do:** run 054 after 053.

### 4 Dec: The agent running each home (migration 053)
- **Why:** at the big chains each home is run by one negotiator, and there's no branch inbox. Homes listed on ViewPal already route bookings to the listing agent, matched by the portal's listing ID. Request emails were found by branch name only.
- **Request form, now home first (`lookup_agent_contact_for_home`):**
  1. the ViewPal agent who listed this exact home, even with no free times;
  2. whoever answered a buyer's request for this exact listing (`listing_agent_contacts`, recorded by `/api/viewings` with the same rules as 051);
  3. the branch, as before.
- **/admin → Agent directory:** each branch shows "Negotiators who answered buyers", and Edit details fills in from them.
- **To do:** run 053 after 052. Before it runs, the form uses the branch lookup.

### 4 Dec: Agent directory for selling (migrations 052 and 052b)
- **`agent_directory`:** estate agent branches in SW4, SW8, SW11, SW12, SW17 and SW18. Each has a published branch phone and a general email (clapham@…, sales@…, never named people), and the page each detail came from. They were researched from the agencies' own websites, not the portals. `052b_agent_directory_data.sql` loads them and is safe to re-run: it updates the researched details and never touches status or notes.
- **/admin → Agent directory:**
  - each branch's status (Not contacted → Contacted → Replied → Demo booked → On trial → Customer, or Not interested / Do not contact), notes and the last-contacted date
  - whether it's on ViewPal, and how many buyer viewing requests went to it (a good opener)
  - filter by district or status, search, add or delete a branch
  - **Copy emails** and **Download CSV**
- **PECR:** Copy emails leaves out customers, not interested, do not contact, and sole traders or partnerships (they need consent before marketing emails). Companies can be emailed, with an opt-out in every email.
- **Viewing requests:** the directory is the third source in `lookup_agent_contact`, after ViewPal agents and answered addresses. It gives its phone number even when it has no email.
- **To do:** run 052, then 052b. To add more districts later, research them the same way and add rows.

### 4 Dec: Agent email filled in on viewing requests (migration 051)
- **Why:** portals' link previews give only the agent's name, so buyers had to leave the app to find the agent's email before requesting a viewing.
- **Shared address book:** the request form fills the email from the home's notes, then the household's other homes, then `lookup_agent_contact(name)`:
  1. an agent on ViewPal at that agency and branch (matched on "Agency, Branch", never on agency alone), or
  2. an address that has answered a ViewPal request for that agent name. `/api/viewings` records it (`record_agent_contact`, service role only) when the agent presses confirm, suggest or decline on the emailed link. A company address needs one household's request answered, a free-mail address two. It isn't recorded when it's the buyer's own, a household member's, or on the buyer's company domain. Only the portal's "Agency, Branch" name is used, not a first name the buyer typed.
- Addresses that used "Stop requests to this address" are never offered. Buyers can't read the table; they get one address back for a name they ask about.
- **Form:** "Filled in by ViewPal…" under the email. With no email: **Find their email** (a web search) and **Call** when a phone is known. Typing an agency name looks it up too.
- **Privacy policy:** a line about it.
- **To do:** run `051_agent_address_book.sql`. Before it runs, the form works as before.

### 2 Dec: Buyer demand by district (migration 049), for selling to agents
- **`/admin` → Buyer demand by district:** every district with active buyers (30-day rule, as in 045), busiest first, with how many could proceed, how many share their position, ready and sharing, and proof uploaded. Also shows how many active buyers have a saved search, since only those count in a district.
- **`/agents` → "Buyers searching your area":** public, before sign-up. It shows the overall active-buyer total, the busiest districts and a district lookup. Numbers appear only with 5+ buyers behind them ("fewer than 5 so far" otherwise), and the share ready to proceed only with 5+ sharing. The section hides itself if the numbers can't load (e.g. before 049 is run).
- **API:** `/api/lookup` action `demand`, no login, 30 lookups per address per hour; it calls `public_buyer_demand()` with the service role (no browser access).
- **To do:** run `049_demand_by_district.sql` in the Supabase SQL editor.

### 2 Dec: Agent meeting features (migration 048), switched on for everyone
- Valuation leads and vendor feedback extras are built for the 4 Dec meeting.
  See docs/AGENT_VALUE_FEATURES.md.
- Both were switched on for every buyer and agent on 2 Dec in /admin →
  Features being tried out ("Switch off" there hides them again for everyone but admins).
- **Setup:** run `048_agent_meeting_features.sql`. Before it's run, the app
  behaves exactly as before.

### 2 Dec: Jobs on time: Supabase starts the GitHub workflows (migration 047)
- **Why:** GitHub's own timer ran scheduled workflows 8–21 hours late; viewing reminders ran once in 20 hours.
- **How it works now:**
  - Supabase's `pg_cron` calls GitHub's "run this workflow now" API on each job's timetable, via `pg_net` and `dispatch_workflow()`.
  - GitHub starts those requests within seconds.
  - The workflows are unchanged, and their own GitHub timers stay on as a backup. Every job is safe to run twice.
- **Timetable (UTC):**
  - viewing reminders: hourly
  - backup: 02:30
  - sold prices: 06:00
  - billing sync: 06:30
  - monthly report: 08:00 on the 1st–3rd
  - trial emails: 09:00
- **/admin → Scheduled jobs** shows the last start per job and GitHub's answer.
- **Token:** a GitHub fine-grained token, PropertySearch only, "Actions: Read and write".
  - It's stored in Supabase Vault as `github_dispatch_token`.
  - **It expires after a year:** renew it before then. A 401 on /admin means it has expired.
  - To replace it: `select vault.update_secret((select id from vault.secrets where name = 'github_dispatch_token'), '<new token>');`

### 1 Dec: Buyer demand card for agents (migration 045, network effect point 4)
- **Where:** Agent portal → Today → "Buyer demand", under "Invite your buyers".
- **What agents see:** anonymous totals of active ViewPal buyers looking in a postcode district, from any agency:
  - how many buyers there are
  - budget bands
  - typical budget (median, rounded to £5k)
  - bedrooms wanted
  - types they'd consider
  - % ready to proceed (only buyers who share their position)
  - viewing feedback mix in the district (last 90 days)
- **Choosing the area:** filters for bedrooms and type. The district defaults to the branch's busiest listing district, and agents can look up any other district.
- **Privacy:** never who. The typical budget, readiness and feedback only show once 5+ buyers or answers are behind them, and the database enforces this. The privacy policy has a line about it.
- **Not yet:** *why* buyers turn homes down. Feedback is only "not for us / maybe / second look" plus a private note, so the reasons need structured choices in the feedback form first.
- **Setup:** run `045_buyer_demand.sql`.

### 1 Dec: Network health on /admin (migration 044)
- **North star:** active buyers connected to 2+ estate agencies. A card above "Health" on /admin.
- **Also shows (last 30 days):**
  - active buyers connected to an agent
  - agent branches per buyer
  - viewings booked via ViewPal
  - buyer → agent invitations and their conversion
  - agent → buyer sign-ups
  - branch retention
  - admin time saved per active branch
  - active branches per postcode district
  - a per-branch table
- **Definitions** are in the migration's header and the card's footnote:
  - A connection is a booking, viewing request, offer, buyer→agent invite or agent→buyer sign-up between the household and the branch.
  - Agencies are counted by name, so two branches of one agency count once.
- **Trend:** `network_snapshots` saves the figures once a day, whenever /admin is opened, so the line only has points for days it was opened.
- **Not counted yet:** agent invite links shared outside ViewPal (only the sign-ups they bring).
- **Setup:** run `044_network_health.sql`.

### 1 Dec: Stripe live test done (test mode)
- A founder test subscription (Test · Battersea) went through and was cancelled.
- Stripe's API version `2026-11-18.endive` is pinned in `api/_lib/billing.js`.
- The founder schedule uses end dates, because the newer API dropped `iterations`.
- Cancelling from Stripe's billing page releases the schedule, so the code never rebuilds a schedule while a subscription is cancelling.

### 30 Nov: Stripe billing per branch (migration 043, test mode first)
- **What agents see.** Agent portal → Settings → "Your plan". They choose:
  - **Quarterly £447** (the main one, preselected)
  - Monthly £149
  - Yearly £1,490 (saves £298)

  They pay on Stripe's own page. "Manage billing" opens Stripe's page to change card, see invoices or cancel at the end of the period.
- **How it works.**
  - Prices are created in Stripe on first use, and live in `PLANS` in `api/_lib/billing.js`.
  - One subscription per branch: a sign-up code, or `agent:<id>` for trial agents.
  - No webhook: the app reads Stripe when the agent comes back from checkout, when they open the portal (at most every 10 minutes), and daily (`billing-sync.yml`, GitHub's signed token, no secret).
  - The plan follows Stripe: active, trialing or past due counts as paying; ended becomes cancelled. /admin's paying count and revenue use it (£149 a month counted for monthly and quarterly, £124 for yearly).
  - A trial agent who pays can take bookings again without a branch code.
  - The iPhone app only shows the plan; subscribing happens on the website, to stay clear of Apple's in-app purchase rules.
- **Founder rate.**
  - Tick "founder" on a branch in /admin (the Founder / Stripe column). That branch's "Your plan" then offers 3 months free, then £100 a month until month 12, then £149 a month.
  - The card is taken upfront. It's once per branch, and the branch can still pick a standard plan instead.
  - After checkout, the subscription gets a Stripe schedule with exact dates: £100 until month 12, then the normal £149 monthly subscription.
  - /admin revenue counts £0 during the free months, then £100, then £149.
  - Month-end start dates move to the month's last day (30 Nov + 3 months = 28 Feb).
- **VAT is off** until `STRIPE_CHARGE_VAT=true` is set in Vercel. Only switch it on once VIEWPAL LTD is VAT-registered; then 20% is added on top. Billing address and VAT number are always collected.
- **To switch it on (test mode):**
  1. Run migration 043.
  2. Stripe dashboard (test mode) → Developers → API keys → copy the **Secret key** (`sk_test_…`).
  3. Paste it into Vercel as `STRIPE_SECRET_KEY` (Production), then redeploy.
  4. Pay with Stripe's test card 4242 4242 4242 4242 (any future date and CVC).
- **To go live later:** swap in the live secret key (`sk_live_…`). The app makes the live prices itself.

## Architecture

| Part | Where | Notes |
|---|---|---|
| Web app | `frontend/` (React + Vite), Vercel | Also wrapped as the iOS app via Capacitor |
| API | `frontend/api/*.js` (12 Vercel functions max), shared code in `frontend/api/_lib/` | Service-role Supabase client, so every route checks the household itself |
| Jobs | `backend/` (Python), GitHub Actions | Viewing reminders and agent run sheets, Land Registry sold-price comparisons, nightly backup |
| Database | Supabase (Postgres, row-level security, storage) | Migrations in `backend/migrations/` 001–031 |
| Email / push | Resend / APNs | |

**Workflows:** `viewing-reminders.yml` (hourly), `sold-price-comps.yml` (daily 06:00 UTC), `ios-testflight.yml` (manual), `nightly-backup.yml`.

## Open items and things to check
- **Migrations applied?** Confirm 005–023 are applied in Supabase. The commits say 008 was; the rest weren't recorded.
- **Google Routes:** commutes were failing on a 100-a-day quota (429) and on key permissions (403). Checked 26 Nov: the 403s have stopped and new homes get commutes again (latest one today succeeded). Still worth a look in Google Cloud → APIs & Services → Routes API → Quotas: confirm the daily ComputeRoutes limit is comfortably above 100, and set a billing budget alert so a bug can't run up a bill.
- **Vercel:** the live project `property-search-4jcc` needs Root Directory `frontend`, the default build commands, and its environment variables set for Preview as well. The duplicate `property-search` project should be disconnected.
- **Secrets used by the newer features:**
  - APNs (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`): **set** in both GitHub and Vercel. The key is `X74MYGJ3ZQ`, made 19 Nov, and the `.p8` is in OneDrive under Personal Drive → Property Search Keys.
  - TestFlight: the App Store Connect API key secrets are **set** (22 Nov), and the GitHub workflow is the normal way to build.
  - Backups: **set and working**. The nightly backup has succeeded every night from 21 to 26 Nov (its first step fails the run if either secret is missing or malformed). Make sure `BACKUP_PASSPHRASE` is also in your password manager, and try one restore (docs/BACKUPS.md) before launch.
  - Optional: `AGENT_SIGNUP_CODE`.
- **iPhone app:** it runs on Will's iPhone, the first TestFlight upload (from a borrowed Mac) went through on 22 Nov, and the share extension is still to be tested. Still to do: an external TestFlight group for the agent demo, and the App Store submission.
- **Sign-ups:** these are now deliberately open (households plus email confirmation), which replaces the earlier advice to switch them off.
- **Repo location:** the repo lives in a OneDrive/SharePoint-synced folder. Syncing `.git` this way can corrupt it, so move it out and use GitHub to move work between computers.
- **"Cash rec – refresh" scheduled task:** it creates a new Claude session every 5 minutes and floods the session list. Change it, and archive the old sessions (6 of about 487 done).

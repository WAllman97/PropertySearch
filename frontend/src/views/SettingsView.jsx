import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import BookingSettings from "../components/BookingSettings";
import BuyerPositionSettings, { isProceedable } from "../components/BuyerPositionSettings";
import { DeleteBuyerAccount, HouseholdMembers } from "../components/HouseholdSettings";
import BuyerSearches from "../components/BuyerSearches";
import BuyerProfileSettings from "../components/BuyerProfileSettings";
import PushSettings from "../components/PushSettings";
import { isNativeApp } from "../lib/platform";
import EmailPreferences from "../components/EmailPreferences";
import SearchStatus from "../components/SearchStatus";
import AgentControls from "../components/AgentControls";
import { MustHaveSettings } from "../components/MustHaves";
import { formatShortGBP } from "../utils/market";
import { ValuationSettings } from "../components/ValuationAsk";

// Settings, simplified (2 Dec 2026, after feedback that it was messy): four
// groups of one-line rows, like a phone's settings. Each row shows what's set
// now; tap it to open and change it there. All start closed, on a computer
// too. Contents stay mounted while closed, so half-typed forms aren't lost.
//
// Rows: status, searches, musthaves, commute | position (with agents) |
// booking, notifications (emails + phone) | household, account.
// Older links into Settings use "agents" and "emails": they open the row
// those now live in.
const ALIASES = { agents: "position", emails: "notifications", delete: "account" };

function Row({ id, title, summary, open, onToggle, children }) {
  return (
    <div className={`settings-row${open ? " open" : ""}`} id={`settings-${id}`}>
      <button type="button" className="settings-row-head" onClick={onToggle} aria-expanded={open}>
        <span className="settings-row-text">
          <span className="settings-row-title">{title}</span>
          {summary && <span className="settings-row-summary">{summary}</span>}
        </span>
        <span className="settings-chevron" aria-hidden="true">
          ›
        </span>
      </button>
      <div className="settings-row-body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

function Group({ title, children }) {
  return (
    <section className="settings-group">
      <h2 className="settings-group-title">{title}</h2>
      <div className="card settings-list">{children}</div>
    </section>
  );
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = (iso) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });

// One line of "what's set" for each row, read once and again after a row is
// closed (when something may have changed).
function useSummaries(user, household) {
  const [data, setData] = useState({});

  const load = useCallback(async () => {
    if (!user) return;
    const settled = await Promise.allSettled([
      supabase.from("buyer_searches").select("areas, radius_m, polygon, max_price, is_active").eq("user_id", user.id),
      supabase.from("must_haves").select("id", { count: "exact", head: true }),
      supabase.from("buyer_positions").select("*").maybeSingle(),
      supabase.rpc("my_agents"),
      supabase.from("email_preferences").select("matches, price_drops").eq("user_id", user.id).maybeSingle(),
      supabase.from("booking_pages").select("is_active").eq("user_id", user.id).maybeSingle(),
      supabase.from("buyer_profiles").select("user_work_address, partner_work_address, school_address, has_school_commute, commute_mode").maybeSingle(),
    ]);
    const value = (i) => (settled[i].status === "fulfilled" && !settled[i].value.error ? settled[i].value : null);
    setData({
      searches: value(0)?.data,
      mustHaves: value(1)?.count,
      position: value(2) ? value(2).data || false : undefined,
      agents: value(3)?.data,
      emails: value(4) ? value(4).data || { matches: true, price_drops: true } : undefined,
      booking: value(5) ? value(5).data || false : undefined,
      profile: value(6) ? value(6).data || false : undefined,
    });
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const s = {};
  if (household) {
    const status = household.search_status || "searching";
    s.status =
      status === "found"
        ? "Found somewhere"
        : status === "paused"
          ? household.paused_until
            ? `Paused until ${shortDate(household.paused_until)}`
            : "Paused"
          : "Looking";
    const names = (household.members || []).map((m) => (m.is_me ? "You" : m.name || m.email));
    s.household = names.length > 1 ? names.join(", ") : "Just you · invite someone to share";
  }
  if (data.searches) {
    const active = data.searches.filter((x) => x.is_active);
    if (!active.length) s.searches = "None yet";
    else {
      const areas = [...new Set(active.flatMap((x) => x.areas || []))];
      const where = areas.length ? areas.slice(0, 4).join(", ") + (areas.length > 4 ? "…" : "") : "";
      const mapped = active.some((x) => x.radius_m || x.polygon);
      const maxPrice = Math.max(0, ...active.map((x) => x.max_price || 0));
      s.searches = [
        plural(active.length, "search", "searches"),
        where || (mapped ? "area on the map" : ""),
        maxPrice ? `up to ${formatShortGBP(maxPrice)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
  }
  if (data.mustHaves !== undefined && data.mustHaves !== null) {
    s.musthaves = data.mustHaves ? plural(data.mustHaves, "must-have") : "None yet";
  }
  if (data.profile !== undefined) {
    const p = data.profile || {};
    const places = [p.user_work_address, p.partner_work_address, p.has_school_commute && p.school_address].filter(Boolean);
    const mode = { TRANSIT: "public transport", DRIVE: "driving", WALK: "walking", BICYCLE: "cycling" }[p.commute_mode] || "";
    s.commute = places.length ? `${plural(places.length, "place")}${mode ? ` · by ${mode}` : ""}` : "Not set";
  }
  if (data.position !== undefined) {
    const p = data.position;
    let what = "Not filled in";
    if (p && p.buying_with) {
      what =
        p.buying_with === "cash"
          ? "Cash"
          : { aip: "Mortgage in principle", offer: "Mortgage offer" }[p.mortgage_status] || "Mortgage, not arranged yet";
      if (p.proof_path) what += " · proof uploaded";
      if (isProceedable(p)) what += " · ready to proceed";
    }
    const shared = p ? (p.share_with_agents === false ? "not shared" : "shared") : "";
    const agents = data.agents ? (data.agents.length ? plural(data.agents.length, "agent") : "no agents yet") : "";
    s.position = [what, p && p.buying_with ? shared : "", agents].filter(Boolean).join(" · ");
  }
  if (data.booking !== undefined) {
    s.booking = data.booking ? (data.booking.is_active ? "On" : "Off") : "Not set up";
  }
  if (data.emails !== undefined) {
    const on = [data.emails.matches && "new homes", data.emails.price_drops && "price cuts"].filter(Boolean);
    s.notifications = on.length ? `Emails: ${on.join(" and ")}` : "Emails: viewings only";
  }
  s.account = user.email;
  return [s, load];
}

function SettingsView({ user, focusSection, onFocused, onLogOut, isAgent = false }) {
  const [household, setHousehold] = useState(null);
  const [openRows, setOpenRows] = useState({});

  const loadHousehold = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_household");
    if (error) console.error("Could not load household:", error);
    else setHousehold(data);
  }, []);

  useEffect(() => {
    if (user) loadHousehold();
  }, [user, loadHousehold]);

  const [summary, reloadSummaries] = useSummaries(user, household);

  const toggle = (key) =>
    setOpenRows((current) => {
      // Closing a row: its summary may have changed.
      if (current[key]) {
        reloadSummaries();
        if (key === "status" || key === "household") loadHousehold();
      }
      return { ...current, [key]: !current[key] };
    });

  // Arrived from elsewhere ("Getting started", the Dashboard, a property):
  // open that row and scroll to it. Waits for the household, which some rows
  // need before they render.
  useEffect(() => {
    if (!focusSection || !household) return undefined;
    const key = ALIASES[focusSection] || focusSection;
    setOpenRows((current) => ({ ...current, [key]: true }));
    const timer = setTimeout(() => {
      const row = document.getElementById(`settings-${key}`);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "start" });
        row.classList.add("settings-focus");
        setTimeout(() => row.classList.remove("settings-focus"), 2000);
      }
      onFocused?.();
    }, 250);
    return () => clearTimeout(timer);
  }, [focusSection, household, onFocused]);

  if (!user) {
    return (
      <section className="card">
        <div className="section-header">
          <h2>Settings</h2>
          <p>Please log in to manage your saved searches.</p>
        </div>
      </section>
    );
  }

  const row = (key, title, children) => (
    <Row key={key} id={key} title={title} summary={summary[key]} open={Boolean(openRows[key])} onToggle={() => toggle(key)}>
      {children}
    </Row>
  );

  return (
    <div className="settings-page">
      <Group title="Your search">
        {household && row("status", "Search status", <SearchStatus household={household} onChange={loadHousehold} />)}
        {row(
          "searches",
          "What you're looking for",
          <>
            <p className="settings-row-help">Agents' new listings that fit one of these are sent straight to you.</p>
            <BuyerSearches user={user} />
          </>
        )}
        {row(
          "musthaves",
          "Must-haves",
          <>
            <p className="settings-row-help">Your dealbreakers. Tick them off at each viewing to see which homes fall short.</p>
            <MustHaveSettings />
          </>
        )}
        {row(
          "commute",
          "Commute",
          <>
            <p className="settings-row-help">Where you travel to, so each home shows how long the journey takes.</p>
            <BuyerProfileSettings user={user} />
          </>
        )}
      </Group>

      <Group title="You and agents">
        {row(
          "position",
          "What agents see",
          <>
            <p className="settings-row-help">
              Agents prioritise buyers who can move quickly. Your position goes to the agents you book viewings or make
              offers with.
            </p>
            <BuyerPositionSettings />
            {household && (
              <>
                <h3 className="settings-row-subtitle">Agents you deal with</h3>
                <p className="settings-row-help">Choose which can see your position and status, and send you homes.</p>
                <AgentControls householdId={household.id} />
              </>
            )}
            <ValuationSettings />
          </>
        )}
        {row(
          "booking",
          "Your booking page",
          <>
            <p className="settings-row-help">
              Give agents this link instead of your number. They pick a free slot for a call or viewing, you accept it,
              and it goes in your calendar.
            </p>
            <BookingSettings user={user} />
          </>
        )}
      </Group>

      <Group title="Notifications">
        {row(
          "notifications",
          "Emails and alerts",
          <>
            <EmailPreferences user={user} />
            {isNativeApp && (
              <>
                <h3 className="settings-row-subtitle">On this phone</h3>
                <PushSettings />
              </>
            )}
          </>
        )}
      </Group>

      <Group title="Account">
        {household &&
          row(
            "household",
            "Household",
            <>
              <p className="settings-row-help">Everyone here shares one property list, calendar and notes.</p>
              <HouseholdMembers household={household} onChange={loadHousehold} />
            </>
          )}
        {/* Only for accounts that are also estate agents. */}
        {isAgent && (
          <div className="settings-row">
            <a className="settings-row-head settings-row-link" href="/agent">
              <span className="settings-row-text">
                <span className="settings-row-title">Agent area</span>
                <span className="settings-row-summary">Your listings, viewing times and bookings as an agent</span>
              </span>
              <span className="settings-chevron" aria-hidden="true">
                ›
              </span>
            </a>
          </div>
        )}
        {row(
          "account",
          "Log out or delete account",
          <div className="settings-account">
            {onLogOut && (
              <button type="button" className="secondary-button" onClick={onLogOut}>
                Log out of this device
              </button>
            )}
            {/* Kept apart, at the bottom, behind its own confirm step. */}
            {household && (
              <div className="settings-danger">
                <DeleteBuyerAccount household={household} />
              </div>
            )}
          </div>
        )}
      </Group>
    </div>
  );
}

export default SettingsView;

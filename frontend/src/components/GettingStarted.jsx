import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import BuyerSearches from "./BuyerSearches";
import BuyerPositionSettings from "./BuyerPositionSettings";
import BuyerProfileSettings from "./BuyerProfileSettings";
import { HouseholdMembers } from "./HouseholdSettings";

// First-run setup for a new household, at the top of Properties.
//
// 1. A three-card welcome the first time someone signs in on this device:
//    what ViewPal does for them, ending on "Set up my search".
// 2. The checklist. Each step ticks itself off from what's actually saved,
//    and opens its form in a panel right here (not a trip into Settings);
//    closing the panel comes back to the list with the tick. Search comes
//    first: it's what gets agents sending homes.
// The checklist disappears when everything's done or the buyer hides it
// (remembered per household on this device).

const STEPS = [
  {
    id: "search",
    title: "Tell us what you're looking for",
    text: "Postcodes, a distance from somewhere, or an area you draw. Agents' new listings that fit are sent straight to you.",
    action: "Set up my search",
  },
  {
    id: "position",
    title: "Add your buying position",
    text: "Mortgage agreed, nothing to sell? Agents take proceedable buyers more seriously, and every agent you book with sees it.",
    action: "Add it",
  },
  {
    id: "home",
    title: "Save a home you like",
    text: "Paste a link from Rightmove, Zoopla or OnTheMarket. We fill in the details for you to check.",
    action: "Add a home",
  },
  {
    id: "commute",
    title: "Add the places you travel to",
    text: "Work or school, so every home shows the journey time.",
    action: "Add places",
  },
  {
    id: "partner",
    title: "Invite your partner",
    text: "Optional. You'll share one list of homes, notes and calendar.",
    action: "Get the invite link",
    optional: true,
  },
];

const PANEL_HELP = {
  position: "Shared with the agents you book viewings or make offers with. You can change who sees it later in Settings.",
  commute: "Every home then shows how long the journey takes.",
};

const WELCOME = [
  {
    title: "Every home in one place",
    text: "Save homes from Rightmove, Zoopla or OnTheMarket with a link. Notes, photos, viewings and offers all live with the home.",
  },
  {
    title: "Agents come to you",
    text: "Tell us what you're looking for and agents on ViewPal send you new homes that fit. Book viewings at times that suit you, without a phone call.",
  },
  {
    title: "Show agents you're serious",
    text: "Add your buying position once. Every agent you book with sees you can proceed, so you're the buyer they call first.",
  },
];

// "Fiona at Foxtons" for a household an agent brought (migration 046).
function agentLabel(invitedBy) {
  if (!invitedBy?.first_name && !invitedBy?.agency) return null;
  return [invitedBy.first_name, invitedBy.agency].filter(Boolean).join(" at ");
}

// The welcome cards, with a personal first one when an agent brought them.
function welcomeCards(invitedBy) {
  const who = agentLabel(invitedBy);
  if (!who) return WELCOME;
  // "Fiona's", or "their" when we only have the agency.
  const theirs = invitedBy.first_name ? `${invitedBy.first_name}'s` : "their";
  const personal =
    invitedBy.source === "booking"
      ? {
          title: `${who} uses ViewPal`,
          text: `Set up your search and ${theirs} new listings that fit come straight to you, along with other agents'. Book your next viewing online, at a time that suits you.`,
        }
      : {
          title: `${who} invited you`,
          text: `ViewPal is free for buyers. Set up your search and ${theirs} new listings that fit come straight to you, along with other agents'. Book viewings online, without a phone call.`,
        };
  return [personal, ...WELCOME];
}

const hiddenKey = (householdId) => `gettingStartedHidden:${householdId}`;
const welcomeKey = (userId) => `welcomeSeen:${userId}`;

function readFlag(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function setFlag(key) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Private browsing: it just shows again next time.
  }
}

async function loadProgress() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [household, homes, searches, profile, position] = await Promise.all([
    supabase.rpc("my_household"),
    supabase.from("properties").select("id", { count: "exact", head: true }),
    supabase.from("buyer_searches").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("buyer_profiles").select("user_work_address, partner_work_address").maybeSingle(),
    supabase.from("buyer_positions").select("household_id").maybeSingle(),
  ]);
  if (household.error || !household.data) return null;

  return {
    user,
    household: household.data,
    householdId: household.data.id,
    done: {
      home: (homes.count || 0) > 0,
      search: (searches.count || 0) > 0,
      commute: Boolean(profile.data?.user_work_address || profile.data?.partner_work_address),
      position: Boolean(position.data),
      partner: (household.data.members || []).length > 1,
    },
  };
}

function WelcomeTour({ cards, onFinish, onSkip }) {
  const [index, setIndex] = useState(0);
  const card = cards[index];
  const last = index === cards.length - 1;
  return (
    <div className="modal-backdrop">
      <div className="modal-card welcome-tour" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
        <p className="welcome-kicker">Welcome to ViewPal</p>
        <h2 id="welcome-title">{card.title}</h2>
        <p className="welcome-text">{card.text}</p>
        <div className="welcome-dots" aria-label={`Step ${index + 1} of ${cards.length}`}>
          {cards.map((c, i) => (
            <span key={c.title} className={i === index ? "on" : ""} />
          ))}
        </div>
        <div className="welcome-actions">
          <button type="button" className="link-button" onClick={onSkip}>
            Skip
          </button>
          <div>
            {index > 0 && (
              <button type="button" className="secondary-button" onClick={() => setIndex(index - 1)}>
                Back
              </button>
            )}
            <button
              type="button"
              className="primary-button"
              onClick={() => (last ? onFinish() : setIndex(index + 1))}
            >
              {last ? "Set up my search" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SetupPanel({ step, progress, onClose, onHouseholdChange }) {
  // Escape closes it, as the button does.
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop">
      <div className="modal-card setup-panel" role="dialog" aria-modal="true" aria-labelledby="setup-panel-title">
        <div className="section-header">
          <div>
            <h3 id="setup-panel-title">{step.title}</h3>
            {PANEL_HELP[step.id] && <p>{PANEL_HELP[step.id]}</p>}
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>
            Done
          </button>
        </div>
        {step.id === "search" && <BuyerSearches user={progress.user} />}
        {step.id === "position" && <BuyerPositionSettings />}
        {step.id === "commute" && <BuyerProfileSettings user={progress.user} />}
        {step.id === "partner" && <HouseholdMembers household={progress.household} onChange={onHouseholdChange} />}
      </div>
    </div>
  );
}

function GettingStarted({ refreshKey, onAddHome }) {
  const [progress, setProgress] = useState(null);
  const [hidden, setHidden] = useState(true);
  const [welcome, setWelcome] = useState(false);
  const [panel, setPanel] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadProgress()
      .then((result) => {
        if (cancelled || !result) return;
        setProgress(result);
        setHidden(readHidden(result.householdId));
      })
      .catch((error) => console.error("Could not load getting-started progress:", error));
    return () => {
      cancelled = true;
    };
  }, [refreshKey, reload]);

  // The welcome: once per person on this device, only while setup isn't done.
  useEffect(() => {
    if (!progress) return;
    const required = STEPS.filter((s) => !s.optional);
    const allDone = required.every((s) => progress.done[s.id]);
    if (!allDone && !readHidden(progress.householdId) && !readFlag(welcomeKey(progress.user.id))) setWelcome(true);
  }, [progress]);

  const closePanel = useCallback(() => {
    setPanel(null);
    setReload((n) => n + 1);
  }, []);

  if (!progress) return null;

  function finishWelcome(openSearch) {
    setFlag(welcomeKey(progress.user.id));
    setWelcome(false);
    if (openSearch && !progress.done.search) setPanel("search");
  }

  const invitedBy = progress.household.invited_by;
  const tour = welcome && (
    <WelcomeTour cards={welcomeCards(invitedBy)} onFinish={() => finishWelcome(true)} onSkip={() => finishWelcome(false)} />
  );
  const who = agentLabel(invitedBy);
  // The search step names the agent who brought them.
  const stepText = (step) =>
    step.id === "search" && who
      ? `Postcodes, a distance from somewhere, or an area you draw. New listings from ${who} and other agents that fit are sent straight to you.`
      : step.text;
  const openStep = panel && STEPS.find((s) => s.id === panel);
  const setupPanel = openStep && (
    <SetupPanel step={openStep} progress={progress} onClose={closePanel} onHouseholdChange={() => setReload((n) => n + 1)} />
  );

  const required = STEPS.filter((s) => !s.optional);
  const doneCount = required.filter((s) => progress.done[s.id]).length;
  if (hidden || doneCount === required.length) {
    return (
      <>
        {tour}
        {setupPanel}
      </>
    );
  }
  const next = STEPS.find((s) => !s.optional && !progress.done[s.id]);

  function hide() {
    setFlag(hiddenKey(progress.householdId));
    setHidden(true);
  }

  return (
    <>
      {tour}
      {setupPanel}
      <section className="card getting-started" aria-labelledby="getting-started-title">
        <div className="section-header">
          <div>
            <h2 id="getting-started-title">Getting started</h2>
            <p>
              {doneCount} of {required.length} done. A few minutes now and the app does the
              watching for you.
            </p>
          </div>
          <button type="button" className="link-button" onClick={hide}>
            Hide
          </button>
        </div>

        <div className="getting-started-bar" aria-hidden="true">
          <span style={{ width: `${(doneCount / required.length) * 100}%` }} />
        </div>

        <ol className="getting-started-steps">
          {STEPS.map((step) => {
            const done = progress.done[step.id];
            return (
              <li key={step.id} className={done ? "done" : ""}>
                <span className="step-tick" aria-hidden="true">
                  {done ? "✓" : ""}
                </span>
                <div className="step-text">
                  <strong>
                    {step.title}
                    {done && <span className="visually-hidden"> (done)</span>}
                  </strong>
                  {!done && <p>{stepText(step)}</p>}
                </div>
                {!done && (
                  <button
                    type="button"
                    className={step === next ? "primary-button" : "secondary-button"}
                    onClick={() => (step.id === "home" ? onAddHome() : setPanel(step.id))}
                  >
                    {step.action}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}

function readHidden(householdId) {
  return readFlag(hiddenKey(householdId));
}

export default GettingStarted;

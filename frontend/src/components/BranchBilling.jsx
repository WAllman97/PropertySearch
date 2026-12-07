import { useEffect, useState } from "react";
import { postAuthed } from "../lib/api";
import { isNativeApp } from "../lib/platform";
import { friendlyError } from "../lib/errors";

// Agent portal -> Settings -> "Your plan" (migration 043, api/_lib/billing.js).
// Choose monthly, quarterly (the main one) or yearly and pay on Stripe's own
// page; manage the card, invoices or cancelling on Stripe's page too. Coming
// back from Stripe (/agent?billing=done&session_id=...) records the
// subscription straight away.
//
// In the iPhone app this only shows the plan: subscribing happens on the
// website, which keeps the app clear of Apple's in-app purchase rules.
//
// Founder branches (ticked on /admin) see the founder rate first: 3 months
// free, then £100 a month until month 12, then £149 a month.

const ORDER = ["quarter", "month", "year"];
const PER = { month: "a month", quarter: "a quarter", year: "a year" };
const dateText = (iso) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }) : "";
const pounds = (n) => `£${Number(n).toLocaleString("en-GB")}`;
// Today plus n calendar months, for "nothing charged until ...". A day the
// month doesn't have becomes its last day, as on the server (api/_lib/billing.js).
const monthsFromNow = (n) => {
  const d = new Date();
  const lastDay = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), lastDay), 12).toISOString();
};

async function api(body) {
  const response = await postAuthed("/api/agent-signup", body);
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Something went wrong");
  return result;
}

// Read (and clear) ?billing=... from the address, once.
function returnFromStripe() {
  const params = new URLSearchParams(window.location.search);
  const billing = params.get("billing");
  if (!billing) return null;
  const sessionId = params.get("session_id");
  params.delete("billing");
  params.delete("session_id");
  const rest = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  return { billing, sessionId };
}

export function cameBackFromStripe() {
  return new URLSearchParams(window.location.search).has("billing");
}

export default function BranchBilling() {
  const [state, setState] = useState(null); // { enabled, vat, prices, billing }
  const [choice, setChoice] = useState("quarter");
  // Founder branches can still pick a standard plan instead.
  const [showStandard, setShowStandard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const back = returnFromStripe();
    (async () => {
      // A failed check still shows the plan below it, not just the error.
      if (back?.billing === "done" && back.sessionId) {
        try {
          const confirmed = await api({ action: "billing_confirm", sessionId: back.sessionId });
          setMessage(
            confirmed.complete
              ? "You're subscribed. Thank you! A receipt is on its way from Stripe."
              : "Your payment is still going through. This page will show it once Stripe confirms."
          );
        } catch (err) {
          setError(friendlyError(err));
        }
      } else if (back?.billing === "cancelled") {
        setMessage("No payment was taken. You can subscribe whenever you're ready.");
      }
      try {
        // Back from Stripe's billing page: read Stripe again now, so a
        // cancellation or new card shows straight away.
        setState(await api({ action: "billing_status", fresh: back?.billing === "back" }));
      } catch (err) {
        setError(friendlyError(err));
        setState((current) => current || { enabled: false, failed: true });
      }
    })();
  }, []);

  async function go(action, extra = {}) {
    setBusy(true);
    setError("");
    try {
      const { url } = await api({ action, ...extra });
      window.location.assign(url);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  if (!state) return null;
  if (!state.enabled) {
    return state.failed ? (
      <section className="card agent-billing">
        <h3>Your plan</h3>
        <p className="booking-error">{error || "Couldn't load your plan."}</p>
      </section>
    ) : null;
  }

  const { billing, prices, vat } = state;
  const vatText = vat ? " + VAT" : "";
  const paying = billing.plan === "paying" && ["active", "trialing", "past_due"].includes(billing.status);
  const yearlySaving = prices.month.pounds * 12 - prices.year.pounds;

  const founder = prices.founder;
  const onFounderRate = paying && billing.founderUntil && new Date(billing.founderUntil) > new Date();
  let summary;
  if (paying && billing.status === "past_due") {
    summary = (
      <p className="booking-error">
        The last payment didn't go through. Stripe will try again; please update your card in Manage
        billing so viewings keep running.
      </p>
    );
  } else if (onFounderRate && billing.cancelling) {
    summary = (
      <p>
        <strong>Founder rate, cancelled</strong>: ends on {dateText(billing.renewsOn)}
        {billing.freeUntil ? " with nothing charged" : ""}. Changed your mind? Restart it in Manage billing.
      </p>
    );
  } else if (onFounderRate) {
    summary = (
      <p>
        <strong>Founder rate</strong>
        {billing.freeUntil
          ? `: free until ${dateText(billing.freeUntil)}, then ${pounds(founder.pounds)}${vatText} a month`
          : `: ${pounds(founder.pounds)}${vatText} a month`}{" "}
        until {dateText(billing.founderUntil)}, then {pounds(founder.thenPounds)}
        {vatText} a month.
      </p>
    );
  } else if (paying) {
    const price = prices[billing.interval];
    summary = (
      <p>
        <strong>Subscribed: {price?.label || "Active"}</strong>
        {price ? ` (${pounds(price.pounds)}${vatText} ${PER[billing.interval]})` : ""}.{" "}
        {billing.cancelling
          ? `Ends on ${dateText(billing.renewsOn)}; you can restart it in Manage billing.`
          : billing.renewsOn
            ? `Renews on ${dateText(billing.renewsOn)}.`
            : ""}
      </p>
    );
  } else if (billing.plan === "trial") {
    const ended = billing.trialEndsAt && new Date(billing.trialEndsAt) < new Date();
    summary = (
      <p>
        {ended
          ? "Your free trial has ended. Subscribe to keep taking bookings."
          : `Free trial until ${dateText(billing.trialEndsAt)}.`}
      </p>
    );
  } else if (billing.plan === "cancelled") {
    summary = <p>Your subscription has ended. Subscribe again any time.</p>;
  } else {
    summary = <p>Your branch is on the pilot: no charge yet.</p>;
  }

  // The iPhone app shows where the plan stands and nothing else: no prices,
  // no subscribe or manage steps, and no pointing to the website to pay
  // (App Store guideline 3.1.1). Billing stays on the website.
  if (isNativeApp) {
    const trialEnded = billing.plan === "trial" && billing.trialEndsAt && new Date(billing.trialEndsAt) < new Date();
    summary = (
      <p>
        {paying && billing.status === "past_due"
          ? "There's a problem with your branch's last payment."
          : paying
            ? billing.cancelling
              ? `Your branch's plan is active until ${dateText(billing.renewsOn)}.`
              : "Your branch's plan is active."
            : billing.plan === "trial"
              ? trialEnded
                ? "Your branch's free trial has ended."
                : `Free trial until ${dateText(billing.trialEndsAt)}.`
              : billing.plan === "cancelled"
                ? "Your branch's plan has ended."
                : "Your branch is on the pilot: no charge yet."}
      </p>
    );
  }

  return (
    <section className="card agent-billing">
      <h3>Your plan</h3>
      {message && (
        <p className="agent-status-message" role="status">
          {message}
        </p>
      )}
      {summary}

      {!paying && !isNativeApp && billing.founderOffer && (
        <div className="agent-billing-founder">
          <p className="agent-billing-founder-title">
            <span className="agent-billing-badge">Founder rate</span> Thank you for being one of our first
            branches
          </p>
          <p>
            <strong>{founder.freeMonths} months free</strong>, then {pounds(founder.pounds)}
            {vatText} a month until month {founder.untilMonth}, then {pounds(founder.thenPounds)}
            {vatText} a month. Cancel any time.
          </p>
          <p className="muted small">
            We'll take your card details now, but nothing is charged until{" "}
            {dateText(monthsFromNow(founder.freeMonths))}.
          </p>
          <button type="button" className="primary-button" disabled={busy} onClick={() => go("billing_checkout", { interval: "founder" })}>
            {busy ? "Opening secure payment..." : "Start my founder rate"}
          </button>
          {!showStandard && (
            <button type="button" className="link-button" onClick={() => setShowStandard(true)}>
              Or choose a standard plan
            </button>
          )}
        </div>
      )}

      {!paying &&
        !isNativeApp &&
        (billing.founderOffer && !showStandard ? null : (
          <>
            <div className="agent-billing-options" role="radiogroup" aria-label="How often to pay">
              {ORDER.map((key) => (
                <label key={key} className={`agent-billing-option${choice === key ? " selected" : ""}`}>
                  <input
                    type="radio"
                    name="billing-interval"
                    value={key}
                    checked={choice === key}
                    onChange={() => setChoice(key)}
                  />
                  <span className="agent-billing-label">
                    {prices[key].label}
                    {key === "quarter" && <span className="agent-billing-badge">Most popular</span>}
                  </span>
                  <strong>
                    {pounds(prices[key].pounds)}
                    {vatText}
                  </strong>
                  <span className="muted small">
                    {PER[key]}
                    {key === "year" && yearlySaving > 0 ? ` · save ${pounds(yearlySaving)}` : ""}
                  </span>
                </label>
              ))}
            </div>
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => go("billing_checkout", { interval: choice })}
            >
              {busy ? "Opening secure payment..." : `Subscribe ${prices[choice].label.toLowerCase()}`}
            </button>
            <p className="muted small">
              Per branch, however many agents use it. Payment is taken by Stripe; cancel any time from
              Manage billing.
            </p>
          </>
        ))}

      {billing.hasCustomer && !isNativeApp && (
        <button type="button" className="secondary-button" disabled={busy} onClick={() => go("billing_portal")}>
          Manage billing
        </button>
      )}
      {error && <p className="booking-error">{error}</p>}
    </section>
  );
}

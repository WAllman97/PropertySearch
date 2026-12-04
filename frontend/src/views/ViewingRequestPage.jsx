import { useEffect, useState } from "react";
import { apiUrl } from "../lib/platform";
import "./AgentPortal.css";

// /request/<token>: an agent who isn't on ViewPal answers a buyer's
// viewing request (migration 023). No login: the token is the private link
// from our email. Nothing changes until a button here is pressed, because
// mail scanners open links in emails by themselves.

const whenFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const when = (iso) => whenFormatter.format(new Date(iso));
const clockFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const clock = (iso) => clockFormatter.format(new Date(iso));

// The buyer can offer a range, "Thursday 10 December, 11:00-15:00"
// (migration 055): the agent picks the exact time in it, every 15 minutes
// with room for the whole viewing, and not in the past.
function rangeEnd(request, i) {
  return request.optionEnds?.[i] || null;
}
function timesInRange(request, i) {
  const end = rangeEnd(request, i);
  if (!end) return [];
  const step = 15 * 60000;
  const last = new Date(end).getTime() - request.durationMinutes * 60000;
  const out = [];
  for (let t = new Date(request.options[i]).getTime(); t <= last; t += step) {
    if (t > Date.now()) out.push(new Date(t).toISOString());
  }
  return out;
}
const optionLabel = (request, i) =>
  rangeEnd(request, i) ? `${when(request.options[i])}–${clock(rangeEnd(request, i))}` : when(request.options[i]);

async function call(body) {
  const response = await fetch(apiUrl("/api/viewings"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Something went wrong");
  return result;
}

// A single-use free-trial link made from this request (migration 034), or
// null if the agent is already on ViewPal or opted out.
async function trialInvite(token) {
  try {
    const response = await fetch(apiUrl("/api/agent-signup"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "request_invite", requestToken: token }),
    });
    const result = await response.json().catch(() => ({}));
    return response.ok && result.available && result.invite ? result.invite : null;
  } catch {
    return null;
  }
}

function ViewingRequestPage({ token }) {
  const params = new URLSearchParams(window.location.search);
  const [request, setRequest] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [pick, setPick] = useState(() => {
    const n = Number(params.get("pick"));
    return Number.isInteger(n) && n >= 0 && n < 3 ? n : null;
  });
  // The exact time picked within a range option.
  const [exact, setExact] = useState("");
  const [mode, setMode] = useState("confirm"); // confirm | propose | decline
  const [proposed, setProposed] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [stopping] = useState(() => params.get("stop") === "1");
  // After they confirm or suggest a time: the free-trial invite token.
  const [invite, setInvite] = useState(null);

  async function load() {
    try {
      const { request: data } = await call({ action: "request_details", token });
      setRequest(data);
    } catch (e) {
      setLoadError(e.message);
    }
  }

  // Came from a range's button in the email (?pick=1): start on its first time.
  useEffect(() => {
    if (request && pick !== null && !exact && rangeEnd(request, pick)) setExact(timesInRange(request, pick)[0] || "");
  }, [request, pick, exact]);

  useEffect(() => {
    load();
    // Runs once for this link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // They've just done the job by hand: the best moment to show how
  // ViewPal would save them the trouble. Made only now, so an invite
  // isn't created for every page view.
  useEffect(() => {
    if (done !== "confirmed" && done !== "proposed") return undefined;
    let live = true;
    trialInvite(token).then((value) => {
      if (live) setInvite(value);
    });
    return () => {
      live = false;
    };
  }, [done, token]);

  async function submit(event) {
    event.preventDefault();
    setError("");
    const body = { action: "respond_request", token, choice: mode, note };
    if (mode === "confirm") {
      if (pick === null) {
        setError("Pick one of the times.");
        return;
      }
      body.option = pick;
      if (rangeEnd(request, pick)) {
        if (!exact) {
          setError("Pick the exact time.");
          return;
        }
        body.start = exact;
      }
    }
    if (mode === "propose") {
      if (!proposed) {
        setError("Pick a date and time.");
        return;
      }
      body.proposedStart = new Date(proposed).toISOString();
    }
    setBusy(true);
    try {
      const result = await call(body);
      setDone(result.status);
      await load();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }

  async function optOut() {
    setBusy(true);
    try {
      await call({ action: "request_opt_out", token });
      await load();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }

  if (loadError) {
    return (
      <div className="booking-shell">
        <section className="card">
          <h2>This link isn't valid</h2>
          <p className="muted">{loadError}. If you were sent a viewing request, reply to that email to reach the buyer.</p>
        </section>
      </div>
    );
  }
  if (!request) {
    return (
      <div className="booking-shell">
        <p className="muted">Loading the request...</p>
      </div>
    );
  }

  const p = request.property;
  const open = ["pending", "proposed"].includes(request.status);
  const now = Date.now();

  return (
    <div className="booking-shell request-page">
      <header className="booking-header">
        <p className="eyebrow">Viewing request</p>
        <h1>{p.address}</h1>
        <p className="muted">
          {[p.price ? `£${p.price.toLocaleString("en-GB")}` : "", p.bedrooms ? `${p.bedrooms} bed` : ""]
            .filter(Boolean)
            .join(" · ")}
          {p.listingUrl && (
            <>
              {" · "}
              <a href={p.listingUrl} target="_blank" rel="noreferrer">
                View listing
              </a>
            </>
          )}
        </p>
      </header>

      <section className="card request-buyer">
        <h3>{request.buyerName}</h3>
        <p className="muted">
          {request.buyerPhone && <>{request.buyerPhone} · </>}
          {request.buyerEmail}
        </p>
        {request.position && <p className="request-position">✓ {request.position}</p>}
        {request.message && <p className="request-message">“{request.message}”</p>}
      </section>

      {stopping && !request.optedOut && (
        <section className="card">
          <h3>Stop viewing requests to this address?</h3>
          <p className="muted">Buyers will be asked to contact you directly instead.</p>
          <div className="agent-times-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={optOut}>
              Stop requests
            </button>
          </div>
        </section>
      )}
      {request.optedOut && (
        <section className="card">
          <p className="muted">You won't get more viewing requests through ViewPal at this address.</p>
        </section>
      )}

      {request.status === "confirmed" && (
        <section className="card request-result confirmed">
          <h3>{done === "confirmed" ? "Confirmed. Thank you." : "This viewing is confirmed"}</h3>
          <p>
            <strong>{when(request.confirmedStart)}</strong>, {request.durationMinutes} minutes. A calendar invite is
            on its way to you and to {request.buyerName}.
          </p>
        </section>
      )}
      {request.status === "declined" && (
        <section className="card request-result">
          <h3>{done === "declined" ? "Done. We've let the buyer know." : "You declined this request"}</h3>
        </section>
      )}
      {request.status === "cancelled" && (
        <section className="card request-result">
          <h3>The buyer withdrew this request</h3>
          <p className="muted">Nothing to do.</p>
        </section>
      )}
      {request.status === "proposed" && done === "proposed" && (
        <section className="card request-result">
          <h3>Sent. We've asked {request.buyerName} about {when(request.proposedStart)}.</h3>
          <p className="muted">You'll get a calendar invite if they accept.</p>
        </section>
      )}

      {open && done !== "proposed" && (
        <form className="card request-respond" onSubmit={submit}>
          {request.status === "proposed" && (
            <p className="muted">
              You suggested {when(request.proposedStart)}; the buyer hasn't answered yet. You can still pick one of their
              times or change your suggestion.
            </p>
          )}
          <div className="booking-kind" role="tablist">
            {[
              ["confirm", "Confirm a time"],
              ["propose", "Suggest another"],
              ["decline", "Can't do it"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={mode === value ? "primary" : ""}
                onClick={() => {
                  setMode(value);
                  setError("");
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "confirm" && (
            <fieldset className="request-options">
              <legend>Times that suit {request.buyerName} ({request.durationMinutes} minutes)</legend>
              {request.options.map((option, i) => {
                const range = rangeEnd(request, i);
                const times = range ? timesInRange(request, i) : [];
                const past = range ? !times.length : new Date(option).getTime() < now;
                return (
                  <div key={option} className={`request-option-wrap ${pick === i ? "selected" : ""}`}>
                    <label className={`request-option ${pick === i ? "selected" : ""} ${past ? "past" : ""}`}>
                      <input
                        type="radio"
                        name="pick"
                        disabled={past}
                        checked={pick === i}
                        onChange={() => {
                          setPick(i);
                          setExact(times[0] || "");
                        }}
                      />
                      <span>
                        {optionLabel(request, i)}
                        {range && <small className="request-option-range"> any time in this range</small>}
                      </span>
                      {past && <small>passed</small>}
                    </label>
                    {range && pick === i && !past && (
                      <label className="request-field request-exact">
                        What time?
                        <select value={exact} onChange={(e) => setExact(e.target.value)}>
                          {times.map((t) => (
                            <option key={t} value={t}>
                              {clock(t)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}

          {mode === "propose" && (
            <label className="request-field">
              Your suggested time
              <input type="datetime-local" step={900} value={proposed} onChange={(e) => setProposed(e.target.value)} />
            </label>
          )}

          <label className="request-field">
            {mode === "decline" ? "Reason (optional, shown to the buyer)" : "Note for the buyer (optional)"}
            <textarea
              rows={2}
              maxLength={500}
              placeholder={
                mode === "decline"
                  ? "e.g. Now under offer"
                  : "e.g. Meet outside, parking on the street"
              }
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          <div className="agent-times-actions">
            <button type="submit" className="primary-button" disabled={busy}>
              {busy
                ? "Sending..."
                : mode === "confirm"
                  ? pick === null
                    ? "Confirm"
                    : `Confirm ${when(rangeEnd(request, pick) ? exact || request.options[pick] : request.options[pick])}`
                  : mode === "propose"
                    ? "Suggest this time"
                    : "Decline the request"}
            </button>
          </div>
          {error && <p className="booking-error">{error}</p>}
        </form>
      )}

      {invite ? (
        <section className="card request-pitch">
          <h3>Let {request.buyerName} book you directly next time</h3>
          <p className="muted">
            This buyer uses ViewPal to book viewings. Join free for 14 days and their next booking lands in
            your diary. No code needed.
          </p>
          <a className="primary-button" href={`/agent?invite=${invite}`}>
            Start free trial
          </a>
        </section>
      ) : (
        <section className="card request-pitch">
          <h3>Book viewings without the back-and-forth</h3>
          <p className="muted">
            On ViewPal you set your viewing hours once, buyers who've saved your listings book themselves in,
            and you see their buying position before they arrive.
          </p>
          <a className="secondary-button" href="/agents">
            See how it works for agents
          </a>
        </section>
      )}

      {!request.optedOut && !stopping && (
        <p className="muted agent-auth-foot">
          Don't want requests like this? <a href={`/request/${token}?stop=1`}>Stop them</a>.
        </p>
      )}
    </div>
  );
}

export default ViewingRequestPage;

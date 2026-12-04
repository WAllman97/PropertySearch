import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { postAuthed } from "../lib/api";
import { friendlyError } from "../lib/errors";
import DayStrip from "./DayStrip";
import { liveSiteUrl } from "../lib/platform";
import {
  findAgentContact,
  findAnyAgentContact,
  lookupHomeAgentContact,
  lookupSharedAgentContact,
} from "../lib/agentContacts";

// Ask the agent for a viewing when they aren't on ViewPal (migration
// 023): pick up to three times, we email the agent a link to confirm one,
// suggest another or decline. Shown by ViewingSlots when a home has no
// bookable times.

const whenFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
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
// "Thu 4 Dec, 11:00" or a range, "Thu 4 Dec, 11:00–15:00" (migration 055).
const optionText = (request) =>
  request.options
    .map((o, i) => (request.option_ends?.[i] ? `${when(o)}–${clockFormatter.format(new Date(request.option_ends[i]))}` : when(o)))
    .join(" · ");

// "Rightmove" for a Rightmove link, and so on; "" if it's not a portal.
function portalName(url) {
  const u = String(url || "");
  if (/rightmove\.co\.uk/i.test(u)) return "Rightmove";
  if (/zoopla\.co\.uk/i.test(u)) return "Zoopla";
  if (/onthemarket\.com/i.test(u)) return "OnTheMarket";
  return "";
}

// Times are picked as a day (from a strip of the next two weeks) plus a
// "from" and "to" time, in the phone's own time zone, so the buyer can say
// "Thu 11am to 3pm" and the agent picks the exact time. "YYYY-MM-DD" / "HH:mm".
const pad = (n) => String(n).padStart(2, "0");
const dayKeyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (day, time) => new Date(`${day}T${time}`);
const TIMES = [];
for (let h = 8; h <= 20; h++) TIMES.push(`${pad(h)}:00`, `${pad(h)}:30`);
const END_TIMES = [...TIMES.slice(1), "21:00"];
const minutesOf = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
// Ends at least an hour after the start ("" = just the one time).
const endsFor = (from) => END_TIMES.filter((t) => minutesOf(t) >= minutesOf(from) + 60);
const timeLabel = (t) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${pad(m)}` : ""}${h < 12 ? "am" : "pm"}`;
};
const pickedDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

// Times still possible that day: at least two hours from now (as the API asks).
function timesFor(day) {
  const soonest = Date.now() + 2 * 3600000;
  return TIMES.filter((t) => at(day, t).getTime() >= soonest);
}

// Weekends late morning to mid afternoon, weekdays after work.
function defaultPick(day) {
  const options = timesFor(day);
  const weekend = [0, 6].includes(at(day, "12:00").getDay());
  const [want, until] = weekend ? ["11:00", "15:00"] : ["17:30", "20:00"];
  const from = options.includes(want) ? want : options[0];
  const ends = endsFor(from);
  return { day, from, to: ends.includes(until) ? until : ends[ends.length - 1] || "" };
}

// The next 14 days that still have a time left.
function requestDays() {
  const out = [];
  const d = new Date();
  for (let i = 0; i < 15 && out.length < 14; i++) {
    const key = dayKeyOf(d);
    if (timesFor(key).length) out.push({ key, date: at(key, "12:00") });
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function RequestForm({ property, onSent, onCancel }) {
  const [form, setForm] = useState(() => ({
    agentEmail: "",
    agentName: "",
    // Two evenings (or weekend mornings) a few days out, to change or add to.
    picks: requestDays()
      .slice(2, 4)
      .map((d) => defaultPick(d.key)),
    duration: 30,
    phone: (() => {
      try {
        return localStorage.getItem("viewing-phone") || "";
      } catch {
        return "";
      }
    })(),
    message: "",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // No agent email: the ready message for the buyer to send themselves.
  const [share, setShare] = useState(null); // { url, text, copied? }

  // Where the email came from, when ViewPal filled it in, and the agent's
  // phone if anyone has it.
  const [found, setFound] = useState({ shared: null, phone: "", looked: false });
  const [agentSet, setAgentSet] = useState(false);

  // Fill in the agent from the home's notes, then the household's other
  // homes, then ViewPal's shared address book (migration 051).
  useEffect(() => {
    let live = true;
    supabase
      .from("property_notes")
      .select("estate_agent, estate_agent_email, estate_agent_phone")
      .eq("property_id", property.id)
      .maybeSingle()
      .then(async ({ data }) => {
        if (!live) return;
        const name = data?.estate_agent || "";
        // The agent running this exact home first (053), then the branch.
        const home = data?.estate_agent_email ? null : await lookupHomeAgentContact(property.id);
        const known = home
          ? { email: home.email, phone: data?.estate_agent_phone || home.phone, shared: home }
          : name
            ? await findAnyAgentContact(name, { email: data?.estate_agent_email, phone: data?.estate_agent_phone })
            : { email: data?.estate_agent_email || "", phone: data?.estate_agent_phone || "", shared: null };
        if (!live) return;
        setForm((f) => ({
          ...f,
          agentEmail: f.agentEmail || known.email || "",
          agentName: f.agentName || name,
        }));
        setFound({ shared: known.shared, phone: known.phone || "", looked: true });
        // Known agent: show who it goes to as text (long agency names don't
        // fit an input on a phone), with Change to edit.
        if (known.email) setAgentSet(true);
      });
    return () => {
      live = false;
    };
  }, [property.id]);

  // Still no email: look the agent's name up once typed.
  async function lookUpTyped() {
    if (form.agentEmail.trim() || !form.agentName.trim()) return;
    const shared = await lookupSharedAgentContact(form.agentName);
    if (shared?.phone && !shared.email) setFound((s) => ({ ...s, phone: s.phone || shared.phone }));
    if (!shared?.email) return;
    setForm((f) => (f.agentEmail ? f : { ...f, agentEmail: shared.email }));
    setFound((s) => ({ ...s, shared, phone: s.phone || shared.phone }));
  }

  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const days = requestDays();
  const [moreNote, setMoreNote] = useState(false);
  function toggleDay(day) {
    setError("");
    const picked = form.picks.some((p) => p.day === day);
    if (picked) {
      setForm({ ...form, picks: form.picks.filter((p) => p.day !== day) });
      return;
    }
    if (form.picks.length >= 3) {
      setError("You can pick up to three days. Tap a picked day to remove it.");
      return;
    }
    const picks = [...form.picks, defaultPick(day)].sort((a, b) => a.day.localeCompare(b.day));
    setForm({ ...form, picks });
  }
  // A later start drops an end that's no longer an hour after it.
  const setPick = (day, key) => (event) =>
    setForm({
      ...form,
      picks: form.picks.map((p) => {
        if (p.day !== day) return p;
        const next = { ...p, [key]: event.target.value };
        if (key === "from" && next.to && !endsFor(next.from).includes(next.to)) next.to = endsFor(next.from)[0] || "";
        return next;
      }),
    });

  async function submit(event) {
    event.preventDefault();
    setError("");
    const options = form.picks.map((p) => at(p.day, p.from).toISOString());
    const optionEnds = form.picks.map((p) => (p.to ? at(p.day, p.to).toISOString() : null));
    if (!options.length) {
      setError("Tap at least one day that suits you.");
      return;
    }
    try {
      localStorage.setItem("viewing-phone", form.phone);
    } catch {
      // Private mode: just don't remember it.
    }
    setBusy(true);
    let response;
    let result;
    try {
      response = await postAuthed("/api/viewings", {
        action: "request",
        propertyId: property.id,
        agentEmail: form.agentEmail,
        agentName: form.agentName,
        options,
        optionEnds,
        durationMinutes: Number(form.duration),
        phone: form.phone,
        message: form.message,
      });
      result = await response.json().catch(() => ({}));
    } catch (err) {
      // Network dropped: show why instead of a button stuck on "Sending...".
      setError(friendlyError(err));
      return;
    } finally {
      setBusy(false);
    }
    if (!response.ok) {
      setError(result.error || "Could not send the request");
      return;
    }
    if (result.shareText) {
      setShare({ url: result.shareUrl, text: result.shareText, requestId: result.requestId });
      return;
    }
    onSent();
  }

  // How the buyer sent it themselves (migration 054), so /admin can see
  // which agents we still need an email for. Never blocks the buyer.
  function noteSent(via) {
    if (!share?.requestId) return;
    supabase.rpc("mark_request_shared", { p_request: share.requestId, p_via: via }).then(
      () => {},
      () => {}
    );
  }

  async function shareIt() {
    try {
      if (navigator.share) {
        await navigator.share({ text: share.text });
        noteSent("share");
        return;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
    copyIt();
  }

  async function copyIt() {
    try {
      await navigator.clipboard.writeText(share.text);
      setShare({ ...share, copied: true });
      noteSent("copy");
    } catch {
      setError("Couldn't copy. Press and hold the message to copy it.");
    }
  }

  // One tap: copy the message and open the listing, ready to paste into the
  // portal's "Email agent" form. The window opens in the same tap (a popup
  // opened after waiting would be blocked); the copy finishes alongside it.
  function copyAndOpen() {
    navigator.clipboard?.writeText(share.text).then(
      () => setShare((s) => ({ ...s, copied: true, opened: true })),
      () => setShare((s) => ({ ...s, opened: true }))
    );
    noteSent("copy_open");
    window.open(property.listing_url, "_blank", "noopener");
  }

  // Sent without an email: hand it over to the buyer to send.
  if (share) {
    const portal = portalName(property.listing_url);
    return (
      <div className="viewing-request-form viewing-request-share">
        <p>
          <strong>Your request is ready.</strong>{" "}
          {portal
            ? `We don't have this agent's email yet. Tap below: we copy your message and open ${portal}, then paste it into the "Email agent" or "Request viewing" box.`
            : "We don't have this agent's email yet. Send it by WhatsApp, text or email."}{" "}
          The agent confirms a time in one tap, and it goes in your calendar.
        </p>
        {portal && (
          <button type="button" className="primary-button viewing-request-copy-open" onClick={copyAndOpen}>
            Copy message and open {portal}
          </button>
        )}
        {share.opened && (
          <p className="viewing-request-found">
            {share.copied ? "Copied. " : "Couldn't copy automatically: press and hold the message below to copy it. "}
            Paste it into the agent's message box on {portal}, then come back here.
          </p>
        )}
        <textarea readOnly rows={6} value={share.text} onFocus={(e) => e.target.select()} />
        <div className="viewing-request-actions">
          <button type="button" className={portal ? "secondary-button" : "primary-button"} onClick={shareIt}>
            Share
          </button>
          <button type="button" className="secondary-button" onClick={copyIt}>
            {share.copied ? "Copied" : "Copy message"}
          </button>
          <button type="button" className="link-button" onClick={onSent}>
            Done
          </button>
        </div>
        {error && <p className="booking-error">{error}</p>}
      </div>
    );
  }

  return (
    <form className="viewing-request-form" onSubmit={submit}>
      <p className="viewing-note">
        The agent gets your times and confirms one with a tap, or suggests another, and it goes in your
        calendar. They see your name, email and phone, and your buying position if you share it with
        agents.
      </p>
      {agentSet && form.agentEmail.trim() ? (
        <div className="viewing-request-agent">
          <span className="muted small">Sending to</span>
          <strong>{form.agentName.trim() || "The agent"}</strong>
          <span className="viewing-request-agent-email">{form.agentEmail}</span>
          <button type="button" className="link-button" onClick={() => setAgentSet(false)}>
            Change
          </button>
        </div>
      ) : (
        <div className="viewing-request-grid">
          <label>
            Agent's email <span className="viewing-request-optional">(optional)</span>
            <input
              type="email"
              maxLength={254}
              placeholder="name@agency.co.uk"
              value={form.agentEmail}
              onChange={set("agentEmail")}
            />
          </label>
          <label>
            Agent's name or agency
            <input maxLength={100} value={form.agentName} onChange={set("agentName")} onBlur={lookUpTyped} />
          </label>
        </div>
      )}
      {found.shared && form.agentEmail === found.shared.email && (
        <p className="muted small viewing-request-found">
          {found.shared.source === "listing_agent"
            ? `Filled in by ViewPal: ${found.shared.label} listed this home on ViewPal.`
            : found.shared.source === "listing_answered"
              ? "Filled in by ViewPal: the agent who answered another buyer's request for this home."
              : found.shared.source === "viewpal"
            ? `Filled in by ViewPal: ${found.shared.label} is on ViewPal.`
            : found.shared.source === "directory"
              ? "Filled in by ViewPal: the branch's published email."
              : "Filled in by ViewPal: this branch has answered viewing requests at this address."}
        </p>
      )}
      {found.looked && !form.agentEmail.trim() && (
        <div className="viewing-request-find">
          <span className="muted small">
            No email for this agent yet. You can still send it: we'll give you a message to paste into the listing.
          </span>
          {form.agentName.trim() && (
            <a
              className="secondary-button"
              href={`https://www.google.com/search?q=${encodeURIComponent(`${form.agentName} estate agent email`)}`}
              target="_blank"
              rel="noreferrer"
            >
              Find their email
            </a>
          )}
          {found.phone && (
            <a className="secondary-button" href={`tel:${found.phone.replace(/\s+/g, "")}`}>
              Call {found.phone}
            </a>
          )}
        </div>
      )}
      <fieldset className="viewing-request-times">
        <legend>When suits you? Tap up to three days, then give a time or a range</legend>
        <DayStrip
          label="Days that suit you"
          days={days}
          isSelected={(key) => form.picks.some((p) => p.day === key)}
          onPick={toggleDay}
        />
        {form.picks.map((p) => {
          const dayText = pickedDay.format(at(p.day, "12:00"));
          return (
            <div key={p.day} className="viewing-request-pick">
              <span className="viewing-request-pick-day">{dayText}</span>
              <span className="viewing-request-pick-times">
                <select value={p.from} onChange={setPick(p.day, "from")} aria-label={`From, on ${dayText}`}>
                  {timesFor(p.day).map((t) => (
                    <option key={t} value={t}>
                      {timeLabel(t)}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true">to</span>
                <select value={p.to} onChange={setPick(p.day, "to")} aria-label={`Until, on ${dayText}`}>
                  <option value="">only then</option>
                  {endsFor(p.from).map((t) => (
                    <option key={t} value={t}>
                      {timeLabel(t)}
                    </option>
                  ))}
                </select>
              </span>
              <button type="button" className="link-button" onClick={() => toggleDay(p.day)} aria-label={`Remove ${dayText}`}>
                Remove
              </button>
            </div>
          );
        })}
      </fieldset>
      <div className="viewing-request-grid">
        <label>
          Length
          <select value={form.duration} onChange={set("duration")}>
            {[15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <label>
          Your phone (for the agent)
          <input type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={set("phone")} />
        </label>
      </div>
      {moreNote || form.message ? (
        <label className="viewing-request-message">
          Message <span className="viewing-request-optional">(optional)</span>
          <textarea
            rows={3}
            maxLength={500}
            placeholder="e.g. First-time buyers, mortgage agreed in principle"
            value={form.message}
            onChange={set("message")}
          />
        </label>
      ) : (
        <button type="button" className="link-button viewing-request-add-note" onClick={() => setMoreNote(true)}>
          + Add a message
        </button>
      )}
      <div className="viewing-request-actions">
        <button type="submit" className="primary-button" disabled={busy}>
          {busy ? "Sending..." : form.agentEmail.trim() ? "Send request" : "Create request"}
        </button>
        <button type="button" className="link-button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && <p className="booking-error">{error}</p>}
    </form>
  );
}

// Invite the home's agent to ViewPal (migration 034): they get a
// single-use link for a 14-day free trial, and once they join the buyer can
// book their times straight in. With no email for the agent, the buyer gets
// the link to send themselves.
function InviteAgent({ property, request }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: request?.agent_email || "", name: request?.agent_name || "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(""); // what to say once it's sent
  const [share, setShare] = useState(null); // { text, copied? }
  const [fallback, setFallback] = useState(null); // the link to share when our email failed

  // Fill in the agent from the home's notes, like the request form.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    supabase
      .from("property_notes")
      .select("estate_agent, estate_agent_email")
      .eq("property_id", property.id)
      .maybeSingle()
      .then(async ({ data }) => {
        if (!live || !data) return;
        const known = !data.estate_agent_email && data.estate_agent ? await findAgentContact(data.estate_agent) : null;
        if (!live) return;
        setForm((f) => ({
          email: f.email || data.estate_agent_email || known?.email || "",
          name: f.name || data.estate_agent || "",
        }));
      });
    return () => {
      live = false;
    };
  }, [open, property.id]);

  async function send(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setFallback(null);
    try {
      const response = await postAuthed("/api/agent-signup", {
        action: "send_invite",
        propertyId: property.id,
        agentEmail: form.email,
        agentName: form.name,
        viewingRequestId: request?.id,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || "Could not send the invite");
      } else if (form.email.trim() && result.emailed === false) {
        // Our email didn't go: say so, rather than "Invite sent".
        setError("Couldn't send the invite. Try again, or share the link yourself.");
        setFallback(result.shareText ? { text: result.shareText } : null);
      } else if (result.shareText) {
        setShare({ text: result.shareText });
      } else if (result.already) {
        setDone("You've already invited this agent. Their link lasts 30 days.");
      } else {
        setDone("Invite sent. Once they join, you can book their times straight in.");
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function shareIt() {
    try {
      if (navigator.share) {
        await navigator.share({ text: share.text });
        return;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(share.text);
      setShare({ ...share, copied: true });
    } catch {
      setError("Couldn't copy. Press and hold the message to copy it.");
    }
  }

  if (done) return <p className="viewing-note">{done}</p>;

  if (share) {
    return (
      <div className="viewing-request-form viewing-request-share">
        <p>
          <strong>Your invite is ready.</strong> Send it to the agent by WhatsApp, text or the listing's contact form.
        </p>
        <textarea readOnly rows={5} value={share.text} onFocus={(e) => e.target.select()} />
        <div className="viewing-request-actions">
          <button type="button" className="primary-button" onClick={shareIt}>
            {share.copied ? "Copied" : "Share"}
          </button>
          <button type="button" className="link-button" onClick={() => setDone("Invite ready. Once they join, you can book their times straight in.")}>
            Done
          </button>
        </div>
        {error && <p className="booking-error">{error}</p>}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="viewing-slots-head">
        <span className="viewing-note">Want to book this agent in one tap next time?</span>
        <button type="button" className="link-button" onClick={() => setOpen(true)}>
          Invite this agent to ViewPal
        </button>
      </div>
    );
  }

  return (
    <form className="viewing-request-form" onSubmit={send}>
      <p className="viewing-note">
        We'll email the agent a free 14-day trial, from ViewPal, mentioning your first name and this home.
      </p>
      <div className="viewing-request-grid">
        <label>
          Agent's email (if you have it)
          <input
            type="email"
            maxLength={254}
            placeholder="Leave blank and we'll give you a link to send"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Agent's name or agency
          <input maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
      </div>
      <div className="viewing-request-actions">
        <button type="submit" className="primary-button" disabled={busy}>
          {busy ? "Sending..." : form.email.trim() ? "Send invite" : "Create invite link"}
        </button>
        <button type="button" className="link-button" onClick={() => setOpen(false)}>
          Cancel
        </button>
        {fallback && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setError("");
              setShare(fallback);
            }}
          >
            Share the link instead
          </button>
        )}
      </div>
      {error && <p className="booking-error">{error}</p>}
    </form>
  );
}

function ViewingRequest({ property, request, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const agent = request?.agent_name || request?.agent_email || "the agent";

  async function act(body, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    try {
      const response = await postAuthed("/api/viewings", body);
      const result = await response.json().catch(() => ({}));
      if (!response.ok) setError(result.error || "Something went wrong");
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const stop = (event) => event.stopPropagation();
  const live = request && ["pending", "proposed"].includes(request.status);
  const upcoming = request?.status === "confirmed" && new Date(request.confirmed_start) > new Date();

  if (live || upcoming) {
    return (
      <div className="viewing-slots viewing-request" onClick={stop}>
        {request.status === "pending" && (
          <div className="viewing-request-status">
            <span>
              <span className="request-chip waiting">Waiting for the agent</span> Sent to {agent}:{" "}
              {optionText(request)}
            </span>
            {/* Sent by the buyer themselves: let them send the link again. */}
            {!request.agent_email && (
              <button
                type="button"
                className="link-button"
                onClick={async () => {
                  // Buyers can't read request links (032); 055 hands back
                  // this one, which they were given when they made it.
                  const { data: token } = await supabase.rpc("my_request_link", { p_request: request.id });
                  if (!token) {
                    setError("Couldn't get the link. Withdraw and make the request again.");
                    return;
                  }
                  const text = `Hi, I'd like to view ${property.address}. Times that suit me: ${optionText(request)}. You can confirm one in one tap here, no account needed: ${liveSiteUrl}/request/${token}`;
                  try {
                    if (navigator.share) await navigator.share({ text });
                    else {
                      await navigator.clipboard.writeText(text);
                      setInfo("Message copied. Paste it to the agent.");
                    }
                  } catch {
                    // Cancelled the share sheet: nothing to do.
                  }
                }}
              >
                Send again
              </button>
            )}
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => act({ action: "cancel_request", requestId: request.id }, "Withdraw this request? The agent will be told.")}
            >
              Withdraw
            </button>
          </div>
        )}
        {request.status === "proposed" && (
          <div className="viewing-request-status">
            <span>
              <span className="request-chip proposed">New time suggested</span> {agent} suggests{" "}
              <strong>{when(request.proposed_start)}</strong>
              {request.agent_note ? ` · “${request.agent_note}”` : ""}
            </span>
            <span className="viewing-request-buttons">
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => act({ action: "accept_proposal", requestId: request.id })}
              >
                Accept
              </button>
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => act({ action: "cancel_request", requestId: request.id }, "Decline this time? The agent will be told.")}
              >
                Decline
              </button>
            </span>
          </div>
        )}
        {upcoming && (
          <div className="viewing-booked">
            <span>
              <strong>Viewing confirmed</strong> {when(request.confirmed_start)} · {agent}
              {request.agent_note ? ` · “${request.agent_note}”` : ""}
            </span>
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => act({ action: "cancel_request", requestId: request.id }, "Cancel this viewing? The agent will be emailed.")}
            >
              Cancel
            </button>
          </div>
        )}
        {error && <p className="booking-error">{error}</p>}
        {info && <p className="muted small viewing-request-found">{info}</p>}
        <InviteAgent property={property} request={request} />
      </div>
    );
  }

  return (
    <div className="viewing-slots viewing-request" onClick={stop}>
      {!open ? (
        <div className="viewing-slots-head">
          <span>
            {request?.status === "declined" ? (
              <>
                <span className="request-chip declined">Declined</span> {agent} couldn't do a viewing
                {request.agent_note ? `: “${request.agent_note}”` : "."}
              </>
            ) : (
              <>
                <strong>Request a viewing</strong> · send the agent times that suit you
              </>
            )}
          </span>
          <button type="button" className="primary-button viewing-request-button" onClick={() => setOpen(true)}>
            {request?.status === "declined" ? "Try other times" : "Request times"}
          </button>
        </div>
      ) : (
        <RequestForm
          property={property}
          onSent={() => {
            setOpen(false);
            onChanged();
          }}
          onCancel={() => setOpen(false)}
        />
      )}
      {!open && <InviteAgent property={property} request={request} />}
    </div>
  );
}

export default ViewingRequest;

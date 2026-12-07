import { useEffect, useState } from "react";
import { apiUrl } from "../lib/platform";
import "./AgentPortal.css";
import { COMPANY_LINE } from "../lib/company";
import HumanCheck, { humanCheckOn } from "../components/HumanCheck";

// Public page for estate agents: /agents. What they get, how it works, and
// how to join (agents sign up at /agent with their agency's code).

const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || "";

const BENEFITS = [
  {
    icon: "📅",
    title: "Viewings that book themselves",
    text: "Publish the times you can show a home. Buyers who've saved it book straight in. You get their details and a calendar invite, and they get a reminder the day before.",
  },
  {
    icon: "✅",
    title: "Know who can proceed",
    text: "Buyers share their position before they turn up: mortgage agreed, nothing to sell, solicitor ready. They can attach their agreement in principle or proof of funds for you to open.",
  },
  {
    icon: "📣",
    title: "New listings to the right buyers",
    text: "Send a listing to buyers whose search it fits, by postcode, distance or an area they drew. You see how many it reaches before you send. Who they are stays private until they book.",
  },
  {
    icon: "🤝",
    title: "Offers confirmed in one tap",
    text: "When a buyer says you've accepted their offer, you're asked to confirm it. One tap keeps everyone's records straight.",
  },
];

const STEPS = [
  ["Add a listing", "Paste its Rightmove, Zoopla or OnTheMarket link and the postcode. No feed to set up."],
  ["Add viewing times", "Private slots or an open house. Share the booking link anywhere you like."],
  ["Buyers book", "You see each buyer's position next to their booking, and it lands in your calendar."],
];

const FAQS = [
  [
    "Is this another property portal?",
    "No. Keep listing where you do now. ViewPal is where buyers organise their search, so your viewing times and listings reach buyers who are already looking.",
  ],
  [
    "Do buyers see my phone number?",
    "Only if you add it, and only buyers who book a viewing with you see it.",
  ],
  [
    "What does it cost?",
    "Nothing during the pilot in south-west London. We'll talk to you before anything changes.",
  ],
  [
    "Can colleagues use it?",
    "Yes. Tell us how many people at your branch need access and each signs up with your branch's code, with their own login. Need more later? They can request a place from the sign-up page.",
  ],
];

// "Buyers searching your area": public totals from /api/lookup (action
// "demand", migration 049). A district shows a number only with 5+ buyers.
async function fetchDemand(district) {
  const response = await fetch(apiUrl("/api/lookup"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "demand", district: district || undefined }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Buyer numbers aren't available right now.");
  return body;
}

function BuyerDemandLookup() {
  const [overview, setOverview] = useState(undefined);
  const [district, setDistrict] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // undefined: loading; null: unavailable (e.g. before migration 049), so
  // the section stays hidden rather than showing an error to agents.
  useEffect(() => {
    fetchDemand().then(setOverview).catch(() => setOverview(null));
  }, []);

  async function lookUp(event) {
    event.preventDefault();
    const d = district.toUpperCase().replace(/\s/g, "");
    if (!/^[A-Z]{1,2}[0-9][0-9A-Z]?$/.test(d)) {
      setError("Enter a postcode district, like SW18.");
      setResult(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setResult(await fetchDemand(d));
    } catch (e) {
      setError(e.message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  if (!overview) return null;

  return (
    <section className="card agents-demand">
      <h2>Buyers searching your area</h2>
      <p>
        {overview.total
          ? `${overview.total} active buyers are house-hunting on ViewPal right now. `
          : ""}
        Enter your branch's postcode district to see how many are looking there.
      </p>
      <form className="agents-demand-form" onSubmit={lookUp}>
        <label className="visually-hidden" htmlFor="demand-district">
          Postcode district
        </label>
        <input
          id="demand-district"
          value={district}
          onChange={(e) => setDistrict(e.target.value)}
          placeholder="e.g. SW18"
          maxLength={8}
          autoComplete="postal-code"
        />
        <button type="submit" className="primary-button" disabled={busy}>
          {busy ? "Checking…" : "Check"}
        </button>
      </form>
      {error && <p className="booking-error">{error}</p>}
      {result && (
        <p className="agents-demand-result" role="status">
          {result.buyers ? (
            <>
              <strong>{result.buyers} active buyers</strong> are searching {result.district}
              {result.ready_pct != null && <>, and {result.ready_pct}% of those sharing their position are ready to proceed</>}
              .
            </>
          ) : (
            <>
              Fewer than {result.min_n} buyers are searching {result.district} so far. Join now and
              you're the first agent they'll see there.
            </>
          )}
        </p>
      )}
      {overview.top?.length > 0 && (
        <>
          <h3>Busiest districts</h3>
          <ul className="agents-demand-top">
            {overview.top.map((t) => (
              <li key={t.district}>
                <span>{t.district}</span>
                <strong>{t.buyers} buyers</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted">
        Active in the last 30 days, with a search covering the district. Totals only: no buyer is
        ever identified.
      </p>
    </section>
  );
}

// "Request access": an agent with no code sends their details to us, and we
// reply with their branch's code (api/agent-signup.js, request_access).
function RequestAccess({ mailto }) {
  const [form, setForm] = useState({ name: "", agency: "", branch: "", email: "", phone: "", people: "", website: "" });
  const [state, setState] = useState("idle"); // idle | sending | sent
  const [error, setError] = useState("");
  const [humanToken, setHumanToken] = useState("");
  const [humanReset, setHumanReset] = useState(0);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setState("sending");
    setError("");
    try {
      const response = await fetch(apiUrl("/api/agent-signup"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_access", ...form, humanToken: humanToken || undefined }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Your request didn't send. Please try again.");
      setState("sent");
    } catch (err) {
      setError(err.message);
      setState("idle");
      setHumanReset((n) => n + 1);
    }
  }

  if (state === "sent") {
    return (
      <p className="agents-request-sent" role="status">
        <strong>Thanks, {form.name.split(" ")[0]}.</strong> We'll email your branch's code to{" "}
        {form.email}, usually the same working day.
      </p>
    );
  }

  return (
    <form className="booking-form agents-request" onSubmit={submit}>
      <div className="booking-form-grid">
        <label>
          Your name *
          <input required maxLength={100} autoComplete="name" value={form.name} onChange={update("name")} />
        </label>
        <label>
          Work email *
          <input
            required
            type="email"
            maxLength={254}
            autoComplete="email"
            value={form.email}
            onChange={update("email")}
          />
        </label>
        <label>
          Agency *
          <input required maxLength={100} autoComplete="organization" value={form.agency} onChange={update("agency")} />
        </label>
        <label>
          Branch
          <input maxLength={100} placeholder="e.g. Wandsworth" value={form.branch} onChange={update("branch")} />
        </label>
        <label>
          Phone
          <input type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={update("phone")} />
        </label>
        <label>
          How many people need access
          <input inputMode="numeric" maxLength={4} placeholder="e.g. 3" value={form.people} onChange={update("people")} />
        </label>
      </div>
      {/* Honeypot: hidden from people, filled in by some bots. */}
      <input
        className="visually-hidden"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={form.website}
        onChange={update("website")}
      />
      <HumanCheck onToken={setHumanToken} resetKey={humanReset} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="primary-button"
        disabled={state === "sending" || (humanCheckOn && !humanToken)}
      >
        {state === "sending" ? "Sending..." : "Request access"}
      </button>
      {mailto && (
        <p className="muted">
          Or <a href={mailto}>email us</a>.
        </p>
      )}
    </form>
  );
}

function AgentsPage() {
  const mailto = CONTACT_EMAIL
    ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(
        "ViewPal sign-up code for agents"
      )}&body=${encodeURIComponent(
        "Hello,\n\nI'd like a sign-up code for our branch.\n\nAgency:\nBranch:\nHow many people need access:\nYour name:\nPhone:\n"
      )}`
    : null;

  return (
    <div className="booking-shell agents-page">
      <header className="booking-header agents-hero">
        <p className="eyebrow">ViewPal for estate agents</p>
        <h1>Proceedable buyers, booked into your viewings</h1>
        <p className="agents-lead">
          Buyers in your area already use ViewPal to save homes and plan viewings. Add your
          listings and the times you can show them, and the buyers who are ready to move book
          themselves in.
        </p>
        <div className="agents-cta">
          <a className="primary-button" href="/agent?mode=signup">
            Sign up with your branch's code
          </a>
          <a className="secondary-button" href="/agent">
            Log in
          </a>
        </div>
      </header>

      <BuyerDemandLookup />

      <section className="agents-benefits">
        {BENEFITS.map((b) => (
          <div key={b.title} className="card agents-benefit">
            <span className="agents-benefit-icon" aria-hidden="true">
              {b.icon}
            </span>
            <h3>{b.title}</h3>
            <p>{b.text}</p>
          </div>
        ))}
      </section>

      <section className="card">
        <h2>How it works</h2>
        <ol className="agents-steps">
          {STEPS.map(([title, text], i) => (
            <li key={title}>
              <span className="agents-step-number" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <strong>{title}</strong>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="card" id="get-a-code">
        <h2>Get your branch's code</h2>
        <p>
          Sign-up is by invitation so buyers only ever see real agents' times. Each branch gets
          its own code for the number of people who need access. Tell us who you are and we'll
          email yours.
        </p>
        <RequestAccess mailto={mailto} />
      </section>

      <section className="card">
        <h2>Questions</h2>
        <dl className="agents-faq">
          {FAQS.map(([q, a]) => (
            <div key={q}>
              <dt>{q}</dt>
              <dd>{a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="muted agents-foot">
        <a href="/privacy">Privacy policy</a> · <a href="/support">Help</a> ·{" "}
        <a href="/">For buyers</a>
      </p>
      <p className="muted company-line">{COMPANY_LINE}</p>
    </div>
  );
}

export default AgentsPage;

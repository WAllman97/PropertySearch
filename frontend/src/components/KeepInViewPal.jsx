import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { postAuthed } from "../lib/api";
import { apiUrl } from "../lib/platform";
import { friendlyError } from "../lib/errors";
import { CheckYourEmail } from "./ConfirmEmail";
import HumanCheck, { humanCheckOn } from "./HumanCheck";

// "Keep this viewing in ViewPal" (migration 041): after a guest booking on
// an agent's link, and from the link in the confirmation email
// (/viewings/<listing>?join=<token>). The private booking token proves it's
// theirs. Three ways in:
//   - already signed in on this device: one tap adds it
//   - new: a password makes an account with the email they booked with,
//     saving the home and putting the viewing in their calendar
//   - has an account: log in here, then it's added
export default function KeepInViewPal({ token, name: bookedName = "", email, agency }) {
  // undefined: checking | "signedIn" | "signup" | "login" | "check" | "added"
  const [mode, setMode] = useState(undefined);
  const [name, setName] = useState(bookedName);
  const [password, setPassword] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // Cloudflare's "not a robot" token for the sign-up (components/HumanCheck).
  const [humanToken, setHumanToken] = useState("");
  const [humanReset, setHumanReset] = useState(0);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setMode(data.session ? "signedIn" : "signup"));
  }, []);

  // Waiting for them to confirm their email: once that signs them in (the
  // check screen tries every 15 seconds), open ViewPal at the calendar, where
  // this viewing already is. This page isn't the app, so nothing else would.
  useEffect(() => {
    if (mode !== "check") return undefined;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") window.location.assign("/?view=calendar");
    });
    return () => subscription.unsubscribe();
  }, [mode]);

  async function addToAccount() {
    const response = await postAuthed("/api/buyer-signup", { action: "claim_booking", claim: token });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Couldn't add it to your ViewPal.");
    setMode("added");
  }

  async function run(work) {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(friendlyError(error));
    }
    setBusy(false);
  }

  const signUp = (event) => {
    event.preventDefault();
    run(async () => {
      const response = await fetch(apiUrl("/api/buyer-signup"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, website, claim: token, humanToken: humanToken || undefined }),
      });
      const body = await response.json().catch(() => ({}));
      // Each token works once: a fresh one for any next try.
      if (!response.ok) setHumanReset((n) => n + 1);
      if (response.status === 409) {
        // Already has an account with that email: log in instead (with
        // their existing password, not the new one they just chose).
        setPassword("");
        setMode("login");
        setMessage("You already have a ViewPal account. Log in to add this viewing to it.");
        return;
      }
      if (!response.ok) throw new Error(body.error || "Could not create your account");
      setMode("check");
    });
  };

  const logIn = (event) => {
    event.preventDefault();
    run(async () => {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error?.code === "email_not_confirmed") {
        throw new Error("Confirm your email first: tap the link we sent when you signed up, then log in here.");
      }
      if (error) throw error;
      await addToAccount();
    });
  };

  if (mode === undefined) return null;

  if (mode === "added") {
    return (
      <section className="card keep-in-viewpal">
        <h3>It's in your ViewPal</h3>
        <p className="muted">The home is saved and the viewing is in your calendar, with a reminder the day before.</p>
        <a className="primary-button" href="/?view=calendar">
          Open ViewPal
        </a>
      </section>
    );
  }

  if (mode === "check") {
    return (
      <section className="card keep-in-viewpal">
        <CheckYourEmail email={email} password={password} next="/?view=calendar" onBack={() => setMode("signup")} />
        <p className="muted small">Once you're in, the home and this viewing are already there.</p>
      </section>
    );
  }

  return (
    <section className="card keep-in-viewpal">
      <h3>Keep this viewing in ViewPal</h3>
      <p className="muted">
        Free for buyers. Your viewing goes in your calendar with a reminder, the home is saved with
        space for notes and photos, and you can book other {agency ? `${agency} homes` : "agents' homes"} in a tap.
      </p>

      {mode === "signedIn" ? (
        <button type="button" className="primary-button" disabled={busy} onClick={() => run(addToAccount)}>
          {busy ? "Adding..." : "Add to my ViewPal"}
        </button>
      ) : mode === "login" ? (
        <form onSubmit={logIn}>
          <p className="booking-as">
            Logging in as <strong>{email}</strong>
          </p>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <button type="submit" className="primary-button" disabled={busy}>
            {busy ? "Logging in..." : "Log in and add it"}
          </button>
          <button type="button" className="link-button" onClick={() => setMode("signup")}>
            Back
          </button>
        </form>
      ) : (
        <form onSubmit={signUp}>
          <label>
            Your name
            <input maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <p className="booking-as">
            Email: <strong>{email}</strong>
          </p>
          <label>
            Choose a password
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <input
            className="booking-honeypot"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
          <HumanCheck onToken={setHumanToken} resetKey={humanReset} />
          <button type="submit" className="primary-button" disabled={busy || (humanCheckOn && !humanToken)}>
            {busy ? "Creating your account..." : "Create free account"}
          </button>
          <p className="muted small">
            By signing up you agree to our <a href="/privacy">privacy policy</a>.{" "}
            <button type="button" className="link-button" onClick={() => setMode("login")}>
              Already use ViewPal? Log in
            </button>
          </p>
        </form>
      )}
      {message && <p className="booking-error">{message}</p>}
    </section>
  );
}

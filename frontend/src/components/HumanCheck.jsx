import { useEffect, useRef, useState } from "react";
import { isNativeApp } from "../lib/platform";

// Cloudflare Turnstile on the public web forms (guest booking, sign-up):
// proves a real person is there without a picture puzzle for almost everyone
// (api/_lib/bot-check.js checks the token). Shown only on the website when
// VITE_TURNSTILE_SITE_KEY is set; the iPhone app can't show it, so app
// sign-ups get a per-address limit instead.
//
//   <HumanCheck onToken={setToken} resetKey={n} />
// onToken gets the token, or "" when it expires or fails. Tokens are single
// use: bump resetKey after a submit that the server refused, for a new one.

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || "";
export const humanCheckOn = Boolean(SITE_KEY) && !isNativeApp;

let scriptLoad = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptLoad) {
    scriptLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => resolve(window.turnstile);
      script.onerror = () => {
        scriptLoad = null;
        reject(new Error("Couldn't load the robot check"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptLoad;
}

export default function HumanCheck({ onToken, resetKey = 0 }) {
  const box = useRef(null);
  const latest = useRef(onToken);
  latest.current = onToken;
  // "checking" until Cloudflare answers, then "passed" or "failed". Only
  // one message shows: while checking, or why the button stays off.
  const [status, setStatus] = useState("checking");

  useEffect(() => {
    if (!humanCheckOn) return undefined;
    let widgetId;
    let gone = false;
    latest.current("");
    setStatus("checking");
    loadTurnstile()
      .then((turnstile) => {
        if (gone || !box.current) return;
        widgetId = turnstile.render(box.current, {
          sitekey: SITE_KEY,
          // Invisible unless Cloudflare wants the visitor to tick a box.
          appearance: "interaction-only",
          callback: (token) => {
            setStatus("passed");
            latest.current(token);
          },
          // Tokens last 5 minutes; Cloudflare fetches a fresh one itself.
          "expired-callback": () => {
            setStatus("checking");
            latest.current("");
          },
          "error-callback": () => {
            setStatus("failed");
            latest.current("");
          },
        });
      })
      .catch(() => {
        setStatus("failed");
        latest.current("");
      });
    return () => {
      gone = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [resetKey]);

  if (!humanCheckOn) return null;
  return (
    <>
      <div ref={box} className="human-check" />
      {status === "checking" && <p className="muted small">Checking you're not a robot...</p>}
      {status === "failed" && (
        <p className="booking-error">
          We couldn't run the "not a robot" check. Please refresh the page, or try another browser or
          network.
        </p>
      )}
    </>
  );
}

// Bot protection for forms anyone can submit without logging in (scaling
// review items 14 and 15; migration 042):
//
// 1. Cloudflare Turnstile. The web forms carry a token from Cloudflare's
//    widget (usually invisible; a puzzle only for suspicious visitors), which
//    we check with Cloudflare here. Switched on by TURNSTILE_SECRET_KEY in
//    Vercel (and VITE_TURNSTILE_SITE_KEY for the widget). With no secret set,
//    every request passes, so nothing breaks before it's set up.
// 2. Per-address limits (anon_usage), keyed by a one-way hash of the
//    sender's network address. The iPhone app can't show the widget, so app
//    sign-ups come without a token and are allowed a few per address per
//    hour instead.
import { createHash } from "node:crypto";
import { supabaseAdmin } from "./household.js";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function botCheckEnabled() {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

function clientAddress(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || String(req.headers["x-real-ip"] || "") || req.socket?.remoteAddress || "";
}

// One-way, so the database never holds anyone's network address.
function addressKey(req) {
  return createHash("sha256").update(`viewpal:${clientAddress(req)}`).digest("hex").slice(0, 40);
}

// -> true if Cloudflare says this token came from a real visitor just now.
// Tokens are single use and last 5 minutes.
export async function verifyHuman(req, token) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: clientAddress(req) }),
    });
    const result = await response.json();
    if (!result.success) console.warn("Turnstile refused:", (result["error-codes"] || []).join(", "));
    return Boolean(result.success);
  } catch (error) {
    // Cloudflare unreachable: let real people through rather than block
    // every booking; the per-address limits still apply.
    console.error("Turnstile check failed:", error);
    return true;
  }
}

// Fixed-window limit per network address. Fails closed (refuses) if the
// count can't be read, like underRateLimit. Before migration 042 the table
// doesn't exist: allow, so sign-ups keep working until it's run.
export async function underAddressLimit(req, action, maxPerWindow, windowMinutes) {
  const key = addressKey(req);
  const since = new Date(Date.now() - windowMinutes * 60000).toISOString();
  const { count, error } = await supabaseAdmin
    .from("anon_usage")
    .select("id", { count: "exact", head: true })
    .eq("key_hash", key)
    .eq("action", action)
    .gte("created_at", since);
  if (error) {
    if (/anon_usage/.test(error.message || "") && /exist|find/i.test(error.message || "")) return true;
    console.error("anon_usage lookup failed:", error);
    return false;
  }
  if ((count || 0) >= maxPerWindow) return false;
  const { error: insertError } = await supabaseAdmin.from("anon_usage").insert({ key_hash: key, action });
  if (insertError) console.error("anon_usage insert failed:", insertError);
  return true;
}

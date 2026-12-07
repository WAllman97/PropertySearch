// Things that went wrong for someone (a sign-up, a booking, a push), kept
// for the daily summary email (backend/jobs/daily_health_summary.py,
// migration 056). Only what failed and the error text: no names, emails or
// anything else about the person, and nothing about what people do.
//
// Never throws or slows a reply down noticeably: before migration 056 is run
// the table doesn't exist and this quietly does nothing.
import { supabaseAdmin } from "./household.js";

export const FAILURE_KINDS = ["signup", "signup_email", "booking", "request_email", "push"];

export async function noteFailure(kind, error) {
  try {
    const detail = String(error?.message || error || "").slice(0, 300);
    const { error: insertError } = await supabaseAdmin.from("app_failures").insert({ kind, detail });
    if (insertError && !/app_failures/.test(insertError.message || "")) {
      console.error("Could not note a failure:", insertError.message);
    }
  } catch {
    // Nothing: this is only for the summary.
  }
}

// Stripe billing per branch (migration 043). Actions on /api/agent-signup
// (Vercel allows 12 routes and we're at 12):
//
//   signed-in agent:
//     { action: "billing_status" }              plan, prices; refreshed from Stripe
//     { action: "billing_checkout", interval }  month | quarter | year -> { url }
//        Stripe's own checkout page (card details never touch ViewPal)
//     { action: "billing_confirm", sessionId }  back from checkout: record it
//     { action: "billing_portal" }              Stripe's page to change card,
//        see invoices or cancel -> { url }
//   GitHub workflow billing-sync.yml (daily, its signed token, no secret):
//     { action: "billing_sync_all" }            renewals, failed payments and
//        cancellations, so /admin stays right
//
// A branch is a sign-up code, or 'agent:<id>' for an agent without one (as in
// branch_billing, migration 021). Anyone at the branch can subscribe or manage
// it; there's one subscription per branch.
//
// No webhook: we read the subscription from Stripe when the agent comes back
// from checkout, when they open the portal, and daily. So the only setting is
// STRIPE_SECRET_KEY in Vercel. Prices are created in Stripe on first use.
// VAT is only added when STRIPE_CHARGE_VAT is "true" (only once VIEWPAL LTD is
// VAT-registered).
//
// Founder rate (branches ticked on /admin, once each): 3 months free, then
// £100 a month until the end of month 12, then the normal £149 a month. The
// branch subscribes at £100 a month with a 3-month free trial (card taken
// upfront); straight after, we give the subscription a Stripe schedule that
// moves it to £149 a month at month 13 on an exact date.
import { requireUser, supabaseAdmin, underRateLimit } from "./household.js";
import { appBaseUrl } from "./booking.js";
import { verifyGithubWorkflow } from "./github-oidc.js";

const API = "https://api.stripe.com/v1/";

// Pounds per branch, before VAT. Change here to change prices: a new amount
// makes a new Stripe price (old subscribers stay on theirs until changed).
export const PLANS = {
  month: { label: "Monthly", amount: 14900, interval: "month", count: 1, perMonth: 149 },
  quarter: { label: "Quarterly", amount: 44700, interval: "month", count: 3, perMonth: 149 },
  year: { label: "Yearly", amount: 149000, interval: "year", count: 1, perMonth: 124 },
};
// Not a choice agents see: offered only to founder branches.
export const FOUNDER = { label: "Founder rate", amount: 10000, interval: "month", count: 1, perMonth: 100, freeMonths: 3, untilMonth: 12 };
const ALL_PRICES = { ...PLANS, founder: FOUNDER };
// The API version this was tested against (the ViewPal account's, Dec 2026).
const STRIPE_VERSION = "2026-11-18.endive";
const PRODUCT_NAME ="ViewPal for estate agents (per branch)";

export const billingEnabled = () => Boolean(process.env.STRIPE_SECRET_KEY);
const chargeVat = () => String(process.env.STRIPE_CHARGE_VAT || "").toLowerCase() === "true";

// --- Stripe API ------------------------------------------------------------------------

// Stripe's form encoding: { a: { b: [1] } } -> a[b][0]=1
function encode(params, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) =>
        item !== null && typeof item === "object" ? encode(item, `${name}[${i}]`, out) : out.append(`${name}[${i}]`, String(item))
      );
    } else if (typeof value === "object") encode(value, name, out);
    else out.append(name, String(value));
  }
  return out;
}

export async function stripe(method, path, params) {
  const body = encode(params);
  const url = method === "GET" && [...body].length ? `${API}${path}?${body}` : `${API}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      // Pinned, so a change to the account's default version can't break us.
      "Stripe-Version": STRIPE_VERSION,
      ...(method === "GET" ? {} : { "Content-Type": "application/x-www-form-urlencoded" }),
    },
    body: method === "GET" ? undefined : body,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error?.message || `Stripe ${response.status}`);
    error.stripe = result.error;
    throw error;
  }
  return result;
}

const lookupKey = (key) => `viewpal_branch_${key}_${ALL_PRICES[key].amount}`;

// Our prices (three choices and the founder rate), creating any that don't
// exist yet. -> { month: id, quarter: id, year: id, founder: id }
async function ensurePrices() {
  const keys = Object.keys(ALL_PRICES);
  const found = await stripe("GET", "prices", { lookup_keys: keys.map(lookupKey), active: true, limit: 10 });
  const byKey = Object.fromEntries((found.data || []).map((p) => [p.lookup_key, p]));
  let product = found.data?.[0]?.product || null;
  const ids = {};
  for (const key of keys) {
    const existing = byKey[lookupKey(key)];
    if (existing) {
      ids[key] = existing.id;
      continue;
    }
    if (!product) {
      product = (await stripe("POST", "products", { name: PRODUCT_NAME, metadata: { viewpal: "branch" } })).id;
    }
    const plan = ALL_PRICES[key];
    const price = await stripe("POST", "prices", {
      product,
      currency: "gbp",
      unit_amount: plan.amount,
      recurring: { interval: plan.interval, interval_count: plan.count },
      lookup_key: lookupKey(key),
      nickname: `${plan.label} (per branch)`,
      tax_behavior: "exclusive",
      metadata: { viewpal_interval: key },
    });
    ids[key] = price.id;
  }
  return ids;
}

// UK VAT at 20%, added on top, only when switched on.
async function vatRate() {
  const rates = await stripe("GET", "tax_rates", { active: true, limit: 100 });
  const existing = (rates.data || []).find((r) => r.metadata?.viewpal === "uk_vat_20");
  if (existing) return existing.id;
  const rate = await stripe("POST", "tax_rates", {
    display_name: "VAT",
    percentage: 20,
    inclusive: false,
    country: "GB",
    jurisdiction: "UK",
    metadata: { viewpal: "uk_vat_20" },
  });
  return rate.id;
}

// Stripe's customer page: change card, invoices, cancel at period end.
async function portalConfiguration() {
  const list = await stripe("GET", "billing_portal/configurations", { limit: 100 });
  const existing = (list.data || []).find((c) => c.metadata?.viewpal === "1" && c.active);
  if (existing) return existing.id;
  const created = await stripe("POST", "billing_portal/configurations", {
    business_profile: { headline: "ViewPal: manage your branch's subscription" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      customer_update: { enabled: true, allowed_updates: ["email", "address", "name", "tax_id"] },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
    metadata: { viewpal: "1" },
  });
  return created.id;
}

// --- Branches ---------------------------------------------------------------------------

// The signed-in agent and their branch -> { user, agent, branchKey } or null
// (after sending the error).
async function requireAgent(req, res) {
  const user = await requireUser(req, res);
  if (!user) return null;
  const { data: agent } = await supabaseAdmin
    .from("agents")
    .select("user_id, name, email, agency, branch, signup_code, trial_ends_at")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!agent) {
    res.status(403).json({ error: "Only agents can manage a branch's plan." });
    return null;
  }
  return { user, agent, branchKey: agent.signup_code || `agent:${agent.user_id}` };
}

async function billingRow(branchKey) {
  const { data } = await supabaseAdmin.from("branch_billing").select("*").eq("branch_key", branchKey).maybeSingle();
  return data;
}

async function branchLabel(agent) {
  if (agent.signup_code) {
    const { data: code } = await supabaseAdmin
      .from("agent_invite_codes")
      .select("agency, branch")
      .eq("code", agent.signup_code)
      .maybeSingle();
    if (code) return [code.agency, code.branch].filter(Boolean).join(" · ");
  }
  return [agent.agency, agent.branch].filter(Boolean).join(" · ") || agent.name;
}

// The branch's Stripe customer, created (and remembered) on first checkout.
async function ensureCustomer(branchKey, agent) {
  const row = await billingRow(branchKey);
  if (row?.stripe_customer_id) return row.stripe_customer_id;
  const customer = await stripe("POST", "customers", {
    email: agent.email,
    name: await branchLabel(agent),
    metadata: { branch_key: branchKey },
  });
  const { error } = await supabaseAdmin
    .from("branch_billing")
    .upsert(
      { branch_key: branchKey, stripe_customer_id: customer.id, updated_at: new Date().toISOString() },
      { onConflict: "branch_key" }
    );
  if (error) throw error;
  return customer.id;
}

// The same day and time n calendar months later (UTC), as Unix seconds. A day
// the target month doesn't have becomes its last day (30 Nov + 3 months =
// 28 Feb, not 2 Mar), the same way Stripe moves monthly billing dates.
export function addMonths(unixSeconds, n) {
  const d = new Date(unixSeconds * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + n;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Math.floor(
    Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) / 1000
  );
}

// A founder subscription's timetable in Stripe: £100 a month (after the free
// trial) until month 12 ends, then £149 a month for good ("release" leaves an
// ordinary subscription). Done once, straight after checkout. -> schedule id
// If an earlier try made the schedule but didn't finish setting it, this
// finishes it (the schedule's metadata says when it's done).
async function scheduleFounder(sub) {
  const existingId = typeof sub.schedule === "string" ? sub.schedule : sub.schedule?.id;
  const schedule = existingId
    ? await stripe("GET", `subscription_schedules/${existingId}`)
    : await stripe("POST", "subscription_schedules", { from_subscription: sub.id });
  if (schedule.metadata?.viewpal === "founder") return schedule.id;
  const prices = await ensurePrices();
  const first = schedule.phases?.[0];
  const start = sub.start_date || first?.start_date;
  const founderEnds = addMonths(start, FOUNDER.untilMonth);
  await stripe("POST", `subscription_schedules/${schedule.id}`, {
    end_behavior: "release",
    metadata: { viewpal: "founder", branch_key: sub.metadata?.branch_key || "" },
    phases: [
      {
        start_date: first?.start_date || start,
        end_date: founderEnds,
        items: [{ price: prices.founder, quantity: 1 }],
        // Only a trial still to come (a restarted subscription may be past it).
        ...(sub.trial_end && sub.trial_end * 1000 > Date.now() ? { trial_end: sub.trial_end } : {}),
        proration_behavior: "none",
      },
      {
        // One month at £149, then "release" carries on at £149. (An end
        // date, not "iterations": newer Stripe API versions dropped that.)
        items: [{ price: prices.month, quantity: 1 }],
        end_date: addMonths(founderEnds, 1),
        proration_behavior: "none",
      },
    ],
  });
  return schedule.id;
}

const intervalOf = (recurring) =>
  recurring?.interval === "year" ? "year" : recurring?.interval === "month" && recurring.interval_count === 3 ? "quarter" : "month";
const PAYING = ["active", "trialing", "past_due"];
const ENDED = ["canceled", "unpaid", "incomplete_expired"];
const RANK = ["active", "trialing", "past_due", "unpaid", "incomplete", "canceled", "incomplete_expired"];

// Read the branch's subscription from Stripe and store it. plan follows it:
// paying while active, trialing or past due (Stripe retries the card);
// cancelled once it has ended. -> the stored row.
export async function syncBranch(branchKey) {
  const row = await billingRow(branchKey);
  if (!row?.stripe_customer_id) return row;
  const subs = await stripe("GET", "subscriptions", { customer: row.stripe_customer_id, status: "all", limit: 10 });
  const sub = (subs.data || []).sort(
    (a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status) || b.created - a.created
  )[0];

  const today = new Date().toISOString().slice(0, 10);
  const update = { billing_synced_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  if (sub) {
    const item = sub.items?.data?.[0];
    const interval = intervalOf(item?.price?.recurring);
    const periodEnd = sub.current_period_end ?? item?.current_period_end;
    const isFounder = sub.metadata?.founder === "1";
    // A founder subscription still on the £100 price gets its £100-then-£149
    // timetable (or has a half-made one finished). Once released onto £149
    // the price no longer matches, so it's never scheduled again. Never while
    // it's set to cancel: cancelling on Stripe's billing page releases the
    // timetable, and making a new one would undo the cancellation. (If they
    // then restart it, the next sync gives it the timetable back.)
    const cancelling = Boolean(sub.cancel_at || sub.cancel_at_period_end);
    if (
      isFounder &&
      !cancelling &&
      item?.price?.unit_amount === FOUNDER.amount &&
      ["trialing", "active"].includes(sub.status)
    ) {
      sub.schedule = await scheduleFounder(sub);
    }
    if (isFounder && !row.founder_started_at) {
      update.founder_started_at = new Date((sub.start_date || sub.created) * 1000).toISOString();
    }
    Object.assign(update, {
      stripe_subscription_id: sub.id,
      stripe_status: sub.status,
      billing_interval: interval,
      // When it's cancelling, the day it ends (newer Stripe versions set
      // cancel_at rather than cancel_at_period_end).
      current_period_end: sub.cancel_at
        ? new Date(sub.cancel_at * 1000).toISOString()
        : periodEnd
          ? new Date(periodEnd * 1000).toISOString()
          : null,
      cancel_at_period_end: cancelling,
    });
    if (PAYING.includes(sub.status)) {
      // For /admin's revenue: nothing during free months, then what they pay
      // each month (£100 on the founder price, £149 or £124 otherwise).
      const amount = item?.price?.unit_amount;
      const perMonth =
        sub.status === "trialing"
          ? 0
          : amount === FOUNDER.amount && interval === "month"
            ? FOUNDER.perMonth
            : PLANS[interval].perMonth;
      Object.assign(update, {
        plan: "paying",
        monthly_fee: perMonth,
        paying_since: row.paying_since || today,
        cancelled_at: null,
      });
    } else if (ENDED.includes(sub.status) && row.plan === "paying") {
      Object.assign(update, { plan: "cancelled", cancelled_at: today });
    }
  }
  const { data, error } = await supabaseAdmin
    .from("branch_billing")
    .update(update)
    .eq("branch_key", branchKey)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

function publicPlan(row, agent) {
  return {
    plan: row?.plan || (agent.signup_code || !agent.trial_ends_at ? "pilot" : "trial"),
    status: row?.stripe_status || null,
    interval: row?.billing_interval || null,
    renewsOn: row?.current_period_end || null,
    cancelling: Boolean(row?.cancel_at_period_end),
    hasCustomer: Boolean(row?.stripe_customer_id),
    trialEndsAt: agent.trial_ends_at,
    // Ticked on /admin and not used yet: the founder offer shows.
    founderOffer: Boolean(row?.founder && !row?.founder_started_at),
    // On the founder rate: £100 a month until this date, then £149.
    founderUntil: row?.founder_started_at
      ? new Date(addMonths(Math.floor(new Date(row.founder_started_at).getTime() / 1000), FOUNDER.untilMonth) * 1000).toISOString()
      : null,
    freeUntil: row?.stripe_status === "trialing" ? row.current_period_end : null,
  };
}

const prices = () => ({
  ...Object.fromEntries(Object.entries(PLANS).map(([key, p]) => [key, { label: p.label, pounds: p.amount / 100 }])),
  founder: {
    label: FOUNDER.label,
    pounds: FOUNDER.amount / 100,
    freeMonths: FOUNDER.freeMonths,
    untilMonth: FOUNDER.untilMonth,
    thenPounds: PLANS.month.amount / 100,
  },
});

// --- Actions -----------------------------------------------------------------------------

export async function handleBillingStatus(req, res, body = {}) {
  const who = await requireAgent(req, res);
  if (!who) return;
  if (!billingEnabled()) return res.status(200).json({ enabled: false });
  try {
    let row = await billingRow(who.branchKey);
    // Fresh from Stripe at most every 10 minutes when the portal opens, or
    // straight after coming back from Stripe's billing page (body.fresh: at
    // most every 15 seconds, so it can't be used to hammer Stripe).
    const age = row?.billing_synced_at ? Date.now() - new Date(row.billing_synced_at).getTime() : Infinity;
    const stale = age > (body.fresh ? 15000 : 10 * 60000);
    if (row?.stripe_customer_id && stale) row = await syncBranch(who.branchKey);
    return res.status(200).json({ enabled: true, vat: chargeVat(), prices: prices(), billing: publicPlan(row, who.agent) });
  } catch (error) {
    console.error("billing_status failed:", error);
    return res.status(500).json({ error: "Couldn't load your plan. Please try again." });
  }
}

export async function handleBillingCheckout(req, res, body) {
  const who = await requireAgent(req, res);
  if (!who) return;
  if (!billingEnabled()) return res.status(400).json({ error: "Payments aren't switched on yet." });
  const interval = ALL_PRICES[body.interval] ? body.interval : null;
  if (!interval) return res.status(400).json({ error: "Choose monthly, quarterly or yearly." });
  if (!(await underRateLimit(who.user.id, "billing_checkout", 10, 60))) {
    return res.status(429).json({ error: "Too many tries. Please wait a few minutes." });
  }
  try {
    const row = await syncBranch(who.branchKey).catch(() => billingRow(who.branchKey));
    if (row?.plan === "paying" && row.stripe_subscription_id && PAYING.includes(row.stripe_status)) {
      return res.status(409).json({ error: "Your branch is already subscribed. Use Manage billing to change it." });
    }
    // The founder rate: only for branches ticked on /admin, and only once.
    const founder = interval === "founder";
    if (founder && !(row?.founder && !row.founder_started_at)) {
      return res.status(403).json({ error: "The founder rate isn't available for this branch." });
    }
    const [priceIds, customer] = await Promise.all([ensurePrices(), ensureCustomer(who.branchKey, who.agent)]);
    const base = appBaseUrl(req);
    const session = await stripe("POST", "checkout/sessions", {
      mode: "subscription",
      customer,
      line_items: [{ price: priceIds[interval], quantity: 1 }],
      client_reference_id: who.branchKey,
      metadata: { branch_key: who.branchKey, started_by: who.user.id },
      subscription_data: {
        metadata: { branch_key: who.branchKey, ...(founder ? { founder: "1" } : {}) },
        // Founder: 3 calendar months free; the card is still taken now.
        ...(founder ? { trial_end: addMonths(Math.floor(Date.now() / 1000), FOUNDER.freeMonths) } : {}),
        ...(chargeVat() ? { default_tax_rates: [await vatRate()] } : {}),
      },
      ...(founder ? { payment_method_collection: "always" } : {}),
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
      allow_promotion_codes: true,
      success_url: `${base}/agent?billing=done&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/agent?billing=cancelled`,
    });
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error("billing_checkout failed:", error);
    return res.status(500).json({ error: "Couldn't open the payment page. Please try again." });
  }
}

export async function handleBillingConfirm(req, res, body) {
  const who = await requireAgent(req, res);
  if (!who) return;
  if (!billingEnabled()) return res.status(400).json({ error: "Payments aren't switched on yet." });
  const sessionId = String(body.sessionId || "");
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) return res.status(400).json({ error: "Which payment?" });
  try {
    const session = await stripe("GET", `checkout/sessions/${sessionId}`);
    // Only the branch it was for can confirm it.
    if (session.client_reference_id !== who.branchKey) return res.status(404).json({ error: "Payment not found" });
    const row = await syncBranch(who.branchKey);
    return res.status(200).json({ complete: session.status === "complete", billing: publicPlan(row, who.agent) });
  } catch (error) {
    console.error("billing_confirm failed:", error);
    return res.status(500).json({ error: "Couldn't check the payment. Please refresh in a minute." });
  }
}

export async function handleBillingPortal(req, res) {
  const who = await requireAgent(req, res);
  if (!who) return;
  if (!billingEnabled()) return res.status(400).json({ error: "Payments aren't switched on yet." });
  try {
    const row = await billingRow(who.branchKey);
    if (!row?.stripe_customer_id) return res.status(404).json({ error: "Your branch hasn't subscribed yet." });
    const session = await stripe("POST", "billing_portal/sessions", {
      customer: row.stripe_customer_id,
      configuration: await portalConfiguration(),
      return_url: `${appBaseUrl(req)}/agent?billing=back`,
    });
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error("billing_portal failed:", error);
    return res.status(500).json({ error: "Couldn't open billing. Please try again." });
  }
}

// Daily from GitHub (billing-sync.yml), proved by its signed token.
export async function handleBillingSyncAll(req, res) {
  const fromWorkflow = await verifyGithubWorkflow(req, { workflow: "billing-sync.yml", audience: "viewpal-billing-sync" });
  if (!fromWorkflow) return res.status(404).json({ error: "Not found" });
  if (!billingEnabled()) return res.status(200).json({ enabled: false, synced: 0 });
  const started = Date.now();
  // Branches not read from Stripe in the last 12 hours, oldest first, so
  // repeated calls work through the list and finish.
  const staleBefore = new Date(Date.now() - 12 * 3600000).toISOString();
  const { data: rows, error } = await supabaseAdmin
    .from("branch_billing")
    .select("branch_key")
    .not("stripe_customer_id", "is", null)
    .or(`billing_synced_at.is.null,billing_synced_at.lt.${staleBefore}`)
    .order("billing_synced_at", { ascending: true, nullsFirst: true });
  if (error) return res.status(500).json({ error: "Couldn't read branches" });
  let synced = 0;
  let failed = 0;
  for (const { branch_key: key } of rows || []) {
    // Oldest first, a few seconds per call; the workflow calls again.
    if (Date.now() - started > 7000) break;
    try {
      await syncBranch(key);
      synced++;
    } catch (syncError) {
      failed++;
      console.error(`billing sync for ${key} failed:`, syncError.message);
    }
  }
  // A branch that failed keeps its old time, so it's tried again tomorrow
  // rather than in a loop today.
  return res.status(200).json({ enabled: true, due: rows?.length || 0, synced, failed, remaining: (rows?.length || 0) - synced - failed });
}

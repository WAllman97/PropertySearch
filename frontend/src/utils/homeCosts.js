// The money side of buying a home in England: stamp duty and mortgage
// repayments. Pure functions with no browser or React code, so the app
// (components/TotalCost.jsx), the public cost calculator page
// (/cost-of-buying-calculator) and the build step that pre-renders that page
// (vite.config.js) all use the same figures.

// Stamp duty (SDLT) on a home in England, residential rates from
// 1 April 2025 (checked on gov.uk on 2 Dec 2026). Each band's rate applies
// only to the slice of the price inside it. Update these, and RATES_FROM,
// when the government changes the rates.
export const RATES_FROM = "1 April 2025";

export const STAMP_DUTY = {
  standard: [
    { upTo: 125000, rate: 0 },
    { upTo: 250000, rate: 0.02 },
    { upTo: 925000, rate: 0.05 },
    { upTo: 1500000, rate: 0.1 },
    { upTo: Infinity, rate: 0.12 },
  ],
  // First-time buyer relief: only when the price is £500,000 or less.
  // Above that, first-time buyers pay the standard rates.
  firstTime: {
    maxPrice: 500000,
    bands: [
      { upTo: 300000, rate: 0 },
      { upTo: 500000, rate: 0.05 },
    ],
  },
  // Higher rates for additional homes (a second home, buy-to-let): 5% on top
  // of every standard band (from 31 October 2024). Homes under £40,000 are
  // exempt from the surcharge.
  additional: {
    surcharge: 0.05,
    minPrice: 40000,
  },
};

function bandTax(price, bands) {
  let tax = 0;
  let from = 0;
  for (const band of bands) {
    if (price <= from) break;
    tax += (Math.min(price, band.upTo) - from) * band.rate;
    from = band.upTo;
  }
  return Math.round(tax);
}

// { amount, relief, surcharge }: relief says whether first-time buyer rates
// applied, surcharge whether the additional-property higher rates did.
// Someone buying an additional home can't claim first-time buyer relief.
export function stampDuty(price, firstTimeBuyer = false, additionalProperty = false) {
  if (!price || price <= 0) return { amount: 0, relief: false, surcharge: false };
  if (additionalProperty) {
    const base = bandTax(price, STAMP_DUTY.standard);
    if (price < STAMP_DUTY.additional.minPrice) return { amount: base, relief: false, surcharge: false };
    return {
      amount: base + Math.round(price * STAMP_DUTY.additional.surcharge),
      relief: false,
      surcharge: true,
    };
  }
  if (firstTimeBuyer && price <= STAMP_DUTY.firstTime.maxPrice) {
    return { amount: bandTax(price, STAMP_DUTY.firstTime.bands), relief: true, surcharge: false };
  }
  return { amount: bandTax(price, STAMP_DUTY.standard), relief: false, surcharge: false };
}

// Standard repayment mortgage: the same payment every month for the term.
export function monthlyRepayment(loan, ratePercent, years) {
  if (!loan || loan <= 0 || !years) return 0;
  const months = years * 12;
  const r = ratePercent / 100 / 12;
  if (!r) return loan / months;
  return (loan * r) / (1 - Math.pow(1 + r, -months));
}

// Typical one-off costs besides stamp duty and the deposit, used as the
// public calculator's starting estimates (every one is editable there).
export const TYPICAL_FEES = {
  solicitor: 1800, // conveyancing incl. VAT and disbursements, typical London-area quote
  survey: 600, // RICS Level 2 (HomeBuyer) survey
  arrangement: 999, // mortgage product/arrangement fee
  searches: 350, // local authority, water and drainage, environmental
  removals: 900, // removal firm for a 2–3 bedroom home
};

// The fee estimates a household has set (buyer_positions.buying_costs,
// migration 051) over the typical figures. Blank or missing = typical.
export const FEE_KEYS = ["solicitor", "survey", "arrangement", "searches", "removals"];

export function householdFees(position) {
  const own = position?.buying_costs || {};
  const fees = {};
  for (const key of FEE_KEYS) {
    const value = own[key];
    fees[key] = value != null && value !== "" && Number(value) >= 0 ? Number(value) : TYPICAL_FEES[key];
  }
  return fees;
}

// ---- The app: the cost of each saved home --------------------------------

// Used until the buyer sets their own in Settings.
export const DEFAULT_MORTGAGE_RATE = 4.5;
export const DEFAULT_MORTGAGE_TERM = 25;
// No deposit given: assume 10%, a common minimum.
const ASSUMED_DEPOSIT_SHARE = 0.1;

// Has this household said they're a first-time buyer? The explicit setting
// (036) wins; before it's set, "first-time buyer" as their selling status.
export function isFirstTimeBuyer(position) {
  if (position?.first_time_buyer != null) return position.first_time_buyer;
  return position?.selling_status === "first_time";
}

// Everything a home's cost line and breakdown need (components/TotalCost),
// from the household's buying position, or null with no price. The upfront
// total adds up exactly as the public calculator does (costOfBuying).
export function estimateCost(price, position) {
  const value = Number(price);
  if (!value || value <= 0) return null;
  const cash = position?.buying_with === "cash";
  const hasDeposit = position?.deposit != null && position.deposit !== "";
  const deposit = cash
    ? value
    : Math.min(value, hasDeposit ? Number(position.deposit) : Math.round(value * ASSUMED_DEPOSIT_SHARE));
  const rate = Number(position?.mortgage_rate ?? DEFAULT_MORTGAGE_RATE);
  const term = Number(position?.mortgage_term_years ?? DEFAULT_MORTGAGE_TERM);
  const own = position?.buying_costs || {};
  const full = costOfBuying({
    price: value,
    firstTimeBuyer: isFirstTimeBuyer(position),
    deposit,
    rate,
    term,
    fees: householdFees(position),
  });
  const budget = position?.max_budget ? Number(position.max_budget) : null;
  return {
    price: value,
    cash,
    deposit,
    depositAssumed: !cash && !hasDeposit,
    loan: full.loan,
    rate,
    term,
    monthly: full.monthly,
    stampDuty: full.stampDuty,
    relief: full.relief,
    fees: {
      solicitor: full.solicitor,
      survey: full.survey,
      arrangement: full.arrangement,
      searches: full.searches,
      removals: full.removals,
    },
    // Has the household put in any of its own fee figures?
    feesOwn: FEE_KEYS.some((key) => own[key] != null && own[key] !== ""),
    upfront: full.total,
    budget,
    overBudget: budget ? value - budget : null,
  };
}

// The public calculator's whole breakdown. Every input is a plain number or
// boolean; fees default to TYPICAL_FEES.
export function costOfBuying({
  price,
  firstTimeBuyer = false,
  additionalProperty = false,
  deposit,
  rate,
  term,
  fees = {},
}) {
  const value = Math.max(0, Number(price) || 0);
  const dep = Math.min(value, Math.max(0, Number(deposit) || 0));
  const loan = value - dep;
  const f = { ...TYPICAL_FEES, ...fees };
  const arrangement = loan > 0 ? Math.max(0, Number(f.arrangement) || 0) : 0;
  const duty = stampDuty(value, firstTimeBuyer, additionalProperty);
  const lines = {
    stampDuty: duty.amount,
    deposit: dep,
    solicitor: Math.max(0, Number(f.solicitor) || 0),
    survey: Math.max(0, Number(f.survey) || 0),
    arrangement,
    searches: Math.max(0, Number(f.searches) || 0),
    removals: Math.max(0, Number(f.removals) || 0),
  };
  return {
    ...lines,
    price: value,
    loan,
    relief: duty.relief,
    surcharge: duty.surcharge,
    // Relief asked for but the price is over the limit.
    reliefLost: firstTimeBuyer && !additionalProperty && value > STAMP_DUTY.firstTime.maxPrice,
    total: Object.values(lines).reduce((sum, n) => sum + n, 0),
    monthly: Math.round(monthlyRepayment(loan, Number(rate) || 0, Number(term) || 0)),
  };
}

export const pounds = (n) => `£${Math.round(n).toLocaleString("en-GB")}`;

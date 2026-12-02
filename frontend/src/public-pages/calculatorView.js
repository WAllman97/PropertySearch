// Text for /cost-of-buying-calculator, shared by the build (vite.config.js
// fills the page's {{tokens}} so the HTML has real figures with no JS) and
// the browser (calculator.js, as the inputs change). No DOM code here.
import {
  RATES_FROM,
  STAMP_DUTY,
  TYPICAL_FEES,
  costOfBuying,
  pounds,
  stampDuty,
} from "../utils/homeCosts.js";

// The example the page opens with.
export const DEFAULTS = {
  price: 450000,
  firstTimeBuyer: true,
  additionalProperty: false,
  deposit: 45000,
  rate: 4.5,
  term: 25,
  fees: { ...TYPICAL_FEES },
};

export const OUTPUT_KEYS = [
  "stampDuty",
  "deposit",
  "solicitor",
  "survey",
  "arrangement",
  "searches",
  "removals",
  "total",
  "monthly",
];

// 450000 -> "450,000", for the money input boxes.
export const withCommas = (n) => Math.round(n).toLocaleString("en-GB");

const percent = (rate) => `${+(rate * 100).toFixed(2)}%`;

// The words around the numbers: a one-line summary, the note under stamp
// duty, the loan line and any warning (empty string for none).
export function describe(result, input) {
  const { price, loan } = result;
  const buyer = input.additionalProperty
    ? "an additional home"
    : input.firstTimeBuyer
      ? "a first-time buyer"
      : "a home mover";
  const summary = price ? `${pounds(price)} home, ${buyer}.` : "Enter a purchase price.";

  let sdNote = "Standard rates";
  if (result.relief) sdNote = "First-time buyer rates";
  else if (result.surcharge) sdNote = "Includes the 5% additional home surcharge";
  else if (result.reliefLost) sdNote = "Standard rates: over the relief limit";

  const loanLine = loan
    ? `On a ${pounds(loan)} mortgage at ${input.rate}% over ${input.term} years.`
    : "No mortgage: buying with cash.";

  let flag = "";
  if (input.firstTimeBuyer && input.additionalProperty) {
    flag = "You can't claim first-time buyer relief if you'll own another home, so the higher rates are shown.";
  } else if (result.reliefLost) {
    flag = `First-time buyer relief only applies at ${pounds(STAMP_DUTY.firstTime.maxPrice)} or less, so the standard rates apply to the whole price.`;
  } else if (result.relief) {
    const saving = stampDuty(price).amount - result.stampDuty;
    if (saving > 0) flag = `First-time buyer relief saves you ${pounds(saving)} on this home.`;
  }
  if (price && result.deposit < price * 0.05 && loan) {
    flag = `${flag ? `${flag} ` : ""}Most lenders want a deposit of at least 5% (${pounds(price * 0.05)}).`;
  }

  return { summary, sdNote, loanLine, flag };
}

// The breakdown, formatted, for each data-out cell.
export function formatOutputs(result) {
  const out = {};
  for (const key of OUTPUT_KEYS) out[key] = pounds(result[key]);
  out.monthly = result.loan ? `${pounds(result.monthly)} a month` : "£0";
  // For the folded "Other costs" line and the phone's bottom bar.
  out.otherCosts = pounds(
    result.solicitor + result.survey + result.arrangement + result.searches + result.removals
  );
  out.monthlyShort = result.loan ? `${pounds(result.monthly)}/mo` : "£0";
  return out;
}

function rateRows(bands, extra = 0) {
  let from = 0;
  return bands
    .map((band) => {
      const label =
        band.upTo === Infinity
          ? `Above ${pounds(from)}`
          : from === 0
            ? `Up to ${pounds(band.upTo)}`
            : `${pounds(from + 1)} to ${pounds(band.upTo)}`;
      from = band.upTo;
      return `<tr><td>${label}</td><td>${percent(band.rate + extra)}</td></tr>`;
    })
    .join("");
}

const escape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Fill the page template with the default example and the rate tables.
export function renderCalculatorPage(html) {
  const result = costOfBuying(DEFAULTS);
  const words = describe(result, DEFAULTS);
  const outputs = formatOutputs(result);
  const inputs = {
    price: DEFAULTS.price,
    deposit: DEFAULTS.deposit,
    rate: DEFAULTS.rate,
    term: DEFAULTS.term,
    ...DEFAULTS.fees,
  };
  const tokens = {
    RATES_FROM,
    summary: words.summary,
    sdNote: words.sdNote,
    loanLine: words.loanLine,
    flag: words.flag,
    flagHidden: words.flag ? "" : "hidden",
    "rates:standard": rateRows(STAMP_DUTY.standard),
    "rates:firstTime": rateRows(STAMP_DUTY.firstTime.bands),
    "rates:additional": rateRows(STAMP_DUTY.standard, STAMP_DUTY.additional.surcharge),
    "ftb:max": pounds(STAMP_DUTY.firstTime.maxPrice),
    "ftb:nilBand": pounds(STAMP_DUTY.firstTime.bands[0].upTo),
    "out:price": pounds(DEFAULTS.price),
  };
  for (const [key, value] of Object.entries(outputs)) tokens[`out:${key}`] = value;
  // Money boxes start with commas ("450,000"); rate and term are plain.
  for (const [key, value] of Object.entries(inputs)) {
    tokens[`in:${key}`] = key === "rate" || key === "term" ? String(value) : withCommas(value);
  }

  const filled = html.replace(/\{\{([A-Za-z0-9_:]+)\}\}/g, (match, key) => {
    // {{gbp:450000}} and {{sd:450000[:ftb|:additional]}} for the worked examples.
    const [kind, amount, option] = key.split(":");
    if (kind === "gbp") return pounds(Number(amount));
    if (kind === "sd") {
      return pounds(stampDuty(Number(amount), option === "ftb", option === "additional").amount);
    }
    if (!(key in tokens)) throw new Error(`cost-of-buying-calculator: unknown token ${match}`);
    // Rate rows are HTML we built; everything else is text.
    return key.startsWith("rates:") ? tokens[key] : escape(tokens[key]);
  });
  // A token the pattern didn't match would ship as literal {{...}}: fail the build.
  if (filled.includes("{{")) throw new Error("cost-of-buying-calculator: unfilled {{token}} in the page");
  return filled;
}

// /cost-of-buying-calculator: the page arrives with a worked example already
// filled in (see calculatorView.js). This recalculates as the inputs change.
import { costOfBuying } from "../utils/homeCosts.js";
import { DEFAULTS, describe, formatOutputs, withCommas } from "./calculatorView.js";

const form = document.getElementById("calc");

// "£450,000", "450k" and "1.2m" all work.
function amount(name, fallback) {
  const raw = String(form.elements[name].value).trim().toLowerCase().replace(/[£,\s]/g, "");
  if (!raw) return fallback;
  const match = raw.match(/^(\d*\.?\d+)([km])?$/);
  if (!match) return fallback;
  const n = parseFloat(match[1]) * (match[2] === "m" ? 1e6 : match[2] === "k" ? 1e3 : 1);
  return Number.isFinite(n) ? n : fallback;
}

function update() {
  const input = {
    price: amount("price", 0),
    firstTimeBuyer: form.elements.ftb.value === "yes",
    additionalProperty: form.elements.additional.value === "yes",
    deposit: amount("deposit", 0),
    rate: amount("rate", DEFAULTS.rate),
    term: amount("term", DEFAULTS.term),
    fees: {
      solicitor: amount("solicitor", 0),
      survey: amount("survey", 0),
      arrangement: amount("arrangement", 0),
      searches: amount("searches", 0),
      removals: amount("removals", 0),
    },
  };
  const result = costOfBuying(input);
  const outputs = formatOutputs(result);
  for (const cell of form.querySelectorAll("[data-out]")) cell.textContent = outputs[cell.dataset.out];

  const words = describe(result, input);
  document.getElementById("summary").textContent = words.summary;
  document.getElementById("sd-note").textContent = words.sdNote;
  document.getElementById("loan-line").textContent = words.loanLine;
  const flag = document.getElementById("flag");
  flag.textContent = words.flag;
  flag.hidden = !words.flag;
}

// Money boxes: add commas as you type ("450000" -> "450,000"), keeping the
// cursor after the same digit. Shorthand like "450k" is left alone while
// typing and turned into "450,000" when you leave the box.
const moneyInputs = [...form.querySelectorAll(".money input")];

function addCommas(input) {
  const value = input.value;
  if (!/^[\d,]*$/.test(value)) return;
  const digits = value.replace(/,/g, "").replace(/^0+(?=\d)/, "");
  const formatted = digits ? withCommas(Number(digits)) : "";
  if (formatted === value) return;
  // Digits before the cursor, so it lands in the same place afterwards.
  const caret = input.selectionStart ?? value.length;
  const digitsBefore = value.slice(0, caret).replace(/,/g, "").length;
  input.value = formatted;
  let pos = 0;
  for (let seen = 0; pos < formatted.length && seen < digitsBefore; pos++) {
    if (formatted[pos] !== ",") seen++;
  }
  if (document.activeElement === input) input.setSelectionRange(pos, pos);
}

for (const input of moneyInputs) {
  input.addEventListener("input", () => addCommas(input));
  input.addEventListener("blur", () => {
    if (!input.value.trim()) return;
    const n = amount(input.name, null);
    if (n != null) input.value = withCommas(n);
  });
}

// Phones: show the bottom bar with the totals while the breakdown is still
// further down the page (the CSS only draws it on narrow screens).
const bar = document.getElementById("result-bar");
const results = document.getElementById("results");
if (bar && results && "IntersectionObserver" in window) {
  document.body.classList.add("has-result-bar");
  new IntersectionObserver(([entry]) => {
    bar.hidden = entry.isIntersecting || entry.boundingClientRect.top < 0;
  }).observe(results);
}

form.addEventListener("input", update);
form.addEventListener("change", update);
form.addEventListener("submit", (event) => event.preventDefault());
update();

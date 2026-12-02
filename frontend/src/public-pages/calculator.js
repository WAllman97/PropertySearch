// /cost-of-buying-calculator: the page arrives with a worked example already
// filled in (see calculatorView.js). This recalculates as the inputs change.
import { costOfBuying } from "../utils/homeCosts.js";
import { DEFAULTS, describe, formatOutputs } from "./calculatorView.js";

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

form.addEventListener("input", update);
form.addEventListener("change", update);
form.addEventListener("submit", (event) => event.preventDefault());
update();

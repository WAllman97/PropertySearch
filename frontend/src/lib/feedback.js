// Viewing feedback wording, shared by the buyer's question (Dashboard), the
// agent portal and the seller report (migrations 035 and 048).

export const FEEDBACK_TEXT = {
  not_for_us: "Not for us",
  maybe: "Maybe",
  second_look: "Want a second look",
  very_interested: "Very interested",
  likely_to_offer: "Likely to offer",
};

// Most keen first, for tallies.
export const FEEDBACK_ORDER = ["likely_to_offer", "very_interested", "second_look", "maybe", "not_for_us"];

// What the buyer is asked: three answers before 048, four with the switch on.
export const ANSWERS_BASIC = ["not_for_us", "maybe", "second_look"];
export const ANSWERS_EXTRA = ["not_for_us", "maybe", "very_interested", "likely_to_offer"];

export const PRICE_VIEW_TEXT = {
  below: "Asking price too high",
  about_right: "Asking price about right",
  above: "Good value at the asking price",
};

// Short form, for tags and tallies.
export const PRICE_VIEW_SHORT = {
  below: "price too high",
  about_right: "price about right",
  above: "good value",
};

// "Likely to offer · price about right · 'Loved the garden'"
export function feedbackLine(f) {
  if (!f) return "";
  return [
    FEEDBACK_TEXT[f.answer] || f.answer,
    f.price_view ? PRICE_VIEW_SHORT[f.price_view] : "",
    f.note ? `"${f.note}"` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// Plain text an agent can paste into an email to the vendor. Never names
// buyers (the seller report doesn't either).
export function vendorSummary(address, feedback) {
  const n = feedback.length;
  const lines = [`Viewing feedback for ${address}`, `${n} buyer${n === 1 ? "" : "s"} gave feedback after viewing.`, ""];
  const interest = FEEDBACK_ORDER.map((k) => [k, feedback.filter((f) => f.answer === k).length]).filter(([, c]) => c);
  if (interest.length) {
    lines.push("Interest:");
    for (const [k, c] of interest) lines.push(`- ${FEEDBACK_TEXT[k]}: ${c}`);
    lines.push("");
  }
  const priced = feedback.filter((f) => f.price_view);
  if (priced.length) {
    lines.push("On the price:");
    for (const k of ["below", "about_right", "above"]) {
      const c = priced.filter((f) => f.price_view === k).length;
      if (c) lines.push(`- ${PRICE_VIEW_TEXT[k]}: ${c}`);
    }
    lines.push("");
  }
  const notes = feedback.filter((f) => f.note);
  if (notes.length) {
    lines.push("What buyers said:");
    for (const f of notes) lines.push(`- "${f.note}" (${FEEDBACK_TEXT[f.answer] || f.answer})`);
  }
  return lines.join("\n").trim();
}

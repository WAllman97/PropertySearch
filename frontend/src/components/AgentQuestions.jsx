import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// "Questions for the agent" at a viewing: the facts about a home that are
// worth keeping and comparing (chain, lease, council tax...), from the house
// viewing checklist. Folded away by default under the must-haves and notes.
// Saved as you type into property_notes.agent_answers (migration 052) as
// { chain: "No onward chain", ... }. Before 052 the section doesn't show.

export const AGENT_QUESTIONS = [
  { key: "chain", label: "Is there a chain?", placeholder: "e.g. No onward chain" },
  { key: "reason", label: "Why are they selling?", placeholder: "e.g. Moving for work" },
  { key: "on_market", label: "How long on the market?", placeholder: "e.g. 3 months, reduced once" },
  { key: "offers", label: "Any offers so far?", placeholder: "e.g. One, turned down" },
  { key: "council_tax", label: "Council tax band", placeholder: "e.g. D" },
  { key: "epc", label: "EPC rating", placeholder: "e.g. C" },
  { key: "tenure", label: "Freehold or leasehold?", placeholder: "e.g. Share of freehold" },
  { key: "lease", label: "Flats: years left on the lease", placeholder: "e.g. 125 years" },
  { key: "service_charge", label: "Flats: service charge and ground rent", placeholder: "e.g. £1,800 + £250 a year" },
];

export const MAX_ANSWER = 200;

// Only real answers, trimmed; null when there are none.
function cleaned(answers) {
  const out = {};
  for (const { key } of AGENT_QUESTIONS) {
    const value = String(answers[key] || "").trim().slice(0, MAX_ANSWER);
    if (value) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

function AgentQuestions({ propertyId }) {
  // null = loading, false = column not there yet (before 052).
  const [answers, setAnswers] = useState(null);
  const [status, setStatus] = useState("");
  const latest = useRef({});
  const saved = useRef("null");
  const timer = useRef(null);
  // Open if this home already has answers, otherwise folded away. Decided
  // once on load, so typing the first answer doesn't snap it shut.
  const startOpen = useRef(false);

  useEffect(() => {
    let live = true;
    supabase
      .from("property_notes")
      .select("agent_answers")
      .eq("property_id", propertyId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          setAnswers(false);
          return;
        }
        const loaded = data?.agent_answers || {};
        latest.current = loaded;
        saved.current = JSON.stringify(cleaned(loaded));
        startOpen.current = Boolean(cleaned(loaded));
        setAnswers(loaded);
      });
    return () => {
      live = false;
    };
  }, [propertyId]);

  async function save() {
    clearTimeout(timer.current);
    const value = cleaned(latest.current);
    const text = JSON.stringify(value);
    if (text === saved.current) return;
    setStatus("Saving...");
    const { error } = await supabase
      .from("property_notes")
      .upsert(
        { property_id: propertyId, agent_answers: value, updated_at: new Date().toISOString() },
        { onConflict: "property_id" }
      );
    if (error) {
      setStatus("Couldn't save. Check your connection and try again.");
      return;
    }
    saved.current = text;
    setStatus("Saved");
  }
  const saveRef = useRef(save);
  saveRef.current = save;

  // Save when the app goes to the background or this home closes, so a
  // locked phone mid-answer doesn't lose it.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveRef.current();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      saveRef.current();
    };
  }, []);

  if (!answers) return null;

  function change(key, value) {
    const next = { ...latest.current, [key]: value };
    latest.current = next;
    setAnswers(next);
    setStatus("");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveRef.current(), 800);
  }

  const answered = AGENT_QUESTIONS.filter(({ key }) => String(answers[key] || "").trim()).length;

  return (
    <details className="agent-questions" open={startOpen.current}>
      <summary>
        <span>Questions for the agent</span>
        <span className="muted small">
          {answered ? `${answered} of ${AGENT_QUESTIONS.length} answered` : "Optional"}
        </span>
      </summary>
      <p className="muted small">
        Ask at the viewing and note what they say. The answers show side by side when you compare homes.
      </p>
      <div className="agent-questions-list">
        {AGENT_QUESTIONS.map(({ key, label, placeholder }) => (
          <label key={key}>
            {label}
            <input
              type="text"
              value={answers[key] || ""}
              maxLength={MAX_ANSWER}
              placeholder={placeholder}
              onChange={(event) => change(key, event.target.value)}
              onBlur={() => save()}
            />
          </label>
        ))}
      </div>
      {status && <p className="muted small">{status}</p>}
    </details>
  );
}

export default AgentQuestions;

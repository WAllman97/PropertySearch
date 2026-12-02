import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useFeatures } from "../lib/features";

// Free valuation from agents the buyer deals with (migration 048). Only for
// buyers whose position says "Need to sell, not listed yet", once per agent,
// Yes / Not now, nothing shared without a yes. The wording of the consent is
// set on the server (answer_valuation); this shows the same thing.
//
// <ValuationAsk source="booking" />: on the Dashboard, the next agent they've
//   booked a viewing with.
// <ValuationSettings />: in Settings, their requests (withdraw) and anyone
//   else they could ask.

const who = (c) => [c.first_name, c.agency].filter(Boolean).join(" at ");

function AskCard({ candidate, source, onAnswered }) {
  const [postcode, setPostcode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const agency = candidate.agency || "this agent";

  async function answer(value) {
    setBusy(true);
    setError("");
    const { error: saveError } = await supabase.rpc("answer_valuation", {
      p_agent: candidate.agent_id,
      p_answer: value,
      p_source: source,
      p_sell_area: value === "yes" ? postcode.trim() || null : null,
    });
    setBusy(false);
    if (saveError) {
      setError("Couldn't save that. Please try again.");
      return;
    }
    if (value === "yes") setDone(true);
    else onAnswered();
  }

  if (done) {
    return (
      <div className="valuation-ask done" role="status">
        <p>
          <strong>Thanks.</strong> {agency} will be in touch about a valuation. You can withdraw this any time in
          Settings → What agents see.
        </p>
        <button type="button" className="link-button" onClick={onAnswered}>
          OK
        </button>
      </div>
    );
  }

  return (
    <div className="valuation-ask">
      <p className="valuation-ask-title">Free valuation from {agency}?</p>
      <p>
        You need to sell before you buy. {who(candidate)}
        {candidate.branch ? ` (${candidate.branch})` : ""}
        {candidate.booked ? ", who you've booked a viewing with," : ""} can value your home for free.
      </p>
      <label className="valuation-postcode">
        Postcode of the home you're selling <span className="muted">(optional)</span>
        <input
          value={postcode}
          onChange={(event) => setPostcode(event.target.value)}
          placeholder="e.g. SW4 7AA"
          maxLength={10}
          autoCapitalize="characters"
        />
      </label>
      <p className="muted small">
        If you say yes, we share your name, email, phone and the area of the home (e.g. SW4) with {agency} so they
        can contact you. Nothing is shared if you say not now. You can withdraw it in Settings.
      </p>
      <div className="valuation-ask-buttons">
        <button type="button" className="primary-button" disabled={busy} onClick={() => answer("yes")}>
          Yes, please
        </button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => answer("not_now")}>
          Not now
        </button>
      </div>
      {error && <p className="booking-error">{error}</p>}
    </div>
  );
}

function useCandidates(enabled) {
  const [candidates, setCandidates] = useState([]);
  const load = useCallback(async () => {
    if (!enabled) return;
    const { data, error } = await supabase.rpc("valuation_candidates");
    setCandidates(error ? [] : data || []);
  }, [enabled]);
  useEffect(() => {
    load();
  }, [load]);
  return [candidates, load];
}

// Dashboard: the next agent they've booked with, one at a time.
export default function ValuationAsk({ source = "booking" }) {
  const features = useFeatures();
  const [candidates, reload] = useCandidates(Boolean(features.valuation_leads));
  const next = candidates.find((c) => c.booked);
  if (!next) return null;
  return (
    <section className="card valuation-card">
      <AskCard key={next.agent_id} candidate={next} source={source} onAnswered={reload} />
    </section>
  );
}

// Settings -> What agents see: their requests and anyone else they could ask.
export function ValuationSettings() {
  const features = useFeatures();
  const on = Boolean(features.valuation_leads);
  const [candidates, reloadCandidates] = useCandidates(on);
  const [mine, setMine] = useState([]);
  const [asking, setAsking] = useState(null);

  const loadMine = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_valuations");
    setMine(error ? [] : data || []);
  }, []);
  useEffect(() => {
    if (on) loadMine();
  }, [on, loadMine]);

  async function withdraw(agentId) {
    await supabase.rpc("withdraw_valuation", { p_agent: agentId });
    loadMine();
  }

  // Asked and still shared.
  const requests = mine.filter((v) => v.answer === "yes" && !v.withdrawn_at);
  // Anyone they could ask: not answered yet, said not now, or withdrew.
  const askable = [
    ...candidates,
    ...mine
      .filter((v) => v.answer === "not_now" || v.withdrawn_at)
      .map((v) => ({ agent_id: v.agent_id, agency: v.agency, first_name: v.first_name, booked: false })),
  ];
  if (!on || (!requests.length && !askable.length)) return null;

  return (
    <div className="valuation-settings">
      <h3 className="settings-row-subtitle">Free valuations</h3>
      {requests.length > 0 && (
        <ul className="valuation-list">
          {requests.map((v) => (
            <li key={v.agent_id}>
              <span>
                <strong>{v.agency}</strong>
                <span className="muted">
                  {" "}
                  · asked {new Date(v.consented_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  {v.sell_area ? ` · ${v.sell_area}` : ""}
                </span>
              </span>
              <button type="button" className="link-button" onClick={() => withdraw(v.agent_id)}>
                Withdraw
              </button>
            </li>
          ))}
        </ul>
      )}
      {askable.length > 0 &&
        (asking ? (
          <AskCard
            key={asking.agent_id}
            candidate={asking}
            source="position_screen"
            onAnswered={() => {
              setAsking(null);
              reloadCandidates();
              loadMine();
            }}
          />
        ) : (
          <ul className="valuation-list">
            {askable.map((c) => (
              <li key={c.agent_id}>
                <span>
                  <strong>{c.agency}</strong>
                  {c.first_name && <span className="muted"> · {c.first_name}</span>}
                </span>
                <button type="button" className="secondary-button" onClick={() => setAsking(c)}>
                  Ask for a free valuation
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

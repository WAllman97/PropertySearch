import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Agent portal -> Today -> "Buyer demand" (migration 045): anonymous totals
// of active ViewPal buyers looking in a postcode district, with what they
// want, what they can spend and how ready they are. Never who they are.
// Finer figures (typical budget, readiness, feedback) only show once 5+
// buyers or answers stand behind them; the server enforces that.

const BEDROOMS = ["", "1", "2", "3", "4", "5"];
const TYPES = [
  ["", "Any type"],
  ["house", "House"],
  ["flat", "Flat"],
  ["bungalow", "Bungalow"],
];
const pounds = (n) =>
  n >= 1000000 ? `£${(n / 1000000).toLocaleString("en-GB", { maximumFractionDigits: 2 })}m` : `£${Math.round(n / 1000)}k`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function describe(bedrooms, type) {
  const home = type || "home";
  if (!bedrooms) return type ? `a ${type}` : "any home";
  return `a ${bedrooms}-bed ${home}`;
}

export default function BuyerDemand({ refreshKey }) {
  const [district, setDistrict] = useState("");
  const [typed, setTyped] = useState("");
  const [bedrooms, setBedrooms] = useState("");
  const [type, setType] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let current = true;
    supabase
      .rpc("agent_buyer_demand", {
        p_district: district || null,
        p_bedrooms: bedrooms ? Number(bedrooms) : null,
        p_type: type || null,
      })
      .then(({ data: result, error: rpcError }) => {
        if (!current) return;
        if (rpcError) {
          // Before migration 045: show nothing.
          if (/function/i.test(rpcError.message)) setHidden(true);
          else setError("Couldn't load buyer demand.");
          return;
        }
        setError("");
        setData(result);
      });
    return () => {
      current = false;
    };
  }, [district, bedrooms, type, refreshKey]);

  if (hidden || (!data && !error)) return null;

  function lookUp(event) {
    event.preventDefault();
    const value = typed.trim().toUpperCase().replace(/\s+/g, "");
    if (value) setDistrict(value);
  }

  const shown = data?.district;
  const districts = data?.districts || [];
  const options = shown && !districts.includes(shown) ? [...districts, shown] : districts;
  const maxBand = Math.max(1, ...(data?.budget_bands || []).map((b) => b.buyers));
  const min = data?.min_n || 5;

  return (
    <section className="card agent-demand">
      <div className="section-header">
        <div>
          <h3>Buyer demand</h3>
          <p className="muted">
            Active ViewPal buyers looking in an area, whichever agents they use. Totals only: we never
            show who they are.
          </p>
        </div>
      </div>

      <div className="agent-demand-controls">
        {options.length > 0 && (
          <label>
            Area
            <select value={shown || ""} onChange={(event) => setDistrict(event.target.value)}>
              {options.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Bedrooms
          <select value={bedrooms} onChange={(event) => setBedrooms(event.target.value)}>
            {BEDROOMS.map((b) => (
              <option key={b} value={b}>
                {b ? `${b} bed` : "Any"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={type} onChange={(event) => setType(event.target.value)}>
            {TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <form className="agent-demand-lookup" onSubmit={lookUp}>
          <label>
            Another area
            <input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="e.g. SW4"
              maxLength={8}
              autoCapitalize="characters"
            />
          </label>
          <button type="submit" className="secondary-button">
            Look up
          </button>
        </form>
      </div>

      {error && <p className="booking-error">{error}</p>}

      {data && !shown && (
        <p className="muted">
          Add a listing with a postcode and we'll show demand there, or look up any area above.
        </p>
      )}

      {shown && (
        <>
          <p className="agent-demand-headline">
            <strong>{data.buyers}</strong>{" "}
            {data.buyers === 1 ? "active buyer is" : "active buyers are"} looking in {shown} for{" "}
            {describe(bedrooms, type)}
          </p>

          <div className="agent-demand-grid">
            <div>
              <h4>What they can spend</h4>
              <ul className="agent-demand-bars">
                {data.budget_bands.map((b) => (
                  <li key={b.band}>
                    <span>{b.band}</span>
                    <span className="agent-demand-bar" aria-hidden="true">
                      <span style={{ width: `${(b.buyers / maxBand) * 100}%` }} />
                    </span>
                    <strong>{b.buyers}</strong>
                  </li>
                ))}
              </ul>
              {data.no_budget > 0 && <p className="muted small">{plural(data.no_budget, "buyer")} with no budget set.</p>}
            </div>

            <div className="agent-demand-facts">
              <div>
                <span className="muted small">Typical budget</span>
                <strong>{data.median_budget ? pounds(data.median_budget) : "–"}</strong>
                {!data.median_budget && <span className="muted small">Shown once {min}+ buyers have a budget</span>}
              </div>
              <div>
                <span className="muted small">Ready to proceed</span>
                <strong>{data.ready_pct !== null && data.ready_pct !== undefined ? `${data.ready_pct}%` : "–"}</strong>
                <span className="muted small">
                  {data.ready_pct !== null && data.ready_pct !== undefined
                    ? `of ${data.sharing_position} who share their buying position`
                    : `Shown once ${min}+ share their buying position`}
                </span>
              </div>
              <div>
                <span className="muted small">Bedrooms wanted (at least)</span>
                <span>
                  {["1", "2", "3", "4+"].map((k) => `${k}: ${data.bedrooms[k]}`).join(" · ")}
                  {data.bedrooms.any ? ` · any: ${data.bedrooms.any}` : ""}
                </span>
              </div>
              <div>
                <span className="muted small">Would consider</span>
                <span>
                  houses {data.types.house} · flats {data.types.flat} · bungalows {data.types.bungalow}
                </span>
              </div>
            </div>
          </div>

          <h4>After viewings in {shown} (last 90 days)</h4>
          {data.feedback ? (
            <p>
              Not for us {data.feedback.not_for_us} · Maybe {data.feedback.maybe} · Keen (second look,
              very interested or likely to offer) {data.feedback.second_look}
            </p>
          ) : (
            <p className="muted small">
              {data.feedback_answers
                ? `${plural(data.feedback_answers, "answer")} so far: shown once there are ${min}.`
                : "No answers yet."}
            </p>
          )}

          <p className="muted small">
            Active: still searching, and used ViewPal in the last 30 days. A buyer counts if their
            search would take {describe(bedrooms, type)} in {shown}.
          </p>
        </>
      )}
    </section>
  );
}

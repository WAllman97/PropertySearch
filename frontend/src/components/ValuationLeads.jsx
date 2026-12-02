import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { useFeatures } from "../lib/features";

// Agent portal -> Today -> "Valuation leads" (migration 048): buyers who
// need to sell and asked this branch for a free valuation. The whole branch
// sees them. The buyer can withdraw, which removes the lead from here.

const STATUSES = [
  ["new", "New"],
  ["contacted", "Contacted"],
  ["booked", "Valuation booked"],
  ["instructed", "Instructed"],
  ["lost", "Lost"],
];
const TIMEFRAME = { asap: "wants to move as soon as possible", "3_months": "within 3 months", "6_months": "within 6 months", flexible: "flexible on timing" };
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export default function ValuationLeads() {
  const features = useFeatures();
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc("agent_valuation_leads");
    // Before migration 048: show nothing.
    setLeads(rpcError ? [] : data || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function setStatus(lead, status) {
    setError("");
    setLeads((list) => list.map((l) => (l.id === lead.id ? { ...l, status } : l)));
    const { error: saveError } = await supabase.rpc("set_valuation_status", { p_id: lead.id, p_status: status });
    if (saveError) {
      setError("Couldn't save that. Please try again.");
      load();
    }
  }

  // Shown when there are leads, or (while it's being tried out) to admins.
  if (!leads || (!leads.length && !features.valuation_leads)) return null;
  const open = leads.filter((l) => ["new", "contacted", "booked"].includes(l.status)).length;

  return (
    <section className="card agent-valuations">
      <h3>Valuation leads</h3>
      <p className="muted">
        Buyers who need to sell and asked your branch for a free valuation. They agreed to share these details with you.
        {leads.length ? ` ${open} open.` : ""}
      </p>
      {!leads.length ? (
        <p className="muted small">
          None yet. Buyers who need to sell are asked, once, if they'd like a free valuation from an agent they've booked
          with.
        </p>
      ) : (
        <ul className="agent-valuation-list">
          {leads.map((l) => (
            <li key={l.id} className={l.status === "new" ? "new" : ""}>
              <div className="agent-valuation-who">
                <strong>{l.contact_name || "A buyer"}</strong>
                <span className="muted">
                  {[
                    l.sell_area ? `Home in ${l.sell_area}` : "Area not given",
                    TIMEFRAME[l.timeframe],
                    `asked ${day(l.consented_at)}`,
                    l.for_agent ? `via ${l.for_agent.split(" ")[0]}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="agent-valuation-contact">
                  {l.contact_email && <a href={`mailto:${l.contact_email}`}>{l.contact_email}</a>}
                  {l.contact_phone && (
                    <>
                      {" · "}
                      <a href={`tel:${l.contact_phone.replace(/\s/g, "")}`}>{l.contact_phone}</a>
                    </>
                  )}
                </span>
              </div>
              <select value={l.status} onChange={(event) => setStatus(l, event.target.value)} aria-label="Lead status">
                {STATUSES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="booking-error">{error}</p>}
    </section>
  );
}

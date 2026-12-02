import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// /admin → Buyer demand (migration 049): active buyers per postcode district,
// busiest first. The number to take to agents: "N buyers searching SW18,
// X ready to proceed". Your own household is left out.

const pctText = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");

export default function AdminBuyerDemand() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    const { data: result, error: rpcError } = await supabase.rpc("admin_buyer_demand");
    if (rpcError) setError(/function/i.test(rpcError.message) ? "Run migration 049 first." : rpcError.message);
    else setData(result);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <section className="card">
        <h2>Buyer demand by district</h2>
        <p className="booking-error">{error}</p>
      </section>
    );
  }
  if (!data) return null;

  return (
    <section className="card admin-demand">
      <div className="section-header">
        <div>
          <h2>Buyer demand by district</h2>
          <p>
            Active buyers (last 30 days) whose search covers each district. A buyer searching several
            districts counts in each. The /agents page shows a district only once 5+ buyers are behind it.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={load}>
          Refresh
        </button>
      </div>

      <div className="admin-tiles">
        <div className="admin-tile small">
          <span className="admin-tile-label">Active buyers</span>
          <span className="admin-tile-value">{data.active_buyers}</span>
        </div>
        <div className="admin-tile small">
          <span className="admin-tile-label">With a saved search</span>
          <span className="admin-tile-value">{pctText(data.with_search, data.active_buyers)}</span>
          <span className="admin-tile-target">
            {data.with_search} of {data.active_buyers}: only these count in a district
          </span>
        </div>
      </div>

      {!data.districts.length ? (
        <p className="muted">No active buyer has a search covering a district yet.</p>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>District</th>
                <th className="num">Active buyers</th>
                <th className="num">Ready to proceed</th>
                <th className="num">Sharing position</th>
                <th className="num">Ready and sharing</th>
                <th className="num">Proof uploaded</th>
                <th>On /agents</th>
              </tr>
            </thead>
            <tbody>
              {data.districts.map((d) => (
                <tr key={d.district}>
                  <th scope="row">{d.district}</th>
                  <td className="num">{d.buyers}</td>
                  <td className="num">
                    {d.ready} <span className="muted">({pctText(d.ready, d.buyers)})</span>
                  </td>
                  <td className="num">{d.sharing}</td>
                  <td className="num">{d.ready_shared}</td>
                  <td className="num">{d.proof}</td>
                  <td>{d.buyers >= 5 ? "Shown" : <span className="muted">Fewer than 5</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

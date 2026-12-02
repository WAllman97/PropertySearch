import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { forgetFeatures } from "../lib/features";

// /admin -> Features being tried out (migration 048). Off: only admins see
// them (to demo). On: every buyer and agent.

const ABOUT = {
  valuation_leads: {
    name: "Valuation leads",
    text: "Buyers who need to sell are asked, once per agent they've booked with, if they'd like a free valuation. A yes goes to that branch by email and in its portal.",
  },
  feedback_extras: {
    name: "Vendor feedback extras",
    text: "After a viewing: four levels of interest (adds Very interested / Likely to offer), the buyer's view on price, and one reminder after 24 hours. Agents get Copy for vendor.",
  },
};

export default function AdminFeatures() {
  const [features, setFeatures] = useState(null);
  const [counts, setCounts] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const [f, c] = await Promise.all([supabase.rpc("admin_features"), supabase.rpc("admin_valuation_counts")]);
    if (f.error) {
      setError(/function|relation/i.test(f.error.message) ? "Run migration 048 first." : f.error.message);
      return;
    }
    setError("");
    setFeatures(f.data || []);
    setCounts(c.error ? [] : c.data || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function flip(key, on) {
    const label = ABOUT[key]?.name || key;
    if (!window.confirm(on ? `Switch on ${label} for every buyer and agent?` : `Switch off ${label}? Only admins will see it.`)) return;
    setBusy(key);
    const { error: rpcError } = await supabase.rpc("admin_set_feature", { p_key: key, p_on: on });
    setBusy("");
    if (rpcError) setError(rpcError.message);
    forgetFeatures();
    load();
  }

  return (
    <section className="card">
      <div className="section-header">
        <div>
          <h2>Features being tried out</h2>
          <p>Off: only admins see them, so you can demo them. On: everyone.</p>
        </div>
      </div>
      {error && <p className="booking-error">{error}</p>}
      {features && (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <tbody>
              {features.map((f) => (
                <tr key={f.key}>
                  <td>
                    <strong>{ABOUT[f.key]?.name || f.key}</strong>
                    <div className="muted">{ABOUT[f.key]?.text}</div>
                  </td>
                  <td>{f.enabled ? <strong>On for everyone</strong> : <span className="muted">Admins only</span>}</td>
                  <td>
                    <button
                      type="button"
                      className={f.enabled ? "secondary-button" : "primary-button"}
                      disabled={busy === f.key}
                      onClick={() => flip(f.key, !f.enabled)}
                    >
                      {f.enabled ? "Switch off" : "Switch on"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {counts.length > 0 && (
        <>
          <h3>Valuation leads by branch</h3>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Branch</th>
                  <th className="num">Leads</th>
                  <th className="num">Open</th>
                  <th className="num">Instructed</th>
                  <th className="num">Said not now</th>
                </tr>
              </thead>
              <tbody>
                {counts.map((c) => (
                  <tr key={c.branch_key}>
                    <td>{c.label || c.branch_key}</td>
                    <td className="num">{c.leads}</td>
                    <td className="num">{c.open_leads}</td>
                    <td className="num">{c.instructed}</td>
                    <td className="num">{c.not_now}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

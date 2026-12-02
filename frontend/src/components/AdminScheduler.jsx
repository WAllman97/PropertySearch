import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// /admin -> Scheduled jobs (migration 047): Supabase starts each GitHub
// workflow on its timetable. Shows the last start per job and GitHub's
// answer, so a problem (most likely the GitHub token expiring) is visible.

const NAMES = {
  "viewing-reminders.yml": "Viewing reminders",
  "nightly-backup.yml": "Nightly backup",
  "sold-price-comps.yml": "Sold prices",
  "billing-sync.yml": "Billing sync",
  "monthly-value-report.yml": "Monthly reports",
  "agent-trial-emails.yml": "Trial emails",
};

const when = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })
    : "Not yet";

function answer(row) {
  if (!row.last_called) return <span className="muted">Waiting for its first run</span>;
  if (row.error) return <span className="admin-flag">{row.error}</span>;
  if (row.status_code === null || row.status_code === undefined) return <span className="muted">Sent, waiting for GitHub</span>;
  if (row.status_code < 300) return "Started";
  if (row.status_code === 401 || row.status_code === 403) {
    return <span className="admin-flag">GitHub refused ({row.status_code}): the token has probably expired</span>;
  }
  return <span className="admin-flag">GitHub answered {row.status_code}</span>;
}

export default function AdminScheduler() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc("admin_scheduler_status");
    if (rpcError) setError(/function|relation|schema/i.test(rpcError.message) ? "Run migration 047 first." : rpcError.message);
    else {
      setError("");
      setRows(data || []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const failing = (rows || []).filter((r) => r.failures_24h > 0);

  return (
    <section className="card">
      <div className="section-header">
        <div>
          <h2>Scheduled jobs</h2>
          <p>
            Supabase starts each job on time; GitHub's own timers stay on as a backup.{" "}
            {rows && !failing.length && rows.some((r) => r.last_called) ? "All fine in the last 24 hours." : ""}
            {failing.length > 0 && (
              <span className="admin-flag">
                {failing.length} job{failing.length === 1 ? "" : "s"} had a problem in the last 24 hours.
              </span>
            )}
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={load}>
          Refresh
        </button>
      </div>
      {error && <p className="booking-error">{error}</p>}
      {rows && (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Timetable (UTC)</th>
                <th>Last started</th>
                <th>GitHub</th>
                <th className="num">Runs 24h</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.workflow} className={r.failures_24h > 0 ? "admin-row-risk" : ""}>
                  <td>{NAMES[r.workflow] || r.workflow}</td>
                  <td>
                    <code>{r.schedule || "not scheduled"}</code>
                    {r.schedule && !r.active ? " (paused)" : ""}
                  </td>
                  <td>{when(r.last_called)}</td>
                  <td>{answer(r)}</td>
                  <td className="num">{r.calls_24h}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

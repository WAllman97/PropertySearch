import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// /admin -> Requests buyers sent themselves (migration 054): viewing requests
// where we had no email for the agent, so the buyer had to leave the app to
// send it. Grouped by agent, busiest first; add the agent's email here and
// it goes into the agent directory, so the next buyer's form fills it in.

const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const VIA = { copy_open: "copied and opened the listing", share: "shared it", copy: "copied it" };
const STATUS = { pending: "waiting", proposed: "agent suggested a time", confirmed: "confirmed", declined: "declined", cancelled: "cancelled" };

// "Hamptons, Clapham" -> { agency: "Hamptons", branch: "Clapham" }
function splitName(name) {
  const [agency, ...rest] = String(name || "").split(",");
  return { agency: agency.trim(), branch: rest.join(",").trim() };
}

function AddEmail({ agent, onSaved, initial = "" }) {
  const [email, setEmail] = useState(initial);
  const [phone, setPhone] = useState(agent.directory_phone || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const p = agent.directory_id
      ? { id: agent.directory_id, email, phone }
      : { ...splitName(agent.agent_name), email, phone };
    const { error: rpcError } = await supabase.rpc("admin_save_directory_entry", { p });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    onSaved();
  }

  return (
    <form className="admin-sent-add" onSubmit={save}>
      <input type="email" required placeholder="Agent's email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input type="tel" placeholder="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <button type="submit" className="secondary-button" disabled={busy}>
        {busy ? "Saving..." : "Save to directory"}
      </button>
      {error && <span className="booking-error">{error}</span>}
    </form>
  );
}

export default function SentByBuyers() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    const { data: result, error: rpcError } = await supabase.rpc("admin_requests_sent_by_buyers", { p_days: days });
    if (rpcError) {
      setError(/function|relation/i.test(rpcError.message) ? "Run migration 054 first." : rpcError.message);
      return;
    }
    setError("");
    setData(result);
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const share = data?.total ? Math.round((100 * data.sent_by_buyer) / data.total) : 0;
  const todo = (data?.agents || []).filter((a) => !a.known_email && a.agent_name).length;

  return (
    <section className="card admin-sent">
      <div className="section-header">
        <div>
          <h2>Requests buyers sent themselves</h2>
          <p>
            Viewing requests where we had no email for the agent, so the buyer had to leave the app. Add the agent's
            email and the next buyer's request goes straight from ViewPal.
          </p>
        </div>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
          <option value={365}>Last year</option>
        </select>
      </div>
      {error && <p className="booking-error">{error}</p>}
      {data && (
        <>
          <p className="admin-sent-summary">
            <strong>{data.sent_by_buyer}</strong> of {data.total} request{data.total === 1 ? "" : "s"} ({share}%) had to be
            sent by the buyer. {data.emailed} went to the agent by email from ViewPal.
            {todo > 0 ? ` ${todo} agent${todo === 1 ? " still needs" : "s still need"} an email.` : data.sent_by_buyer ? " We now have an email for every one of these agents." : ""}
          </p>
          {data.agents.length > 0 && (
            <ul className="admin-sent-list">
              {data.agents.map((a, i) => (
                <li key={`${a.agent_name}-${i}`}>
                  <div className="admin-sent-head">
                    <div>
                      <strong>{a.agent_name || "Agent not named"}</strong>
                      <span className="admin-directory-meta">
                        {" "}
                        · {a.requests} request{a.requests === 1 ? "" : "s"}, last {day(a.last_at)}
                        {a.answered ? ` · agent answered ${a.answered}` : ""}
                        {a.requests - a.sent > 0 ? ` · ${a.requests - a.sent} maybe never sent` : ""}
                      </span>
                    </div>
                    <button type="button" className="link-button" onClick={() => setOpen(open === i ? null : i)}>
                      {open === i ? "Hide homes" : "Homes"}
                    </button>
                  </div>
                  {a.directory_email ? (
                    <p className="admin-sent-known">
                      In the directory: <a href={`mailto:${a.directory_email}`}>{a.directory_email}</a>. The next buyer's
                      request goes straight from ViewPal.
                    </p>
                  ) : a.known_email && a.agent_name ? (
                    <>
                      <p className="admin-sent-known">An agent there has since answered a buyer from this address:</p>
                      <AddEmail agent={a} onSaved={load} initial={a.known_email} />
                    </>
                  ) : a.agent_name ? (
                    <AddEmail agent={a} onSaved={load} />
                  ) : (
                    <p className="admin-directory-meta">The buyer didn't name the agent: see the listing.</p>
                  )}
                  {open === i && (
                    <ul className="admin-sent-homes">
                      {a.homes.map((h) => (
                        <li key={h.id}>
                          {h.listing_url ? (
                            <a href={h.listing_url} target="_blank" rel="noreferrer">
                              {h.address}
                            </a>
                          ) : (
                            h.address
                          )}
                          <span className="admin-directory-meta">
                            {" "}
                            · {day(h.at)} · {STATUS[h.status] || h.status}
                            {h.shared_via ? ` · buyer ${VIA[h.shared_via]}` : " · no sign it was sent"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

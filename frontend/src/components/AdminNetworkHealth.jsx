import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { hoursAndMinutes } from "../../api/_lib/report-rows.js";

// /admin -> Network health (migration 044). North star: active buyers
// connected to 2+ estate agencies. Figures leave out your own household;
// the definitions are in 044_network_health.sql and the footnote below.

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const pctText = (part, whole) => {
  const p = pct(part, whole);
  return p === null ? "–" : `${p}%`;
};
const dayLabel = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");

function Tile({ label, value, detail, big }) {
  return (
    <div className={`admin-tile${big ? " admin-north-star" : " small"}`}>
      <span className="admin-tile-label">{label}</span>
      <span className="admin-tile-value">{value}</span>
      {detail && <span className="admin-tile-target">{detail}</span>}
    </div>
  );
}

// The north star over time, one bar per day /admin was opened.
function Trend({ points }) {
  const max = Math.max(1, ...points.map((p) => p.multi_agency_buyers));
  return (
    <figure className="admin-chart">
      <figcaption>
        <strong>Active buyers at 2+ agencies</strong>
        <span className="muted"> · recorded each day /admin is opened</span>
      </figcaption>
      <div className="admin-bars" aria-hidden="true">
        {!points.some((p) => p.multi_agency_buyers) && <span className="admin-empty">None yet</span>}
        {points.map((p) => (
          <div className="admin-bar-slot" key={p.day}>
            <div className="admin-bar" style={{ height: `${(p.multi_agency_buyers / max) * 100}%` }} />
            <span className="admin-bar-tip">
              {dayLabel(p.day)}: {p.multi_agency_buyers} of {p.active_buyers} active buyers
            </span>
          </div>
        ))}
      </div>
      <div className="admin-axis" aria-hidden="true">
        <span>{dayLabel(points[0]?.day)}</span>
        <span>{dayLabel(points[points.length - 1]?.day)}</span>
      </div>
      <table className="visually-hidden">
        <caption>Active buyers at 2+ agencies by day</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.day}>
              <th scope="row">{dayLabel(p.day)}</th>
              <td>
                {p.multi_agency_buyers} of {p.active_buyers}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function branchState(b) {
  if (b.active_now && b.active_prev) return "Retained";
  if (b.active_now) return "New or back";
  if (b.active_prev) return <span className="admin-flag">Lapsed</span>;
  return <span className="muted">Quiet</span>;
}

export default function AdminNetworkHealth() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    const { data: result, error: rpcError } = await supabase.rpc("admin_network_health");
    if (rpcError) setError(/function/i.test(rpcError.message) ? "Run migration 044 first." : rpcError.message);
    else setData(result);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <section className="card">
        <h2>Network health</h2>
        <p className="booking-error">{error}</p>
      </section>
    );
  }
  if (!data) return null;

  const { invites: inv, viewings: v, branches: br } = data;
  const perActiveBranch = br.active ? Math.round(br.minutes_saved / br.active) : 0;

  return (
    <section className="card admin-network">
      <div className="section-header">
        <div>
          <h2>Network health</h2>
          <p>Last 30 days. A buyer counts once however many people are in the household.</p>
        </div>
        <button type="button" className="secondary-button" onClick={load}>
          Refresh
        </button>
      </div>

      <div className="admin-tiles">
        <Tile
          big
          label="North star: active buyers at 2+ agencies"
          value={data.north_star}
          detail={
            data.active_buyers
              ? `${pctText(data.multi_agency_buyers, data.active_buyers)} of ${data.active_buyers} active buyers`
              : "No active buyers in the last 30 days"
          }
        />
        <Tile
          label="Active buyers connected to an agent"
          value={pctText(data.connected_buyers, data.active_buyers)}
          detail={`${data.connected_buyers} of ${data.active_buyers}`}
        />
        <Tile
          label="Agent branches per active buyer"
          value={Number(data.avg_branches_per_buyer).toLocaleString("en-GB")}
          detail={`${Number(data.avg_branches_per_connected_buyer).toLocaleString("en-GB")} among connected buyers`}
        />
        <Tile
          label="Viewings booked via ViewPal"
          value={v.booked_30d + v.requests_30d}
          detail={`${v.booked_30d - v.guest_30d} by app buyers · ${v.guest_30d} guests · ${v.requests_30d} requests agreed`}
        />
        <Tile
          label="Buyer → agent invitations"
          value={inv.buyer_sent_30d}
          detail={`${inv.buyer_joined_30d} agents joined · ${pctText(inv.buyer_judged_joined, inv.buyer_judged)} convert (sent 7–90 days ago)`}
        />
        <Tile
          label="Agent → buyer sign-ups"
          value={inv.agent_joined_30d}
          detail={`${inv.agent_link_30d} from invite links · ${inv.agent_booking_30d} from bookings · ${inv.agent_joined_all} all time`}
        />
        <Tile
          label="Branch retention"
          value={pctText(br.retained, br.active_prev)}
          detail={`${br.retained} of ${br.active_prev} active last month still active · ${br.active} active now of ${br.all}`}
        />
        <Tile
          label="Admin time saved per active branch"
          value={perActiveBranch ? hoursAndMinutes(perActiveBranch) : "–"}
          detail={`${br.minutes_saved ? hoursAndMinutes(br.minutes_saved) : "none"} across ${br.active} active branches`}
        />
      </div>

      <div className="admin-network-split">
        <Trend points={data.trend || []} />
        <div>
          <h3>Active buyers by agencies</h3>
          <ul className="admin-network-list">
            {[0, 1, 2, 3].map((k) => {
              const n = data.buyers_by_agencies.find((x) => x.agencies === k)?.buyers || 0;
              return (
                <li key={k}>
                  <span>{k === 0 ? "No agent yet" : k === 3 ? "3+ agencies" : `${k} agenc${k === 1 ? "y" : "ies"}`}</span>
                  <strong>{n}</strong>
                </li>
              );
            })}
          </ul>
          <h3>Active branches per postcode district</h3>
          {data.districts.length ? (
            <ul className="admin-network-list">
              {data.districts.map((d) => (
                <li key={d.district}>
                  <span>{d.district}</span>
                  <strong>{d.branches}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No active branch has a live listing with a postcode yet.</p>
          )}
        </div>
      </div>

      <h3>By branch</h3>
      {!data.branch_rows.length && <p className="muted">No agent branches yet.</p>}
      <div className="admin-table-wrap" hidden={!data.branch_rows.length}>
        <table className="admin-table">
          <thead>
            <tr>
              <th>Branch</th>
              <th className="num">Active buyers</th>
              <th className="num">All buyers</th>
              <th className="num">Viewings</th>
              <th className="num">Time saved</th>
              <th>This month vs last</th>
            </tr>
          </thead>
          <tbody>
            {data.branch_rows.map((b) => (
              <tr key={b.branch_key} className={b.active_prev && !b.active_now ? "admin-row-risk" : ""}>
                <td>{b.label || b.branch_key}</td>
                <td className="num">{b.active_buyers}</td>
                <td className="num">{b.all_buyers}</td>
                <td className="num">{b.bookings}</td>
                <td className="num">{b.minutes_saved ? hoursAndMinutes(b.minutes_saved) : "–"}</td>
                <td>{branchState(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="muted admin-footnote">
        Connected: the buyer and the branch have dealt with each other through ViewPal (a viewing
        booked or requested, an offer, the buyer inviting the agent, or the buyer joining through the
        agent). Homes sent automatically don't count on their own. Agencies: two branches of one agency
        count once. Active buyer: still searching, and signed in, saved a home, booked or made an offer
        in the last 30 days. Active branch: had activity in the last 30 days (as in the monthly
        report). Agent invite links shared outside ViewPal aren't counted, only the sign-ups they bring.
      </p>
    </section>
  );
}

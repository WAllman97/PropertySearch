import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// /admin -> Agent directory (migration 052): estate agent branches in the
// areas we sell to, with their published phone and general email, and where
// each one is in the sales conversation.

export const STATUSES = [
  ["not_contacted", "Not contacted"],
  ["contacted", "Contacted"],
  ["replied", "Replied"],
  ["demo_booked", "Demo booked"],
  ["trial", "On trial"],
  ["customer", "Customer"],
  ["not_interested", "Not interested"],
  ["do_not_contact", "Do not contact"],
];
const STATUS_TEXT = Object.fromEntries(STATUSES);
const NO_EMAILS = ["customer", "not_interested", "do_not_contact"];
const COMPANY = { ltd: "Ltd", llp: "LLP", plc: "PLC", sole_or_partnership: "Sole trader / partnership", unknown: "Company type unknown" };
const BLANK = { agency: "", branch: "", postcode: "", phone: "", email: "", website: "", company_type: "unknown", services: "both" };

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export default function AgentDirectory() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [district, setDistrict] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(null); // id with notes open
  const [notes, setNotes] = useState("");
  const [editing, setEditing] = useState(null); // { id, email, phone, website }
  const [adding, setAdding] = useState(null);
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc("admin_agent_directory");
    if (rpcError) {
      setError(/function|relation/i.test(rpcError.message) ? "Run migration 052 first." : rpcError.message);
      setRows([]);
      return;
    }
    setError("");
    setRows(data || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const districts = useMemo(() => [...new Set((rows || []).map((r) => r.district).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows || []).filter(
      (r) =>
        (!district || r.district === district) &&
        (!status || r.status === status) &&
        (!q || `${r.agency} ${r.branch || ""} ${r.email || ""} ${(r.negotiator_emails || []).join(" ")}`.toLowerCase().includes(q))
    );
  }, [rows, district, status, search]);

  async function save(row, patch) {
    setError("");
    setRows((list) => list.map((r) => (r.id === row.id ? { ...r, ...patch, ...(patch.contacted ? { last_contacted_at: new Date().toISOString() } : {}) } : r)));
    const { error: rpcError } = await supabase.rpc("admin_save_directory_entry", { p: { id: row.id, ...patch } });
    if (rpcError) {
      setError(rpcError.message);
      load();
    }
  }

  async function add(event) {
    event.preventDefault();
    setError("");
    const { error: rpcError } = await supabase.rpc("admin_save_directory_entry", { p: adding });
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setAdding(null);
    load();
  }

  async function remove(row) {
    if (!window.confirm(`Delete ${row.agency}${row.branch ? `, ${row.branch}` : ""} from the directory?`)) return;
    await supabase.rpc("admin_delete_directory_entry", { p_id: row.id });
    load();
  }

  // Emails to write to: not customers, not "not interested" or "do not
  // contact", and only companies (sole traders and partnerships need consent
  // first under PECR).
  const mailable = shown.filter((r) => r.email && !NO_EMAILS.includes(r.status) && r.company_type !== "sole_or_partnership");
  const heldBack = shown.filter((r) => r.email && !NO_EMAILS.includes(r.status) && r.company_type === "sole_or_partnership").length;

  async function copyEmails() {
    try {
      await navigator.clipboard.writeText([...new Set(mailable.map((r) => r.email))].join("; "));
      setCopied(`Copied ${mailable.length}`);
    } catch {
      setCopied("Couldn't copy");
    }
    setTimeout(() => setCopied(""), 2500);
  }

  function download() {
    const head = ["agency", "branch", "district", "postcode", "address", "phone", "email", "website", "company_type", "services", "status", "last_contacted", "on_viewpal", "buyer_requests", "notes"];
    const lines = shown.map((r) =>
      [r.agency, r.branch, r.district, r.postcode, r.address, r.phone, r.email, r.website, r.company_type, r.services, r.status, r.last_contacted_at?.slice(0, 10), r.on_viewpal ? "yes" : "", r.buyer_requests || "", r.outreach_notes]
        .map(csvCell)
        .join(",")
    );
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `agent-directory${district ? `-${district}` : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const counts = useMemo(() => {
    const all = rows || [];
    return {
      total: all.length,
      email: all.filter((r) => r.email).length,
      phone: all.filter((r) => r.phone).length,
      viewpal: all.filter((r) => r.on_viewpal).length,
      contacted: all.filter((r) => r.status !== "not_contacted").length,
    };
  }, [rows]);

  return (
    <section className="card admin-directory">
      <div className="section-header">
        <div>
          <h2>Agent directory</h2>
          <p>
            Branches in the areas we sell to, from their own websites: the contact list for selling, and a fallback
            for buyers' viewing requests.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={() => setAdding(adding ? null : { ...BLANK })}>
          {adding ? "Cancel" : "Add a branch"}
        </button>
      </div>
      {error && <p className="booking-error">{error}</p>}

      {rows && rows.length > 0 && (
        <p className="admin-directory-counts">
          {counts.total} branches · {counts.email} with an email · {counts.phone} with a phone · {counts.viewpal} on
          ViewPal · {counts.contacted} contacted so far
        </p>
      )}

      {adding && (
        <form className="admin-directory-add" onSubmit={add}>
          {[
            ["agency", "Agency"],
            ["branch", "Branch"],
            ["postcode", "Postcode"],
            ["phone", "Phone"],
            ["email", "General email"],
            ["website", "Website"],
          ].map(([key, label]) => (
            <label key={key}>
              {label}
              <input value={adding[key]} onChange={(e) => setAdding({ ...adding, [key]: e.target.value })} required={key === "agency"} />
            </label>
          ))}
          <label>
            Company
            <select value={adding.company_type} onChange={(e) => setAdding({ ...adding, company_type: e.target.value })}>
              {Object.entries(COMPANY).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="primary-button">
            Save branch
          </button>
        </form>
      )}

      {rows && rows.length > 0 && (
        <>
          <div className="admin-directory-filters">
            <select value={district} onChange={(e) => setDistrict(e.target.value)} aria-label="District">
              <option value="">All districts</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">Any status</option>
              {STATUSES.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            <input type="search" placeholder="Search agency or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="admin-directory-actions">
            <button type="button" className="secondary-button" onClick={copyEmails} disabled={!mailable.length}>
              {copied || `Copy ${mailable.length} email${mailable.length === 1 ? "" : "s"}`}
            </button>
            <button type="button" className="secondary-button" onClick={download} disabled={!shown.length}>
              Download CSV
            </button>
            <span className="admin-directory-hint">
              Showing {shown.length}. Copy leaves out customers, not interested and do not contact
              {heldBack ? `, and ${heldBack} sole trader or partnership address${heldBack === 1 ? "" : "es"} (they need consent before marketing emails)` : ""}
              . Every email needs a way to opt out.
            </span>
          </div>

          <ul className="admin-directory-list">
            {shown.map((r) => (
              <li key={r.id} className={`status-${r.status}`}>
                <div className="admin-directory-main">
                  <div className="admin-directory-who">
                    <strong>
                      {r.agency}
                      {r.branch ? `, ${r.branch}` : ""}
                    </strong>
                    <span className="admin-directory-meta">
                      {[r.district, r.services && r.services !== "both" ? `${r.services} only` : "", COMPANY[r.company_type] && r.company_type !== "unknown" ? COMPANY[r.company_type] : ""]
                        .filter(Boolean)
                        .join(" · ")}
                      {r.on_viewpal && <span className="admin-chip on">On ViewPal</span>}
                      {r.buyer_requests > 0 && (
                        <span className="admin-chip">
                          {r.buyer_requests} buyer request{r.buyer_requests === 1 ? "" : "s"}
                        </span>
                      )}
                    </span>
                    <span className="admin-directory-contact">
                      {r.phone && <a href={`tel:${r.phone.replace(/\s+/g, "")}`}>{r.phone}</a>}
                      {r.email && <a href={`mailto:${r.email}`}>{r.email}</a>}
                      {!r.email && r.answered_email && (
                        <a href={`mailto:${r.answered_email}`} title="Answered a buyer's viewing request">
                          {r.answered_email}
                        </a>
                      )}
                      {r.website && (
                        <a href={r.website} target="_blank" rel="noreferrer">
                          Website
                        </a>
                      )}
                    </span>
                    {r.negotiator_emails?.length > 0 && (
                      <span className="admin-directory-meta">
                        Negotiators who answered buyers:{" "}
                        {r.negotiator_emails.map((e, i) => (
                          <span key={e}>
                            {i > 0 && ", "}
                            <a href={`mailto:${e}`}>{e}</a>
                          </span>
                        ))}
                      </span>
                    )}
                    {r.last_contacted_at && (
                      <span className="admin-directory-meta">
                        Last contacted {new Date(r.last_contacted_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                      </span>
                    )}
                    {r.outreach_notes && open !== r.id && <span className="admin-directory-note">{r.outreach_notes}</span>}
                  </div>
                  <div className="admin-directory-controls">
                    <select value={r.status} onChange={(e) => save(r, { status: e.target.value })} aria-label="Status">
                      {STATUSES.map(([v, t]) => (
                        <option key={v} value={v}>
                          {t}
                        </option>
                      ))}
                    </select>
                    {r.status === "not_contacted" && (
                      <button type="button" className="link-button" onClick={() => save(r, { status: "contacted", contacted: true })}>
                        Mark contacted
                      </button>
                    )}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setOpen(open === r.id ? null : r.id);
                        setNotes(r.outreach_notes || "");
                        setEditing(null);
                      }}
                    >
                      {open === r.id ? "Close" : "Notes"}
                    </button>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        setOpen(null);
                        setEditing(
                          editing?.id === r.id
                            ? null
                            : {
                                id: r.id,
                                // An address that answered a buyer's request is a good start.
                                email: r.email || r.answered_email || r.negotiator_emails?.[0] || "",
                                phone: r.phone || "",
                                website: r.website || "",
                              }
                        );
                      }}
                    >
                      {editing?.id === r.id ? "Close" : "Edit details"}
                    </button>
                  </div>
                </div>
                {editing?.id === r.id && (
                  <form
                    className="admin-directory-edit"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const email = editing.email.trim().toLowerCase();
                      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                        setError("That email doesn't look right.");
                        return;
                      }
                      save(r, { email, phone: editing.phone.trim(), website: editing.website.trim() });
                      setEditing(null);
                    }}
                  >
                    <label>
                      Branch email
                      <input
                        type="email"
                        value={editing.email}
                        onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                        placeholder="e.g. clapham@agency.co.uk"
                      />
                    </label>
                    <label>
                      Phone
                      <input type="tel" value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} />
                    </label>
                    <label>
                      Website
                      <input value={editing.website} onChange={(e) => setEditing({ ...editing, website: e.target.value })} />
                    </label>
                    <p className="admin-directory-hint">
                      The email is used in Copy emails and fills in buyers' viewing requests to this branch, so use the
                      branch's or the manager's work address.
                    </p>
                    <div>
                      <button type="submit" className="primary-button">
                        Save details
                      </button>
                      <button type="button" className="link-button" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
                {open === r.id && (
                  <div className="admin-directory-notes">
                    <textarea rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Who you spoke to, what they said, when to follow up" />
                    <div>
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => {
                          save(r, { outreach_notes: notes });
                          setOpen(null);
                        }}
                      >
                        Save notes
                      </button>
                      <button type="button" className="link-button" onClick={() => remove(r)}>
                        Delete branch
                      </button>
                      {r.source_url && (
                        <a className="link-button" href={r.source_url} target="_blank" rel="noreferrer">
                          Where the details came from
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {rows && !rows.length && !error && <p>No branches yet. Run 052b to load the researched list.</p>}
    </section>
  );
}

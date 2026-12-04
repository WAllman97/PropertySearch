import { supabase } from "./supabaseClient";

// The household's agent address book, from what's already in their homes'
// notes: once they have an email or phone for "Savills, Battersea Park" on
// one home, every other home from that branch fills it in too. Portals'
// link previews only give the agent's name, so this is where the email and
// phone come from without typing them again.

const normalise = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// -> { email, phone } for that agent from the household's other homes (the
// most recently updated wins), or null. Row-level security keeps this to the
// household's own notes.
export async function findAgentContact(name) {
  const key = normalise(name);
  if (!key) return null;
  const { data, error } = await supabase
    .from("property_notes")
    .select("estate_agent, estate_agent_email, estate_agent_phone, updated_at")
    .not("estate_agent", "is", null)
    .or("estate_agent_email.not.is.null,estate_agent_phone.not.is.null")
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(300);
  if (error || !data) return null;
  let email = "";
  let phone = "";
  for (const row of data) {
    if (normalise(row.estate_agent) !== key) continue;
    if (!email && row.estate_agent_email) email = row.estate_agent_email;
    if (!phone && row.estate_agent_phone) phone = row.estate_agent_phone;
    if (email && phone) break;
  }
  return email || phone ? { email, phone } : null;
}

// -> { email, phone, source, label } from ViewPal's shared address book
// (migration 051): an agent on ViewPal at that branch ('viewpal'), an
// address that has answered other buyers' requests for it ('answered'), or
// the branch's published details from the agent directory ('directory',
// 052; may be a phone with no email).
// Null if nothing is known, or before 051.
export async function lookupSharedAgentContact(name) {
  if (!normalise(name)) return null;
  const { data, error } = await supabase.rpc("lookup_agent_contact", { p_name: name });
  if (error || !data?.length) return null;
  const row = data[0];
  return { email: row.email || "", phone: row.phone || "", source: row.source, label: row.label || "" };
}

// -> the agent running one of the household's homes (migration 053): the
// agent who listed it on ViewPal ('listing_agent') or whoever answered a
// request for that listing ('listing_answered'). Null for anything else
// (the branch-level sources are looked up separately), or before 053.
export async function lookupHomeAgentContact(propertyId) {
  if (!propertyId) return null;
  const { data, error } = await supabase.rpc("lookup_agent_contact_for_home", { p_property: propertyId });
  const row = !error && data?.[0];
  if (!row?.email || !["listing_agent", "listing_answered"].includes(row.source)) return null;
  return { email: row.email, phone: row.phone || "", source: row.source, label: row.label || "" };
}

// The household's own details first, then the shared address book for
// whatever is still missing.
export async function findAnyAgentContact(name, have = {}) {
  let email = have.email || "";
  let phone = have.phone || "";
  let shared = null;
  if (!email || !phone) {
    const own = await findAgentContact(name);
    email = email || own?.email || "";
    phone = phone || own?.phone || "";
  }
  if (!email) {
    shared = await lookupSharedAgentContact(name);
    if (shared?.email) email = shared.email;
    phone = phone || shared?.phone || "";
  }
  return { email, phone, shared: shared?.email ? shared : null };
}

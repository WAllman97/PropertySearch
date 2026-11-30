// Agent-led buyer sign-ups (migration 041), used by /api/buyer-signup:
//
// 1. Claiming a guest booking. Someone who booked through an agent's link
//    without an account (/viewings/<listing>) can create one, or add it to
//    the account they have. The private token from their confirmation email
//    (viewing_bookings.cancel_token) proves it's their booking. The home is
//    saved to their list, the viewing goes in their calendar, and the
//    booking is linked to their account (so it shows in the app and the
//    agent sees their buying position, if they add one and share it).
// 2. An agent's invite link (/invite/<agents.buyer_invite_token>), which
//    agents paste into their own emails to their buyer list.
//
// Either way, a new household remembers which agent brought it
// (households.referred_by_agent), counted in the agent's monthly report.
import { supabaseAdmin } from "./household.js";
import { loadSlot, setCalendarViewing, slotLabel } from "./viewings.js";
import { listingKey } from "./listing.js";
import { addToHouseholdList } from "./saved-homes.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A guest booking by its private token, with its slot (listing + agent).
// -> { booking, slot } or null.
export async function guestBooking(token) {
  if (!UUID_RE.test(String(token || ""))) return null;
  const { data: booking } = await supabaseAdmin
    .from("viewing_bookings")
    .select("id, slot_id, buyer_id, buyer_name, buyer_email, buyer_phone, property_id, status")
    .eq("cancel_token", token)
    .maybeSingle();
  if (!booking) return null;
  const slot = await loadSlot(booking.slot_id);
  return slot ? { booking, slot } : null;
}

// What the "Keep this in ViewPal" card shows. Only what the booker already
// has in their confirmation email.
export function claimSummary({ booking, slot }) {
  return {
    name: booking.buyer_name,
    email: booking.buyer_email,
    address: slot.agent_listings?.address || "",
    when: slotLabel(slot),
    agency: slot.agents?.agency || "",
    past: new Date(slot.starts_at) <= new Date(),
    cancelled: booking.status !== "confirmed",
    // Already in someone's ViewPal: nothing left to claim.
    claimed: Boolean(booking.buyer_id),
  };
}

// Save the home, link the booking, and put the viewing in the calendar.
// -> { propertyId } (null if the home couldn't be saved).
export async function claimBooking({ booking, slot }, { householdId, userId }) {
  let propertyId = null;
  const listing = slot.agent_listings;
  if (listing && listingKey(listing.listing_url)) {
    const { property } = await addToHouseholdList(listing, householdId);
    propertyId = property?.id || null;
  }

  // Only a booking nobody has claimed yet, so a forwarded email can't move
  // someone else's viewing into another account.
  const { data: linked, error } = await supabaseAdmin
    .from("viewing_bookings")
    .update({ buyer_id: userId, ...(propertyId ? { property_id: propertyId } : {}) })
    .eq("id", booking.id)
    .is("buyer_id", null)
    .select("id");
  if (error) throw error;
  if (!linked?.length) return { propertyId, alreadyClaimed: true };

  const upcoming = booking.status === "confirmed" && !slot.cancelled_at && new Date(slot.starts_at) > new Date();
  if (propertyId && upcoming) await setCalendarViewing(propertyId, slot, slot.agents);
  return { propertyId, alreadyClaimed: false };
}

// The agent behind an invite link -> { user_id, name, agency, branch } or null.
// Before migration 041 there are no links: null.
export async function agentFromInvite(token) {
  if (!UUID_RE.test(String(token || ""))) return null;
  const { data, error } = await supabaseAdmin
    .from("agents")
    .select("user_id, name, agency, branch")
    .eq("buyer_invite_token", token)
    .maybeSingle();
  return error ? null : data;
}

// Record which agent brought a new household (once; never overwritten).
export async function setReferral(householdId, agentId, source) {
  if (!householdId || !agentId) return;
  const { error } = await supabaseAdmin
    .from("households")
    .update({ referred_by_agent: agentId, referral_source: source, referred_at: new Date().toISOString() })
    .eq("id", householdId)
    .is("referred_by_agent", null);
  // Before migration 041 the columns don't exist: the sign-up still works.
  if (error) console.error("Could not record referral:", error.message);
}

// Viewing bookings against agents' published slots (migration 006).
//   POST /api/viewings { action: "book", slotId, propertyId, phone }   buyer
//   POST /api/viewings { action: "cancel", bookingId }                  buyer or agent
//   POST /api/viewings { action: "cancel_slot", slotId }                agent
//   Viewing requests to agents who aren't on ViewPal: see
//   _lib/viewing-requests.js (request, cancel_request, accept_proposal,
//   request_details, respond_request, request_opt_out).
//
// Booking is instant: book_viewing() locks the slot so the last space can't
// be taken twice. Each change emails both sides and keeps the buyer's app
// calendar (property_notes) in step, which also drives the reminder emails.
import { requireHouseholdUser, requireUser, supabaseAdmin, underRateLimit } from "./_lib/household.js";
import { appBaseUrl } from "./_lib/booking.js";
import { emailLayout, escapeHtml, sendEmail } from "./_lib/email.js";
import { listingKey } from "./_lib/listing.js";
import {
  BOOKING_ERRORS,
  buyerIdentity,
  cancelSlotAndNotify,
  cancelledIcs,
  clearCalendarViewing,
  loadSlot,
  sendBookingEmails,
  sendCancelledToBuyer,
  setCalendarViewing,
  slotLabel,
} from "./_lib/viewings.js";
import { withCors } from "./_lib/cors.js";
import { sendToUsers } from "./_lib/push.js";
import {
  handleAcceptProposal,
  handleCancelRequest,
  handleProposalAnswer,
  handleProposalDetails,
  handleRequest,
  handleRequestDetails,
  handleRequestOptOut,
  handleRespondRequest,
} from "./_lib/viewing-requests.js";
import { noteFailure } from "./_lib/failures.js";

const MAX_BOOKINGS_PER_DAY = 20;

async function handleBook(req, res) {
  const user = await requireHouseholdUser(req, res);
  if (!user) return;

  const { slotId, propertyId } = req.body || {};
  const phone = typeof req.body?.phone === "string" ? req.body.phone.trim().slice(0, 40) : "";

  if (typeof slotId !== "string" || typeof propertyId !== "string") {
    return res.status(400).json({ error: "Missing slot or property" });
  }

  const [slot, { data: property }] = await Promise.all([
    loadSlot(slotId),
    supabaseAdmin
      .from("properties")
      .select("id, address, listing_url")
      .eq("id", propertyId)
      .eq("household_id", user.householdId)
      .maybeSingle(),
  ]);

  // The slot must belong to a listing for this exact saved home.
  if (
    !slot ||
    !property ||
    !slot.agent_listings?.is_active ||
    listingKey(property.listing_url) !== slot.agent_listings.listing_key
  ) {
    return res.status(404).json({ error: "That viewing time isn't available" });
  }

  if (!(await underRateLimit(user.id, "viewing_book", MAX_BOOKINGS_PER_DAY, 24 * 60))) {
    return res.status(429).json({ error: "Too many bookings today. Please try again tomorrow." });
  }

  const identity = await buyerIdentity(user);
  const buyerPhone = phone || identity.phone;

  const { data: bookingId, error } = await supabaseAdmin.rpc("book_viewing", {
    p_slot: slot.id,
    p_buyer: user.id,
    p_name: identity.name,
    p_email: user.email,
    p_phone: buyerPhone,
    p_property: property.id,
  });

  if (error) {
    const known = Object.keys(BOOKING_ERRORS).find((code) => error.message?.includes(code));
    if (known) {
      const [status, message] = BOOKING_ERRORS[known];
      return res.status(status).json({ error: message });
    }
    console.error("book_viewing failed:", error);
    await noteFailure("booking", error);
    return res.status(500).json({ error: "Could not book that viewing. Please try again." });
  }

  await setCalendarViewing(property.id, slot, slot.agents);

  await sendBookingEmails({
    slot,
    bookingId,
    buyer: { name: identity.name, email: user.email, phone: buyerPhone },
    base: appBaseUrl(req),
    inCalendar: true,
  });

  return res.status(200).json({ success: true, bookingId });
}

// Cancel one booking. Buyers cancel their own; agents cancel any on their slots.
async function handleCancel(req, res) {
  const user = await requireUser(req, res);
  if (!user) return;

  const { bookingId } = req.body || {};
  if (typeof bookingId !== "string") {
    return res.status(400).json({ error: "Missing booking" });
  }

  const { data: booking } = await supabaseAdmin
    .from("viewing_bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();

  const slot = booking ? await loadSlot(booking.slot_id) : null;

  const by =
    booking?.buyer_id === user.id ? "buyer" : slot?.agent_id === user.id ? "agent" : null;

  if (!booking || !slot || !by) {
    return res.status(404).json({ error: "Booking not found" });
  }

  const { data: updated } = await supabaseAdmin
    .from("viewing_bookings")
    .update({ status: "cancelled", cancelled_by: by, cancelled_at: new Date().toISOString() })
    .eq("id", booking.id)
    .eq("status", "confirmed")
    .select("id");

  if (!updated?.length) {
    return res.status(409).json({ error: "This booking was already cancelled" });
  }

  await clearCalendarViewing(booking.property_id, slot);

  const address = slot.agent_listings.address;
  const when = slotLabel(slot);
  const agent = slot.agents;

  // Both sides get the calendar update that removes the viewing.
  const removal = cancelledIcs(slot, booking.id);

  if (by === "buyer") {
    await Promise.all([
      sendToUsers([slot.agent_id], {
        title: "Viewing cancelled",
        body: `${booking.buyer_name} cancelled ${address}, ${when}`,
        url: "/agent",
      }).catch((error) => console.error("Agent cancel push failed:", error)),
      sendEmail({
        to: agent.email,
        replyTo: booking.buyer_email,
        subject: `Viewing cancelled: ${address}, ${when}`,
        html: emailLayout(
          "Viewing cancelled by the buyer",
          `<p style="margin:0;">${escapeHtml(booking.buyer_name)} has cancelled their viewing of
          <strong>${escapeHtml(address)}</strong> on ${escapeHtml(when)}. The space is free again,
          and the attached update takes it out of your calendar.</p>`
        ),
        ics: removal,
      }),
      sendEmail({
        to: booking.buyer_email,
        replyTo: agent.email,
        subject: `Cancelled: ${address}, ${when}`,
        html: emailLayout(
          "Your viewing is cancelled",
          `<p style="margin:0;">Your viewing of <strong>${escapeHtml(address)}</strong> on
          ${escapeHtml(when)} is cancelled and the agent has been told. The attached update takes
          it out of your calendar.</p>`
        ),
        ics: removal,
      }),
    ]);
  } else {
    await Promise.all([
      sendCancelledToBuyer({ slot, booking, base: appBaseUrl(req) }),
      sendEmail({
        to: agent.email,
        subject: `Removed from your diary: ${address}, ${when}`,
        html: emailLayout(
          "Viewing cancelled",
          `<p style="margin:0;">You cancelled ${escapeHtml(booking.buyer_name)}'s viewing of
          <strong>${escapeHtml(address)}</strong> on ${escapeHtml(when)}. They've been told, and
          the attached update takes it out of your calendar.</p>`
        ),
        ics: removal,
      }),
    ]);
  }

  return res.status(200).json({ success: true });
}

// Agent removes a time: cancels everyone booked into it and tells them.
async function handleCancelSlot(req, res) {
  const user = await requireUser(req, res);
  if (!user) return;

  const { slotId } = req.body || {};
  const slot = typeof slotId === "string" ? await loadSlot(slotId) : null;

  if (!slot || slot.agent_id !== user.id) {
    return res.status(404).json({ error: "Viewing time not found" });
  }

  if (slot.cancelled_at) {
    return res.status(200).json({ success: true });
  }

  const cancelledBookings = await cancelSlotAndNotify(slot, appBaseUrl(req));
  return res.status(200).json({ success: true, cancelledBookings });
}

export default withCors(handler);

async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const action = req.body?.action;

  if (action === "book") return handleBook(req, res);
  if (action === "cancel") return handleCancel(req, res);
  if (action === "cancel_slot") return handleCancelSlot(req, res);
  // Requests to agents who aren't on ViewPal (_lib/viewing-requests.js).
  if (action === "request") return handleRequest(req, res);
  if (action === "cancel_request") return handleCancelRequest(req, res);
  if (action === "accept_proposal") return handleAcceptProposal(req, res);
  if (action === "request_details") return handleRequestDetails(req, res);
  if (action === "respond_request") return handleRespondRequest(req, res);
  if (action === "request_opt_out") return handleRequestOptOut(req, res);
  // The buyer answering an agent's suggested time from the email (no login).
  if (action === "proposal_details") return handleProposalDetails(req, res);
  if (action === "proposal_answer") return handleProposalAnswer(req, res);

  return res.status(400).json({ error: "Unknown action" });
}

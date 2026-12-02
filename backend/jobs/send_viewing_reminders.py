import html
import os
import sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from supabase import create_client

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(BACKEND_DIR)

from core.emailer import APP_URL, format_viewing_datetime, send_resend_email, send_viewing_reminder
from core.households import member_emails
from core.push import send_to_household, send_to_tokens

load_dotenv(os.path.join(BACKEND_DIR, ".env"))

SUPABASE_URL = os.getenv("SUPABASE_URL")
# The service key only: with the anon key, row-level security hides every
# row and the job would quietly report "nothing to send" forever.
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
if not SUPABASE_URL or not SUPABASE_KEY:
    sys.exit("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

# How far ahead a viewing must be to trigger a reminder. Run this job hourly:
# the first run after a viewing enters the 24h window sends the reminder,
# and reminder_sent_at stops it being sent again.
REMINDER_WINDOW_HOURS = 24
LONDON = ZoneInfo("Europe/London")


def run_viewing_reminders():
    now = datetime.now(timezone.utc)
    window_end = now + timedelta(hours=REMINDER_WINDOW_HOURS)

    result = (
        supabase
        .table("property_notes")
        .select(
            "id, viewing_datetime, estate_agent, estate_agent_email, "
            "estate_agent_phone, reminder_sent_at, "
            "properties(household_id, address, price, bedrooms, listing_url, image_url)"
        )
        # gte/lte on viewing_datetime also excludes NULL viewing_datetime rows.
        .gte("viewing_datetime", now.isoformat())
        .lte("viewing_datetime", window_end.isoformat())
        .is_("reminder_sent_at", "null")
        .order("viewing_datetime")
        .execute()
    )

    viewings = result.data or []

    if not viewings:
        print("No viewings need a reminder right now.")
        return 0

    print(
        f"Found {len(viewings)} viewing(s) within {REMINDER_WINDOW_HOURS}h "
        f"without a reminder."
    )
    failed = 0
    for viewing in viewings:
        property_data = viewing.get("properties") or {}
        address = property_data.get("address", "unknown property")
        when = viewing.get("viewing_datetime")
        household_id = property_data.get("household_id")

        # Claim the reminder before sending: if marking it failed after the
        # email went, every hourly run would send it again. Only the run
        # whose update finds it still unset goes on to send.
        try:
            claimed = (
                supabase.table("property_notes")
                .update({"reminder_sent_at": now.isoformat()})
                .eq("id", viewing["id"])
                .is_("reminder_sent_at", "null")
                .execute()
            ).data
        except Exception as error:
            print(f"Could not claim reminder for {address} @ {when}: {error}")
            failed += 1
            continue
        if not claimed:
            continue  # Another run already has it.

        try:
            # Every household, the original one included, is emailed at its
            # members' logins.
            recipients = member_emails(supabase, household_id)
            if not recipients:
                raise RuntimeError("no member emails for this household")
            send_viewing_reminder(viewing, recipients=recipients)
            print(f"Reminder sent and marked: {address} @ {when}")

        except Exception as error:
            # Release the claim so the next run retries.
            print(f"Failed to send reminder for {address} @ {when}: {error}")
            failed += 1
            try:
                supabase.table("property_notes").update(
                    {"reminder_sent_at": None}
                ).eq("id", viewing["id"]).execute()
            except Exception as release_error:
                print(f"Could not release reminder claim for {address} @ {when}: {release_error}")
            continue

        # Phone notification too. Best effort: the email already went and is
        # marked, so a push failure never causes a second reminder.
        try:
            pushed = send_to_household(
                supabase,
                household_id,
                title=f"Viewing: {address}",
                body=f"{format_viewing_datetime(when)}. Tap for the details.",
                url="/?view=calendar",
            )
            if pushed:
                print(f"Push sent to {pushed} phone(s).")
        except Exception as error:
            print(f"Push failed for {address} @ {when}: {error}")

    return failed


# GitHub's "hourly" schedule really runs every 7-12 hours (Nov 2026: 61 runs
# in 19 days), so a few-hour window is often missed outright and the email
# never goes. The windows below are wide enough that every day in that
# history had a run inside them; the claim columns stop a second copy.
#
# Today's run-sheet: the first run of the London day, as long as the agent
# still has a viewing to come (one sent after the last viewing is no use).
# The evening sheet for tomorrow: the first run from 2pm London to midnight.
EVENING_FROM_HOUR = 14
# "How was it?" goes this long after the viewing ends; older ones are left
# alone, so a job that was down for a day doesn't ask about last week.
FEEDBACK_AFTER_HOURS = 2
FEEDBACK_GIVE_UP_HOURS = 26


def _esc(value):
    return html.escape(str(value or ""))


def _parse(value):
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _agent_push(user_id, title, body, url="/agent"):
    """Every phone the agent has the app on. Best effort: returns how many."""
    rows = (
        supabase.table("device_tokens").select("token").eq("user_id", user_id).execute().data or []
    )
    return send_to_tokens(supabase, [r["token"] for r in rows], title, body, url)


def _email_page(heading, inner):
    return f"""<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f8f6f2;font-family:Arial,sans-serif;color:#1f2937;">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4ddd2;border-radius:14px;padding:24px;">
<div style="font-size:11px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b08d57;margin-bottom:8px;">ViewPal</div>
<h1 style="font-family:Georgia,serif;font-size:21px;color:#223a33;margin:0 0 12px;">{_esc(heading)}</h1>
{inner}
</div></body></html>"""


def _london_day_bounds(day):
    start = datetime.combine(day, datetime.min.time(), LONDON).astimezone(timezone.utc)
    return start, start + timedelta(days=1)


PAGE = 1000  # Supabase returns at most 1,000 rows per request


def _booked_by_agent(day):
    """{agent_id: [(slot, [confirmed bookings])]} for one London day.

    Reads confirmed bookings (not every slot: most slots are free times),
    page by page, so a busy day can't be cut off at Supabase's 1,000 rows.
    """
    day_start, day_end = _london_day_bounds(day)
    rows = []
    offset = 0
    while True:
        page = (
            supabase.table("viewing_bookings")
            .select(
                "id, buyer_name, buyer_phone, buyer_email, status, created_at, "
                "viewing_slots!inner(id, agent_id, starts_at, ends_at, cancelled_at, agent_listings(address))"
            )
            .eq("status", "confirmed")
            .is_("viewing_slots.cancelled_at", "null")
            .gte("viewing_slots.starts_at", day_start.isoformat())
            .lt("viewing_slots.starts_at", day_end.isoformat())
            .order("id")
            .range(offset, offset + PAGE - 1)
            .execute()
        ).data or []
        rows.extend(page)
        if len(page) < PAGE:
            break
        offset += PAGE

    slots = {}
    for booking in rows:
        slot = booking.pop("viewing_slots")
        entry = slots.setdefault(slot["id"], (slot, []))
        entry[1].append(booking)

    by_agent = {}
    for slot, booked in sorted(slots.values(), key=lambda item: item[0]["starts_at"]):
        booked.sort(key=lambda b: b.get("created_at") or "")
        by_agent.setdefault(slot["agent_id"], []).append((slot, booked))
    return by_agent


def _agents(ids, columns):
    """Agent rows for these ids, in chunks (a long id list makes the URL too long)."""
    ids = list(ids)
    out = []
    for i in range(0, len(ids), 100):
        out.extend(
            supabase.table("agents").select(columns).in_("user_id", ids[i : i + 100]).execute().data or []
        )
    return out


def _runsheet_rows(items):
    """HTML table rows (time, address, buyer, phone) and the viewing count."""
    rows = []
    count = 0
    for slot, booked in items:
        start = _parse(slot["starts_at"]).astimezone(LONDON)
        address = (slot.get("agent_listings") or {}).get("address", "")
        for b in booked:
            count += 1
            phone = b.get("buyer_phone") or ""
            phone_html = (
                f'<a href="tel:{_esc(phone.replace(" ", ""))}" style="color:#223a33;">{_esc(phone)}</a>'
                if phone else ""
            )
            rows.append(
                f'<tr><td style="padding:8px 12px 8px 0;font-weight:bold;vertical-align:top;">{start:%H:%M}</td>'
                f'<td style="padding:8px 0;"><strong>{_esc(address)}</strong><br>'
                f'{_esc(b.get("buyer_name"))} {phone_html}</td></tr>'
            )
    return rows, count


def _plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def send_agent_runsheets():
    """Each day, email every agent the day's booked viewings in one list.

    Sends once per agent per day (agents.runsheet_sent_on, migration 027) on
    the first run of the London day, while at least one of their viewings is
    still to come. runsheet_sent_at (035) records when the bookings were read. Bookings made
    after that aren't pushed again here: the booking itself already sends the
    agent a "New viewing booked" push. viewing_bookings.agent_notified_late_at
    (035) is unused, kept reserved in case a late summary comes back.
    """
    london_now = datetime.now(LONDON)
    today = london_now.date()
    read_at = datetime.now(timezone.utc)
    by_agent = _booked_by_agent(today)
    if not by_agent:
        return 0

    agents = _agents(by_agent, "user_id, name, email, runsheet_sent_on, runsheet_sent_at")

    failed = 0
    for agent in agents:
        if agent.get("runsheet_sent_on") == today.isoformat() or not agent.get("email"):
            continue
        items = by_agent[agent["user_id"]]
        # The run that finally comes along may be after the day's viewings.
        if all(_parse(slot["starts_at"]) <= read_at for slot, _ in items):
            continue
        rows, count = _runsheet_rows(items)
        first = (agent.get("name") or "").split(" ")[0]
        body = _email_page(
            "Today's viewings",
            f"""<p style="margin:0 0 12px;">Hi{(' ' + _esc(first)) if first else ''}. You have {_plural(count, 'viewing')} today:</p>
<table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">{''.join(rows)}</table>
<p style="margin:0;color:#6b7280;font-size:13px;">Buyers can cancel up to the last minute; you'll get an email and a notification if they do.</p>""",
        )
        # Claim today's run-sheet before sending, so a failed mark can't
        # cause a second copy on the next hourly run.
        previous = {
            "runsheet_sent_on": agent.get("runsheet_sent_on"),
            "runsheet_sent_at": agent.get("runsheet_sent_at"),
        }
        try:
            claimed = (
                supabase.table("agents")
                .update({"runsheet_sent_on": today.isoformat(), "runsheet_sent_at": read_at.isoformat()})
                .eq("user_id", agent["user_id"])
                .or_(f"runsheet_sent_on.is.null,runsheet_sent_on.neq.{today.isoformat()}")
                .execute()
            ).data
        except Exception as error:
            print(f"Could not claim run-sheet for agent {agent['user_id'][:8]}: {error}")
            failed += 1
            continue
        if not claimed:
            continue  # Already sent today.
        try:
            send_resend_email(f"Today: {_plural(count, 'viewing')}", body, [agent["email"]])
            print(f"Run-sheet sent to agent {agent['user_id'][:8]} ({count} viewing(s)).")
        except Exception as error:
            print(f"Run-sheet failed for agent {agent['user_id'][:8]}: {error}")
            failed += 1
            # Release the claim so the next run today retries.
            try:
                supabase.table("agents").update(previous).eq("user_id", agent["user_id"]).execute()
            except Exception as release_error:
                print(f"Could not release run-sheet claim for agent {agent['user_id'][:8]}: {release_error}")
    return failed


def send_agent_evening_sheets():
    """From 2pm London, tell each agent tomorrow's viewings.

    One push and one email per agent per day (agents.evening_sheet_sent_on
    = today's date, migration 035), only when they have bookings tomorrow.
    """
    london_now = datetime.now(LONDON)
    if london_now.hour < EVENING_FROM_HOUR:
        return 0
    today = london_now.date()
    by_agent = _booked_by_agent(today + timedelta(days=1))
    if not by_agent:
        return 0

    agents = _agents(by_agent, "user_id, name, email, evening_sheet_sent_on")

    failed = 0
    for agent in agents:
        if agent.get("evening_sheet_sent_on") == today.isoformat():
            continue
        items = by_agent[agent["user_id"]]
        rows, count = _runsheet_rows(items)
        first_slot = _parse(items[0][0]["starts_at"]).astimezone(LONDON)
        previous = agent.get("evening_sheet_sent_on")
        try:
            claimed = (
                supabase.table("agents")
                .update({"evening_sheet_sent_on": today.isoformat()})
                .eq("user_id", agent["user_id"])
                .or_(f"evening_sheet_sent_on.is.null,evening_sheet_sent_on.neq.{today.isoformat()}")
                .execute()
            ).data
        except Exception as error:
            print(f"Could not claim evening sheet for agent {agent['user_id'][:8]}: {error}")
            failed += 1
            continue
        if not claimed:
            continue  # Another run has it.

        title = f"Tomorrow: {_plural(count, 'viewing')}"
        emailed = email_failed = False
        if agent.get("email"):
            body = _email_page(
                "Tomorrow's viewings",
                f"""<p style="margin:0 0 12px;">You have {_plural(count, 'viewing')} tomorrow, the first at {first_slot:%H:%M}:</p>
<table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">{''.join(rows)}</table>
<p style="margin:0;color:#6b7280;font-size:13px;">The final list comes tomorrow, with anything booked after this.</p>""",
            )
            try:
                send_resend_email(title, body, [agent["email"]])
                emailed = True
            except Exception as error:
                email_failed = True
                print(f"Evening sheet email failed for agent {agent['user_id'][:8]}: {error}")
        pushed = 0
        try:
            pushed = _agent_push(
                agent["user_id"], title, f"First at {first_slot:%H:%M}. Tap for the list.", "/agent?view=calendar"
            )
        except Exception as error:
            print(f"Evening sheet push failed for agent {agent['user_id'][:8]}: {error}")

        if emailed or pushed:
            print(f"Evening sheet sent to agent {agent['user_id'][:8]} ({count} viewing(s)).")
        elif email_failed:
            # Nothing reached them: release so the next run (before midnight) retries.
            failed += 1
            try:
                supabase.table("agents").update({"evening_sheet_sent_on": previous}).eq(
                    "user_id", agent["user_id"]
                ).execute()
            except Exception as release_error:
                print(f"Could not release evening sheet claim for agent {agent['user_id'][:8]}: {release_error}")
    return failed


def ask_for_viewing_feedback():
    """About 2 hours after a viewing ends, ask the buyer "How was 12 Oak Road?".

    One push and one email per booking, linking to the Dashboard where the
    three one-tap answers are (migration 035). Claimed before sending
    (viewing_bookings.feedback_asked_at) so it's never asked twice; skipped
    if the household has already answered.
    """
    now = datetime.now(timezone.utc)
    rows = (
        supabase.table("viewing_bookings")
        .select(
            "id, buyer_id, property_id, "
            "viewing_slots!inner(starts_at, ends_at, cancelled_at, agent_listings(address))"
        )
        .eq("status", "confirmed")
        .is_("feedback_asked_at", "null")
        .not_.is_("buyer_id", "null")
        .not_.is_("property_id", "null")
        .is_("viewing_slots.cancelled_at", "null")
        .gte("viewing_slots.ends_at", (now - timedelta(hours=FEEDBACK_GIVE_UP_HOURS)).isoformat())
        .lte("viewing_slots.ends_at", (now - timedelta(hours=FEEDBACK_AFTER_HOURS)).isoformat())
        .execute()
    ).data or []

    failed = 0
    for booking in rows:
        slot = booking.get("viewing_slots") or {}
        address = (slot.get("agent_listings") or {}).get("address") or "your viewing"
        member = (
            supabase.table("household_members")
            .select("household_id")
            .eq("user_id", booking["buyer_id"])
            .limit(1)
            .execute()
        ).data or []
        if not member:
            continue
        household_id = member[0]["household_id"]

        try:
            claimed = (
                supabase.table("viewing_bookings")
                .update({"feedback_asked_at": now.isoformat()})
                .eq("id", booking["id"])
                .is_("feedback_asked_at", "null")
                .execute()
            ).data
        except Exception as error:
            print(f"Could not claim feedback ask for booking {booking['id'][:8]}: {error}")
            failed += 1
            continue
        if not claimed:
            continue  # Another run has it.

        # Answered already (e.g. in the app straight after): nothing to ask.
        starts = _parse(slot["starts_at"])
        answered = (
            supabase.table("viewing_feedback")
            .select("id")
            .eq("household_id", household_id)
            .eq("property_id", booking["property_id"])
            .gte("viewing_at", (starts - timedelta(hours=1)).isoformat())
            .lte("viewing_at", (starts + timedelta(hours=1)).isoformat())
            .execute()
        ).data
        if answered:
            continue

        link = f"{APP_URL.rstrip('/')}/?view=dashboard"
        title = f"How was {address}?"
        emailed = email_failed = False
        try:
            recipients = member_emails(supabase, household_id)
            if recipients:
                body = _email_page(
                    title,
                    f"""<p style="margin:0 0 16px;">One tap tells the agent how it went: <strong>Not for us</strong>, <strong>Maybe</strong> or <strong>Want a second look</strong>.</p>
<p style="margin:0 0 16px;"><a href="{_esc(link)}" style="background:#223a33;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">Say how it went</a></p>
<p style="margin:0;color:#6b7280;font-size:13px;">The agent sees your answer and any note, and the seller sees it without your name.</p>""",
                )
                send_resend_email(title, body, recipients)
                emailed = True
        except Exception as error:
            email_failed = True
            print(f"Feedback email failed for booking {booking['id'][:8]}: {error}")
        pushed = 0
        try:
            pushed = send_to_household(
                supabase,
                household_id,
                title=title,
                body="Not for us, maybe, or a second look? One tap.",
                url="/?view=dashboard",
            )
        except Exception as error:
            print(f"Feedback push failed for booking {booking['id'][:8]}: {error}")

        if emailed or pushed:
            print(f"Asked for feedback on booking {booking['id'][:8]}.")
        elif email_failed:
            # Nothing reached them: release so the next run tries again.
            failed += 1
            try:
                supabase.table("viewing_bookings").update({"feedback_asked_at": None}).eq(
                    "id", booking["id"]
                ).execute()
            except Exception as release_error:
                print(f"Could not release feedback claim for booking {booking['id'][:8]}: {release_error}")
    return failed


def _feature_on(key):
    """A switch from /admin (migration 048). Off, or before 048: False."""
    try:
        rows = supabase.table("app_features").select("enabled").eq("key", key).limit(1).execute().data or []
    except Exception:
        return False
    return bool(rows and rows[0].get("enabled"))


FEEDBACK_REMIND_AFTER_HOURS = 24
FEEDBACK_REMIND_GIVE_UP_HOURS = 72


def remind_viewing_feedback():
    """One reminder 24 hours after the feedback ask, if nobody has answered
    (migration 048, only with the vendor-feedback switch on). Claimed first
    (viewing_bookings.feedback_reminded_at) so it's sent once, then stops."""
    if not _feature_on("feedback_extras"):
        return 0
    now = datetime.now(timezone.utc)
    rows = (
        supabase.table("viewing_bookings")
        .select("id, buyer_id, property_id, feedback_asked_at, viewing_slots!inner(starts_at, agent_listings(address))")
        .eq("status", "confirmed")
        .is_("feedback_reminded_at", "null")
        .not_.is_("buyer_id", "null")
        .not_.is_("property_id", "null")
        .lte("feedback_asked_at", (now - timedelta(hours=FEEDBACK_REMIND_AFTER_HOURS)).isoformat())
        .gte("feedback_asked_at", (now - timedelta(hours=FEEDBACK_REMIND_GIVE_UP_HOURS)).isoformat())
        .execute()
    ).data or []

    failed = 0
    for booking in rows:
        slot = booking.get("viewing_slots") or {}
        address = (slot.get("agent_listings") or {}).get("address") or "your viewing"
        member = (
            supabase.table("household_members").select("household_id").eq("user_id", booking["buyer_id"]).limit(1).execute()
        ).data or []
        if not member:
            continue
        household_id = member[0]["household_id"]
        starts = _parse(slot["starts_at"])
        answered = (
            supabase.table("viewing_feedback")
            .select("id")
            .eq("household_id", household_id)
            .eq("property_id", booking["property_id"])
            .gte("viewing_at", (starts - timedelta(hours=1)).isoformat())
            .lte("viewing_at", (starts + timedelta(hours=1)).isoformat())
            .execute()
        ).data
        try:
            claimed = (
                supabase.table("viewing_bookings")
                .update({"feedback_reminded_at": now.isoformat()})
                .eq("id", booking["id"])
                .is_("feedback_reminded_at", "null")
                .execute()
            ).data
        except Exception as error:
            print(f"Could not claim feedback reminder for booking {booking['id'][:8]}: {error}")
            failed += 1
            continue
        if not claimed or answered:
            continue  # Another run has it, or they've answered: nothing to send.

        title = f"Still time to say how {address} went"
        link = f"{APP_URL.rstrip('/')}/?view=dashboard"
        emailed = email_failed = False
        try:
            recipients = member_emails(supabase, household_id)
            if recipients:
                body = _email_page(
                    title,
                    f"""<p style="margin:0 0 16px;">The agent passes buyers' feedback to the seller. It takes one tap: how interested you are, and what you thought of the price.</p>
<p style="margin:0 0 16px;"><a href="{_esc(link)}" style="background:#223a33;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">Say how it went</a></p>
<p style="margin:0;color:#6b7280;font-size:13px;">This is the only reminder. The seller sees your answer without your name.</p>""",
                )
                send_resend_email(title, body, recipients)
                emailed = True
        except Exception as error:
            email_failed = True
            print(f"Feedback reminder email failed for booking {booking['id'][:8]}: {error}")
        pushed = 0
        try:
            pushed = send_to_household(
                supabase, household_id, title=title, body="One tap tells the agent and the seller.", url="/?view=dashboard"
            )
        except Exception as error:
            print(f"Feedback reminder push failed for booking {booking['id'][:8]}: {error}")
        if emailed or pushed:
            print(f"Reminded about feedback on booking {booking['id'][:8]}.")
        elif email_failed:
            failed += 1
            try:
                supabase.table("viewing_bookings").update({"feedback_reminded_at": None}).eq("id", booking["id"]).execute()
            except Exception as release_error:
                print(f"Could not release feedback reminder for booking {booking['id'][:8]}: {release_error}")
    return failed


VALUATION_TIMEFRAME = {
    "asap": "wants to move as soon as possible",
    "3_months": "wants to move within 3 months",
    "6_months": "wants to move within 6 months",
    "flexible": "is flexible on timing",
}


def _valuation_email(lead):
    """(subject, html) for one valuation lead."""
    name = lead.get("contact_name") or "A buyer"
    area = lead.get("sell_area")
    details = [f"<strong>{_esc(name)}</strong>"]
    if lead.get("contact_email"):
        email = _esc(lead["contact_email"])
        details.append(f'<a href="mailto:{email}">{email}</a>')
    if lead.get("contact_phone"):
        details.append(_esc(lead["contact_phone"]))
    about = f"Home to sell in {_esc(area)}" if area else "Area of the home not given"
    if VALUATION_TIMEFRAME.get(lead.get("timeframe")):
        about += f"; {VALUATION_TIMEFRAME[lead['timeframe']]}"
    subject = f"Valuation lead: {name}" + (f" ({area})" if area else "")
    portal = _esc(APP_URL.rstrip("/") + "/agent")
    html_body = _email_page(
        "A buyer would like a free valuation",
        f"""<p style="margin:0 0 12px;">{" · ".join(details)}</p>
<p style="margin:0 0 16px;">{about}. They're buying through ViewPal and asked your branch to value the home they're selling. They agreed to share these details with you.</p>
<p style="margin:0 0 16px;"><a href="{portal}" style="background:#223a33;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">See it in your portal</a></p>
<p style="margin:0;color:#6b7280;font-size:13px;">Reply to this email to reach them. Mark it Contacted, Booked or Instructed under Valuation leads.</p>""",
    )
    return subject, html_body


def email_valuation_leads():
    """Email each new valuation lead to everyone at the branch (migration 048).
    Claimed first (valuation_leads.emailed_at) so each goes once; withdrawn
    ones are skipped. Replies go straight to the buyer."""
    try:
        leads = (
            supabase.table("valuation_leads")
            .select("id, branch_key, agent_id, contact_name, contact_email, contact_phone, sell_area, timeframe")
            .eq("answer", "yes")
            .is_("withdrawn_at", "null")
            .is_("emailed_at", "null")
            .execute()
        ).data or []
    except Exception as error:
        if "valuation_leads" in str(error):
            return 0  # Before migration 048.
        raise

    failed = 0
    for lead in leads:
        key = lead["branch_key"]
        query = supabase.table("agents").select("user_id, email")
        query = query.eq("user_id", key[len("agent:"):]) if key.startswith("agent:") else query.eq("signup_code", key)
        agents = [a for a in (query.execute().data or []) if a.get("email")]
        if not agents:
            continue
        now = datetime.now(timezone.utc)
        claimed = (
            supabase.table("valuation_leads")
            .update({"emailed_at": now.isoformat()})
            .eq("id", lead["id"])
            .is_("emailed_at", "null")
            .execute()
        ).data
        if not claimed:
            continue
        subject, html_body = _valuation_email(lead)
        try:
            send_resend_email(subject, html_body, [a["email"] for a in agents], reply_to=lead.get("contact_email"))
        except Exception as error:
            failed += 1
            print(f"Valuation lead email failed for {lead['id'][:8]}: {error}")
            try:
                supabase.table("valuation_leads").update({"emailed_at": None}).eq("id", lead["id"]).execute()
            except Exception as release_error:
                print(f"Could not release valuation lead {lead['id'][:8]}: {release_error}")
            continue
        for a in agents:
            try:
                _agent_push(a["user_id"], "New valuation lead", f"{lead.get('contact_name') or 'A buyer'} would like a free valuation.")
            except Exception:
                pass
        print(f"Emailed valuation lead {lead['id'][:8]} to {len(agents)} agent(s).")
    return failed


def mark_past_viewings_viewed():
    """Move homes from "Viewing booked" to "Viewed" once the viewing is over.

    Saves the buyer a tap; the Dashboard then asks how it went. Looks back a
    few days only, so a missed run catches up without rescanning history.
    """
    now = datetime.now(timezone.utc)
    result = (
        supabase
        .table("property_notes")
        .select("property_id, viewing_datetime, properties(status)")
        .gte("viewing_datetime", (now - timedelta(days=3)).isoformat())
        .lte("viewing_datetime", (now - timedelta(hours=1)).isoformat())
        .execute()
    )
    ids = [
        row["property_id"]
        for row in (result.data or [])
        if (row.get("properties") or {}).get("status") == "viewing_booked"
    ]
    if not ids:
        return
    (
        supabase.table("properties")
        .update({"status": "viewed"})
        .in_("id", ids)
        .eq("status", "viewing_booked")
        .execute()
    )
    print(f"Marked {len(ids)} home(s) as viewed.")


def roll_weekly_hours_forward():
    """Add the viewing times now due from every agent's weekly hours.

    Without this, times only roll forward when an agent opens the portal, so
    an agent away for a week leaves buyers with nothing to book.
    """
    supabase.rpc("sync_all_pattern_slots").execute()


# Setup calls with ViewPal (migration 038): a reminder to the agent before
# the call. GitHub starts this "hourly" job only every 7-12 hours, so the
# window is 14 hours (a 3-hour one missed most calls); reminder_sent_at
# (claimed before sending, given back if the send fails) stops a second copy.
CALL_REMINDER_HOURS = 14


def _day_word(when_utc, now_utc):
    """"today" or "tomorrow" for a time up to CALL_REMINDER_HOURS ahead, in London."""
    days = (when_utc.astimezone(LONDON).date() - now_utc.astimezone(LONDON).date()).days
    return "tomorrow" if days == 1 else "today"


def send_setup_call_reminders():
    now = datetime.now(timezone.utc)
    try:
        calls = (
            supabase.table("setup_calls")
            .select("id, agent_id, starts_at, kind, phone, agents(name, email)")
            .eq("status", "booked")
            .is_("reminder_sent_at", "null")
            .gt("starts_at", now.isoformat())
            .lte("starts_at", (now + timedelta(hours=CALL_REMINDER_HOURS)).isoformat())
            .execute()
            .data
            or []
        )
    except Exception as error:  # migration 038 not run yet
        if "setup_calls" in str(error):
            print("Setup calls: migration 038 not run yet, skipping.")
            return 0
        raise

    meet_url = None
    if calls:
        settings = supabase.table("setup_call_settings").select("meet_url").eq("id", 1).execute().data or []
        meet_url = settings[0].get("meet_url") if settings else None

    failures = 0
    for call in calls:
        agent = call.get("agents") or {}
        if not agent.get("email"):
            continue
        claimed = (
            supabase.table("setup_calls")
            .update({"reminder_sent_at": now.isoformat()})
            .eq("id", call["id"])
            .is_("reminder_sent_at", "null")
            .execute()
            .data
        )
        if not claimed:
            continue
        starts = _parse(call["starts_at"])
        when = starts.astimezone(LONDON).strftime("%H:%M")
        day = _day_word(starts, now)
        if call.get("kind") == "video" and meet_url:
            how = f'Join on Google Meet: <a href="{_esc(meet_url)}" style="color:#223a33;">{_esc(meet_url)}</a>'
            push_how = "The Meet link is in your email."
        else:
            number = call.get("phone") or "the number you gave"
            how = f"We'll ring you on {_esc(number)}."
            push_how = f"We'll ring you on {number}."
        first = (agent.get("name") or "").split(" ")[0]
        manage = f"{APP_URL.rstrip('/')}/agent?call=1"
        inner = f"""<p style="font-size:15px;line-height:1.5;margin:0 0 12px;">{('Hi ' + _esc(first) + ',') if first else 'Hello,'}</p>
<p style="font-size:15px;line-height:1.5;margin:0 0 12px;">Just a reminder: your ViewPal setup call is <strong>{day} at {when}</strong>. {how}</p>
<p style="font-size:15px;line-height:1.5;margin:0 0 12px;">Can't make it? <a href="{_esc(manage)}" style="color:#223a33;">Move or cancel it here</a>.</p>"""
        try:
            send_resend_email(
                f"Reminder: your ViewPal setup call {day} at {when}",
                _email_page(f"Your setup call is {day}", inner),
                [agent["email"]],
                reply_to="hello@viewpal.app",
            )
        except Exception as error:
            print(f"Setup call reminder {call['id']} failed: {error}")
            supabase.table("setup_calls").update({"reminder_sent_at": None}).eq("id", call["id"]).execute()
            failures += 1
            continue
        # Best effort, after the email has gone: a push failure mustn't
        # release the claim, or the email would be sent again next hour.
        try:
            _agent_push(call["agent_id"], f"Setup call {day} at {when}", push_how, "/agent?call=1")
        except Exception as error:
            print(f"Setup call push {call['id']} failed (email sent): {error}")
    print(f"Setup call reminders: {len(calls) - failures} sent, {failures} failed.")
    return failures


def clean_up_old_rows():
    """Delete past viewing times nobody booked, and old rate-limit rows
    (migration 039), so the free database doesn't fill up. Hourly is fine:
    after the first run there's only an hour's worth each time."""
    try:
        result = supabase.rpc("cleanup_old_rows", {}).execute()
    except Exception as error:
        if "cleanup_old_rows" in str(error):
            print("Clean-up: migration 039 not run yet, skipping.")
            return 0
        raise
    print(f"Clean-up: {result.data}")
    return 0


if __name__ == "__main__":
    # Each step runs even if an earlier one fails, but any failure fails the
    # run, so GitHub emails about it instead of it going unnoticed. Steps that
    # send per item return how many items failed; those count too.
    failures = []
    for step in (
        roll_weekly_hours_forward,
        mark_past_viewings_viewed,
        send_agent_runsheets,
        send_agent_evening_sheets,
        run_viewing_reminders,
        send_setup_call_reminders,
        ask_for_viewing_feedback,
        remind_viewing_feedback,
        email_valuation_leads,
        clean_up_old_rows,
    ):
        try:
            item_failures = step()
            if item_failures:
                failures.append(f"{step.__name__} ({item_failures} item(s))")
        except Exception as error:
            print(f"{step.__name__} failed: {error}")
            failures.append(step.__name__)
    if failures:
        sys.exit(f"Failed: {', '.join(failures)}")

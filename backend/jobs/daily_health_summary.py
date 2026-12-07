"""Daily summary of what failed for people in the last 24 hours (migration 056).

The API notes failed sign-ups, confirmation emails, bookings, viewing-request
emails and pushes in app_failures (frontend/api/_lib/failures.js). Each
morning this emails ADMIN_EMAIL a count of each, with the most common error
messages, so a broken flow is noticed the next day rather than when someone
complains. Nothing failed: no email. Rows older than 30 days are deleted.

No tracking: the table holds only the kind of failure and the error text.
A failure of this job itself fails the run (exit 1), so GitHub emails about it.
"""

import os
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv
from supabase import create_client

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(BACKEND_DIR)

from core.emailer import APP_URL, esc, send_resend_email

load_dotenv(os.path.join(BACKEND_DIR, ".env"))

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
if not SUPABASE_URL or not SUPABASE_KEY:
    sys.exit("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

ADMIN_EMAIL = (os.getenv("ADMIN_EMAIL") or "").strip() or "hello@viewpal.app"
KEEP_DAYS = 30

LABELS = {
    "signup": "Sign-ups that failed",
    "signup_email": "Confirmation emails not sent",
    "booking": "Bookings that failed",
    "request_email": "Viewing-request emails to agents not sent",
    "push": "Pushes Apple refused",
}


def summary_html(rows):
    by_kind = Counter(row["kind"] for row in rows)
    lines = "".join(
        f'<tr><td style="padding:4px 16px 4px 0;">{esc(LABELS.get(kind, kind))}</td>'
        f'<td style="text-align:right;font-weight:bold;">{count}</td></tr>'
        for kind, count in by_kind.most_common()
    )
    errors = Counter((row["kind"], (row.get("detail") or "").strip()) for row in rows)
    top = "".join(
        f'<li style="margin:0 0 6px;"><strong>{count}×</strong> {esc(LABELS.get(kind, kind))}: '
        f'<span style="color:#6b7280;">{esc(detail) or "no message"}</span></li>'
        for (kind, detail), count in errors.most_common(8)
    )
    return f"""
    <div style="font-family:Arial,sans-serif;color:#223a33;max-width:560px;">
      <h2 style="margin:0 0 12px;">ViewPal: {len(rows)} failure{'' if len(rows) == 1 else 's'} in the last 24 hours</h2>
      <table style="border-collapse:collapse;font-size:15px;margin:0 0 16px;">{lines}</table>
      <p style="margin:0 0 6px;font-weight:bold;">Most common errors</p>
      <ul style="margin:0 0 16px;padding-left:18px;font-size:14px;">{top}</ul>
      <p style="margin:0;font-size:13px;color:#6b7280;">The details are in Vercel's logs for the same times.
      <a href="{esc(APP_URL)}admin" style="color:#223a33;">Open /admin</a>.</p>
    </div>
    """


def main():
    now = datetime.now(timezone.utc)
    since = (now - timedelta(hours=24)).isoformat()
    try:
        result = (
            supabase.table("app_failures")
            .select("kind, detail, created_at")
            .gte("created_at", since)
            .order("created_at", desc=True)
            .limit(5000)
            .execute()
        )
    except Exception as error:  # noqa: BLE001
        if "app_failures" in str(error):
            print("app_failures doesn't exist yet: run migration 056.")
            return
        raise
    rows = result.data or []

    supabase.table("app_failures").delete().lt("created_at", (now - timedelta(days=KEEP_DAYS)).isoformat()).execute()

    if not rows:
        print("Nothing failed in the last 24 hours. No email.")
        return

    send_resend_email(
        subject=f"ViewPal: {len(rows)} failure{'' if len(rows) == 1 else 's'} in the last 24 hours",
        html_body=summary_html(rows),
        recipients=[ADMIN_EMAIL],
    )
    print(f"Summary of {len(rows)} failures sent.")


if __name__ == "__main__":
    main()

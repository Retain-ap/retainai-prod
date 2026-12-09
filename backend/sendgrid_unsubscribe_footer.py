"""Check or add the sender-identity and unsubscribe footer in RetainAI's customer-facing SendGrid templates.

Canada's anti-spam law (CASL) requires every commercial message to name the sender, give
a mailing address and a contact (phone, email or website), and offer an unsubscribe link.
The app sends business_name, business_address and business_contact in the dynamic data.

RetainAI already sends a signed ``unsubscribe_url`` in the dynamic data and the
List-Unsubscribe headers, but a dynamic template only shows a visible link if
its HTML uses that variable. This tool reports which templates lack it and can
add one.

Usage (run it yourself; the API key is read from SENDGRID_API_KEY or a hidden
prompt and is never printed):

    python backend/sendgrid_unsubscribe_footer.py            # report only
    python backend/sendgrid_unsubscribe_footer.py --apply    # add missing footers

Before a pilot, preview the active appointment confirmation template with fictional
booking and sender details. Check the rendered HTML and plain text for the business
name, mailing address, contact, and a link labelled for marketing follow-ups. Use
an owner-controlled inbox for an authorized delivery check with real signed links.
Confirm that following the link shows a confirmation page; submitting it stops later
marketing while a requested booking confirmation continues. Accepting signup terms
or booking an appointment does not grant permission for marketing.

--apply never edits the live version in place. It creates a new code-editor
version with the footer and makes it active, so the previous version stays in
SendGrid and can be re-activated from the dashboard to roll back.
"""

import argparse
import datetime
import getpass
import os
import re
import sys

import requests


API = "https://api.sendgrid.com/v3"

# Templates whose recipients are a business's customers (not RetainAI users).
CUSTOMER_TEMPLATES = {
    "d-8101601827b94125b6a6a167c4455719": "Appointment confirmation",
    "d-94133232d9bd48e0864e21dce34158d3": "Birthday",
    "d-b40c227ed00e4cd29fdeb10dcc71a268": "AI follow-up",
    "d-9c6ac36680c8473a84dda817fb58e7b7": "AI re-engage",
    "d-64abfc217ce443d59c2cb411fc85cc74": "AI apology",
    "d-a7a2c04c57e344aebd6a94559ae71ea9": "AI upsell",
}

# The footer first shipped without the mailing address; --apply replaces it.
OLD_HTML_FOOTER = (
    "{{#if unsubscribe_url}}"
    "<div style=\"margin-top:28px;padding-top:16px;border-top:1px solid #ddd;"
    "font-size:12px;line-height:1.5;color:#666\">"
    "You received this message from {{business_name}}. "
    "<a href=\"{{unsubscribe_url}}\">Unsubscribe from email follow-ups</a>."
    "</div>"
    "{{/if}}"
)
OLD_TEXT_FOOTER = (
    "{{#if unsubscribe_url}}\n\n"
    "Unsubscribe from email follow-ups: {{unsubscribe_url}}"
    "{{/if}}"
)

# Matches app._append_unsubscribe_footer so every customer email looks the same.
HTML_FOOTER = (
    "{{#if unsubscribe_url}}"
    "<div style=\"margin-top:28px;padding-top:16px;border-top:1px solid #ddd;"
    "font-size:12px;line-height:1.5;color:#666\">"
    "You received this message from {{business_name}}"
    "{{#if business_address}}, {{business_address}}{{/if}}."
    "{{#if business_contact}} Contact: {{business_contact}}.{{/if}} "
    "<a href=\"{{unsubscribe_url}}\">Unsubscribe from email follow-ups</a>."
    "</div>"
    "{{/if}}"
)
TEXT_FOOTER = (
    "{{#if unsubscribe_url}}\n\n"
    "You received this message from {{business_name}}"
    "{{#if business_address}}, {{business_address}}{{/if}}."
    "{{#if business_contact}} Contact: {{business_contact}}.{{/if}}\n"
    "Unsubscribe from email follow-ups: {{unsubscribe_url}}"
    "{{/if}}"
)
_HAS_LINK = re.compile(r"\{\{\{?\s*(unsubscribe_url|unsubscribe_link)\b")


def has_unsubscribe_link(html_content):
    return bool(_HAS_LINK.search(html_content or ""))


def has_sender_identity(html_content):
    """Check the actual output fields, not just a placeholder in a conditional."""
    body = html_content or ""
    return has_unsubscribe_link(body) and all(
        re.search(r"\{\{\{?\s*" + field + r"\s*\}", body)
        for field in ("business_name", "business_address", "business_contact")
    )


def add_footer(html_content, plain_content):
    """Upgrade either representation that lacks the complete visible footer."""
    html_body = (html_content or "").replace(OLD_HTML_FOOTER, "")
    if not has_sender_identity(html_body):
        if re.search(r"</body\s*>", html_body, flags=re.I):
            html_body = re.sub(r"</body\s*>", HTML_FOOTER + "</body>", html_body, count=1, flags=re.I)
        else:
            html_body += HTML_FOOTER
    plain = (plain_content or "").replace(OLD_TEXT_FOOTER, "")
    if plain and not has_sender_identity(plain):
        plain += TEXT_FOOTER
    return html_body, plain


def _active_version(template):
    versions = template.get("versions") or []
    return next((v for v in versions if v.get("active") == 1), None)


def check_templates(session, apply=False, today=None):
    """Check each customer template and, with apply=True, upgrade the ones missing the footer.

    Returns one dict per template: label, template_id, status (ok, missing, fixed, failed,
    unreadable) and a plain-language detail. Never raises for a template's HTTP failure.
    """
    stamp = (today or datetime.date.today()).isoformat()
    results = []
    for template_id, label in CUSTOMER_TEMPLATES.items():
        row = {"label": label, "template_id": template_id}
        try:
            response = session.get(f"{API}/templates/{template_id}", timeout=30)
        except requests.RequestException as exc:
            results.append({**row, "status": "unreadable", "detail": f"SendGrid could not be reached ({type(exc).__name__})."})
            continue
        if response.status_code != 200:
            results.append({**row, "status": "unreadable", "detail": f"SendGrid answered HTTP {response.status_code}."})
            continue
        version = _active_version(response.json())
        if not version:
            results.append({**row, "status": "unreadable", "detail": "The template has no active version."})
            continue
        if has_sender_identity(version.get("html_content")) and (not version.get("plain_content") or has_sender_identity(version["plain_content"])):
            results.append({**row, "status": "ok", "detail": "Shows the sender's address and an unsubscribe link."})
            continue
        if not apply:
            results.append({**row, "status": "missing", "detail": f"Active version '{version.get('name')}' lacks the sender's address."})
            continue

        html_body, plain = add_footer(version.get("html_content"), version.get("plain_content"))
        new_version = {
            "active": 1,
            "name": f"{(version.get('name') or label)[:60]} + sender identity {stamp}",
            "subject": version.get("subject") or "{{subject}}",
            "html_content": html_body,
            "editor": "code",
        }
        if plain:
            new_version["plain_content"] = plain
        else:
            new_version["generate_plain_content"] = True
        try:
            created = session.post(f"{API}/templates/{template_id}/versions", json=new_version, timeout=30)
        except requests.RequestException as exc:
            results.append({**row, "status": "failed", "detail": f"SendGrid could not be reached ({type(exc).__name__})."})
            continue
        if created.status_code in (200, 201):
            results.append({**row, "status": "fixed", "detail": f"New active version '{new_version['name']}'; '{version.get('name')}' kept for rollback."})
        else:
            results.append({**row, "status": "failed", "detail": f"SendGrid answered HTTP {created.status_code}."})
    return results


def sendgrid_session(key):
    session = requests.Session()
    session.headers["Authorization"] = f"Bearer {str(key or '').strip()}"
    return session


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="add or upgrade the footer where it is missing")
    args = parser.parse_args()

    key = os.getenv("SENDGRID_API_KEY") or getpass.getpass("SendGrid API key (hidden): ")
    results = check_templates(sendgrid_session(key), apply=args.apply)
    for row in results:
        print(f"[{row['label']}] {row['status'].upper()}: {row['detail']}")
    open_rows = [row for row in results if row["status"] not in ("ok", "fixed")]
    if open_rows and not args.apply:
        print("\nRe-run with --apply to add the sender-identity footer to the templates marked MISSING.")
    return 1 if open_rows else 0


if __name__ == "__main__":
    sys.exit(main())

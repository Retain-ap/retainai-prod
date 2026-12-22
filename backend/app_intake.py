"""Website booking requests: a business's own website form adds a contact.

The owner turns on a form link in My day and pastes it into their website's
booking or contact form. A visitor's submission becomes (or updates) a
contact tagged ``website`` in that workspace and raises an in-app
notification. Nothing is sent to the visitor, no automation starts and no
marketing consent is recorded: the visitor asked for a quote or booking, not
for marketing email (CASL).

The form id is public (it sits in the website's HTML), so it only identifies
the workspace; it grants no read access. The owner can rotate or turn it off.
Abuse controls: a hidden honeypot field, per-IP and per-form rate limits, and
strict field length limits.
"""

import datetime as dt
import hashlib
import json
import os
import re
import secrets
from uuid import uuid4

from flask import Blueprint, jsonify, request

import rate_limit
import value_receipt as vr
from storage import DATA_ROOT, leads_lock, save_user_leads
from contact_email import is_placeholder, load_user_leads

intake_bp = Blueprint("intake", __name__)
INTAKE_FILE = os.path.join(DATA_ROOT, "website_intake.json")
FORM_ID_RE = re.compile(r"^[A-Za-z0-9_-]{20,64}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$")
PHONE_RE = re.compile(r"^[0-9+()\-.\s]{7,25}$")

LIMITS = {
    "name": 120,
    "email": 254,
    "phone": 25,
    "service": 120,
    "size": 120,
    "preferred_date": 60,
    "address": 200,
    "message": 1500,
}
IP_LIMIT, IP_WINDOW = 5, 60 * 60            # five requests an hour from one address
FORM_LIMIT, FORM_WINDOW = 60, 24 * 60 * 60  # sixty a day into one workspace
MAX_NOTE_ENTRIES = 20


def _now():
    return dt.datetime.now(dt.timezone.utc)


def _iso(moment):
    return moment.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _api_base():
    return str(os.getenv("API_PUBLIC_URL") or "https://api.retainai.ca").rstrip("/")


def _public_settings(entry):
    form_id = str((entry or {}).get("form_id") or "")
    enabled = bool(form_id and (entry or {}).get("enabled"))
    return {
        "enabled": enabled,
        "form_id": form_id if enabled else "",
        "endpoint": f"{_api_base()}/api/intake/{form_id}" if enabled else "",
        "created_at": (entry or {}).get("created_at") or "",
        "last_request_at": (entry or {}).get("last_request_at") or "",
    }


def _owner_context():
    from app_value import _owner_context as owner_context

    return owner_context()


def _find_workspace(form_id):
    for workspace, entry in (vr._read(INTAKE_FILE) or {}).items():
        if isinstance(entry, dict) and entry.get("enabled") and secrets.compare_digest(
            str(entry.get("form_id") or ""), form_id
        ):
            return workspace
    return ""


def revoke_workspace(workspace):
    """Account deletion: forget the workspace's form link."""
    workspace = vr._email(workspace)
    with vr._locked(INTAKE_FILE):
        data = vr._read(INTAKE_FILE)
        if data.pop(workspace, None) is not None:
            vr._write(INTAKE_FILE, data)


# ------------------------------------------------------------------ owner

@intake_bp.get("/api/intake/settings")
def intake_settings():
    ctx, error = _owner_context()
    if error:
        return error
    try:
        entry = vr._read(INTAKE_FILE).get(ctx["workspace"]) or {}
    except vr.EvidenceStoreError:
        return jsonify({"error": "store_unavailable"}), 503
    return jsonify(_public_settings(entry)), 200


@intake_bp.post("/api/intake/settings")
def update_intake_settings():
    ctx, error = _owner_context()
    if error:
        return error
    action = str((request.get_json(silent=True) or {}).get("action") or "").strip().lower()
    if action not in {"enable", "rotate", "disable"}:
        return jsonify({"error": "action must be enable, rotate or disable"}), 400
    workspace = ctx["workspace"]
    try:
        with vr._locked(INTAKE_FILE):
            ctx["guard"]()
            data = vr._read(INTAKE_FILE)
            entry = dict(data.get(workspace) or {})
            if action == "disable":
                entry["enabled"] = False
            else:
                if action == "rotate" or not entry.get("form_id"):
                    entry["form_id"] = secrets.token_urlsafe(18)
                    entry["created_at"] = _iso(_now())
                entry["enabled"] = True
            data[workspace] = entry
            vr._write(INTAKE_FILE, data)
    except vr.WorkspaceGone:
        return jsonify({"error": "authentication_required"}), 401
    except vr.EvidenceStoreError:
        return jsonify({"error": "store_unavailable"}), 503
    return jsonify(_public_settings(entry)), 200


# ------------------------------------------------------------------ public

def _cors(response):
    # Any website may post a booking request; no cookies are read or set.
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Max-Age"] = "600"
    response.headers.pop("Access-Control-Allow-Credentials", None)
    response.headers["Cache-Control"] = "no-store"
    return response


def _reply(body, status):
    return _cors(jsonify(body)), status


def _clean(value, limit):
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(value or ""))
    text = re.sub(r"[ \t]+", " ", text).strip()
    return text[:limit]


# Names other website forms commonly use for the same fields.
ALIASES = {"preferred_date": ("preferredDate", "date"), "address": ("area", "location")}


def _fields(raw):
    fields = {}
    for key, limit in LIMITS.items():
        value = raw.get(key)
        for alias in ALIASES.get(key, ()):
            if not value:
                value = raw.get(alias)
        # Avoid silently turning a long reply address into a different address.
        fields[key] = _clean(value, limit + 1 if key in {"email", "phone"} else limit)
    fields["email"] = fields["email"].lower()
    return fields


def validate(fields):
    """Return a visitor-facing error message, or "" when the request is usable."""
    if not fields["name"]:
        return "Please add your name."
    if not fields["email"] and not fields["phone"]:
        return "Please add an email address or phone number so we can reply."
    if fields["email"] and (len(fields["email"]) > LIMITS["email"] or is_placeholder(fields["email"]) or not EMAIL_RE.fullmatch(fields["email"])):
        return "Please check the email address."
    if fields["phone"] and (not PHONE_RE.fullmatch(fields["phone"]) or len(_digits(fields["phone"])) < 7):
        return "Please check the phone number."
    return ""


def request_note(fields, received_at):
    parts = [f"Website request {received_at[:10]}"]
    for key, label in (("service", "Service"), ("size", "Size"), ("preferred_date", "Preferred date"),
                       ("address", "Area/address"), ("message", "Message")):
        if fields[key]:
            parts.append(f"{label}: {fields[key]}")
    return " | ".join(parts)


def _digits(phone):
    return re.sub(r"\D", "", str(phone or ""))[-10:]


def _delivery_id(form_id, raw, fields):
    """Recognize a replay of the same timestamped form payload, not a new quote.

    Untimestamped forms have no reliable delivery identity. Never guess from a
    time window or from the customer's email, phone or message alone.
    """
    stamp = raw.get("submittedAt")
    if not isinstance(stamp, str) or not 16 <= len(stamp) <= 48:
        return None
    try:
        parsed = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    payload = json.dumps([form_id, stamp, fields], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _already_delivered(leads, delivery_id):
    # Check all retained website histories in this workspace under leads_lock.
    # The matching contact can change when several people share a number.
    if not delivery_id:
        return False
    for lead in leads:
        history = lead.get("website_requests") if isinstance(lead, dict) else None
        if isinstance(history, list) and any(
            isinstance(item, dict) and item.get("delivery_id") == delivery_id
            for item in history[:MAX_NOTE_ENTRIES]
        ):
            return True
    return False


def merge_request(leads, fields, received_at):
    """Add the request to a matching contact, or append a new one.

    Matches on email, then on the last ten phone digits. Never overwrites a
    name, email or phone the owner already has; never touches consent fields.
    Returns (lead, created).
    """
    note = request_note(fields, received_at)
    entry = {"at": received_at, "note": note, "name": fields["name"],
             "phone": fields["phone"], "email": fields["email"]}
    match = None
    for lead in leads:
        if not isinstance(lead, dict):
            continue
        email = str(lead.get("email") or "").strip().lower()
        if fields["email"] and email == fields["email"]:
            match = lead
            break
    if match is None and fields["phone"]:
        wanted = _digits(fields["phone"])
        # A shared number is not sufficient to redirect a reply to a
        # different address or to choose between several saved contacts.
        candidates = [lead for lead in leads if isinstance(lead, dict)
                      and len(wanted) >= 7 and _digits(lead.get("phone")) == wanted]
        if len(candidates) == 1:
            saved_email = str(candidates[0].get("email") or "").strip().lower()
            if not (saved_email and fields["email"] and saved_email != fields["email"]):
                match = candidates[0]
    if match is not None:
        for key in ("email", "phone"):
            if fields[key] and not str(match.get(key) or "").strip():
                match[key] = fields[key]
        history = [entry for entry in (match.get("website_requests") or []) if isinstance(entry, dict)]
        history.insert(0, entry)
        match["website_requests"] = history[:MAX_NOTE_ENTRIES]
        # Keep long owner notes intact. My day reads the latest request directly.
        existing = str(match.get("notes") or "")
        combined = f"{note}\n{existing}" if existing else note
        if len(combined) <= 5000:
            match["notes"] = combined
        tags = [tag for tag in (match.get("tags") or []) if isinstance(tag, str)]
        for tag in ("website", "new request"):
            if tag not in tags:
                tags.append(tag)
        match["tags"] = tags
        match["updated_at"] = received_at
        return match, False
    lead = {
        "id": f"web_{uuid4().hex[:16]}",
        "name": fields["name"],
        "email": fields["email"],
        "phone": fields["phone"],
        "notes": note,
        "tags": ["website", "new request"],
        "source": "website",
        "status": "new",
        "createdAt": received_at,
        "created_at": received_at,
        "website_requests": [entry],
    }
    leads.append(lead)
    return lead, True


@intake_bp.route("/api/intake/<form_id>", methods=["OPTIONS"])
def intake_preflight(form_id):
    from flask import make_response

    return _cors(make_response(("", 204)))


@intake_bp.post("/api/intake/<form_id>")
def submit(form_id):
    import app as core

    form_id = str(form_id or "")
    if not FORM_ID_RE.match(form_id):
        return _reply({"ok": False, "error": "This booking form is not active."}, 404)
    raw = request.get_json(silent=True) if request.is_json else request.form
    if not isinstance(raw, dict) and not hasattr(raw, "get"):
        return _reply({"ok": False, "error": "Please fill in the form."}, 400)
    # A hidden field people never see; bots fill it. Answer as if accepted.
    if _clean(raw.get("website") or raw.get("company_website"), 200):
        return _reply({"ok": True}, 200)

    ip = core._client_ip()
    if rate_limit.hit([("intake_ip", ip, IP_LIMIT)], IP_WINDOW):
        return _reply({"ok": False, "error": "Too many requests. Please try again later or call us."}, 429)
    try:
        workspace = _find_workspace(form_id)
    except vr.EvidenceStoreError:
        return _reply({"ok": False, "error": "Please try again in a minute."}, 503)
    if not workspace:
        return _reply({"ok": False, "error": "This booking form is not active."}, 404)
    fields = _fields(raw)
    problem = validate(fields)
    if problem:
        return _reply({"ok": False, "error": problem}, 400)
    if rate_limit.hit([("intake_form", workspace, FORM_LIMIT)], FORM_WINDOW):
        return _reply({"ok": False, "error": "Too many requests. Please try again later or call us."}, 429)

    received_at = _iso(_now())
    try:
        with leads_lock(), vr._locked(INTAKE_FILE):
            # Recheck after waiting for both locks. A disable, rotation or
            # deletion may have completed since the public lookup.
            data = vr._read(INTAKE_FILE)
            entry = data.get(workspace) or {}
            if not entry.get("enabled") or entry.get("form_id") != form_id:
                return _reply({"ok": False, "error": "This booking form is not active."}, 404)
            role, org, owner, _ = core._resolve_org_and_role(workspace, core.load_users() or {})
            if role != "owner" or org != workspace or not core._org_is_active(owner):
                return _reply({"ok": False, "error": "This booking form is not active."}, 404)
            leads = load_user_leads(workspace)
            delivery_id = _delivery_id(form_id, raw, fields)
            if _already_delivered(leads, delivery_id):
                return _reply({"ok": True}, 200)
            lead, created = merge_request(leads, fields, received_at)
            if delivery_id:
                lead["website_requests"][0]["delivery_id"] = delivery_id
            save_user_leads(workspace, leads)

            # The request is now durable and visible in My day. Do not invite
            # a duplicate submission if secondary bookkeeping fails.
            try:
                entry["last_request_at"] = received_at
                vr._write(INTAKE_FILE, data)
            except (OSError, vr.EvidenceStoreError):
                core.app.logger.warning("[INTAKE] Last request time could not be saved")
            try:
                summary = fields["service"] or "a booking"
                core.add_notification(
                    workspace,
                    f"New website request from {fields['name']}",
                    f"{fields['name']} asked about {summary}."
                    + (f" Preferred date: {fields['preferred_date']}." if fields["preferred_date"] else ""),
                    channel="website",
                    lead_email=fields["email"],
                    extra={"lead_id": lead.get("id"), "kind": "website_request", "new_contact": created},
                )
            except Exception:
                core.app.logger.warning("[INTAKE] Request saved without a notification")
    except Exception:
        core.app.logger.warning("[INTAKE] Could not save a website request")
        return _reply({"ok": False, "error": "Please try again in a minute."}, 503)
    return _reply({"ok": True}, 200)

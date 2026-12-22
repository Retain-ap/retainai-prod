import datetime
import hashlib
import json
import os
import re
import sqlite3
import time
import zipfile
from collections import Counter
from uuid import uuid4

from flask import Blueprint, Response, jsonify, request, send_file, session
from werkzeug.security import generate_password_hash

from app_team import _all_members
from contact_email import load_leads
from export_privacy import clean_export
from storage import DATA_ROOT, SQLITE_PATH, USE_SQLITE, load_users, save_users


owner_bp = Blueprint("owner_bp", __name__)

AUDIT_FILE = os.path.join(DATA_ROOT, "platform_audit.json")
FEATURE_FLAGS_FILE = os.path.join(DATA_ROOT, "platform_features.json")
BACKUP_ROOT = os.path.join(DATA_ROOT, "backups")
OWNER_MODULE_STARTED_AT = time.time()
CANONICAL_PLATFORM_OWNER = "owner@retainai.ca"


def _norm(value):
    return str(value or "").strip().lower()


def platform_owner_emails():
    return {CANONICAL_PLATFORM_OWNER}


def is_platform_owner(email):
    return _norm(email) in platform_owner_emails()


def _actor():
    return _norm(session.get("user_email"))


def _require_owner():
    actor = _actor()
    if not actor:
        return None, (jsonify({"error": "authentication_required"}), 401)
    if not is_platform_owner(actor):
        return None, (jsonify({"error": "platform_owner_required"}), 403)
    return actor, None


def _load_json(path, fallback):
    try:
        with open(path, "r", encoding="utf-8") as handle:
            value = json.load(handle)
            return value
    except Exception:
        return fallback


def _save_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temp_path = f"{path}.{uuid4().hex}.tmp"
    with open(temp_path, "w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=2, ensure_ascii=False)
    os.replace(temp_path, path)


def _sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _backup_files():
    os.makedirs(BACKUP_ROOT, exist_ok=True)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    archive_path = os.path.join(BACKUP_ROOT, f"retainai-backup-{stamp}.zip")
    staged_db = ""
    files = []
    try:
        if os.path.isfile(SQLITE_PATH):
            staged_db = os.path.join(BACKUP_ROOT, f".snapshot-{uuid4().hex}.db")
            source = sqlite3.connect(SQLITE_PATH)
            destination = sqlite3.connect(staged_db)
            try:
                source.backup(destination)
            finally:
                destination.close()
                source.close()
            files.append((staged_db, "retainai.db"))
        for name in os.listdir(DATA_ROOT):
            path = os.path.join(DATA_ROOT, name)
            if os.path.isfile(path) and name.lower().endswith(".json"):
                files.append((path, f"json/{name}"))
        manifest = {
            "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "storage_mode": "sqlite" if USE_SQLITE else "json",
            "files": [
                {"name": arcname, "bytes": os.path.getsize(path), "sha256": _sha256(path)}
                for path, arcname in files
            ],
        }
        with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED) as archive:
            for path, arcname in files:
                archive.write(path, arcname)
            archive.writestr("manifest.json", json.dumps(manifest, indent=2))
        with zipfile.ZipFile(archive_path, "r") as archive:
            bad_file = archive.testzip()
            if bad_file:
                raise RuntimeError(f"backup_verification_failed:{bad_file}")
        with open(f"{archive_path}.sha256", "w", encoding="ascii") as checksum_file:
            checksum_file.write(_sha256(archive_path))
        retention = max(3, min(int(os.getenv("BACKUP_RETENTION_COUNT") or 14), 90))
        archives = sorted(
            (
                os.path.join(BACKUP_ROOT, name)
                for name in os.listdir(BACKUP_ROOT)
                if name.startswith("retainai-backup-") and name.endswith(".zip")
            ),
            key=os.path.getmtime,
            reverse=True,
        )
        for old_path in archives[retention:]:
            os.remove(old_path)
            checksum_path = f"{old_path}.sha256"
            if os.path.isfile(checksum_path):
                os.remove(checksum_path)
        return archive_path, manifest
    finally:
        if staged_db and os.path.isfile(staged_db):
            os.remove(staged_db)


def _backup_rows():
    if not os.path.isdir(BACKUP_ROOT):
        return []
    rows = []
    for name in os.listdir(BACKUP_ROOT):
        path = os.path.join(BACKUP_ROOT, name)
        if not name.startswith("retainai-backup-") or not name.endswith(".zip") or not os.path.isfile(path):
            continue
        checksum_path = f"{path}.sha256"
        checksum = ""
        try:
            with open(checksum_path, "r", encoding="ascii") as checksum_file:
                checksum = checksum_file.read().strip()
        except Exception:
            checksum = _sha256(path)
        rows.append({
            "name": name,
            "bytes": os.path.getsize(path),
            "created_at": datetime.datetime.fromtimestamp(
                os.path.getmtime(path), datetime.timezone.utc
            ).isoformat(),
            "sha256": checksum,
        })
    return sorted(rows, key=lambda row: row["created_at"], reverse=True)


def _audit(actor, action, target="", details=None):
    rows = _load_json(AUDIT_FILE, [])
    if not isinstance(rows, list):
        rows = []
    rows.insert(
        0,
        {
            "id": f"audit_{uuid4().hex[:12]}",
            "timestamp": datetime.datetime.now(datetime.timezone.utc)
            .isoformat()
            .replace("+00:00", "Z"),
            "actor": actor,
            "action": action,
            "target": _norm(target),
            "details": details or {},
        },
    )
    _save_json(AUDIT_FILE, rows[:1000])


def _parse_datetime(value):
    if not value:
        return None
    try:
        parsed = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        # Legacy accounts used UTC timestamps without an explicit offset.
        # Normalize every value to aware UTC before trial/support calculations.
        if parsed.tzinfo is None:
            return parsed.replace(tzinfo=datetime.timezone.utc)
        return parsed.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def _owner_accounts(users):
    return {
        email: record
        for email, record in (users or {}).items()
        if isinstance(record, dict)
        and "@" in str(email)
        and not str(email).startswith("user::")
        and not (
            record.get("org_id")
            and _norm(record.get("org_id")) != _norm(email)
            and str(record.get("role") or "").lower() in {"manager", "member"}
        )
    }


def _integration_summary(record):
    return {
        "whatsapp": bool(record.get("whatsapp") or record.get("whatsapp_connected")),
        "google": bool(record.get("gcal_connected") or record.get("google_refresh_token")),
        "stripe": bool(record.get("stripe_connected") or record.get("stripe_account_id")),
    }


def _account_row(email, record, leads_by_user, users):
    leads = leads_by_user.get(email, []) if isinstance(leads_by_user, dict) else []
    if not isinstance(leads, list):
        leads = []
    team_count = len(_all_members(users, email)) - 1
    trial_start = _parse_datetime(record.get("trial_start"))
    trial_end = (
        trial_start + datetime.timedelta(days=14) if trial_start else None
    )
    if record.get("trial_eligible") is False:
        trial_end = None
    now = datetime.datetime.now(datetime.timezone.utc)
    trial_days_remaining = (
        max(0, (trial_end - now).days + (1 if trial_end > now else 0))
        if trial_end
        else 0
    )
    integrations = _integration_summary(record)
    onboarding_checks = {
        "profile": bool(
            record.get("business")
            or record.get("businessName")
        ),
        "contacts": bool(leads),
        "integration": any(integrations.values()),
        "team": team_count > 0,
    }
    onboarding_score = round(
        100 * sum(1 for complete in onboarding_checks.values() if complete)
        / len(onboarding_checks)
    )
    status = (
        "deletion_pending"
        if record.get("deletion_scheduled_for")
        else (record.get("status") or "unknown")
    )
    risk_reasons = []
    last_login = _parse_datetime(record.get("last_login"))
    created_at = _parse_datetime(record.get("created_at") or record.get("trial_start"))
    if status in {"past_due", "suspended", "inactive"} or record.get("billing_status") == "past_due":
        risk_reasons.append("Account access or billing needs attention")
    if created_at and (now - created_at).days >= 2 and not last_login:
        risk_reasons.append("No successful login recorded")
    if not leads and created_at and (now - created_at).days >= 2:
        risk_reasons.append("No contacts imported")
    if not any(integrations.values()):
        risk_reasons.append("No integrations connected")
    return {
        "email": email,
        "platform_owner": is_platform_owner(email),
        "name": record.get("name") or "",
        "business": record.get("business") or record.get("businessName") or "",
        "business_type": record.get("businessType") or "",
        "status": status,
        "billing_status": record.get("billing_status") or status,
        "created_at": record.get("created_at") or record.get("trial_start") or "",
        "trial_ends_at": trial_end.isoformat() if trial_end else "",
        "trial_days_remaining": trial_days_remaining,
        "last_login": record.get("last_login") or "",
        "plan": record.get("plan") or record.get("subscription_plan") or "Standard",
        "lead_count": len(leads),
        "team_count": team_count,
        "integrations": integrations,
        "onboarding_score": onboarding_score,
        "onboarding_checks": onboarding_checks,
        "risk_reasons": risk_reasons,
        "risk_level": "high" if len(risk_reasons) >= 3 else ("medium" if risk_reasons else "healthy"),
        "email_verified": bool(record.get("email_verified") or record.get("google_sub")),
        "subscription_mrr": float(record.get("subscription_mrr") or 0),
        "subscription_currency": record.get("subscription_currency") or "",
        "security_version": int(record.get("security_version") or 0),
        "support_note": record.get("platform_support_note") or "",
        "deletion_requested_at": record.get("deletion_requested_at") or "",
        "deletion_scheduled_for": record.get("deletion_scheduled_for") or "",
        "complimentary": bool(record.get("billing_exempt") and record.get("complimentary_access")),
        "complimentary_expires_at": record.get("complimentary_expires_at") or "",
    }


def _sign_out_everyone(users, workspace):
    """End every session in a workspace. A teammate's login has a version of its own."""
    for member in _all_members(users, workspace):
        login = users.get(member["email"])
        if isinstance(login, dict):
            login["security_version"] = int(login.get("security_version") or 0) + 1


def _payment_past_due(row):
    # An account stays active while Stripe retries its card. Only its billing says so.
    return "past_due" in (row["status"], row["billing_status"])


def _safe_account_export(target, account, users, leads):
    team = _all_members(users, target)
    return clean_export({
        "exported_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "workspace": target,
        "profile": account,
        "team": team,
        "contacts": leads.get(target, []) if isinstance(leads, dict) else [],
        "notice": "Credentials, session data, encryption secrets and access tokens are excluded.",
    })


@owner_bp.get("/api/owner/access")
def owner_access():
    actor = _actor()
    return jsonify({"allowed": bool(actor and is_platform_owner(actor))}), 200


def _email_templates(apply_changes):
    """Check, or upgrade, the customer SendGrid templates with the server's own key.

    The key never leaves the server. Upgrading adds the CASL sender-identity footer and keeps the
    previous template version in SendGrid for rollback.
    """
    actor, denied = _require_owner()
    if denied:
        return denied
    key = (os.getenv("SENDGRID_API_KEY") or "").strip()
    if not key:
        return jsonify({"error": "SendGrid isn't configured on this server."}), 503
    import sendgrid_unsubscribe_footer as footer
    results = footer.check_templates(footer.sendgrid_session(key), apply=apply_changes)
    if apply_changes:
        _audit(actor, "email_templates_upgrade", "sendgrid", {"results": [{"label": r["label"], "status": r["status"]} for r in results]})
    return jsonify({"applied": bool(apply_changes), "templates": results}), 200


@owner_bp.get("/api/owner/email-templates")
def owner_email_templates_status():
    return _email_templates(False)


@owner_bp.post("/api/owner/email-templates")
def owner_email_templates_upgrade():
    return _email_templates(True)


@owner_bp.get("/api/owner/overview")
def owner_overview():
    actor, error = _require_owner()
    if error:
        return error
    users = load_users() or {}
    leads = load_leads() or {}
    accounts = _owner_accounts(users)
    rows = [_account_row(email, record, leads, users) for email, record in accounts.items()]
    status_counts = Counter(row["status"] for row in rows)
    connected = Counter()
    for row in rows:
        for key, value in row["integrations"].items():
            if value:
                connected[key] += 1
    recent_cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)
    recent_signups = sum(
        1
        for row in rows
        if (_parse_datetime(row["created_at"]) or datetime.datetime.min.replace(tzinfo=datetime.timezone.utc))
        >= recent_cutoff
    )
    revenue_by_currency = {}
    for row in rows:
        currency = str(row.get("subscription_currency") or "").upper()
        amount = float(row.get("subscription_mrr") or 0)
        if currency and amount:
            revenue_by_currency[currency] = round(
                float(revenue_by_currency.get(currency) or 0) + amount, 2
            )
    return jsonify(
        {
            "accounts_total": len(rows),
            "active_accounts": sum(1 for row in rows if row["status"] == "active" and not _payment_past_due(row)),
            "trials": sum(1 for row in rows if row["trial_days_remaining"] > 0),
            "past_due": sum(1 for row in rows if _payment_past_due(row)),
            "suspended": status_counts.get("suspended", 0),
            "recent_signups": recent_signups,
            "contacts_total": sum(row["lead_count"] for row in rows),
            "team_members_total": sum(row["team_count"] for row in rows),
            "at_risk_accounts": sum(1 for row in rows if row["risk_reasons"]),
            "onboarded_accounts": sum(1 for row in rows if row["onboarding_score"] >= 75),
            "average_onboarding": round(
                sum(row["onboarding_score"] for row in rows) / len(rows)
            ) if rows else 0,
            "status_breakdown": dict(status_counts),
            "recorded_mrr": revenue_by_currency,
            "integrations": dict(connected),
            "generated_at": int(time.time()),
        }
    ), 200


@owner_bp.get("/api/owner/accounts")
def owner_accounts():
    actor, error = _require_owner()
    if error:
        return error
    users = load_users() or {}
    leads = load_leads() or {}
    accounts = _owner_accounts(users)
    rows = [_account_row(email, record, leads, users) for email, record in accounts.items()]
    rows.sort(key=lambda row: row.get("created_at") or "", reverse=True)
    return jsonify({"accounts": rows}), 200


@owner_bp.post("/api/owner/accounts")
def owner_create_complimentary_account():
    actor, error = _require_owner()
    if error:
        return error
    data = request.get_json(silent=True) or {}
    email = _norm(data.get("email"))
    password = str(data.get("password") or "")
    name = str(data.get("name") or "").strip()[:120]
    business = str(data.get("business") or "").strip()[:160]
    business_type = str(data.get("business_type") or "").strip()[:120]
    expires_on = str(data.get("expires_on") or "").strip()

    if not email or "@" not in email or len(email) > 254:
        return jsonify({"error": "valid_email_required"}), 400
    if (
        len(password) < 12
        or len(password) > 256
        or not re.search(r"[a-z]", password)
        or not re.search(r"[A-Z]", password)
        or not re.search(r"\d", password)
        or not re.search(r"[^A-Za-z0-9]", password)
    ):
        return jsonify({
            "error": "Use 12 or more characters with uppercase and lowercase letters, a number, and a symbol."
        }), 400
    if is_platform_owner(email):
        return jsonify({"error": "platform_owner_account_locked"}), 403

    expires_at = ""
    if expires_on:
        try:
            expiry = datetime.datetime.strptime(expires_on, "%Y-%m-%d").replace(
                hour=23, minute=59, second=59, tzinfo=datetime.timezone.utc
            )
            if expiry <= datetime.datetime.now(datetime.timezone.utc):
                return jsonify({"error": "Access end date must be in the future."}), 400
            expires_at = expiry.isoformat().replace("+00:00", "Z")
        except ValueError:
            return jsonify({"error": "invalid_access_end_date"}), 400

    users = load_users() or {}
    if not isinstance(users, dict):
        return jsonify({"error": "storage_not_ready"}), 503
    if email in users:
        return jsonify({"error": "account_already_exists"}), 409

    now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    users[email] = {
        "email": email,
        "password": generate_password_hash(password),
        "name": name or email.split("@", 1)[0].replace(".", " ").title(),
        "business": business or "Launch Partner",
        "businessName": business or "Launch Partner",
        "businessType": business_type,
        "role": "owner",
        "org_id": email,
        "status": "active",
        "billing_status": "complimentary",
        "billing_exempt": True,
        "complimentary_access": True,
        "complimentary_expires_at": expires_at,
        "plan": "Complimentary",
        "trial_eligible": False,
        "email_verified": True,
        "email_verified_at": now,
        "created_at": now,
        "created_by_platform_owner": actor,
        "security_version": 0,
    }
    save_users(users)
    _audit(actor, "complimentary_account_created", email, {
        "expires_at": expires_at or "never",
        "business": business,
    })
    return jsonify({
        "ok": True,
        "account": _account_row(email, users[email], load_leads() or {}, users),
    }), 201


@owner_bp.get("/api/owner/accounts/<path:email>/export")
def owner_account_export(email):
    actor, error = _require_owner()
    if error:
        return error
    target = _norm(email)
    users = load_users() or {}
    account = users.get(target)
    if not isinstance(account, dict):
        return jsonify({"error": "account_not_found"}), 404
    payload = _safe_account_export(target, account, users, load_leads() or {})
    _audit(actor, "account_export", target, {"team_records": len(payload["team"])})
    return Response(
        json.dumps(payload, indent=2, ensure_ascii=False),
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="retainai-{target}-export.json"'},
    )


@owner_bp.post("/api/owner/accounts/<path:email>/action")
def owner_account_action(email):
    actor, error = _require_owner()
    if error:
        return error
    target = _norm(email)
    data = request.get_json(silent=True) or {}
    action = str(data.get("action") or "").strip().lower()
    users = load_users() or {}
    account = users.get(target)
    if not isinstance(account, dict):
        return jsonify({"error": "account_not_found"}), 404

    details = {}
    if is_platform_owner(target):
        return jsonify({"error": "platform_owner_account_locked"}), 403
    if action == "suspend":
        account["status"] = "suspended"
        account["access_status"] = "suspended"
        _sign_out_everyone(users, target)
    elif action == "archive":
        account["status"] = "archived"
        account["access_status"] = "archived"
        _sign_out_everyone(users, target)
        account["archived_at"] = (
            datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
        )
    elif action == "reactivate":
        if account.get("billing_status") == "complimentary_revoked":
            return jsonify({"error": "Revoked complimentary access cannot be reactivated as a paid account."}), 409
        account["status"] = "active"
        account["access_status"] = "active"
        account.pop("archived_at", None)
        _sign_out_everyone(users, target)
    elif action == "revoke_complimentary":
        if not account.get("billing_exempt"):
            return jsonify({"error": "account_is_not_complimentary"}), 400
        account["complimentary_access"] = False
        account["billing_exempt"] = False
        account["billing_status"] = "complimentary_revoked"
        account["status"] = "suspended"
        account["access_status"] = "suspended"
        _sign_out_everyone(users, target)
        details["access_revoked"] = True
    elif action == "restore_complimentary":
        if account.get("plan") != "Complimentary":
            return jsonify({"error": "account_was_not_created_as_complimentary"}), 400
        account["complimentary_access"] = True
        account["billing_exempt"] = True
        account["billing_status"] = "complimentary"
        account["status"] = "active"
        account["access_status"] = "active"
        _sign_out_everyone(users, target)
        details["access_restored"] = True
    elif action == "extend_trial":
        # Access for a free account ignores the trial, so this would only lock it out.
        if account.get("billing_exempt"):
            return jsonify({"error": "This account has free access. End the free access first, then give the trial."}), 409
        days = max(1, min(int(data.get("days") or 7), 90))
        now = datetime.datetime.now(datetime.timezone.utc)
        account["trial_start"] = (now - datetime.timedelta(days=14 - days)).isoformat()
        # Stripe closing an old plan must not end these days early.
        account["trial_granted_until"] = (now + datetime.timedelta(days=days)).isoformat()
        # This is an explicit platform-owner override. Accounts that already
        # consumed a trial remain ineligible unless we deliberately restore
        # eligibility here, which previously made this action appear to work
        # while access control continued to reject the customer.
        account["trial_eligible"] = True
        account["trial_ending_notice_sent"] = False
        account["billing_status"] = "trial"
        account["status"] = "trial"
        account["access_status"] = "active"
        _sign_out_everyone(users, target)
        details["days"] = days
    elif action == "support_note":
        note = str(data.get("note") or "").strip()[:1000]
        account["platform_support_note"] = note
        details["note_length"] = len(note)
    elif action == "force_logout":
        _sign_out_everyone(users, target)
        account["sessions_revoked_at"] = (
            datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
        )
    elif action == "schedule_delete":
        now = datetime.datetime.now(datetime.timezone.utc)
        account["deletion_requested_at"] = now.isoformat().replace("+00:00", "Z")
        account["deletion_scheduled_for"] = (
            now + datetime.timedelta(days=14)
        ).isoformat().replace("+00:00", "Z")
        details["scheduled_for"] = account["deletion_scheduled_for"]
    elif action == "cancel_delete":
        if not account.get("deletion_scheduled_for"):
            return jsonify({"error": "deletion_not_pending"}), 400
        account.pop("status_before_deletion", None)
        account.pop("deletion_requested_at", None)
        account.pop("deletion_scheduled_for", None)
    elif action == "delete_now":
        confirmation = str(data.get("confirmation") or "").strip()
        if confirmation != f"DELETE {target}":
            return jsonify({"error": "email_confirmation_required"}), 400
        # Reuse the billing-safe account lifecycle implementation. It refuses
        # deletion when an active Stripe subscription cannot be cancelled.
        from app_account import _cancel_workspace_subscriptions, _purge_workspace
        try:
            details["subscriptions_cancelled"] = _cancel_workspace_subscriptions(account)
        except Exception:
            return jsonify({
                "error": "billing_cancellation_failed",
                "message": "The subscription could not be safely cancelled, so no customer data was deleted.",
            }), 409
        details["records_removed"] = _purge_workspace(target, users)
        _audit(actor, action, target, details)
        return jsonify({"ok": True, "deleted": True}), 200
    else:
        return jsonify({"error": "unsupported_action"}), 400

    users[target] = account
    save_users(users)
    _audit(actor, action, target, details)
    return jsonify({"ok": True, "status": account.get("status")}), 200


@owner_bp.get("/api/owner/support-queue")
def owner_support_queue():
    actor, error = _require_owner()
    if error:
        return error
    users = load_users() or {}
    leads = load_leads() or {}
    rows = [
        _account_row(email, record, leads, users)
        for email, record in _owner_accounts(users).items()
    ]
    queue = []
    now = datetime.datetime.now(datetime.timezone.utc)
    for row in rows:
        reasons = []
        created = _parse_datetime(row.get("created_at"))
        last_login = _parse_datetime(row.get("last_login"))
        if row["status"] == "suspended" or _payment_past_due(row):
            reasons.append("Account needs billing or access attention")
        if created and (now - created).days >= 2 and not last_login:
            reasons.append("Signed up but has not logged in")
        if row["lead_count"] == 0 and created and (now - created).days >= 2:
            reasons.append("No contacts imported")
        if not any(row["integrations"].values()):
            reasons.append("No integrations connected")
        if reasons:
            queue.append({**row, "reasons": reasons, "priority": len(reasons)})
    queue.sort(key=lambda item: item["priority"], reverse=True)
    return jsonify({"queue": queue}), 200


@owner_bp.get("/api/owner/health")
def owner_health():
    actor, error = _require_owner()
    if error:
        return error
    backup_rows = _backup_rows()
    latest_backup = backup_rows[0] if backup_rows else None
    webhook_events = _load_json(os.path.join(DATA_ROOT, "whatsapp_webhook_events.json"), [])
    unmatched = _load_json(os.path.join(DATA_ROOT, "whatsapp_unmatched.json"), [])
    chats = _load_json(os.path.join(DATA_ROOT, "whatsapp_chats.json"), {})
    automation_state = _load_json(os.path.join(DATA_ROOT, "automations_state.json"), {})
    google_tokens = _load_json(os.path.join(DATA_ROOT, "google_tokens.json"), {})
    disk_ok = os.path.isdir(DATA_ROOT) and os.access(DATA_ROOT, os.W_OK)
    database_ok = True
    if USE_SQLITE:
        try:
            connection = sqlite3.connect(SQLITE_PATH, timeout=2)
            connection.execute("SELECT 1").fetchone()
            connection.close()
        except Exception:
            database_ok = False
    scheduler_on = str(os.getenv("RUN_SCHEDULER") or "").strip().lower() in {
        "1", "true", "yes", "on"
    }
    checks = {
        "backend_online": True,
        "database": database_ok,
        "persistent_disk": disk_ok,
        "scheduler": scheduler_on,
        "session_secret": bool(os.getenv("SESSION_SECRET")),
        "data_encryption_key": bool(
            os.getenv("DATA_ENCRYPTION_KEY")
            and os.getenv("DATA_ENCRYPTION_KEY") != os.getenv("SESSION_SECRET")
        ),
        "whatsapp_token": bool(os.getenv("WHATSAPP_TOKEN") or os.getenv("WHATSAPP_ACCESS_TOKEN")),
        "whatsapp_phone_id": bool(os.getenv("WHATSAPP_PHONE_ID") or os.getenv("WHATSAPP_PHONE_NUMBER_ID")),
        "meta_app_secret": bool(os.getenv("APP_SECRET") or os.getenv("META_APP_SECRET")),
        "stripe": bool(os.getenv("STRIPE_SECRET_KEY")),
        "stripe_webhook": bool(os.getenv("STRIPE_WEBHOOK_SECRET")),
        "google_oauth": bool(os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET")),
        "sendgrid": bool(os.getenv("SENDGRID_API_KEY")),
        "backup_available": bool(latest_backup),
    }
    last_outgoing = None
    if isinstance(chats, dict):
        outgoing = []
        for workspace in chats.values():
            for thread in (workspace or {}).values():
                outgoing.extend(row for row in (thread or []) if str(row.get("direction") or row.get("from") or "").lower() in {"outbound", "user"})
        outgoing.sort(key=lambda row: str(row.get("time") or row.get("created_at") or ""), reverse=True)
        last_outgoing = (outgoing[0].get("time") or outgoing[0].get("created_at")) if outgoing else None
    last_event = webhook_events[0] if isinstance(webhook_events, list) and webhook_events else {}
    matched = next((row for row in (webhook_events if isinstance(webhook_events, list) else []) if row.get("kind") == "inbound_matched"), {})
    active_runs = completed_runs = failed_runs = 0
    for flow_runs in (automation_state.values() if isinstance(automation_state, dict) else []):
        for run in ((flow_runs or {}).values() if isinstance(flow_runs, dict) else []):
            completed_runs += bool(run.get("done"))
            active_runs += not bool(run.get("done"))
            failed_runs += bool(run.get("error") or run.get("failure_reason"))
    import email_suppressions
    suppression_check = email_suppressions.diagnostic(DATA_ROOT)
    checks["email_suppressions"] = suppression_check["ok"]
    diagnostics = [
        suppression_check,
        {"key": "backend", "label": "Backend", "ok": True, "detail": f"Online for {int(time.time() - OWNER_MODULE_STARTED_AT)} seconds", "action": "No action required."},
        {"key": "database", "label": "Database", "ok": database_ok, "detail": "Connection verified" if database_ok else "Connection failed", "action": "Check DATABASE_URL and the persistent database service."},
        {"key": "disk", "label": "Persistent disk", "ok": disk_ok, "detail": DATA_ROOT, "action": "Attach a writable Render disk and set DATA_ROOT to its mount path."},
        {"key": "scheduler", "label": "Scheduler", "ok": scheduler_on, "detail": "Enabled" if scheduler_on else "Disabled", "action": "Set RUN_SCHEDULER=1 on exactly one backend instance."},
        {"key": "secrets", "label": "Independent application secrets", "ok": checks["session_secret"] and checks["data_encryption_key"], "detail": "Session signing and data encryption keys configured" if checks["session_secret"] and checks["data_encryption_key"] else "SESSION_SECRET or independent DATA_ENCRYPTION_KEY missing", "action": "Configure separate high-entropy SESSION_SECRET and DATA_ENCRYPTION_KEY values in Render."},
        {"key": "whatsapp", "label": "WhatsApp credentials", "ok": checks["whatsapp_token"] and checks["whatsapp_phone_id"], "detail": "Token and phone ID configured" if checks["whatsapp_token"] and checks["whatsapp_phone_id"] else "Credentials incomplete", "action": "Open Settings > Integrations and validate a permanent Meta System User token, Phone Number ID, and WABA ID."},
        {"key": "webhook", "label": "Last WhatsApp webhook", "ok": bool(last_event), "detail": str(last_event.get("created_at") or "No event received yet"), "action": "Subscribe the Meta app webhook to messages and verify the callback URL."},
        {"key": "stripe", "label": "Stripe webhooks", "ok": checks["stripe"] and checks["stripe_webhook"], "detail": "Secret and webhook signing secret configured", "action": "Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in Render."},
        {"key": "google", "label": "Google Calendar / Contacts", "ok": checks["google_oauth"], "detail": f"OAuth configured · {len(google_tokens) if isinstance(google_tokens, dict) else 0} saved connection(s)", "action": "Add the production callback URLs and Google OAuth credentials."},
        {"key": "sendgrid", "label": "SendGrid email", "ok": checks["sendgrid"], "detail": "API key configured" if checks["sendgrid"] else "API key missing", "action": "Add a verified SendGrid sender and SENDGRID_API_KEY."},
    ]
    return jsonify(
        {
            "ok": all(checks.values()),
            "checks": checks,
            "deployment": os.getenv("RENDER_GIT_COMMIT", ""),
            "service": os.getenv("RENDER_SERVICE_NAME", ""),
            "checked_at": int(time.time()),
            "uptime_seconds": int(time.time() - OWNER_MODULE_STARTED_AT),
            "latest_backup": latest_backup,
            "diagnostics": diagnostics,
            "activity": {
                "last_outgoing_whatsapp": last_outgoing,
                "last_incoming_webhook": last_event.get("created_at"),
                "last_matched_reply": matched.get("created_at"),
                "unmatched_reply_count": len(unmatched) if isinstance(unmatched, list) else 0,
                "automation_active_runs": active_runs,
                "automation_completed_runs": completed_runs,
                "automation_failed_runs": failed_runs,
            },
        }
    ), 200


@owner_bp.route("/api/owner/backups", methods=["GET", "POST"])
def owner_backups():
    actor, error = _require_owner()
    if error:
        return error
    if request.method == "POST":
        try:
            path, manifest = _backup_files()
        except Exception as exc:
            _audit(actor, "backup_failed", details={"error": type(exc).__name__})
            return jsonify({"error": "backup_failed"}), 500
        _audit(actor, "backup_created", details={
            "name": os.path.basename(path),
            "file_count": len(manifest["files"]),
        })
    return jsonify({"backups": _backup_rows()}), 200


@owner_bp.get("/api/owner/backups/<path:name>")
def owner_backup_download(name):
    actor, error = _require_owner()
    if error:
        return error
    safe_name = os.path.basename(name)
    if safe_name != name or not safe_name.startswith("retainai-backup-") or not safe_name.endswith(".zip"):
        return jsonify({"error": "invalid_backup_name"}), 400
    path = os.path.join(BACKUP_ROOT, safe_name)
    if not os.path.isfile(path):
        return jsonify({"error": "backup_not_found"}), 404
    _audit(actor, "backup_downloaded", details={"name": safe_name})
    return send_file(path, as_attachment=True, download_name=safe_name)


@owner_bp.post("/api/owner/backups/<path:name>/verify")
def owner_backup_verify(name):
    """Re-check a stored backup: checksum, manifest digests, SQLite and JSON."""
    from backup_tools import BackupError, verify_archive

    actor, error = _require_owner()
    if error:
        return error
    safe_name = os.path.basename(name)
    if safe_name != name or not safe_name.startswith("retainai-backup-") or not safe_name.endswith(".zip"):
        return jsonify({"error": "invalid_backup_name"}), 400
    path = os.path.join(BACKUP_ROOT, safe_name)
    if not os.path.isfile(path):
        return jsonify({"error": "backup_not_found"}), 404
    expected = ""
    try:
        with open(f"{path}.sha256", "r", encoding="ascii") as checksum_file:
            expected = checksum_file.read().strip()
    except OSError:
        pass
    try:
        report = verify_archive(path, expected)
    except BackupError as exc:
        _audit(actor, "backup_verify_failed", details={"name": safe_name, "reason": str(exc)[:200]})
        return jsonify({"ok": False, "error": str(exc)}), 422
    _audit(actor, "backup_verified", details={"name": safe_name, "files": len(report["files"])})
    return jsonify({
        "ok": True,
        "name": safe_name,
        "archive_sha256": report["archive_sha256"],
        "checksum_file_matched": bool(expected),
        "files": len(report["files"]),
        "sqlite_integrity": (report["sqlite"] or {}).get("integrity", "not included"),
        "created_at": report.get("created_at", ""),
    }), 200


@owner_bp.get("/api/owner/audit")
def owner_audit():
    actor, error = _require_owner()
    if error:
        return error
    rows = _load_json(AUDIT_FILE, [])
    return jsonify({"audit": rows[:250] if isinstance(rows, list) else []}), 200


@owner_bp.route("/api/owner/features", methods=["GET", "POST"])
def owner_features():
    actor, error = _require_owner()
    if error:
        return error
    flags = _load_json(FEATURE_FLAGS_FILE, {})
    if not isinstance(flags, dict):
        flags = {}
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        key = str(data.get("key") or "").strip()
        if not key or len(key) > 80:
            return jsonify({"error": "invalid_feature_key"}), 400
        flags[key] = bool(data.get("enabled"))
        _save_json(FEATURE_FLAGS_FILE, flags)
        _audit(actor, "feature_flag_changed", key, {"enabled": flags[key]})
    return jsonify({"features": flags}), 200

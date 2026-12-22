import datetime
import json
import os
import time
from uuid import uuid4

import stripe
from flask import Blueprint, Response, jsonify, request, session

from app_team import _all_members
from billing_checkout_policy import belongs_to_another_account
from contact_email import load_leads
from export_privacy import clean_export
from storage import DATA_ROOT, delete_users, leads_lock, purge_marketing_permissions, load_users, save_user_leads, save_users
from account_history import record_account_deletion


account_bp = Blueprint("account_bp", __name__)
_last_deletion_sweep = 0
_WORKSPACE_JSON_FILES = (
    "notifications.json",
    "email_replies.json",
    "lead_reminder_state.json",
    "email_preferences.json",
    "appointments.json",
    "whatsapp_chats.json",
    "whatsapp_status.json",
    "whatsapp_webhook_events.json",
    "whatsapp_unmatched.json",
    "automations.json",
    "automations_state.json",
    "automatic_email_dispatch.json",
    "automation_users.json",
    "subscriptions.json",
    "invites.json",
    "appointments_pending.json",
    "google_tokens.json",
    "google_sync.json",
    "import_history.json",
    "invoice_usage.json",
    # Value Receipt evidence, the follow-up send log and Square connections are
    # keyed by workspace and are purged with it.
    "revenue_evidence.json",
    "followup_log.json",
    "square_connections.json",
    "calendly_connections.json",
    "website_intake.json",
    "billing_checkout_attempts.json",
)


def _norm(value):
    return str(value or "").strip().lower()


def _workspace():
    email = _norm(session.get("user_email"))
    if not email:
        return None, None, (jsonify({"error": "authentication_required"}), 401)
    users = load_users() or {}
    record = users.get(email)
    if not isinstance(record, dict):
        return None, None, (jsonify({"error": "account_not_found"}), 404)
    workspace = _norm(record.get("org_id")) or email
    owner = users.get(workspace)
    if not isinstance(owner, dict):
        owner = record
    return workspace, (users, owner), None


def _atomic_json(path, value):
    temp_path = f"{path}.{uuid4().hex}.tmp"
    with open(temp_path, "w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=2, ensure_ascii=False)
    os.replace(temp_path, path)


def _purge_workspace_json(workspace):
    workspace = _norm(workspace)
    for filename in _WORKSPACE_JSON_FILES:
        path = os.path.join(DATA_ROOT, filename)
        if not os.path.isfile(path):
            continue
        # Hold the same per-file lock the writers use, so a write that started
        # before the purge can't put the workspace's entries back afterwards.
        with _file_lock(path):
            appointment_ids = _scrub_file(path, filename, workspace)
            if not appointment_ids:
                continue
            # Keep the appointments lock through calendar file cleanup.
            _remove_calendar_files(appointment_ids)


def _remove_calendar_files(appointment_ids):
    ics_root = os.path.realpath(os.path.join(DATA_ROOT, "ics_files"))
    for appointment_id in appointment_ids:
        safe_id = "".join(
            char for char in appointment_id if char.isalnum() or char in {"-", "_", "."}
        )
        if not safe_id:
            continue
        target = os.path.realpath(os.path.join(ics_root, f"{safe_id}.ics"))
        if os.path.dirname(target) == ics_root and os.path.isfile(target):
            os.remove(target)


def _file_lock(path):
    from value_receipt import _locked

    if os.path.basename(path) == "import_history.json":
        return leads_lock()
    if os.path.basename(path) == "whatsapp_chats.json":
        return _locked(path + ".append")  # the lock app.append_chat_message takes
    return _locked(path)


def _scrub_file(path, filename, workspace):
    """Only the store's ownership boundary identifies a workspace."""
    with open(path, "r", encoding="utf-8") as handle:
        value = json.load(handle)

    removed_ids, retained_ids = set(), set()
    changed = False
    if filename in {"whatsapp_webhook_events.json", "whatsapp_unmatched.json"}:
        if isinstance(value, list):
            kept = [row for row in value if not isinstance(row, dict) or _norm(row.get("user_email")) != workspace]
            changed = len(kept) != len(value)
            value = kept
    elif isinstance(value, dict):
        owner_field = {"invites.json": "org_id", "whatsapp_status.json": "user_email"}.get(filename)
        wrapper = {
            "automations.json": "users", "automation_users.json": "users",
            "subscriptions.json": "subscriptions", "appointments_pending.json": "pending",
            "automations_state.json": "workspaces", "automatic_email_dispatch.json": "workspaces",
        }.get(filename)
        if "schema_version" in value and "workspaces" in value:
            wrapper = "workspaces"
        buckets = [value.get(wrapper)] if wrapper else [value]
        if filename == "appointments.json":
            buckets.append(value.get("appointments"))
        elif filename == "notifications.json":
            # Restored to the top level when the next booking notice is written.
            buckets.append(value.get("notifications"))
        for bucket in buckets:
            if not isinstance(bucket, dict):
                continue
            for key, row in list(bucket.items()):
                if owner_field:
                    owned = isinstance(row, dict) and _norm(row.get(owner_field)) == workspace
                else:
                    owned = _norm(key) == workspace
                if filename == "appointments.json" and isinstance(row, list):
                    ids = removed_ids if owned else retained_ids
                    ids.update(str(item["id"]) for item in row if isinstance(item, dict) and item.get("id"))
                if owned:
                    del bucket[key]
                    changed = True
    if changed:
        _atomic_json(path, value)
    return removed_ids - retained_ids


def _purge_workspace(workspace, users):
    # Retain only a one-way HMAC fingerprint so deleted customers can return,
    # but cannot repeatedly claim a new introductory trial.
    record_account_deletion(workspace)
    removed = [
        key
        for key, record in users.items()
        if _norm(key) == workspace
        or (isinstance(record, dict) and _norm(record.get("org_id")) == workspace)
    ]
    # Remove dependent contacts before deleting the owner row. The SQLite
    # storage helper ensures an owner exists while replacing contacts.
    with leads_lock():
        save_user_leads(workspace, [])
        delete_users(removed)
        purge_marketing_permissions(workspace)
    # Tell Square and Calendly to forget RetainAI's authorization before the tokens go.
    try:
        from app_square import revoke_workspace as revoke_square

        revoke_square(workspace)
    except Exception:
        pass
    try:
        from app_calendly import revoke_workspace as revoke_calendly

        revoke_calendly(workspace)
    except Exception:
        pass
    _purge_workspace_json(workspace)
    return len(removed)


def _cancel_workspace_subscriptions(owner):
    subscription_id = str(owner.get("stripe_subscription_id") or "").strip()
    customer_id = str(owner.get("stripe_customer_id") or "").strip()
    checkout_session_id = str(owner.get("stripe_checkout_session_id") or "").strip()
    account_email = _norm(owner.get("email"))
    secret = str(os.getenv("STRIPE_SECRET_KEY") or "").strip()
    if not secret and (subscription_id or customer_id or checkout_session_id):
        raise RuntimeError("billing_cancellation_unavailable")
    if not secret:
        return 0
    stripe.api_key = secret
    subscriptions = set()
    customer_ids = {customer_id} if customer_id else set()
    cancellable_statuses = {
        "active", "trialing", "past_due", "unpaid", "incomplete", "paused"
    }
    if checkout_session_id:
        checkout = stripe.checkout.Session.retrieve(checkout_session_id)
        checkout_customer = str(checkout.get("customer") or "")
        checkout_subscription = checkout.get("subscription")
        if checkout_customer:
            customer_ids.add(checkout_customer)
        if checkout_subscription:
            subscriptions.add(
                str(
                    checkout_subscription.get("id")
                    if isinstance(checkout_subscription, dict)
                    else checkout_subscription
                )
            )
    # These came from RetainAI's own record. A customer found only by email may be
    # another business that typed this address as its billing contact.
    own_customer_ids = set(customer_ids)
    all_users = {}
    if account_email:
        customers = stripe.Customer.list(email=account_email, limit=100)
        customer_ids.update(
            str(item.get("id") or "") for item in customers.auto_paging_iter()
        )
        all_users = load_users() or {}

    def ours_and_renewable(customer, item):
        return str(item.get("status") or "").lower() in cancellable_statuses and (
            customer in own_customer_ids
            or not belongs_to_another_account(account_email, customer, item, all_users)
        )

    for current_customer in filter(None, customer_ids):
        page = stripe.Subscription.list(customer=current_customer, status="all", limit=100)
        subscriptions.update(
            str(item.get("id") or "")
            for item in page.auto_paging_iter()
            if ours_and_renewable(current_customer, item)
        )
    if subscription_id and subscription_id not in subscriptions:
        try:
            stored = stripe.Subscription.retrieve(subscription_id)
            if str(stored.get("status") or "").lower() in cancellable_statuses:
                subscriptions.add(subscription_id)
        except stripe.error.InvalidRequestError:
            # A deleted/unknown stored subscription cannot renew.
            pass
    cancelled = 0
    for current_id in sorted(filter(None, subscriptions)):
        cancel_method = getattr(stripe.Subscription, "cancel", None)
        if callable(cancel_method):
            cancel_method(current_id)
        else:
            stripe.Subscription.delete(current_id)
        cancelled += 1
    # Fail closed: deletion must never continue while Stripe still reports a
    # renewable subscription for any customer associated with this account.
    for current_customer in filter(None, customer_ids):
        remaining = stripe.Subscription.list(
            customer=current_customer, status="all", limit=100
        )
        if any(
            ours_and_renewable(current_customer, item)
            for item in remaining.auto_paging_iter()
        ):
            raise RuntimeError("billing_cancellation_incomplete")
    return cancelled


def _purge_due_deletions():
    global _last_deletion_sweep
    now_epoch = time.time()
    if now_epoch - _last_deletion_sweep < 3600:
        return
    _last_deletion_sweep = now_epoch
    users = load_users() or {}
    if not isinstance(users, dict):
        return
    platform_owners = {"owner@retainai.ca"}
    now = datetime.datetime.now(datetime.timezone.utc)
    due = []
    for email, record in users.items():
        if _norm(email) in platform_owners or not isinstance(record, dict):
            continue
        raw_due = record.get("deletion_scheduled_for")
        try:
            scheduled = datetime.datetime.fromisoformat(str(raw_due).replace("Z", "+00:00"))
        except Exception:
            continue
        if scheduled <= now:
            due.append(_norm(email))
    for workspace in due:
        owner = users.get(workspace) if isinstance(users.get(workspace), dict) else {}
        try:
            _cancel_workspace_subscriptions(owner)
        except Exception:
            # Never erase the account while its paid subscription might still
            # renew. The next hourly sweep will retry after billing recovers.
            continue
        _purge_workspace(workspace, users)


@account_bp.before_app_request
def sweep_due_account_deletions():
    _purge_due_deletions()


def _read_store(name):
    try:
        with open(os.path.join(DATA_ROOT, name), "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return {}
    return data if isinstance(data, dict) else {}


def _workspace_rows(name, workspace, wrapper=""):
    store = _read_store(name)
    if wrapper:
        store = store.get(wrapper)
    rows = store.get(workspace) if isinstance(store, dict) else None
    return rows if isinstance(rows, list) else []


def _workspace_records(workspace):
    """Payment evidence, follow-up log and Square connection details (no tokens)."""
    revenue = _read_store("revenue_evidence.json").get(workspace) or {}
    square = _read_store("square_connections.json").get(workspace) or {}
    calendly = _read_store("calendly_connections.json").get(workspace) or {}
    checkout = _read_store("billing_checkout_attempts.json").get(workspace) or {}
    return {
        "payments": list((revenue.get("records") or {}).values()),
        "follow_ups": _read_store("followup_log.json").get(workspace) or [],
        "square": {key: value for key, value in square.items() if "token" not in key.lower() and key != "pending"} or None,
        "calendly": {key: value for key, value in calendly.items() if "token" not in key.lower() and key != "sync_cursor"} or None,
        "billing_checkout": {key: checkout.get(key) for key in ("policy", "generation", "created_at")} if checkout else None,
    }


@account_bp.get("/api/account/export")
def account_export():
    workspace, context, error = _workspace()
    if error:
        return error
    users, owner = context
    actor = _norm(session.get("user_email"))
    if actor != workspace:
        return jsonify({"error": "workspace_owner_required"}), 403
    team = _all_members(users, workspace)
    leads = load_leads() or {}
    payload = {
        "exported_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "workspace": workspace,
        "profile": owner,
        "team": team,
        "contacts": leads.get(workspace, []) if isinstance(leads, dict) else [],
        # An old build nested its bookings one level down; both places count.
        "bookings": _workspace_rows("appointments.json", workspace)
        + _workspace_rows("appointments.json", workspace, "appointments"),
        "automations": _workspace_rows("automations.json", workspace, "users"),
        **_workspace_records(workspace),
        "notice": "Credentials, session data, encryption secrets and access tokens are excluded.",
    }
    return Response(
        json.dumps(clean_export(payload), indent=2, ensure_ascii=False),
        mimetype="application/json",
        headers={"Content-Disposition": 'attachment; filename="retainai-workspace-export.json"'},
    )


@account_bp.post("/api/account/deletion")
def account_deletion():
    workspace, context, error = _workspace()
    if error:
        return error
    users, owner = context
    actor = _norm(session.get("user_email"))
    if actor != workspace:
        return jsonify({"error": "workspace_owner_required"}), 403
    data = request.get_json(silent=True) or {}
    action = str(data.get("action") or "").strip().lower()
    if action == "schedule":
        if workspace == "owner@retainai.ca":
            return jsonify({"error": "platform_owner_account_locked"}), 403
        if _norm(data.get("confirmation")) != workspace:
            return jsonify({"error": "email_confirmation_required"}), 400
        now = datetime.datetime.now(datetime.timezone.utc)
        owner["deletion_requested_at"] = now.isoformat().replace("+00:00", "Z")
        owner["deletion_scheduled_for"] = (
            now + datetime.timedelta(days=14)
        ).isoformat().replace("+00:00", "Z")
    elif action == "cancel":
        if not owner.get("deletion_scheduled_for"):
            return jsonify({"error": "deletion_not_pending"}), 400
        owner.pop("status_before_deletion", None)
        owner.pop("deletion_requested_at", None)
        owner.pop("deletion_scheduled_for", None)
    elif action == "delete_now":
        platform_owners = {"owner@retainai.ca"}
        if workspace in platform_owners:
            return jsonify({"error": "platform_owner_account_locked"}), 403
        confirmation = str(data.get("confirmation") or "").strip()
        if confirmation != f"DELETE {workspace}":
            return jsonify({"error": "delete_confirmation_required"}), 400
        try:
            subscriptions_cancelled = _cancel_workspace_subscriptions(owner)
        except Exception:
            return jsonify({
                "error": "billing_cancellation_failed",
                "message": "RetainAI could not safely cancel the active subscription. Open the billing portal or contact support before deleting.",
            }), 409
        records_removed = _purge_workspace(workspace, users)
        session.clear()
        return jsonify({
            "ok": True,
            "deleted": True,
            "records_removed": records_removed,
            "subscriptions_cancelled": subscriptions_cancelled,
        }), 200
    else:
        return jsonify({"error": "unsupported_action"}), 400
    users[workspace] = owner
    save_users(users)
    return jsonify(
        {
            "ok": True,
            "status": owner.get("status"),
            "deletion_scheduled_for": owner.get("deletion_scheduled_for", ""),
        }
    ), 200

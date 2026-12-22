"""Owner-only, read-only Calendly connection and manual sync (primary booking link).

Unavailable unless the server has Calendly OAuth app credentials
(CALENDLY_CLIENT_ID, CALENDLY_CLIENT_SECRET, CALENDLY_REDIRECT_URI). Status
reports only what is stored; there is no simulated connection.
"""

import datetime as dt
import hashlib
import os
import uuid
from urllib.parse import urlencode

from flask import Blueprint, current_app, jsonify, redirect, request, session

import calendly_bookings as cal
import value_receipt as vr
from oauth_state import consume_oauth_state, issue_oauth_state
from secret_store import decrypt_secret, encrypt_secret
from storage import DATA_ROOT
from contact_email import load_user_leads

calendly_bp = Blueprint("calendly", __name__)
CONNECTIONS_FILE = os.path.join(DATA_ROOT, "calendly_connections.json")
STATE_PURPOSE = "calendly_bookings"
_PKCE_SESSION_KEY = "calendly_pkce"


def _config():
    client_id = str(os.getenv("CALENDLY_CLIENT_ID") or "").strip()
    secret = str(os.getenv("CALENDLY_CLIENT_SECRET") or "").strip()
    redirect_uri = str(os.getenv("CALENDLY_REDIRECT_URI") or "").strip()
    return {
        "configured": bool(client_id and secret and redirect_uri.startswith("https://") and os.getenv("DATA_ENCRYPTION_KEY")),
        "client_id": client_id, "secret": secret, "redirect_uri": redirect_uri,
    }


def _client(config):
    return cal.CalendlyClient(client_id=config["client_id"], client_secret=config["secret"], redirect_uri=config["redirect_uri"])


def _keys():
    return str(os.getenv("DATA_ENCRYPTION_KEY") or ""), str(os.getenv("PREVIOUS_DATA_ENCRYPTION_KEY") or "")


def _now():
    return dt.datetime.now(dt.timezone.utc)


def _owner():
    from app_value import _owner_context

    return _owner_context()


def _load(workspace):
    return (vr._read(CONNECTIONS_FILE).get(workspace) or {}) if workspace else {}


def _update(change, guard=None):
    """Read-modify-write under the file lock; ``guard`` re-checks inside the
    lock that the workspace still exists (see app_value.workspace_guard)."""
    with vr._locked(CONNECTIONS_FILE):
        if guard:
            guard()
        data = vr._read(CONNECTIONS_FILE)
        result = change(data)
        vr._write(CONNECTIONS_FILE, data)
        return result


def _store_tokens(connection, tokens, now):
    key, _ = _keys()
    connection["access_token_enc"] = encrypt_secret(tokens["access_token"], key)
    if tokens.get("refresh_token"):
        connection["refresh_token_enc"] = encrypt_secret(tokens["refresh_token"], key)
    try:
        lifetime = int(tokens.get("expires_in") or 7200)
    except (TypeError, ValueError):
        lifetime = 7200
    connection["expires_at"] = vr._iso(now + dt.timedelta(seconds=max(60, min(lifetime, 86400))))
    connection["token_refreshed_at"] = vr._iso(now)
    connection["status"] = "connected"


def _masked(user_uri):
    return f"…{cal.uuid_from_uri(user_uri)[-4:]}" if user_uri else ""


def _public(connection, config):
    if not connection.get("user_uri"):
        return {"configured": config["configured"], "connected": False}
    return {
        "configured": config["configured"],
        "connected": connection.get("status") == "connected",
        "needs_reconnect": connection.get("status") == "needs_reconnect",
        "account": _masked(connection.get("user_uri")),
        "connected_at": connection.get("connected_at") or "",
        "last_sync": connection.get("last_sync") or None,
        "sync_in_progress": bool(connection.get("sync_cursor")),
        "scopes": list(cal.REQUIRED_SCOPES),
    }


def _state_key(state):
    return hashlib.sha256(str(state).encode("utf-8")).hexdigest()[:32]


@calendly_bp.get("/api/calendly/status")
def calendly_status():
    ctx, error = _owner()
    if error:
        return error
    try:
        return jsonify(_public(_load(ctx["workspace"]), _config())), 200
    except vr.EvidenceStoreError:
        return jsonify({"error": "Calendly connection details can't be read right now."}), 503


@calendly_bp.post("/api/calendly/connect")
def calendly_connect():
    ctx, error = _owner()
    if error:
        return error
    config = _config()
    if not config["configured"]:
        return jsonify({"error": "Calendly isn't available yet: RetainAI's Calendly app credentials are not configured."}), 503
    state = issue_oauth_state(STATE_PURPOSE, f"{ctx['workspace']}|{ctx['email']}")
    verifier, challenge = cal.pkce_pair()
    # The verifier stays in the owner's signed session; only the challenge leaves.
    pending = dict(session.get(_PKCE_SESSION_KEY) or {})
    pending[_state_key(state)] = verifier
    session[_PKCE_SESSION_KEY] = dict(list(pending.items())[-4:])
    session.modified = True
    return jsonify({"url": cal.authorize_url(config["client_id"], config["redirect_uri"], state, challenge)}), 200


def _back(**params):
    base = str(os.getenv("FRONTEND_URL") or "https://www.retainai.ca").rstrip("/")
    return redirect(f"{base}/app/import?{urlencode(params)}")


def _callback_failed(reason, *, status=0, category=""):
    diagnostic = cal.oauth_failure_diagnostic(reason, status=status, category=category)
    current_app.logger.warning(
        "[CALENDLY OAUTH] stage=%s reason=%s status=%d category=%s",
        diagnostic["stage"], diagnostic["reason"], diagnostic["status"], diagnostic["category"],
    )
    return _back(calendly_error="failed")


@calendly_bp.get("/api/calendly/oauth/callback")
def calendly_callback():
    state = request.args.get("state")
    pending = dict(session.get(_PKCE_SESSION_KEY) or {})
    verifier = pending.pop(_state_key(state), None) if state else None
    session[_PKCE_SESSION_KEY] = pending
    session.modified = True
    record = consume_oauth_state(STATE_PURPOSE, state)
    if not record:
        return _back(calendly_error="expired")
    workspace, _, actor = str(record.get("subject") or "").partition("|")
    ctx, error = _owner()
    if error or not verifier or ctx["workspace"] != workspace or ctx["email"] != actor or vr._email(session.get("user_email")) != actor:
        return _back(calendly_error="session_mismatch")
    if request.args.get("error"):
        if request.args.get("error") == "access_denied":
            return _back(calendly_error="denied")
        return _callback_failed("provider_error", category=request.args.get("error"))
    config = _config()
    code = str(request.args.get("code") or "")
    if not code:
        return _callback_failed("missing_code")
    if not config["configured"]:
        return _callback_failed("not_configured")
    client = _client(config)
    try:
        tokens = client.exchange_code(code, verifier)
    except cal.CalendlyError as exc:
        return _callback_failed("token_exchange", status=exc.status, category=exc.code)
    # The token response names the connecting user, so users:read isn't needed.
    user_uri = str(tokens.get("owner") or "")
    problem = ""
    failure_reason = ""
    if not tokens.get("access_token"):
        problem = "failed"
        failure_reason = "missing_access_token"
    elif not user_uri.startswith(cal.USER_URI_PREFIX):
        problem = "failed"
        failure_reason = "invalid_owner_uri"
    elif not cal.granted_scopes_ok(tokens):
        problem = "missing_scope"
    now = _now()

    def save(data):
        for other, connection in data.items():
            if other != workspace and isinstance(connection, dict) and connection.get("user_uri") == user_uri:
                return "account_linked_elsewhere"
        current = data.get(workspace) or {}
        if current.get("user_uri") and current["user_uri"] != user_uri:
            return "different_account"
        connection = {**current, "user_uri": user_uri, "organization_uri": str(tokens.get("organization") or "")[:200],
                      "granted_scope": str(tokens.get("scope") or "")[:200],
                      # A new generation on every connect: a sync started under an
                      # earlier connection can never write after a reconnect.
                      "connection_id": uuid.uuid4().hex,
                      "connected_by": actor, "connected_at": current.get("connected_at") or vr._iso(now)}
        connection.pop("sync_cursor", None)
        _store_tokens(connection, tokens, now)
        data[workspace] = connection
        return ""

    if not problem:
        try:
            problem = _update(save, ctx["guard"])
        except vr.EvidenceStoreError:
            problem = "failed"
            failure_reason = "store_unavailable"
        except vr.WorkspaceGone:
            problem = "failed"
            failure_reason = "workspace_gone"
    if problem:
        for token in (tokens.get("refresh_token"), tokens.get("access_token")):
            if token:
                try:  # don't keep an authorization RetainAI won't use
                    client.revoke(token)
                except cal.CalendlyError:
                    pass
        if problem == "failed":
            return _callback_failed(failure_reason)
        return _back(calendly_error=problem)
    return _back(calendly="connected")


class ConnectionChanged(RuntimeError):
    """Calendly was disconnected or reconnected while a sync was running."""


class SyncSuperseded(RuntimeError):
    """Another sync of the same connection committed after this one started."""


def _access_token(workspace, config, *, guard=None, force_refresh=False, connection_id=None):
    """A valid access token. Renewal happens under the file lock so two syncs
    never spend the same single-use refresh token."""
    key, previous = _keys()

    def renew(data):
        connection = data.get(workspace) or {}
        if not connection.get("user_uri"):
            raise LookupError("not_connected")
        if connection_id is not None and connection.get("connection_id") != connection_id:
            raise ConnectionChanged()
        if connection.get("status") != "connected":
            raise cal.CalendlyAuthError("needs_reconnect")
        expires = vr._utc(connection.get("expires_at"))
        if not force_refresh and expires and expires - _now() > cal.REFRESH_MARGIN:
            return decrypt_secret(connection.get("access_token_enc"), key, previous), False
        try:
            tokens = _client(config).refresh(decrypt_secret(connection.get("refresh_token_enc"), key, previous))
        except cal.CalendlyAuthError:
            connection["status"] = "needs_reconnect"
            return None, True
        if not tokens.get("access_token"):
            connection["status"] = "needs_reconnect"
            return None, True
        _store_tokens(connection, tokens, _now())
        return tokens["access_token"], False

    token, refused = _update(renew, guard)
    if refused:
        raise cal.CalendlyAuthError("needs_reconnect")
    return token


@calendly_bp.post("/api/calendly/sync")
def calendly_sync():
    """One bounded step of a pass over the owner's Calendly window.

    Makes at most SYNC_REQUEST_BUDGET requests and starts none after about
    SYNC_TIME_BUDGET_SECONDS (the request already in flight can still take up
    to its TIMEOUT_SECONDS), never sleeps for a rate limit, and saves a
    server-side cursor so the next Sync continues. Everything read in this
    step is written in one commit that first re-checks, under the connection
    and appointment locks, that the same Calendly connection is still in place
    and that no other sync committed since this one started (sync_revision).
    """
    import app as core

    ctx, error = _owner()
    if error:
        return error
    config = _config()
    if not config["configured"]:
        return jsonify({"error": "Calendly isn't available: credentials are not configured."}), 503
    workspace, now = ctx["workspace"], _now()
    client = _client(config)
    changed = (jsonify({"error": "Calendly was disconnected or reconnected during this sync. Nothing from it was saved."}), 409)
    try:
        connection = _load(workspace)
    except vr.EvidenceStoreError:
        return jsonify({"error": "Calendly connection details can't be read right now."}), 503
    user_uri, connection_id = connection.get("user_uri"), connection.get("connection_id") or ""
    # Compare-and-swap token: read before any Calendly request, checked and
    # incremented at commit, so steps that finish out of order can't regress
    # appointments or the cursor.
    revision = int(connection.get("sync_revision") or 0)
    if not user_uri:
        return jsonify({"error": "Calendly isn't connected."}), 400
    cursor, continuing = cal.cursor_for(connection.get("sync_cursor"), connection_id, user_uri, now)
    budget = cal.Budget()
    held = {"token": None, "renewed": False}

    def call(request_with):
        if held["token"] is None:
            held["token"] = _access_token(workspace, config, guard=ctx["guard"], connection_id=connection_id)
        try:
            return request_with(held["token"])
        except cal.CalendlyAuthError:
            if held["renewed"]:
                raise
            held["renewed"] = True  # one forced renewal per sync
            held["token"] = _access_token(workspace, config, guard=ctx["guard"], connection_id=connection_id, force_refresh=True)
            return request_with(held["token"])

    try:
        step = cal.fetch_step(client, call, cursor, budget)
    except ConnectionChanged:
        return changed
    except LookupError:
        return jsonify({"error": "Calendly isn't connected."}), 400
    except cal.CalendlyAuthError:
        return jsonify({"error": "Calendly no longer accepts RetainAI's access. Reconnect Calendly to continue."}), 409
    except cal.CalendlyError as exc:
        return jsonify({"error": f"Calendly could not be read: {exc} Nothing from this sync was saved."}), 502
    except vr.EvidenceStoreError:
        return jsonify({"error": "Calendly connection details can't be read right now."}), 503

    contacts = load_user_leads(workspace)
    index = cal.email_index(contacts)
    by_id = {str(c.get("id")): c for c in contacts if isinstance(c, dict)}
    timezone_name = ctx["timezone"]
    finished = step["state"] in ("complete", "truncated")
    results = {"events": step["events"], "invitees": len(step["pairs"]), "imported": 0, "updated": 0, "unchanged": 0,
               "unmatched": 0, "skipped": 0, "cancelled": 0, "rescheduled": 0,
               "pass_complete": finished, "continued": continuing,
               "truncated": step["state"] == "truncated", "notes": step["notes"],
               "stopped": step["state"] if not finished else None, "retry_after": step["retry_after"],
               "pass_events": step["cursor"]["events_seen"]}
    mapped = []
    for event, invitee in step["pairs"]:
        status, rescheduled = cal.map_status(event, invitee, now)
        if not status:
            results["skipped"] += 1
            continue
        key = f"calendly:{cal.uuid_from_uri(event['uri'])}:{cal.uuid_from_uri(invitee['uri'])}"
        mapped.append((key, event, invitee, status, rescheduled))
    results["at"] = vr._iso(now)
    appointments_path = os.path.join(DATA_ROOT, "appointments.json")
    fields = ("status", "appointment_time", "duration", "calendly_status", "calendly_invitee_status",
              "calendly_rescheduled", "calendly_new_invitee", "lead_id", "lead_email", "title", "timezone")

    def commit(data):
        current = data.get(workspace) or {}
        if current.get("connection_id", "") != connection_id or current.get("user_uri") != user_uri:
            raise ConnectionChanged()
        if int(current.get("sync_revision") or 0) != revision:
            raise SyncSuperseded()
        with vr._locked(appointments_path):
            ctx["guard"]()  # deleted while Calendly was being read: write nothing
            all_appointments = core.load_appointments() or {}
            rows = list(all_appointments.get(workspace) or [])
            positions = {str(row.get("id")): i for i, row in enumerate(rows)
                         if isinstance(row, dict) and str(row.get("id") or "").startswith("calendly:")}
            # Calendly can replace an invitee when moving a visit. Resolve
            # provider links before processing either side, in any page order.
            replacements = {row["calendly_new_invitee"]: row for row in rows
                            if isinstance(row, dict) and row.get("calendly_new_invitee")}
            for key, _, invitee, _, rescheduled in mapped:
                if rescheduled and key in positions and invitee.get("new_invitee"):
                    replacements[cal.uuid_from_uri(invitee["new_invitee"])] = rows[positions[key]]
            for key, event, invitee, status, rescheduled in mapped:
                position = positions.get(key)
                if position is not None:
                    row = rows[position]
                    lead = by_id.get(str(row.get("lead_id"))) or {
                        "id": row.get("lead_id"), "email": row.get("lead_email"), "name": row.get("lead_full_name")
                    }
                else:
                    previous = replacements.get(cal.uuid_from_uri(invitee["uri"]))
                    if previous:
                        lead = by_id.get(str(previous.get("lead_id")))
                    else:
                        matches = index.get(str(invitee.get("email") or "").strip().lower()) or []
                        lead = matches[0] if len(matches) == 1 else None
                    if not lead:
                        results["unmatched"] += 1
                        continue
                results["cancelled"] += status == "cancelled"
                results["rescheduled"] += rescheduled
                appointment = cal.to_appointment(event, invitee, lead, workspace=workspace, timezone_name=timezone_name,
                                                 status=status, rescheduled=rescheduled)
                if position is None:
                    rows.append(appointment)
                    positions[appointment["id"]] = len(rows) - 1
                    results["imported"] += 1
                else:
                    existing = rows[position]
                    merged = _merge_owner_edits(existing, appointment)
                    if all(existing.get(field) == merged.get(field) for field in fields):
                        results["unchanged"] += 1
                        # Nothing the owner sees changed, but Calendly's status may
                        # have (the baseline owner edits are measured against), or
                        # an older row may be getting its first baseline: save it.
                        if existing.get("calendly_synced_status") != merged.get("calendly_synced_status"):
                            rows[position] = merged
                    else:
                        rows[position] = merged
                        results["updated"] += 1
            if mapped:
                all_appointments[workspace] = rows
                core.save_appointments(all_appointments)
        if finished:
            current.pop("sync_cursor", None)  # the next Sync starts a fresh pass
        else:
            current["sync_cursor"] = step["cursor"]
        current["last_sync"] = results
        current["sync_revision"] = revision + 1
        data[workspace] = current

    try:
        _update(commit, ctx["guard"])
    except ConnectionChanged:
        return changed
    except SyncSuperseded:
        return jsonify({"error": "Another Calendly sync finished first, so nothing from this one was saved. "
                                 "Press Sync now to continue from where that one stopped.", "superseded": True}), 409
    except vr.EvidenceStoreError:
        return jsonify({"error": "Calendly connection details can't be read right now."}), 503
    return jsonify({"ok": True, **results}), 200


def _merge_owner_edits(existing, synced):
    """Refresh an imported booking from Calendly without undoing the owner's work.

    Calendly never supplies notes, so the owner's notes are kept. A status the
    owner set in RetainAI (one that differs from calendly_synced_status, the
    status the sync last wrote, e.g. a no-show or a manual completion) is kept
    too, unless Calendly now reports the booking cancelled. Time, duration and
    title still follow Calendly, which is the booking's source of truth. The
    merged row always carries Calendly's current status as the new baseline.
    """
    merged = {**existing, **synced}
    merged["notes"] = existing.get("notes") or ""
    owner_status = existing.get("status")
    baseline = existing.get("calendly_synced_status")
    if baseline is None:
        # Imported before baselines were recorded: we can't tell an owner edit
        # from an older sync's status, so a stored status that differs from
        # Calendly's is treated as the owner's and kept (cancellation still
        # wins). The merged row records the baseline from now on.
        baseline = synced.get("status")
    if owner_status and owner_status != baseline and synced.get("status") != "cancelled":
        terminal = owner_status in ("completed", "cancelled", "no-show")
        merged.update(status=owner_status, done=terminal, is_done=terminal, completed=owner_status == "completed")
    return merged


def revoke_workspace(workspace):
    """Delete the stored tokens, then revoke them at Calendly (best effort).

    The tokens are taken out of the store under the connection lock before any
    revoke call. A token refresh running at the same time holds that lock, so it
    either finishes first (and its new tokens are the ones revoked here) or
    finds no connection and issues none; no rotated refresh token is left live.

    Returns True only when Calendly confirmed revoking the refresh token, the
    long-lived credential. Revoking just the access token is not reported as
    revoked, so the caller tells the owner to remove RetainAI in Calendly too.
    """
    config = _config()
    taken = _update(lambda data: data.pop(workspace, None))
    if not isinstance(taken, dict) or not taken.get("user_uri") or not config["configured"]:
        return False
    key, previous = _keys()
    client = _client(config)
    confirmed = {}
    for field in ("refresh_token_enc", "access_token_enc"):
        token = decrypt_secret(taken.get(field), key, previous)
        if not token:
            continue
        try:
            client.revoke(token)
            confirmed[field] = True
        except cal.CalendlyError:
            confirmed[field] = False
    if "refresh_token_enc" in confirmed:
        return confirmed["refresh_token_enc"]
    return confirmed.get("access_token_enc", False)


@calendly_bp.post("/api/calendly/disconnect")
def calendly_disconnect():
    ctx, error = _owner()
    if error:
        return error
    try:
        if not _load(ctx["workspace"]).get("user_uri"):
            return jsonify({"ok": True, "revoked": False, "was_connected": False}), 200
        revoked = revoke_workspace(ctx["workspace"])
    except vr.EvidenceStoreError:
        return jsonify({"error": "Calendly connection details can't be read right now."}), 503
    return jsonify({"ok": True, "revoked": revoked, "was_connected": True,
                    "message": "" if revoked else "RetainAI deleted its Calendly access, but Calendly couldn't confirm the revoke. You can also remove RetainAI in Calendly's integrations settings."}), 200

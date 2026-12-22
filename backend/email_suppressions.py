"""SendGrid account-wide delivery exclusions, independent of marketing permission."""
import datetime
import os
import time

import requests

import dispatch_safety
from marketing_consent import address


PAGE_SIZE = 500
REASONS = {
    "spam_reports": "The recipient reported email as spam.",
    "invalid_emails": "The address is invalid.",
    "bounces": "The email was returned.",
    "blocks": "The mail provider temporarily blocked delivery. Sending pauses for 24 hours.",
}


def _path(root):
    return os.path.join(root, "email_suppressions.json")


def _stamp(timestamp):
    return datetime.datetime.fromtimestamp(timestamp, datetime.timezone.utc).isoformat()


def _warning(records, now):
    for kind, reason in REASONS.items():
        if kind in records and (kind != "blocks" or now < records[kind] + 86400):
            return {"kind": kind, "reason": reason, "date": _stamp(records[kind])}
    return None


def lookup(root, recipient, now=None):
    rows = dispatch_safety.read_state(_path(root)).get("addresses", {})
    return _warning(rows.get(address(recipient), {}), time.time() if now is None else now)


def before_claim(receipt_path, recipient):
    # Suppressions and the automatic delivery journal share the same data root.
    root = os.path.dirname(receipt_path)
    try:
        os.stat(_path(root))
    except FileNotFoundError:
        return None
    return lookup(root, recipient)


def with_warnings(root, leads):
    """Decorate copies only, so a correction or expired block clears the warning."""
    rows = dispatch_safety.read_state(_path(root)).get("addresses", {})
    result = []
    for lead in leads:
        item = dict(lead)
        item.pop("email_delivery", None)
        warning = _warning(rows.get(address(item.get("email")), {}), time.time())
        if warning:
            item["email_delivery"] = warning
        result.append(item)
    return result


def _fetch(kind, key, end):
    found = {}
    offset = 0
    while True:
        response = requests.get(
            f"https://api.sendgrid.com/v3/suppression/{kind}",
            headers={"Authorization": f"Bearer {key}"},
            params={"start_time": 0, "end_time": end, "limit": PAGE_SIZE, "offset": offset},
            timeout=20, allow_redirects=False,
        )
        if response.status_code in (401, 403):
            raise PermissionError(response.status_code)
        if response.status_code != 200:
            raise ValueError("List unavailable")
        rows = response.json()
        if not isinstance(rows, list):
            raise ValueError("Invalid suppression list")
        for row in rows:
            if not isinstance(row, dict) or not address(row.get("email")):
                raise ValueError("Invalid suppression")
            recipient = address(row["email"])
            created = int(row["created"])
            if created <= 0 or created > end:
                raise ValueError("Invalid suppression date")
            found[recipient] = max(found.get(recipient, 0), created)
        if len(rows) < PAGE_SIZE:
            return found
        offset += len(rows)


def poll(root, key, withdraw, now=None):
    """Copy SendGrid's complete lists. A denied scope invalidates this whole poll.

    Reading each list in full also restores an address that was cleared there.
    """
    if not key:
        return
    path = _path(root)
    end = int(time.time() if now is None else now)
    with dispatch_safety.exclusive(path) as acquired:
        if not acquired:
            return
        state = dispatch_safety.read_state(path)
        checkpoints = state.get("checkpoints", {})
        fetched = {}
        failed = []
        for kind in ("bounces", "blocks", "invalid_emails", "spam_reports"):
            try:
                fetched[kind] = _fetch(kind, key, end)
            except PermissionError as exc:
                state["health"] = {"denied": exc.args[0], "at": end}
                dispatch_safety.write_state(path, state)
                return
            except (requests.RequestException, ValueError, KeyError, TypeError, OverflowError):
                failed.append(kind)

        addresses = state.setdefault("addresses", {})
        pending = state.setdefault("pending_complaints", {})
        for kind, rows in fetched.items():
            for recipient in [known for known, records in addresses.items() if kind in records and known not in rows]:
                del addresses[recipient][kind]
                if not addresses[recipient]:
                    del addresses[recipient]
            for recipient, created in rows.items():
                records = addresses.setdefault(recipient, {})
                if created > records.get(kind, 0):
                    records[kind] = created
                    if kind == "spam_reports":
                        pending[recipient] = created
            checkpoints[kind] = end
        state["checkpoints"] = checkpoints
        state["health"] = {"failed": failed, "at": end}
        # Publish exclusions first. If permission mirroring fails, retry next
        # poll without losing the complaint or reopening delivery.
        dispatch_safety.write_state(path, state)
        if pending:
            withdraw(pending)
            state["pending_complaints"] = {}
            dispatch_safety.write_state(path, state)


def diagnostic(root):
    item = {"key": "email_suppressions", "label": "SendGrid delivery checks", "ok": False,
            "action": "Check that SendGrid allows RetainAI to read all four suppression lists."}
    try:
        state = dispatch_safety.read_state(_path(root))
    except (ValueError, OSError):
        return dict(item, detail="Saved delivery checks could not be read.")
    health = state.get("health", {})
    checkpoints = state.get("checkpoints", {})
    last = min(checkpoints.get(k, 0) for k in REASONS)
    detail = "Last complete check " + _stamp(last) if last else "Waiting for the first complete check."
    if health.get("denied"):
        detail = f"SendGrid denied access ({health['denied']}). " + detail
    elif state.get("pending_complaints"):
        detail = "Email permissions need another update. " + detail
    elif health.get("failed") or (last and time.time() - last > 2700):
        detail = "Delivery checks are overdue or incomplete. " + detail
    else:
        item["ok"] = bool(last)
    return dict(item, detail=detail)

"""WhatsApp routing. A client phone alone never establishes a workspace."""
import datetime
import time
import hashlib
import os

import dispatch_safety


def epoch(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            stamp = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
            if not stamp.tzinfo:
                stamp = stamp.replace(tzinfo=datetime.timezone.utc)
            return int(stamp.timestamp())
        except (ValueError, OverflowError, OSError):
            return 0


def receiver(phone_id, users, platform_id, sender, timestamp, statuses, normalize):
    if not phone_id:
        return ""
    if phone_id != platform_id:
        owners = [email for email, user in users.items()
                  if str(user.get("wa_phone_id") or "").strip() == phone_id]
        return owners[0] if len(owners) == 1 else ""

    # Only an outbound handoff on this connection in the preceding day counts.
    # Delivery updates must not extend that window, or break a tie.
    at = epoch(timestamp) if timestamp else int(time.time())
    if not sender or not at:
        return ""
    owners = set()
    for row in statuses().values():
        sent = epoch(row.get("time"))
        if (row.get("phone_number_id") == phone_id and row.get("status") != "failed"
                and sent and normalize(row.get("to")) == normalize(sender)
                and 0 <= at - sent <= 86400):
            owners.add(row.get("user_email"))
    if len(owners) == 1:
        owner = owners.pop()
        if (owner in users and not users[owner].get("wa_phone_id")
                and not users[owner].get("wa_disconnected")):
            return owner
    return ""


class Blocked(RuntimeError):
    pass


def flagged(contact, number):
    # Old flags have no phone marker and must still protect all numbers.
    return bool(contact.get("wa_opt_out") and
                (not contact.get("wa_opt_out_number") or contact["wa_opt_out_number"] == number))


def permission_path(root, workspace, number):
    key = hashlib.sha256(f"{workspace}\0{number}".encode()).hexdigest()
    return os.path.join(root, "wa_permissions", key)


def command(root, workspace, number, text, mid, timestamp, *, replay=False):
    word = str(text or "").strip().upper()
    stop = word in ("STOP", "UNSUBSCRIBE", "STOP ALL", "CANCEL")
    if not workspace or not number or (not stop and word not in ("START", "UNSTOP", "SUBSCRIBE")):
        return None
    stamp = epoch(timestamp)
    if not stamp and not stop:
        return None
    stamp = stamp or int(time.time())
    path = permission_path(root, workspace, number)
    with dispatch_safety.exclusive(path, blocking=True):
        state = dispatch_safety.read_state(path)
        # A chat from before the permission ledger is not a new opt-in.
        if replay and not state and not stop:
            return None
        seen = state.setdefault("seen", [])
        if mid and mid in seen:
            return state["blocked"]
        if mid:
            seen.append(mid)
        if (stamp, stop) >= (state.get("stamp", 0), state.get("blocked", False)):
            state.update(stamp=stamp, blocked=stop)
        dispatch_safety.write_state(path, state)
        return state["blocked"]

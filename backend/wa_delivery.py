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


def receiver(phone_id, users, platform_id, sender, timestamp, sends):
    """`sends(number)` lists (workspace, sent time) for the shared number."""
    if not phone_id:
        return ""
    saved = [email for email, user in users.items()
             if str(user.get("wa_phone_id") or "").strip() == phone_id]
    if phone_id != platform_id:
        return saved[0] if len(saved) == 1 else ""

    at = epoch(timestamp) if timestamp else int(time.time())
    if not sender or not at:
        return ""
    earlier = [(workspace, sent) for workspace, sent in sends(sender) if sent <= at]
    # Several workspaces can share this number. Whoever wrote in the day before
    # the reply gets it. An older message counts only if nobody else ever wrote.
    owners = ({workspace for workspace, sent in earlier if at - sent <= 86400}
              or {workspace for workspace, _ in earlier} or set(saved))
    if len(owners) == 1:
        owner = owners.pop()
        if (owner in users and users[owner].get("wa_phone_id") in (None, "", platform_id)
                and not users[owner].get("wa_disconnected")):
            return owner
    return ""


def is_stop(text):
    return str(text or "").strip().upper() in ("STOP", "UNSUBSCRIBE", "STOP ALL", "CANCEL")


def refusal(status, error):
    """(reason, reconnect) when Meta refused for a cause that is not this client.

    Nothing was accepted, so the same message is safe to try again.
    """
    try:
        code = int(error.get("code") or 0)
    except (AttributeError, TypeError, ValueError):
        code = 0
    if status == 429 or code in (4, 80007, 130429, 131048, 131056):
        return "WhatsApp is limiting messages right now. This will be tried again.", False
    if status in (401, 403) or code in (10, 190, 368, 131031, 131042) or 200 <= code <= 299:
        return "WhatsApp no longer accepts this connection. Reconnect WhatsApp in Settings.", True
    return None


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
    stop = is_stop(text)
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

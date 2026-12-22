"""Durable, conservative delivery claims for automatic messages.

A claim is saved before calling the provider. A crash or ambiguous provider
failure leaves the attempt held for review; it must not cause an automatic
resend. This provides at-most-one provider attempt, not guaranteed delivery.
Receipts are partitioned by workspace for deletion. Event/run identifiers are
hashed. Receipts contain timestamps, status and provider references, never recipients or bodies.
"""

import datetime
import fcntl
import hashlib
import json
import os
import stat
import uuid
from contextlib import contextmanager


class DailyLimit(RuntimeError):
    """Leave the cursor on this step until the next local day."""


class DeliveryRejected(RuntimeError):
    """The provider returned an explicit rejection."""


class DeliveryHeld(RuntimeError):
    pass


class DeliveryDeferred(RuntimeError):
    """The provider refused for a passing reason. Nothing was sent; try again later."""


def owner_only_opener(path, flags):
    """Create private state and tighten legacy lock files opened by the same worker."""
    fd = os.open(path, flags, 0o600)
    try:
        if os.name == "posix":
            mode = stat.S_IMODE(os.fstat(fd).st_mode)
            if mode & 0o077:
                os.fchmod(fd, mode & 0o700)
    except OSError:
        os.close(fd)
        raise
    return fd


@contextmanager
def exclusive(path, *, blocking=False):
    """Use the same .lock/flock convention as the existing evidence stores."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(f"{path}.lock", "a", opener=owner_only_opener) as handle:
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        except BlockingIOError:
            yield False
            return
        try:
            yield True
        finally:
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def read_state(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict):
        raise ValueError("Automatic delivery state is unreadable; no email was attempted.")
    return data


def write_state(path, data):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    temporary = f"{path}.{uuid.uuid4().hex}.tmp"
    try:
        with open(temporary, "w", encoding="utf-8", opener=owner_only_opener) as handle:
            json.dump(data, handle, ensure_ascii=False)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.remove(temporary)


def _stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _digest(identity):
    return hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()


def _receipt_state(path):
    data = read_state(path)
    if not data:
        return {"schema_version": 1, "workspaces": {}}
    if data.get("schema_version") != 1 or not isinstance(data.get("workspaces"), dict):
        raise ValueError("Automatic delivery receipt ownership is unknown; delivery is held for review.")
    return data


HOLD_MESSAGE = ("Delivery could not be confirmed. No retry was queued to avoid sending twice. "
                "Contact support to check delivery before sending again.")


def carry_daily_sends(path, workspace, runs_by_flow, today, zone):
    """Seed the upgrade day's allowance from the old per-channel timestamps.

    The old cooldown permitted at most one send per channel per run in
    24 hours. Deterministic keys make a failed progress save safe to repeat.
    """
    additions = {}
    for flow_id, runs in runs_by_flow.items():
        for key, run in runs.items():
            if not isinstance(run, dict) or run.get("daily_receipts") or not run.get("last_sent"):
                continue
            for channel, stamp in run["last_sent"].items():
                try:
                    sent_at = datetime.datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
                except ValueError:
                    continue
                if sent_at.tzinfo is None:
                    sent_at = sent_at.replace(tzinfo=datetime.timezone.utc)
                if sent_at.astimezone(zone).date() == today:
                    identity = ["prior", workspace, flow_id, key, channel, stamp]
                    additions[_digest(identity)] = {
                        "status": "sent", "finished_at": stamp,
                        "day_key": _digest([str(run.get("lead_id", key)), today.isoformat()]),
                    }
    if additions:
        with exclusive(path, blocking=True):
            receipts = _receipt_state(path)
            bucket = receipts["workspaces"].setdefault(workspace, {})
            if additions.keys() - bucket.keys():
                bucket.update(additions)
                write_state(path, receipts)


def prior_delivery(path, identity):
    """Read a durable outcome before repeating time-sensitive delivery checks."""
    with exclusive(path, blocking=True):
        bucket = _receipt_state(path)["workspaces"].get(str(identity[1]).strip().lower(), {})
        return bucket.get(_digest(identity))


def held_attempts(path, workspace):
    with exclusive(path, blocking=True):
        bucket = _receipt_state(path)["workspaces"].get(str(workspace).strip().lower(), {})
        if not isinstance(bucket, dict):
            raise ValueError("Automatic delivery state is unreadable.")
        return {item.get("scope"): item for item in bucket.values()
                if item.get("status") not in ("sent", "rejected")}


def held_attempt(attempts, identity_prefix):
    return attempts.get(_digest(identity_prefix))


def held_reason(path, workspace, identity_prefix):
    if held_attempt(held_attempts(path, workspace), identity_prefix):
        return HOLD_MESSAGE
    return None


def forget_rejected(path, workspace, identity_prefix):
    """Let the owner try again after a rejection. Sent and uncertain attempts stay."""
    scope = _digest(identity_prefix)
    with exclusive(path, blocking=True):
        receipts = _receipt_state(path)
        bucket = receipts["workspaces"].get(str(workspace).strip().lower(), {})
        rejected = [key for key, item in bucket.items()
                    if item.get("scope") == scope and item.get("status") == "rejected"]
        for key in rejected:
            del bucket[key]
        if rejected:
            write_state(path, receipts)


def dispatch_once(path, identity, send, *, is_eligible=None, details=None, allowance=None):
    """Return True for a new accepted send whose workspace still exists.

    False means already accepted, or its workspace became inactive / its claim
    was purged while in flight;
    callers must not recreate owner notifications for a purged claim.

    A failed send is held as uncertain, because most mail adapters return only
    a boolean, not proof of non-delivery. A caller that knows the provider
    refused sets `details["rejected"]`; repeating that send raises
    DeliveryRejected, never DeliveryHeld.
    A pending claim survives process death and is never silently retried.
    """
    if len(identity) < 2 or not str(identity[1]).strip():
        raise ValueError("Automatic delivery workspace is required.")
    workspace = str(identity[1]).strip().lower()
    key = _digest(identity)
    claim_id = uuid.uuid4().hex
    with exclusive(path, blocking=True):
        receipts = _receipt_state(path)
        if is_eligible is not None and not is_eligible():
            raise DeliveryHeld("Automatic delivery stopped because the workspace is no longer active. No email was attempted.")
        bucket = receipts["workspaces"].setdefault(workspace, {})
        previous = bucket.get(key)
        if previous:
            if details is not None:
                details.update(previous)
            if previous.get("status") == "sent":
                return False
            if previous.get("status") == "rejected":
                raise DeliveryRejected("WhatsApp rejected this message. Check the number and template.")
            raise DeliveryHeld("Delivery needs review: an earlier attempt may have reached the provider. Automatic resend is held to avoid a duplicate.")
        claim = {"status": "pending", "claimed_at": _stamp(), "claim_id": claim_id, "scope": _digest(identity[:4])}
        if allowance:
            client, today, limit = allowance
            day_key = _digest([str(client), today()])
            if sum(r.get("day_key") == day_key and r.get("status") == "sent" for r in bucket.values()) >= limit:
                raise DailyLimit()
            claim["day_key"] = day_key
        bucket[key] = claim
        write_state(path, receipts)

    try:
        accepted = send() is True
    except Exception:
        accepted = False
    with exclusive(path, blocking=True):
        receipts = _receipt_state(path)
        previous = receipts["workspaces"].get(workspace, {}).get(key)
        # Account deletion may remove this claim while the provider is in
        # flight. Never recreate a purged workspace or overwrite another claim.
        retained_claim = bool(previous and previous.get("claim_id") == claim_id)
        if retained_claim:
            previous["status"] = "sent" if accepted else "unconfirmed"
            if not accepted and details and details.get("rejected"):
                previous["status"] = "rejected"
            previous["finished_at"] = _stamp()
            if accepted and allowance:
                previous["day_key"] = _digest([str(client), today()])
            if details is not None and details.get("provider_id"):
                previous["provider_id"] = details["provider_id"]
            if not accepted and details and details.get("retry"):
                del receipts["workspaces"][workspace][key]
            try:
                write_state(path, receipts)
            except OSError as exc:
                if allowance is None:
                    raise
                # The pending claim is durable even if the result is not.
                raise DeliveryHeld(HOLD_MESSAGE) from exc
        # Account purge removes notifications before this journal. Recheck
        # access so callers cannot recreate notices after that earlier purge.
        still_eligible = is_eligible is None or is_eligible()
    if not accepted and details and details.get("retry"):
        raise DeliveryDeferred(details["retry"])
    if not accepted and details and details.get("rejected"):
        raise DeliveryRejected("WhatsApp rejected this message. Check the number and template.")
    if not accepted:
        raise DeliveryHeld("Delivery could not be confirmed. Check the provider before retrying; automatic resend is held to avoid a duplicate.")
    return retained_claim and still_eligible

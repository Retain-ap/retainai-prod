"""Short-lived, process-shared Connect status. Never cache provider credentials."""
import hashlib
import os
import time

import dispatch_safety
import stripe


def _field(obj, name):
    if isinstance(obj, dict):
        return obj.get(name)
    return getattr(obj, name, None)


def _retrieve(account_id):
    # Sign-in and every page load wait for this answer, and Stripe's own default is 80 seconds.
    client = stripe.StripeClient(stripe.api_key, http_client=stripe.RequestsClient(timeout=5))
    return client.accounts.retrieve(account_id)


def status(root, account_id, *, refresh=False):
    try:
        return _cached_status(root, account_id, refresh)
    except (OSError, ValueError, TypeError, KeyError):
        # Failure of the optional cache must not block access to the workspace.
        return "unknown"


def _cached_status(root, account_id, refresh):
    if not account_id:
        return "disconnected"
    path = os.path.join(root, "stripe_status", hashlib.sha256(account_id.encode()).hexdigest())
    with dispatch_safety.exclusive(path, blocking=True):
        cached = dispatch_safety.read_state(path)
        if not refresh and cached.get("until", 0) > time.time():
            return cached["status"]
        try:
            account = _retrieve(account_id)
            cards = _field(_field(account, "capabilities"), "card_payments")
            ready = (_field(account, "charges_enabled") is True
                     and _field(account, "details_submitted") is True
                     and cards in (None, "active"))
            result = "ready" if ready else "pending"
        except Exception:
            result = "unknown"
        ttl = {"ready": 300, "pending": 30, "unknown": 60}[result]
        dispatch_safety.write_state(path, {"status": result, "until": time.time() + ttl})
        return result


def profile(root, owner, *, refresh=False):
    current = status(root, owner.get("stripe_account_id"), refresh=refresh)
    return {"stripe_connected": current == "ready", "stripe_status": current}

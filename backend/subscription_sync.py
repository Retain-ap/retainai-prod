"""Keep each workspace's plan in step with Stripe, with or without webhooks.

Webhooks are the fast path. When one is missed, late or not set up, nothing else
would notice that a customer cancelled or stopped paying, so a scheduled check
reads the stored subscription and applies the same rules.
"""

import datetime as dt

from billing_checkout_policy import subscription_period

OPEN_STATUSES = {"active", "trialing", "past_due"}
CLOSED_STATUSES = {"unpaid", "incomplete_expired", "canceled"}


def _iso(epoch):
    return dt.datetime.fromtimestamp(int(epoch), dt.timezone.utc).isoformat().replace("+00:00", "Z")


def _granted_trial_active(user):
    """The platform owner gave this workspace free days that have not run out."""
    until = user.get("trial_granted_until")
    if not until and user.get("status") == "trial" and user.get("trial_eligible") is not False:
        # Only an owner's grant sets this status. Older grants stored the start alone.
        until, extra = user.get("trial_start"), dt.timedelta(days=14)
    else:
        extra = dt.timedelta()
    try:
        ends = dt.datetime.fromisoformat(str(until).replace("Z", "+00:00"))
    except ValueError:
        return False
    if ends.tzinfo is None:
        ends = ends.replace(tzinfo=dt.timezone.utc)
    return ends + extra > dt.datetime.now(dt.timezone.utc)


def _closed_status(user):
    return "trial" if _granted_trial_active(user) else "inactive"


def _monthly_price(subscription):
    monthly, currency = 0.0, ""
    for item in (subscription.get("items") or {}).get("data") or []:
        price = (item or {}).get("price") or {}
        if price.get("unit_amount") is None:
            continue
        recurring = price.get("recurring") or {}
        count = max(1, int(recurring.get("interval_count") or 1))
        amount = float(price["unit_amount"]) / 100.0 * max(1, int((item or {}).get("quantity") or 1))
        months = {"year": 12 * count, "week": 12 * count / 52, "day": 12 * count / 365}.get(
            str(recurring.get("interval") or "month"), count
        )
        monthly += amount / months
        currency = str(price.get("currency") or currency).upper()
    return {"subscription_mrr": round(monthly, 2), "subscription_currency": currency}


def apply_subscription(user, subscription, can_activate, now_iso):
    """Copy a live Stripe subscription onto its workspace. Changes `user` in place."""
    status = str(subscription.get("status") or "")
    user["stripe_subscription_id"] = subscription.get("id")
    user["billing_status"] = status
    user.update(subscription_period(subscription))
    user.update(_monthly_price(subscription))
    if status == "past_due":
        user["billing_issue_at"] = user.get("billing_issue_at") or now_iso
    elif status in {"active", "trialing"}:
        user["billing_issue_at"] = ""
    if can_activate and status in OPEN_STATUSES:
        user["status"] = "active"
    elif can_activate and status in CLOSED_STATUSES:
        user["status"] = _closed_status(user)


def close_subscription(user, subscription_id, can_activate):
    """Record that a subscription is over for good; a new plan gets a new id."""
    user["billing_status"] = "canceled"
    if can_activate:
        user["status"] = _closed_status(user)
    user["stripe_subscription_id"] = ""
    user["cancel_at_period_end"] = False
    user["current_period_end"] = 0
    if subscription_id:
        closed = [str(value) for value in (user.get("stripe_closed_subscription_ids") or []) if str(value)]
        user["stripe_closed_subscription_ids"] = (
            [value for value in closed if value != subscription_id] + [subscription_id]
        )[-20:]


def start_trial(user, subscription, now_iso):
    """Record the trial Stripe started. True only the first time."""
    if user.get("trial_eligible") is False or str(user.get("trial_start") or "").strip():
        return False
    if str(subscription.get("status") or "") != "trialing":
        return False
    started = subscription.get("trial_start")
    user["trial_start"] = _iso(started) if started else now_iso
    user["trial_ending_notice_sent"] = False
    return True


def sync_all(*, stripe, load_users, save_users, administratively_blocked, record_trial_start, logger):
    """Check every stored subscription once. Returns how many workspaces changed."""
    changed = 0
    for email, seen in list((load_users() or {}).items()):
        subscription_id = str((seen or {}).get("stripe_subscription_id") or "").strip() if isinstance(seen, dict) else ""
        if not subscription_id:
            continue
        try:
            subscription = stripe.Subscription.retrieve(subscription_id)
        except Exception as exc:
            # Stripe being unreachable says nothing about whether a plan is paid.
            logger.warning("[SUBSCRIPTION SYNC] %s", exc.__class__.__name__)
            continue

        # Stripe took a moment to answer. Decide from the record as it is now.
        users = load_users() or {}
        user = users.get(email)
        if not isinstance(user, dict) or str(user.get("stripe_subscription_id") or "") != subscription_id:
            continue
        before = dict(user)
        now_iso = _iso(dt.datetime.now(dt.timezone.utc).timestamp())
        can_activate = not administratively_blocked(user) and not user.get("deletion_scheduled_for")
        if str(subscription.get("status") or "") == "canceled":
            close_subscription(user, subscription_id, can_activate)
        else:
            apply_subscription(user, subscription, can_activate, now_iso)
        trial_started = start_trial(user, subscription, now_iso)
        if user == before:
            continue
        user["stripe_event_type"] = "scheduled_subscription_sync"
        user["stripe_event_at"] = now_iso
        save_users(users)
        changed += 1
        if trial_started:
            record_trial_start(email)
    return changed

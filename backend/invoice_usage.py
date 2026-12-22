"""Count finalized RetainAI invoices once, including pre-counter invoices."""
import os

import dispatch_safety
import stripe


def page(account_id, cursor="", *, expand=True):
    options = {"limit": 100, "stripe_account": account_id}
    if expand:
        options["expand"] = ["data.customer"]
    if cursor:
        options["starting_after"] = cursor
    result = stripe.Invoice.list(**options)
    next_id = result.data[-1].id if getattr(result, "has_more", False) and result.data else None
    if next_id and next_id == cursor:
        raise ValueError("Repeated invoice cursor")
    return result.data, next_id


def _merge(path, workspace, account_id, load_users, ids, *, complete=False):
    with dispatch_safety.exclusive(path, blocking=True):
        if ((load_users() or {}).get(workspace) or {}).get("stripe_account_id") != account_id:
            return None
        state = dispatch_safety.read_state(path)
        bucket = state.setdefault(workspace, {}).setdefault(account_id, {})
        bucket["ids"] = sorted(set(bucket.get("ids", ())).union(ids))
        if complete:
            bucket["complete"] = True
        dispatch_safety.write_state(path, state)
        return len(bucket["ids"])


def record(root, workspace, account_id, invoice_id, load_users):
    path = os.path.join(root, "invoice_usage.json")
    return _merge(path, workspace, account_id, load_users, [invoice_id])


def count(root, workspace, account_id, load_users):
    if not account_id:
        return 0
    path = os.path.join(root, "invoice_usage.json")
    with dispatch_safety.exclusive(path, blocking=True):
        bucket = dispatch_safety.read_state(path).get(workspace, {}).get(account_id, {})
        if bucket.get("complete"):
            return len(bucket["ids"])

    # Backfill once outside the file lock. Only our invoices carry the workspace tag.
    ids, cursor = set(), ""
    while True:
        rows, cursor = page(account_id, cursor, expand=False)
        for row in rows:
            metadata = getattr(row, "metadata", None) or {}
            if row.status != "draft" and str(metadata.get("user_email") or "").strip().lower() == workspace:
                ids.add(row.id)
        if not cursor:
            return _merge(path, workspace, account_id, load_users, ids, complete=True)

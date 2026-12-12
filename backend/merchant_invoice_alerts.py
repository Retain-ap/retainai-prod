"""In-app alerts for a merchant's own invoices (Stripe Connect events).

When a workspace has connected its Stripe account, Stripe sends that account's
invoice events with a top-level ``account``. These are the business's own
revenue, never RetainAI billing, so they only raise a notification for the
workspace owner ("Invoice paid", "Payment failed", "Invoice overdue"). They
never change billing status, partner commissions or contacts.

A redelivered event is recognised by its event id and not notified twice.
"""

ALERTS = {
    "invoice.paid": ("Invoice paid", "{customer} paid {amount}."),
    "invoice.payment_failed": ("Invoice payment failed", "{customer}'s payment of {amount} didn't go through."),
    "invoice.overdue": ("Invoice overdue", "{customer}'s invoice for {amount} is past its due date."),
}


def workspace_for_account(users, account_id):
    account_id = str(account_id or "").strip()
    if not account_id or not isinstance(users, dict):
        return ""
    for key, record in users.items():
        if str(key).startswith("user::") or not isinstance(record, dict):
            continue
        if str(record.get("stripe_account_id") or "").strip() != account_id:
            continue
        if str(record.get("role") or "owner").lower() != "owner":
            continue
        return str(record.get("email") or key).strip().lower()
    return ""


def _money(minor, currency, from_minor):
    currency = str(currency or "").upper()
    try:
        value = from_minor(int(minor or 0), currency.lower())
    except (TypeError, ValueError):
        value = 0
    return f"${value:,.2f} {currency}".strip()


def handle(event, *, users, notifications, add_notification, from_minor):
    """Return a short outcome code; the webhook answers 200 for every outcome."""
    event_type = str(event.get("type") or "")
    if event_type not in ALERTS:
        return "ignored"
    workspace = workspace_for_account(users, event.get("account"))
    if not workspace:
        return "unknown_account"
    event_id = str(event.get("id") or "")
    for note in (notifications or {}).get(workspace) or []:
        if isinstance(note, dict) and event_id and note.get("stripe_event_id") == event_id:
            return "duplicate"
    invoice = (event.get("data") or {}).get("object") or {}
    minor = invoice.get("amount_paid") if event_type == "invoice.paid" else invoice.get("amount_due")
    customer = (
        str(invoice.get("customer_name") or "").strip()
        or str((invoice.get("metadata") or {}).get("customer_name") or "").strip()
        or str(invoice.get("customer_email") or "").strip()
        or "A customer"
    )[:120]
    title, template = ALERTS[event_type]
    add_notification(
        workspace,
        title,
        template.format(customer=customer, amount=_money(minor, invoice.get("currency"), from_minor)),
        channel="invoice",
        lead_email=str(invoice.get("customer_email") or ""),
        extra={
            "kind": event_type.replace(".", "_"),
            "stripe_event_id": event_id,
            "invoice_id": str(invoice.get("id") or ""),
            "invoice_url": str(invoice.get("hosted_invoice_url") or ""),
        },
    )
    return "notified"

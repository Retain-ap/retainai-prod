"""A merchant's own Stripe invoice events become owner alerts, nothing else."""

import os
import tempfile
import unittest
import uuid
from unittest.mock import patch

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402


def event(kind="invoice.paid", account="acct_merchant", event_id=None, **invoice):
    body = {"id": "in_1", "currency": "cad", "amount_paid": 12000, "amount_due": 12000,
            "customer_name": "Bea Smith", "customer_email": "bea@example.com",
            "hosted_invoice_url": "https://invoice.stripe.com/i/x"}
    body.update(invoice)
    return {"id": event_id or f"evt_{uuid.uuid4().hex}", "type": kind, "account": account, "data": {"object": body}}


class MerchantInvoiceAlertTests(unittest.TestCase):
    def setUp(self):
        self.owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        self.users = {
            self.owner: {"email": self.owner, "role": "owner", "org_id": self.owner, "status": "active",
                         "stripe_account_id": "acct_merchant", "billing_status": "active"},
        }
        for target, value in ((retainai, "load_users"),):
            p = patch.object(target, value, side_effect=lambda: self.users)
            p.start()
            self.addCleanup(p.stop)
        self.saves = patch.object(retainai, "save_users")
        self.save_users = self.saves.start()
        self.addCleanup(self.saves.stop)

    def post(self, payload):
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "whsec_test"), \
                patch.object(retainai.stripe.Webhook, "construct_event", return_value=payload):
            return retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "t=1,v1=x"})

    def alerts(self):
        return [n for n in (retainai.load_notifications() or {}).get(self.owner) or [] if n.get("channel") == "invoice"]

    def test_paid_invoice_notifies_owner_once_and_changes_nothing_else(self):
        payload = event()
        self.assertEqual(self.post(payload).status_code, 200)
        self.assertEqual(self.post(payload).status_code, 200)
        alerts = self.alerts()
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0]["subject"], "Invoice paid")
        self.assertIn("Bea Smith paid $120.00 CAD", alerts[0]["message"])
        self.assertEqual(alerts[0]["invoice_id"], "in_1")
        self.assertEqual(self.users[self.owner]["billing_status"], "active")
        self.save_users.assert_not_called()

    def test_failed_and_overdue(self):
        self.post(event("invoice.payment_failed", amount_due=5000))
        self.post(event("invoice.overdue", amount_due=5000))
        subjects = [a["subject"] for a in self.alerts()]
        self.assertIn("Invoice payment failed", subjects)
        self.assertIn("Invoice overdue", subjects)

    def test_unknown_account_and_other_events_are_ignored(self):
        self.assertEqual(self.post(event(account="acct_someone_else")).status_code, 200)
        self.assertEqual(self.post(event("invoice.created")).status_code, 200)
        self.assertEqual(self.alerts(), [])

    def test_bad_signature_is_rejected(self):
        response = retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "bad"})
        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()

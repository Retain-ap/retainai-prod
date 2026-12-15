"""A merchant's own Stripe invoice events become owner alerts, nothing else."""

import hashlib
import hmac
import json
import os
import tempfile
import threading
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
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

    def client_for(self, email):
        client = retainai.app.test_client()
        with client.session_transaction() as signed:
            signed.update(user_email=email, org_email=self.owner, security_version=0)
        return client

    def test_only_the_owner_can_see_or_acknowledge_invoice_alerts(self):
        self.post(event())
        alert = self.alerts()[0]
        shared = retainai.add_notification(self.owner, "Shared", channel="website")
        path = f"/api/notifications/{self.owner}"
        for role in ("member", "manager"):
            actor = f"{role}@example.invalid"
            self.users[actor] = {"role": role, "org_id": self.owner, "status": "active"}
            client = self.client_for(actor)
            visible = client.get(path).get_json()["notifications"]
            self.assertEqual([row["id"] for row in visible], [shared["id"]])
            self.assertEqual(client.post(f"{path}/{alert['id']}/mark_read").status_code, 404)
            self.assertEqual(client.post(f"{path}/read", json={"id": "1"}).status_code, 404)
        self.assertFalse(self.alerts()[0]["read"])
        owner = self.client_for(self.owner)
        self.assertIn(alert["id"], [row["id"] for row in owner.get(path).get_json()["notifications"]])
        self.assertEqual(owner.post(f"{path}/{alert['id']}/mark_read").status_code, 200)
        self.assertTrue(self.alerts()[0]["read"])

    def test_concurrent_retries_create_only_one_notification(self):
        payload = event()
        barrier = threading.Barrier(4)

        def deliver(_):
            client = retainai.app.test_client()
            barrier.wait(timeout=10)
            return client.post("/api/stripe/webhook", data=b"{}").status_code

        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "fixture"), \
                patch.object(retainai.stripe.Webhook, "construct_event", return_value=payload), \
                ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(list(pool.map(deliver, range(4))), [200] * 4)
        self.assertEqual(len(self.alerts()), 1)
        self.save_users.assert_not_called()

    def test_ambiguous_connect_account_does_not_route_to_an_arbitrary_owner(self):
        other = "second@example.invalid"
        self.users[other] = dict(self.users[self.owner], email=other, org_id=other)
        self.assertEqual(self.post(event()).status_code, 200)
        self.assertEqual(self.alerts(), [])
        self.assertFalse((retainai.load_notifications() or {}).get(other))

    def test_transient_alert_write_failure_can_be_retried(self):
        payload = event()
        with patch.object(retainai, "save_notifications", side_effect=OSError("fixture")):
            self.assertEqual(self.post(payload).status_code, 503)
        self.assertEqual(self.post(payload).status_code, 200)
        self.assertEqual(len(self.alerts()), 1)
        self.save_users.assert_not_called()

    def test_connect_secret_cannot_authorize_platform_events(self):
        payload = event()
        payload.pop("account")
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "platform-fixture"), \
                patch.object(retainai, "STRIPE_CONNECT_WEBHOOK_SECRET", "connect-fixture"), \
                patch.object(retainai.stripe.Webhook, "construct_event", side_effect=[ValueError(), payload]):
            self.assertEqual(retainai.app.test_client().post("/api/stripe/webhook", data=b"{}").status_code, 400)
        self.save_users.assert_not_called()

    def test_connect_only_skips_missing_secret_and_delivers_the_alert(self):
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", ""), \
                patch.object(retainai, "STRIPE_CONNECT_WEBHOOK_SECRET", "connect-fixture"), \
                patch.object(retainai.stripe.Webhook, "construct_event", return_value=event()) as verify:
            self.assertEqual(retainai.app.test_client().post("/api/stripe/webhook", data=b"{}").status_code, 200)
            self.assertEqual([call.args[2] for call in verify.call_args_list], ["connect-fixture"])
        self.assertEqual(len(self.alerts()), 1)

    def test_no_signing_secret_means_no_event_processing(self):
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", ""), \
                patch.object(retainai, "STRIPE_CONNECT_WEBHOOK_SECRET", ""), \
                patch.object(retainai.stripe.Webhook, "construct_event", return_value=event()) as verify:
            self.assertEqual(retainai.app.test_client().post("/api/stripe/webhook", data=b"{}").status_code, 400)
            verify.assert_not_called()

    def test_sdk_verifies_connect_fixture_without_any_provider_call(self):
        payload = dict(event(object="invoice"), object="event")
        raw = json.dumps(payload).encode()
        stamp = str(int(time.time()))
        digest = hmac.new(b"connect-fixture", stamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
        headers = {"Stripe-Signature": f"t={stamp},v1={digest}"}
        client = retainai.app.test_client()
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "platform-fixture"), \
                patch.object(retainai, "STRIPE_CONNECT_WEBHOOK_SECRET", "connect-fixture"):
            response = client.post("/api/stripe/webhook", data=raw, headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([n["stripe_event_id"] for n in self.alerts()], [payload["id"]])
        self.save_users.assert_not_called()

    def test_bad_signature_is_rejected(self):
        with patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "platform-fixture"):
            response = retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "bad"})
        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()

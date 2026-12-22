"""Retrying an invoice submission must never create or send a second invoice."""

import os
import tempfile
import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402

ORIGIN = {"Origin": "http://localhost:3000"}
BODY = {"customer_name": "Ana", "customer_email": "ana@example.com", "description": "Cut", "amount": 80,
        "currency": "cad", "quantity": 1, "idempotency_key": "retry-key-0001"}


def fake_invoice():
    return SimpleNamespace(id="in_1", currency="cad", amount_due=8000, amount_remaining=8000, total=8000, amount_paid=0, status="open",
                           customer_email="ana@example.com", hosted_invoice_url="https://example.test/i", due_date=None,
                           number="N-1", metadata={"customer_name": "Ana"}, customer=None)


class InvoiceIdempotencyTests(unittest.TestCase):
    def setUp(self):
        self.owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        users = {self.owner: {"email": self.owner, "role": "owner", "status": "active", "security_version": 0,
                              "stripe_account_id": "acct_owner"}}
        self.users = users
        self.account = self.enterContext(patch.object(retainai.stripe_readiness, "_retrieve",
            return_value=SimpleNamespace(charges_enabled=True, details_submitted=True)))
        self.enterContext(patch.object(retainai, "DATA_ROOT", self.enterContext(tempfile.TemporaryDirectory())))
        patcher = patch.object(retainai, "load_users", return_value=users)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.stripe = {
            "customer_list": patch.object(retainai.stripe.Customer, "list", return_value=SimpleNamespace(data=[])),
            "customer_create": patch.object(retainai.stripe.Customer, "create", return_value=SimpleNamespace(id="cus_1")),
            "invoice_create": patch.object(retainai.stripe.Invoice, "create", return_value=fake_invoice()),
            "item_create": patch.object(retainai.stripe.InvoiceItem, "create", return_value=SimpleNamespace(id="ii_1")),
            "finalize": patch.object(retainai.stripe.Invoice, "finalize_invoice", return_value=fake_invoice()),
            "send": patch.object(retainai.stripe.Invoice, "send_invoice", return_value=fake_invoice()),
            "invoice_list": patch.object(retainai.stripe.Invoice, "list", return_value=SimpleNamespace(data=[])),
        }
        self.mocks = {name: p.start() for name, p in self.stripe.items()}
        for p in self.stripe.values():
            self.addCleanup(p.stop)

    def client(self):
        client = retainai.app.test_client()
        with client.session_transaction() as signed:
            signed["user_email"] = self.owner
            signed["org_email"] = self.owner
            signed["security_version"] = 0
        return client

    def test_existing_account_checked_cached_and_unknown_on_failure(self):
        self.users[self.owner]["stripe_connected"] = True
        self.account.return_value.charges_enabled = False
        client = self.client()
        self.assertEqual(client.get("/api/profile").get_json()["stripe_status"], "pending")
        self.assertEqual(client.post("/api/stripe/invoice", json=BODY, headers=ORIGIN).status_code, 409)
        self.mocks["invoice_create"].assert_not_called()
        self.account.assert_called_once()
        self.account.side_effect = RuntimeError()
        result = client.get("/api/profile?refresh_stripe=1").get_json()
        self.assertEqual(result["stripe_status"], "unknown")
        self.assertEqual(result["stripe_account_id"], "acct_owner")
        self.account.side_effect = None
        self.account.return_value.charges_enabled = True
        self.assertTrue(client.get("/api/profile?refresh_stripe=1").get_json()["stripe_connected"])

    def test_explicitly_inactive_card_payments_keep_invoices_off(self):
        self.account.return_value.capabilities = {"card_payments": "inactive"}
        self.assertEqual(self.client().get("/api/stripe/invoices").status_code, 409)
        usage = self.client().get("/api/billing/usage").get_json()
        self.assertIsNone(usage["invoices_created"])
        self.mocks["invoice_list"].assert_not_called()

    def test_oauth_checks_provider_and_returns_safe_errors(self):
        client = self.client()
        callback = "/api/stripe/oauth/callback?code=fixture"
        with patch.object(retainai, "consume_oauth_state", return_value={"subject": self.owner}), \
             patch.object(retainai, "save_users"), patch.object(retainai.stripe.OAuth, "token") as exchange:
            exchange.return_value = {"stripe_user_id": "acct_updated"}
            self.assertIn("/app?tab=integrations&stripe_connected=1", client.get(callback).location)
            self.account.assert_called_once_with("acct_updated")
            self.assertTrue(self.users[self.owner]["stripe_connected"])
            exchange.side_effect = RuntimeError("private")
            target = client.get(callback).location
            self.assertIn("/app?tab=integrations&stripe_error=failed", target)
            self.assertNotIn("private", target)

    def test_express_resume_and_refusal(self):
        owner = self.users[self.owner]
        owner.pop("stripe_account_id")
        client = self.client()
        with patch.object(retainai, "STRIPE_SECRET_KEY", "fixture"), patch.object(retainai, "save_users"), \
             patch.object(retainai.stripe.Account, "create", return_value=SimpleNamespace(id="acct_new")) as create, \
             patch.object(retainai.stripe.AccountLink, "create", return_value=SimpleNamespace(url="link")) as links:
            for _ in range(2):
                self.assertEqual(client.get("/api/stripe/connect-url").status_code, 200)
            self.assertFalse(owner["stripe_connected"])
            create.assert_called_once()
            self.assertEqual(links.call_count, 2)
            for key in ("return_url", "refresh_url"):
                self.assertIn("/app?tab=integrations&", links.call_args.kwargs[key])
        with patch.object(retainai, "consume_oauth_state", return_value={"subject": self.owner}):
            response = client.get("/api/stripe/oauth/callback?error=access_denied")
            self.assertIn("/app?tab=integrations&stripe_error=refused", response.location)

    def test_reminder_rechecks_balance_and_deduplicates_delivery(self):
        self.users[self.owner].update(business="Salon", mailingAddress="12 Test Street")
        inv = fake_invoice()
        def remind():
            return self.client().post("/api/stripe/invoice/send", headers=ORIGIN,
                                      json={"invoice_id": inv.id, "idempotency_key": "reminder-123"})
        with patch.object(retainai.stripe.Invoice, "retrieve", return_value=inv), \
             patch.object(retainai, "SENDGRID_API_KEY", "fixture"), \
             patch.object(retainai, "SendGridAPIClient") as provider:
            provider.return_value.send.return_value.status_code = 202
            for inv.status, inv.amount_remaining in [("paid", 8000), ("void", 8000), ("open", 0)]:
                self.assertEqual(remind().status_code, 409)
            provider.assert_not_called()
            inv.amount_remaining = 5000
            self.assertEqual(retainai.serialize_invoice(inv)["amount_remaining"], 50)
            for _ in range(2):
                self.assertEqual(remind().status_code, 200)
            provider.return_value.send.assert_called_once()
            for part in provider.return_value.send.call_args.args[0].get()["content"]:
                self.assertIn("50.00 CAD", part["value"])

    def test_cursor_and_usage_include_older_invoices_and_count_retries_once(self):
        client = self.client()
        for _ in range(2):
            self.assertEqual(client.post("/api/stripe/invoice", json=BODY, headers=ORIGIN).status_code, 200)
        first, older = fake_invoice(), fake_invoice()
        older.id = "in_old"
        older.metadata["user_email"] = self.owner

        def page(**kwargs):
            self.assertEqual(kwargs["stripe_account"], "acct_owner")
            last = kwargs.get("starting_after") == first.id
            return SimpleNamespace(data=[older if last else first], has_more=not last)

        self.mocks["invoice_list"].side_effect = page
        listed = client.get("/api/stripe/invoices").get_json()
        self.assertEqual(listed["next_cursor"], first.id)
        result = client.get("/api/stripe/invoices?starting_after=in_1").get_json()
        self.assertEqual(result["invoices"][0]["id"], older.id)
        self.assertFalse(result["next_cursor"])
        self.assertEqual(client.get("/api/billing/usage").get_json()["invoices_created"], 2)

    def keys(self, name):
        return [call.kwargs.get("idempotency_key") for call in self.mocks[name].call_args_list]

    def test_resend_identifies_the_salon_and_offers_marketing_withdrawal_in_both_parts(self):
        profile = {"businessName": "Example & Co", "mailingAddress": "12 Test Street",
                   "businessContact": "billing@example.test"}
        with patch.object(retainai, "_connected_acct_for", return_value=("owner", self.owner, profile, "acct_owner")), \
             patch.object(retainai.stripe.Invoice, "retrieve", return_value=fake_invoice()), \
             patch.object(retainai, "SENDGRID_API_KEY", "fixture"), \
             patch.object(retainai, "SendGridAPIClient") as provider:
            provider.return_value.send.return_value.status_code = 202
            response = self.client().post("/api/stripe/invoice/send", json={"invoice_id": "in_1"}, headers=ORIGIN)
        self.assertEqual(response.status_code, 200)
        message = provider.return_value.send.call_args.args[0].get()
        self.assertEqual(message["from"]["name"], "Example & Co")
        link = message["headers"]["List-Unsubscribe"].strip("<>")
        token = parse_qs(urlparse(link).query)["token"][0]
        target = retainai._decode_email_unsubscribe_token(token)
        self.assertEqual((target["workspace"], target["email"]), (self.owner, "ana@example.com"))
        self.assertEqual(message["headers"]["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
        self.assertFalse(message["tracking_settings"]["click_tracking"]["enable"])
        parts = {part["type"]: part["value"] for part in message["content"]}
        self.assertEqual(set(parts), {"text/plain", "text/html"})
        for content in parts.values():
            self.assertIn(link, content)
            self.assertIn("12 Test Street", content)
            self.assertIn("billing@example.test", content)
            self.assertIn("https://example.test/i", content)

    def test_resend_requires_a_real_business_name_and_mailing_address_before_contacting_providers(self):
        for profile in [{"businessName": "  ", "mailingAddress": "12 Test Street"},
                        {"business": "Example Studio", "mailingAddress": ""}]:
            with self.subTest(profile=profile), \
                 patch.object(retainai, "_connected_acct_for", return_value=("owner", self.owner, profile, "acct_owner")), \
                 patch.object(retainai, "SENDGRID_API_KEY", "fixture"), \
                 patch.object(retainai.stripe.Invoice, "retrieve") as lookup, \
                 patch.object(retainai, "SendGridAPIClient") as provider:
                response = self.client().post("/api/stripe/invoice/send", json={"invoice_id": "in_1"}, headers=ORIGIN)
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.get_json()["code"], "business_profile_required")
                lookup.assert_not_called()
                provider.assert_not_called()

    def test_every_creating_step_carries_a_stable_key_scoped_to_the_submission(self):
        outcomes = iter([RuntimeError("network")])

        def send(*args, **kwargs):
            failure = next(outcomes, None)
            if failure:
                raise failure
            return fake_invoice()

        self.mocks["send"].side_effect = send
        first = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
        self.assertEqual(first.status_code, 500)
        self.assertIn("Trying again is safe", first.get_json()["error"])
        self.assertNotIn("network", first.get_json()["error"])
        retry = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
        self.assertEqual(retry.status_code, 200)
        for name, step in (("customer_create", "customer"), ("invoice_create", "invoice"), ("item_create", "item"),
                           ("finalize", "finalize"), ("send", "send")):
            keys = self.keys(name)
            self.assertEqual(len(set(keys)), 1, name)  # the retry reused exactly the same Stripe key
            self.assertTrue(keys[0].startswith("ra-inv-") and keys[0].endswith(f"-{step}"), keys[0])
            self.assertNotIn(self.owner, keys[0])
        other = self.client().post("/api/stripe/invoice", json={**BODY, "idempotency_key": "another-key-02"}, headers=ORIGIN)
        self.assertEqual(other.status_code, 200)
        self.assertNotEqual(self.keys("invoice_create")[-1], self.keys("invoice_create")[0])

    def test_a_returned_address_can_still_be_invoiced_with_a_warning(self):
        path = os.path.join(retainai.DATA_ROOT, "email_suppressions.json")
        for addresses, warned in (({}, False), ({"ana@example.com": {"bounces": 1000}}, True)):
            retainai.dispatch_safety.write_state(path, {"addresses": addresses})
            result = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
            self.assertEqual((result.status_code, result.get_json()["email_warning"]), (200, warned))
        self.assertEqual(self.mocks["send"].call_count, 2)
        # Stripe has sent the invoice by then, so it is never reported as failed.
        with patch.object(retainai.email_suppressions, "lookup", side_effect=ValueError):
            result = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
        self.assertEqual((result.status_code, result.get_json()["email_warning"]), (200, False))

    def test_setup_of_an_account_the_owner_already_had_opens_their_dashboard(self):
        refused = retainai.stripe.error.InvalidRequestError("No setup link for this account", None)
        with patch.object(retainai, "STRIPE_SECRET_KEY", "fixture"), patch.object(retainai, "save_users"), \
             patch.object(retainai.stripe.AccountLink, "create", side_effect=refused), \
             patch.object(retainai.stripe.Account, "retrieve") as account:
            account.return_value.type = "standard"
            result = self.client().get("/api/stripe/connect-url")
            self.assertEqual((result.status_code, result.get_json()["url"]), (200, "https://dashboard.stripe.com/acct_owner"))
            account.return_value.type = "express"
            self.assertNotEqual(self.client().get("/api/stripe/connect-url").status_code, 200)

    def test_requests_without_a_key_still_work_and_bad_keys_are_rejected(self):
        legacy = {k: v for k, v in BODY.items() if k != "idempotency_key"}
        self.assertEqual(self.client().post("/api/stripe/invoice", json=legacy, headers=ORIGIN).status_code, 200)
        self.assertIsNone(self.mocks["invoice_create"].call_args.kwargs.get("idempotency_key"))
        bad = self.client().post("/api/stripe/invoice", json={**BODY, "idempotency_key": "x y"}, headers=ORIGIN)
        self.assertEqual(bad.status_code, 400)

    def test_stripe_errors_show_stripes_own_message_but_never_python_internals(self):
        self.mocks["invoice_create"].side_effect = retainai.stripe.error.InvalidRequestError(
            "Currency xyz is not supported.", param="currency"
        )
        response = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
        self.assertEqual((response.status_code, response.get_json()["error"]), (502, "Currency xyz is not supported."))
        self.mocks["invoice_create"].side_effect = KeyError("secret_internal_field")
        response = self.client().post("/api/stripe/invoice", json=BODY, headers=ORIGIN)
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("secret_internal_field", response.get_json()["error"])

if __name__ == "__main__":
    unittest.main()

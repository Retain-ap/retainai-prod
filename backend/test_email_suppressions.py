import os
import tempfile
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault("RUN_SCHEDULER", "0")
_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)

import app as a
import app_owner
import dispatch_safety


class SuppressionTests(unittest.TestCase):
    address = "client@example.test"
    owner = "studio@example.test"

    def setUp(self):
        self.root = self.enterContext(tempfile.TemporaryDirectory())
        self.path = os.path.join(self.root, "email_suppressions.json")
        self.enterContext(patch.multiple(a, DATA_ROOT=self.root, SENDGRID_API_KEY="fictional"))
        self.provider = self.enterContext(patch.object(a, "SendGridAPIClient")).return_value
        self.provider.send.return_value.status_code = 202
        self.users = {self.owner: dict(email=self.owner, org_id=self.owner, role="owner", status="active")}
        self.enterContext(patch.object(a, "load_users", return_value=self.users))
        self.leads = [dict(id="one", email=self.address.upper(), status="active")]
        self.enterContext(patch.object(a, "load_leads", return_value={self.owner: self.leads}))
        self.enterContext(patch.object(a, "load_user_leads", return_value=self.leads))
        self.enterContext(patch.object(a, "save_user_leads"))
        self.withdraw = self.enterContext(patch.object(a, "set_marketing_permission"))
        self.get = self.enterContext(patch.object(a.pyrequests, "get"))
        self.client = a.app.test_client()
        with self.client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, security_version=0)

    def seed(self):
        dispatch_safety.write_state(self.path, {"addresses": {self.address: {"bounces": 1000}}})

    def test_template_and_automatic_customer_email_stop_but_account_mail_continues(self):
        self.seed()
        self.assertFalse(a.send_email_with_template(self.address.upper(), a.SG_TEMPLATE_APPT_CONFIRM, {}))
        self.assertFalse(a.send_birthday_email(self.address, "Alex", "Salon"))
        self.assertFalse(a.send_email_sendgrid_auto(self.address, "Visit", "Visit", "Salon"))
        self.provider.send.assert_not_called()
        self.assertTrue(a.send_email_with_template(self.address, a.SG_TEMPLATE_TRIAL_ENDING, {}))
        self.provider.send.assert_called_once()

    def test_contact_warning_is_derived_and_address_specific(self):
        self.seed()
        response = self.client.get("/api/leads")
        self.assertIn("returned", response.json["leads"][0]["email_delivery"]["reason"])
        self.leads[0]["email"] = "fixed@example.test"
        self.assertNotIn("email_delivery", self.client.get("/api/leads").json["leads"][0])

    def test_full_lists_block_expiry_and_complaint(self):
        from email_suppressions import lookup, poll
        def fetch(url, params, **kwargs):
            kind = url.split("/")[-1]
            rows = {"bounces": ["first", "second", "third"], "blocks": ["temporary"],
                    "invalid_emails": ["invalid"], "spam_reports": ["CLIENT"]}[kind]
            offset = params["offset"]
            data = [dict(email=f" {name}@example.test ", created=90000)
                    for name in rows[offset:offset+params["limit"]]]
            return Mock(status_code=200, json=lambda: data)
        self.get.side_effect = fetch
        with patch("email_suppressions.PAGE_SIZE", 2):
            poll(self.root, "fictional", a._withdraw_complaints, now=100000)
            self.assertEqual(self.get.call_count, 5)
            self.get.reset_mock()
            poll(self.root, "fictional", a._withdraw_complaints, now=100900)
        self.assertEqual({call.kwargs["params"]["start_time"] for call in self.get.call_args_list}, {0})
        for name in ("third", "invalid", "client", "temporary"):
            self.assertTrue(lookup(self.root, f"{name}@example.test", now=100900))
        self.assertIsNone(lookup(self.root, "temporary@example.test", now=176400))
        self.withdraw.assert_called_once()
        self.assertEqual(self.withdraw.call_args.args[:2], (self.owner, self.address))
        self.assertTrue(self.withdraw.call_args.args[2]["email_opt_out"])

    def test_address_cleared_in_sendgrid_is_usable_again(self):
        from email_suppressions import lookup
        listed = {"bounces": [self.address, "other@example.test"]}
        self.get.side_effect = lambda url, **kwargs: Mock(status_code=200, json=lambda: [
            dict(email=email, created=1000) for email in listed.get(url.split("/")[-1], [])])
        a.sync_email_suppressions()
        self.assertTrue(lookup(self.root, self.address))
        listed["bounces"].remove(self.address)
        a.sync_email_suppressions()
        self.assertIsNone(lookup(self.root, self.address))
        self.assertTrue(lookup(self.root, "other@example.test"))
        listed.clear()
        self.get.side_effect = lambda url, **kwargs: Mock(status_code=500)
        a.sync_email_suppressions()
        self.assertTrue(lookup(self.root, "other@example.test"))

    def test_denied_read_changes_only_health(self):
        self.seed()
        for code in (401, 403):
            self.get.side_effect = [
                Mock(status_code=200, json=lambda: [dict(email="new@example.test", created=123)]),
                Mock(status_code=code),
            ]
            a.sync_email_suppressions()
            state = dispatch_safety.read_state(self.path)
            self.assertEqual(list(state["addresses"]), [self.address])
            self.assertFalse(state.get("checkpoints"))
            self.withdraw.assert_not_called()
            with a.app.test_request_context(), patch.object(app_owner, "_require_owner", return_value=(self.owner, None)), patch.object(app_owner, "DATA_ROOT", self.root):
                health = app_owner.owner_health()[0].json
            entry = next(item for item in health["diagnostics"] if item["key"] == "email_suppressions")
            self.assertFalse(entry["ok"])
            self.assertIn(str(code), entry["detail"])

    def test_failed_list_keeps_its_checkpoint(self):
        self.get.side_effect = [Mock(status_code=500)] + [Mock(status_code=200, json=lambda: []) for _ in range(3)]
        a.sync_email_suppressions()
        state = dispatch_safety.read_state(self.path)
        self.assertEqual(set(state["checkpoints"]), {"blocks", "invalid_emails", "spam_reports"})

    def test_invoice_reminder_stops_for_a_returned_address(self):
        self.seed()
        profile = {"businessName": "Studio", "mailingAddress": "123 Main", "businessContact": self.owner}
        with patch.object(a, "_connected_acct_for", return_value=("owner", self.owner, profile, "acct")), \
                patch.object(a.stripe_readiness, "status", return_value="ready"), \
                patch.object(a.stripe.Invoice, "retrieve", return_value=Mock(
                    currency="cad", total=1200, customer={"email": self.address}, metadata={},
                    hosted_invoice_url="https://example.test/invoice")):
            self.assertEqual(self.client.post("/api/stripe/invoice/send", json={"invoice_id": "inv"}).status_code, 409)
            self.provider.send.assert_not_called()

    def test_scheduler_owner_only(self):
        with patch.object(a, "scheduler", running=False) as jobs, \
                patch.object(a, "_acquire_scheduler_process_lock", side_effect=[False, True]):
            a._start_scheduler_once()
            jobs.add_job.assert_not_called()
            a._start_scheduler_once()
            registered = [c.kwargs for c in jobs.add_job.call_args_list if c.kwargs["id"] == "email_suppressions"]
            self.assertEqual(len(registered), 1)
            self.assertEqual(registered[0]["minutes"], 15)
            self.assertIs(registered[0]["func"], a.sync_email_suppressions)

    def test_block_waits_without_claiming_a_failed_automation_send(self):
        import time
        dispatch_safety.write_state(self.path, {"addresses": {self.address: {"blocks": int(time.time())}}})
        self.users[self.owner].update(business="Studio", mailingAddress="1 Main St")
        self.leads[0].update(owner=self.owner, email_consent_status="confirmed")
        receipt = os.path.join(self.root, "receipts.json")
        with patch.object(a, "FILE_EMAIL_DISPATCH", receipt):
            self.assertFalse(a.execute_step(
                {"owner": self.owner}, {"type": "send_email", "html": "Hello"}, self.leads[0],
                {}, {"respect_quiet_hours": False}, {"business_name": "Studio"},
                delivery_key=["automation", self.owner, "flow", "one", 0]))
        self.assertFalse(os.path.exists(receipt))
        self.provider.send.assert_not_called()

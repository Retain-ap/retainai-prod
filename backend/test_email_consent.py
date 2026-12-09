"""Regression tests for signup consent and customer email opt-outs."""

import os
import tempfile
import unittest
from unittest.mock import patch

import email_preferences

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402


class EmailConsentTests(unittest.TestCase):
    owner = "owner@example.com"

    def setUp(self):
        # Birthday receipts must be isolated between unrelated consent cases.
        journal = tempfile.TemporaryDirectory()
        self.addCleanup(journal.cleanup)
        receipt_path = patch.object(retainai, "FILE_EMAIL_DISPATCH", os.path.join(journal.name, "birthday.json"), create=True)
        receipt_path.start()
        self.addCleanup(receipt_path.stop)
        data_root = patch.object(retainai, "DATA_ROOT", journal.name)
        data_root.start()
        self.addCleanup(data_root.stop)

    def enable_birthday_greetings(self):
        email_preferences.set_preferences(os.path.join(retainai.DATA_ROOT, email_preferences.STATE_FILE),
                                          None, lambda: self.owner, {"birthday_greeting_emails": True})

    @staticmethod
    def _active_user(email):
        return {
            "email": email,
            "org_id": email,
            "role": "owner",
            "status": "active",
            "security_version": 0,
            "name": "Morgan",
            "business": "North Star Studio",
            "mailingAddress": "1 Main St, Toronto ON",
        }

    def _signed_client(self):
        client = retainai.app.test_client()
        with client.session_transaction() as signed_session:
            signed_session["user_email"] = self.owner
            signed_session["org_email"] = self.owner
            signed_session["security_version"] = 0
        return client

    def test_unsubscribe_get_requires_confirmation_and_post_records_withdrawal(self):
        lead = {"id": "lead-1", "email": "jordan@example.com"}
        rows = [lead]
        token = retainai._email_unsubscribe_token(self.owner, lead["id"], lead["email"])
        client = retainai.app.test_client()

        with patch.object(retainai, "load_leads", return_value={self.owner: rows}), patch.object(
            retainai, "save_user_leads"
        ) as save:
            preview = client.get("/api/email/unsubscribe", query_string={"token": token})
            self.assertEqual(preview.status_code, 200)
            self.assertIn(b"Confirm unsubscribe", preview.data)
            save.assert_not_called()

            response = client.post("/api/email/unsubscribe", data={"token": token})

        self.assertEqual(response.status_code, 200)
        self.assertTrue(lead["email_opt_out"])
        self.assertEqual(lead["email_consent_status"], "withdrawn")
        save.assert_called_once_with(self.owner, rows)

    def test_ai_email_is_blocked_after_customer_unsubscribes(self):
        client = self._signed_client()
        lead = {
            "id": "lead-1",
            "name": "Jordan Lee",
            "email": "jordan@example.com",
            "email_opt_out": True,
        }
        with patch.object(
            retainai, "load_users", return_value={self.owner: self._active_user(self.owner)}
        ), patch.object(
            retainai, "load_leads", return_value={self.owner: [lead]}
        ), patch.object(retainai, "send_email_with_template") as send:
            response = client.post(
                "/api/send-ai-message",
                json={"leadId": "lead-1", "message": "Just checking in."},
            )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.get_json()["code"], "email_opt_out")
        send.assert_not_called()

    def test_manual_birthday_send_observes_the_owner_preference_after_each_save(self):
        client = self._signed_client()
        origin = {"Origin": "http://localhost:3000"}
        lead = {"id": "l1", "name": "Jordan", "email": "jordan@example.test", "email_consent_status": "confirmed"}
        body = {"leadId": "l1", "promptType": "birthday", "message": "Happy birthday, Jordan!"}
        with patch.object(retainai, "load_users", return_value={self.owner: self._active_user(self.owner)}), \
             patch.object(retainai, "load_leads", return_value={self.owner: [lead]}), \
             patch.object(retainai, "send_email_with_template", return_value=True) as provider, \
             patch.object(retainai, "record_followup"), patch.object(retainai, "_record_lead_contacted"), \
             patch.object(retainai, "add_notification"):
            denied = client.post("/api/send-ai-message", json=body, headers=origin)
            self.assertEqual(denied.get_json()["code"], "birthday_greetings_disabled")
            provider.assert_not_called()
            for enabled in [True, False]:
                setting = client.post("/api/email/preferences", json={"birthday_greeting_emails": enabled}, headers=origin)
                self.assertEqual(setting.status_code, 200)
                self.assertIs(setting.get_json()["preferences"]["birthday_greeting_emails"], enabled)
                sent = client.post("/api/send-ai-message", json=body, headers=origin)
                self.assertEqual(sent.status_code, 200 if enabled else 403)
            provider.assert_called_once()

    def test_birthday_greeting_skips_unsubscribed_customers(self):
        self.enable_birthday_greetings()
        leads = [
            {"id": "a", "name": "Avery", "email": "avery@example.com", "birthday": "1990-01-02"},
            {
                "id": "b",
                "name": "Blake",
                "email": "blake@example.com",
                "birthday": "1990-01-02",
                "email_opt_out": True,
            },
        ]
        today = retainai.datetime.datetime(2026, 1, 2, 9, 0)
        with patch.object(retainai, "load_leads", return_value={self.owner: leads}), patch.object(
            retainai, "load_users", return_value={self.owner: self._active_user(self.owner)}
        ), patch.object(retainai.datetime, "datetime", wraps=retainai.datetime.datetime) as dt, patch.object(
            retainai, "send_email_with_template", return_value=True
        ) as send, patch.object(retainai, "log_notification"):
            dt.utcnow.return_value = today
            retainai.send_birthday_greetings()

        recipients = [call.kwargs["to_email"] for call in send.call_args_list]
        self.assertEqual(recipients, ["avery@example.com"])
        self.assertIn("/api/email/unsubscribe?token=", send.call_args.kwargs["unsubscribe_url"])

    def test_bulk_lead_save_keeps_customer_unsubscribe_from_stale_client(self):
        stored = {
            "id": "lead-1",
            "email": "jordan@example.com",
            "email_opt_out": True,
            "email_consent_status": "withdrawn",
            "email_consent_updated_at": "2026-10-01T12:00:00+00:00",
            "email_consent_source": "customer_unsubscribe_link",
        }
        stale = {"id": "lead-1", "email": "jordan@example.com", "name": "Jordan"}
        reconsented = dict(
            stale,
            email_opt_out=False,
            email_consent_status="confirmed",
            email_consent_updated_at="2026-10-02T08:00:00.000Z",
            email_consent_source="workspace_user",
        )
        client = self._signed_client()
        with patch.object(
            retainai, "load_users", return_value={self.owner: self._active_user(self.owner)}
        ), patch.object(retainai, "load_leads", return_value={self.owner: [stored]}), patch.object(
            retainai, "load_user_leads", return_value=[stored]
        ), patch.object(
            retainai, "save_user_leads"
        ) as save:
            revision = retainai.leads_revision([stored])
            client.post("/api/leads", json={"leads": [stale], "base_revision": revision})
            saved = save.call_args.args[1][0]
            self.assertTrue(saved["email_opt_out"])
            self.assertEqual(saved["email_consent_source"], "customer_unsubscribe_link")

            client.post("/api/leads", json={"leads": [reconsented], "base_revision": revision})
            saved = save.call_args.args[1][0]
            self.assertFalse(saved["email_opt_out"])
            self.assertEqual(saved["email_consent_status"], "confirmed")

    def test_birthday_customer_mail_waits_for_a_real_business_name(self):
        self.enable_birthday_greetings()
        user = {**self._active_user(self.owner), "business": "", "businessName": "   ", "businessType": "Salon"}
        today = retainai.datetime.datetime(2026, 1, 2, 9, 0)
        lead = {"id": "a", "name": "Avery", "email": "avery@example.com", "birthday": "1990-01-02"}
        with patch.object(retainai, "load_leads", return_value={self.owner: [lead]}), patch.object(
            retainai, "load_users", return_value={self.owner: user}
        ), patch.object(retainai.datetime, "datetime", wraps=retainai.datetime.datetime) as dt, patch.object(
            retainai, "send_birthday_email", return_value=True
        ) as send, patch.object(retainai, "log_notification"):
            dt.utcnow.return_value = today
            retainai.send_birthday_greetings()
        send.assert_not_called()

    def test_birthday_mail_uses_business_name_alias_and_keeps_import_consent_gate(self):
        self.enable_birthday_greetings()
        user = {**self._active_user(self.owner), "business": "", "businessName": "New Studio"}
        today = retainai.datetime.datetime(2026, 1, 2, 9, 0)
        leads = [
            {"id": "a", "name": "Avery", "email": "avery@example.com", "birthday": "1990-01-02"},
            {"id": "b", "name": "Imported", "email": "imported@example.com", "birthday": "1990-01-02", "source": "csv", "imported_at": "2026-01-01T00:00:00Z", "email_consent_status": "unknown"},
        ]
        with patch.object(retainai, "load_leads", return_value={self.owner: leads}), patch.object(
            retainai, "load_users", return_value={self.owner: user}
        ), patch.object(retainai.datetime, "datetime", wraps=retainai.datetime.datetime) as dt, patch.object(
            retainai, "send_birthday_email", return_value=True
        ) as send, patch.object(retainai, "log_notification"):
            dt.utcnow.return_value = today
            retainai.send_birthday_greetings()
        self.assertEqual(send.call_count, 1)
        self.assertEqual(send.call_args.args[:3], ("avery@example.com", "Avery", "New Studio"))

    def test_birthday_scheduler_skips_accounts_without_access(self):
        self.enable_birthday_greetings()
        today = retainai.datetime.datetime(2026, 1, 2, 9, 0)
        lead = {"id": "a", "name": "Avery", "email": "avery@example.com", "birthday": "1990-01-02"}
        for changes in ({"status": "cancelled"}, {"status": "pending_payment"}, {"access_status": "suspended"}, {"status": "trial", "trial_start": "2000-01-01T00:00:00Z"}):
            with self.subTest(changes=changes), patch.object(retainai, "load_leads", return_value={self.owner: [lead]}), patch.object(
                retainai, "load_users", return_value={self.owner: {**self._active_user(self.owner), **changes}}
            ), patch.object(retainai.datetime, "datetime", wraps=retainai.datetime.datetime) as dt, patch.object(
                retainai, "send_birthday_email"
            ) as send:
                dt.utcnow.return_value = today
                retainai.send_birthday_greetings()
                send.assert_not_called()

    def test_confirmation_helper_does_not_send_legacy_placeholder_without_current_business(self):
        user = {**self._active_user(self.owner), "business": ""}
        appointment = {"id": "old", "user_email": self.owner, "lead_email": "avery@example.com", "business_name": "Your Business"}
        with patch.object(retainai, "load_users", return_value={self.owner: user}), patch.object(retainai, "send_email_with_template") as send, patch.object(retainai, "create_ics_file") as create_ics:
            self.assertFalse(retainai.send_appointment_confirmation_email(appointment))
        send.assert_not_called()
        create_ics.assert_not_called()

    def test_signup_requires_server_verified_terms_acceptance(self):
        client = retainai.app.test_client()
        with patch.object(retainai, "_signup_rate_limited", return_value=False):
            response = client.post(
                "/api/auth/signup",
                json={"email": "new@example.com", "password": "Valid password 123!"},
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["code"], "terms_required")

    def test_signup_rate_limit_is_bounded_per_email(self):
        retainai.rate_limit.reset()
        with retainai.app.test_request_context(
            "/api/auth/signup",
            headers={"X-Forwarded-For": "203.0.113.8"},
        ):
            for _ in range(retainai.SIGNUP_MAX_PER_EMAIL):
                self.assertFalse(retainai._signup_rate_limited("new@example.com"))
            self.assertTrue(retainai._signup_rate_limited("new@example.com"))


if __name__ == "__main__":
    unittest.main()

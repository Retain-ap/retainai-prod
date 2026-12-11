"""Synthetic end-to-end regressions for workspace-scoped customer email permission."""
import datetime
import io
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("RUN_SCHEDULER", "0")
os.environ.setdefault("SESSION_SECRET", "marketing-tests-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-marketing-data-key-with-adequate-length")

import app as api
import app_account
import storage


class MarketingPermissionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.workspace = "studio@example.test"
        self.email = "customer@example.test"
        self.users = {self.workspace: {"status": "active", "role": "owner", "org_id": self.workspace,
                                     "email": self.workspace, "business": "Studio", "mailingAddress": "10 Fiction St"}}
        for target, name, value in [(api, "load_users", lambda: self.users), (api, "DATA_ROOT", tmp.name),
                                    (storage, "DATA_ROOT", tmp.name), (storage, "USE_SQLITE", False),
                                    (storage, "LEADS_JSON", os.path.join(tmp.name, "leads.json")),
                                    (storage, "LEADS_LOCK_FILE", os.path.join(tmp.name, ".leads.lock"))]:
            swap = patch.object(target, name, value)
            swap.start()
            self.addCleanup(swap.stop)
        self.client = api.app.test_client()
        with self.client.session_transaction() as session:
            session["user_email"] = session["org_email"] = self.workspace
            session["security_version"] = 0
        self.lead = {"id": "one", "name": "Avery", "email": self.email}
        self.token = api._email_unsubscribe_token(self.workspace, "one", self.email)

    def decide(self, status, previous=None, email=None, lead_id="one"):
        return self.client.post("/api/leads/email-permission", json={
            "lead_id": lead_id, "email": email or self.email, "status": status,
            "previous": previous if previous is not None else ["unknown", ""],
        })

    def unsubscribe(self):
        return self.client.post("/api/email/unsubscribe", query_string={"token": self.token},
                                data={"List-Unsubscribe": "One-Click"})

    def test_normalization_duplicates_reimport_and_other_workspace(self):
        other = "other@example.test"
        storage.save_user_leads(self.workspace, [self.lead, dict(self.lead, id="two", email=self.email.upper())])
        storage.save_user_leads(other, [self.lead.copy()])
        self.assertEqual(self.decide("confirmed").status_code, 200)
        self.assertTrue(all(api.marketing_consent.confirmed(row) for row in storage.load_user_leads(self.workspace)))
        self.assertEqual(self.unsubscribe().status_code, 200)
        self.assertTrue(all(row["email_opt_out"] for row in storage.load_user_leads(self.workspace)))
        self.assertTrue(all(row["email_opt_out"] for row in storage._read_leads()[self.workspace]))
        self.assertFalse(storage.load_user_leads(other)[0].get("email_opt_out"))
        storage.save_user_leads(self.workspace, [])
        self.assertEqual(self.unsubscribe().status_code, 200)
        preview = self.client.post("/api/import/file/preview", data={
            "file": (io.BytesIO(("Name,Email\nAvery," + self.email.upper()).encode()), "contacts.csv"),
        }, content_type="multipart/form-data").get_json()
        response = self.client.post("/api/import/file/commit", json={
            "rows": preview["rows"], "mapping": preview["mapping"], "source": preview["format"],
        })
        self.assertEqual(response.status_code, 200)
        rows = storage.load_user_leads(self.workspace)
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0]["email_opt_out"])
        self.assertNotEqual(rows[0]["id"], "one")
        self.assertNotIn(self.email, Path(storage._permission_path()).read_text())

    def test_stale_bulk_save_future_client_date_and_changed_address_do_not_grant(self):
        storage.save_user_leads(self.workspace, [self.lead])
        self.unsubscribe()
        rows = storage.load_user_leads(self.workspace)
        old = rows[0]
        forged = dict(old, email_consent_status="confirmed", email_opt_out=False,
                      email_consent_updated_at="2099-01-01", email_consent_source="workspace_user")
        response = self.client.post("/api/leads", json={"leads": [forged],
                                                       "base_revision": storage.leads_revision(rows)})
        self.assertTrue(response.get_json()["leads"][0]["email_opt_out"])
        self.assertEqual(self.decide("confirmed").status_code, 409)
        self.assertEqual(self.decide("unknown", ["withdrawn", old["email_consent_updated_at"]]).status_code, 409)
        self.assertEqual(self.decide("confirmed", ["withdrawn", old["email_consent_updated_at"]]).status_code, 200)
        changed = dict(storage.load_user_leads(self.workspace)[0], email="different@example.test")
        storage.save_user_leads(self.workspace, [changed])
        self.assertFalse(api.marketing_consent.confirmed(storage.load_user_leads(self.workspace)[0]))
        self.assertEqual(self.decide("confirmed").status_code, 409)

    @unittest.skipUnless(os.name == "posix", "Checks production POSIX permission bits")
    def test_ledger_and_delivery_locks_are_private_and_existing_lock_is_tightened(self):
        lock_path = Path(storage.LEADS_LOCK_FILE)
        lock_path.touch(mode=0o644)
        lock_path.chmod(0o644)
        storage.save_user_leads(self.workspace, [self.lead])
        self.assertEqual(self.decide("confirmed").status_code, 200)
        with api._birthday_greeting_permission(self.workspace):
            pass
        root = Path(storage.DATA_ROOT)
        locks = [*root.glob(".marketing-locks/*.lock"), *root.glob("email_preferences.json.birthday-*.lock")]
        self.assertEqual(len(locks), 2)
        for path in [lock_path, Path(storage._permission_path()), *locks]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o600, path.name)

    def test_sqlite_contact_replacement_keeps_the_permission_partition(self):
        db = os.path.join(storage.DATA_ROOT, "contacts.db")
        with patch.object(storage, "USE_SQLITE", True), patch.object(storage, "SQLITE_PATH", db), patch.object(
            storage, "engine", None), patch.object(storage, "SessionLocal", None):
            try:
                storage.save_user_leads(self.workspace, [self.lead])
                self.assertEqual(self.decide("confirmed").status_code, 200)
                self.assertEqual(self.unsubscribe().status_code, 200)
                storage.save_user_leads(self.workspace, [])
                storage.save_user_leads(self.workspace, [dict(self.lead, id="replacement")])
                self.assertTrue(storage.load_user_leads(self.workspace)[0]["email_opt_out"])
            finally:
                if storage.engine:
                    storage.engine.dispose()

    def test_migration_before_first_deletion_and_purge_after_owner_deletion(self):
        # Bypass current writers to represent data already on disk at upgrade.
        old = dict(self.lead, email_opt_out=True, email_consent_source="customer_unsubscribe_link")
        duplicate = dict(self.lead, id="two", email_consent_status="confirmed",
                         email_consent_source="workspace_user", email_consent_updated_at="2024-01-01T00:00:00Z")
        ambiguous = dict(duplicate, id="other", email="unverified@example.test")
        storage._save_user_leads_unlocked(self.workspace, [old, duplicate, ambiguous])
        storage.save_user_leads(self.workspace, [ambiguous])
        self.assertFalse(api.marketing_consent.confirmed(storage.load_user_leads(self.workspace)[0]))
        storage.save_user_leads(self.workspace, [self.lead])
        self.assertTrue(storage.load_user_leads(self.workspace)[0]["email_opt_out"])
        with patch.object(app_account, "record_account_deletion"), patch.object(app_account, "delete_users",
            side_effect=lambda ids: [self.users.pop(key, None) for key in ids]), patch("app_square.revoke_workspace"), patch(
            "app_calendly.revoke_workspace"), patch.object(app_account, "_purge_workspace_json"):
            app_account._purge_workspace(self.workspace, self.users)
        self.assertEqual(self.unsubscribe().status_code, 200)
        self.assertNotIn(self.workspace, Path(storage._permission_path()).read_text())

    def test_withdrawal_serializes_with_a_provider_handoff(self):
        storage.save_user_leads(self.workspace, [self.lead])
        self.assertEqual(self.decide("confirmed").status_code, 200)
        entered = threading.Event()
        release = threading.Event()
        started = threading.Event()
        finished = threading.Event()
        responses = []
        def provider(**kwargs):
            entered.set()
            return release.wait(5)
        def withdraw():
            started.set()
            with api.app.test_client() as client:
                responses.append(client.post("/api/email/unsubscribe", data={"token": self.token}).status_code)
            finished.set()
        with patch.object(api, "send_email_with_template", side_effect=provider) as sender, patch.object(
            api, "SG_TEMPLATE_FOLLOWUP_LEAD", "fixture"), patch.object(api, "record_followup"), patch.object(api, "add_notification"):
            campaign = lambda: self.client.post("/api/send-ai-message", json={
                "leadId": "one", "message": "Hello", "promptType": "followup"})
            sending = threading.Thread(target=lambda: responses.append(campaign().status_code))
            sending.start()
            self.assertTrue(entered.wait(5))
            withdrawing = threading.Thread(target=withdraw)
            withdrawing.start()
            try:
                self.assertTrue(started.wait(5))
                self.assertFalse(finished.wait(0.1))
            finally:
                release.set()
                sending.join(5)
                withdrawing.join(5)
            self.assertEqual(sorted(responses), [200, 200])
            self.assertEqual(campaign().status_code, 403)
            sender.assert_called_once()

    def test_manual_and_appointment_triggered_marketing_require_fresh_permission(self):
        storage.save_user_leads(self.workspace, [self.lead])
        step = {"type": "send_email", "subject": "Check-in", "html": "<p>Hello</p>"}
        flow = {"owner": self.workspace}
        profile = {"business_name": "Studio"}
        caps = {"respect_quiet_hours": False}
        recent = (api.now_utc() - datetime.timedelta(hours=2)).isoformat()
        with patch.object(api, "send_email_with_template", return_value=True) as manual, patch.object(
            api, "send_email_sendgrid_auto", return_value=True) as automatic, patch.object(api, "record_followup"), patch.object(
            api, "add_notification"):
            for source in ("manual", "csv"):
                request = self.client.post("/api/send-ai-message", json={"leadId": "one", "message": "Hello",
                                           "email_consent_status": "confirmed", "source": source})
                self.assertEqual(request.get_json()["code"], "email_permission_required")
            for kind in ("appointment_completed", "appointment_no_show"):
                status = "completed" if kind == "appointment_completed" else "no-show"
                row = dict(self.lead, owner=self.workspace, appointments=[{"status": status, "appointment_time": recent,
                                                                          "updated_at": recent}])
                self.assertTrue(api.trigger_met({"type": kind}, row))
                run = {}
                self.assertTrue(api.execute_step(flow, step, row, run, caps, profile))
                self.assertEqual(run["_action_log"][-1]["status"], "skipped")
            manual.assert_not_called()
            automatic.assert_not_called()
            self.assertEqual(self.decide("confirmed").status_code, 200)
            row = storage.load_user_leads(self.workspace)[0]
            self.assertTrue(api.execute_step(flow, step, row, {}, caps, profile))
            automatic.assert_called_once()
            self.unsubscribe()
            run = {}
            self.assertTrue(api.execute_step(flow, step, row, run, caps, profile))
            self.assertEqual(run["_action_log"][-1]["status"], "skipped")
            automatic.assert_called_once()

    def test_automation_uses_a_saved_sender_name_or_holds_even_literal_content(self):
        storage.save_user_leads(self.workspace, [self.lead])
        self.assertEqual(self.decide("confirmed").status_code, 200)
        lead = dict(storage.load_user_leads(self.workspace)[0], owner=self.workspace)
        flow = {"owner": self.workspace}
        step = {"type": "send_email", "subject": "Checking in", "body": "Hello!"}
        caps = {"respect_quiet_hours": False}
        self.users[self.workspace]["business"] = " "
        profile = {"business_name": "  "}
        with patch.object(api, "send_email_sendgrid_auto", return_value=True) as send, patch.object(
            api, "create_notification") as notify, patch.object(api, "record_followup"), patch.object(api, "add_notification"):
            run = {}
            self.assertTrue(api.execute_step(flow, step, lead, run, caps, profile))
            self.assertEqual(run["_action_log"][-1]["status"], "blocked")
            self.assertIn("business name", notify.call_args.args[2])
            send.assert_not_called()

            step["body"] = "A note from {{business_name}}."
            self.users[self.workspace]["businessName"] = "North Studio"
            for setting, expected in [(" ", "North Studio"), ("  Studio North West  ", "Studio North West")]:
                with self.subTest(setting=setting):
                    send.reset_mock()
                    self.assertTrue(api.execute_step(flow, step, lead, {}, caps, {"business_name": setting}))
                    send.assert_called_once()
                    self.assertEqual(send.call_args.args[2:], (f"A note from {expected}.", expected))
                    self.assertEqual(send.call_args.kwargs["business_contact"], self.workspace)

    def test_marketing_unsubscribe_keeps_booking_confirmation_and_missing_sender_holds_only_email(self):
        storage.save_user_leads(self.workspace, [self.lead])
        self.unsubscribe()
        booking = {"lead_id": "one", "title": "Fitting", "appointment_time": "2030-07-01T12:00", "duration": 30}
        with patch.object(api, "load_appointments", return_value={}), patch.object(api, "save_appointments") as save, patch.object(
            api, "create_ics_file"), patch.object(api, "send_email_with_template", return_value=True) as send, patch.object(
            api, "add_notification"):
            url = "/api/appointments/" + self.workspace
            response = self.client.post(url, json=booking)
            self.assertEqual(response.status_code, 201)
            self.assertTrue(response.get_json()["confirmation_sent"])
            payload = send.call_args.kwargs
            self.assertEqual(payload["dynamic_data"]["business_address"], "10 Fiction St")
            self.assertIn("/api/email/unsubscribe?token=", payload["unsubscribe_url"])
            self.assertEqual(payload["dynamic_data"]["unsubscribe_url"], payload["unsubscribe_url"])
            self.users[self.workspace]["mailingAddress"] = ""
            held = self.client.post(url, json=booking)
            self.assertEqual(held.status_code, 201)
            self.assertEqual(held.get_json()["confirmation_reason"], "sender_address_required")
            self.assertFalse(held.get_json()["confirmation_sent"])
            send.assert_called_once()
            self.assertEqual(save.call_count, 2)

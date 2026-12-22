import datetime
import unittest

from unittest.mock import patch
import os
import tempfile
import uuid

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app  # noqa: E402


class ClientActivityTest(unittest.TestCase):
    def test_latest_actual_contact_wins(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        old = (now - datetime.timedelta(days=40)).isoformat()
        for field in ("last_inbound_at", "last_outbound_at", "last_reply_at", "last_outreach_at"):
            lead = {"last_contacted": old, "last_inbound_at": old, field: now.isoformat()}
            self.assertEqual(app._lead_status_from_dates(lead), "active", field)
        self.assertEqual(app._lead_status_from_dates({"updated_at": now.isoformat(),
            "last_contacted": "bad", "last_activity_at": now.isoformat()}), "cold")

    def test_completed_visits_only(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        visit = {"appointment_time": now.isoformat(), "status": "completed"}
        self.assertEqual(app._lead_status_from_dates({"appointments": [visit]}), "active")
        for status in ("cancelled", "no-show", "scheduled"):
            visit.update(status=status, done=True)
            self.assertEqual(app._lead_status_from_dates({"appointments": [visit]}), "cold")

    def test_scoped_appointment_lookup_and_legacy_rows(self):
        owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        users = {owner: {"email": owner, "role": "owner", "org_id": owner,
                         "status": "active", "security_version": 0}}
        now = datetime.datetime.now(datetime.timezone.utc)
        visit = {"appointment_time": now.isoformat(), "status": "completed"}
        records = {owner: [dict(visit, lead_id="a"), dict(visit, lead_email="B@example.com")],
                   "other@example.com": [dict(visit, lead_id="c")]}
        with patch.object(app, "load_users", return_value=users), patch.object(app, "load_appointments", return_value=records):
            app.save_user_leads(owner, [{"id": "a"}, {"id": "b", "email": "b@example.com"},
                                        {"id": "c", "appointments": 1}])
            client = app.app.test_client()
            with client.session_transaction() as session:
                session["user_email"] = session["org_email"] = owner
                session["security_version"] = 0
            response = client.get("/api/leads", headers={"Origin": "http://localhost:3000"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["status"] for row in response.get_json()["leads"]], ["active", "active", "cold"])

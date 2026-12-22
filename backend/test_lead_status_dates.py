"""Contact status must tolerate stored dates with a UTC offset."""

import datetime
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
import storage  # noqa: E402


def _ago(days, fmt):
    moment = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=days)
    if fmt == "z":
        return moment.strftime("%Y-%m-%dT%H:%M:%SZ")
    if fmt == "offset":
        return moment.astimezone(datetime.timezone(datetime.timedelta(hours=-5))).isoformat()
    return moment.replace(tzinfo=None).isoformat()


class LeadStatusDateTests(unittest.TestCase):
    def test_offset_naive_and_z_dates_all_classify(self):
        for fmt in ("z", "offset", "naive"):
            with self.subTest(fmt=fmt):
                self.assertEqual(retainai._lead_status_from_dates({"last_contacted": _ago(2, fmt)}), "active")
                self.assertEqual(retainai._lead_status_from_dates({"last_contacted": _ago(9, fmt)}), "warning")
                self.assertEqual(retainai._lead_status_from_dates({"last_contacted": _ago(40, fmt)}), "cold")

    def test_contact_list_loads_when_a_date_has_an_offset(self):
        owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        users = {owner: {"email": owner, "role": "owner", "org_id": owner, "status": "active", "security_version": 0}}
        with patch.object(retainai, "load_users", side_effect=lambda: users):
            storage.save_user_leads(owner, [
                {"id": "a", "name": "Ana", "email": "ana@example.com", "last_contacted": _ago(3, "offset")},
                {"id": "b", "name": "Ben", "email": "ben@example.com", "last_contacted": _ago(3, "z")},
            ])
            client = retainai.app.test_client()
            with client.session_transaction() as signed:
                signed["user_email"] = owner
                signed["org_email"] = owner
                signed["security_version"] = 0
            response = client.get("/api/leads", headers={"Origin": "http://localhost:3000"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual([lead["status"] for lead in response.get_json()["leads"]], ["active", "active"])

    def test_a_visit_known_only_by_a_shared_email_counts_for_neither_client(self):
        owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        users = {owner: {"email": owner, "role": "owner", "org_id": owner, "status": "active", "security_version": 0}}
        visits = {owner: [
            {"id": "1", "lead_email": "family@example.com", "status": "completed", "appointment_time": _ago(2, "z")},
            {"id": "2", "lead_email": "solo@example.com", "status": "completed", "appointment_time": _ago(2, "z")},
        ]}
        with patch.object(retainai, "load_users", side_effect=lambda: users), patch.object(
            retainai, "load_appointments", side_effect=lambda: visits
        ):
            storage.save_user_leads(owner, [
                {"id": "a", "name": "Ana", "email": "family@example.com"},
                {"id": "b", "name": "Ben", "email": "Family@example.com"},
                {"id": "c", "name": "Cy", "email": "solo@example.com"},
            ])
            client = retainai.app.test_client()
            with client.session_transaction() as signed:
                signed["user_email"] = signed["org_email"] = owner
                signed["security_version"] = 0
            response = client.get("/api/leads", headers={"Origin": "http://localhost:3000"})
        self.assertEqual([lead["status"] for lead in response.get_json()["leads"]], ["cold", "cold", "active"])


if __name__ == "__main__":
    unittest.main()

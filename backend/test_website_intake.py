"""Website booking requests: owner-controlled form link, safe public intake."""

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
import app_intake  # noqa: E402
import rate_limit  # noqa: E402
import storage  # noqa: E402

ORIGIN = {"Origin": "http://localhost:3000"}
WEBSITE = {"Origin": "https://juvalie.example"}


class WebsiteIntakeTests(unittest.TestCase):
    def setUp(self):
        if os.path.exists(app_intake.INTAKE_FILE):
            os.remove(app_intake.INTAKE_FILE)
        rate_limit._MEMORY.clear()
        limiter = patch.object(rate_limit, "RATE_LIMIT_DB", os.path.join(_TEST_DATA.name, f"rl-{uuid.uuid4().hex}.db"))
        limiter.start()
        self.addCleanup(limiter.stop)
        self.owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        self.other = f"other-{uuid.uuid4().hex[:8]}@example.com"
        self.member = f"member-{uuid.uuid4().hex[:8]}@example.com"
        self.users = {
            self.owner: {"email": self.owner, "role": "owner", "org_id": self.owner, "status": "active", "security_version": 0},
            self.other: {"email": self.other, "role": "owner", "org_id": self.other, "status": "active", "security_version": 0},
            self.member: {"email": self.member, "role": "member", "org_id": self.owner, "status": "active", "security_version": 0},
            f"user::{self.member}": {"email": self.member, "role": "member", "org_id": self.owner, "security_version": 0},
        }
        patcher = patch.object(retainai, "load_users", side_effect=lambda: self.users)
        patcher.start()
        self.addCleanup(patcher.stop)
        storage.save_user_leads(self.owner, [{"id": "ana", "name": "Ana", "email": "ana@example.com", "phone": "", "notes": "Weekly clean"}])
        storage.save_user_leads(self.other, [])

    def client(self, email=None):
        client = retainai.app.test_client()
        if email:
            with client.session_transaction() as signed:
                signed["user_email"] = email
                signed["org_email"] = self.owner if email == self.member else email
                signed["security_version"] = 0
        return client

    def enable(self, email=None):
        response = self.client(email or self.owner).post("/api/intake/settings", json={"action": "enable"}, headers=ORIGIN)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def submit(self, form_id, body, headers=None, **kwargs):
        return self.client().post(f"/api/intake/{form_id}", json=body, headers=headers or WEBSITE, **kwargs)

    def notifications(self, workspace=None):
        return (retainai.load_notifications() or {}).get(workspace or self.owner) or []

    def test_settings_start_off_and_only_owner_can_change_them(self):
        self.assertFalse(self.client(self.owner).get("/api/intake/settings").get_json()["enabled"])
        self.assertEqual(self.client(self.member).post("/api/intake/settings", json={"action": "enable"}, headers=ORIGIN).status_code, 403)
        self.assertEqual(self.client().get("/api/intake/settings").status_code, 401)
        settings = self.enable()
        self.assertTrue(settings["enabled"])
        self.assertIn(f"/api/intake/{settings['form_id']}", settings["endpoint"])

    def test_new_request_creates_tagged_contact_and_notification(self):
        form_id = self.enable()["form_id"]
        response = self.submit(form_id, {
            "name": "Bea Smith", "email": "Bea@Example.com", "phone": "416-555-0199",
            "service": "Deep clean", "preferred_date": "Next Friday", "message": "Two bedrooms",
        })
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")
        self.assertNotIn("Set-Cookie", response.headers)
        leads = storage.load_user_leads(self.owner)
        bea = next(lead for lead in leads if lead.get("email") == "bea@example.com")
        self.assertEqual(bea["source"], "website")
        self.assertIn("website", bea["tags"])
        self.assertIn("Deep clean", bea["notes"])
        self.assertIn("Next Friday", bea["notes"])
        self.assertNotIn("email_permission", bea)
        self.assertNotIn("marketing_consent", bea)
        self.assertEqual(storage.load_user_leads(self.other), [])
        note = self.notifications()[0]
        self.assertEqual(note["kind"], "website_request")
        self.assertIn("Bea Smith", note["subject"])
        self.assertTrue(self.client(self.owner).get("/api/intake/settings").get_json()["last_request_at"])

    def test_repeat_request_updates_existing_contact_without_overwriting(self):
        form_id = self.enable()["form_id"]
        self.submit(form_id, {"name": "Someone Else", "email": "ana@example.com", "phone": "905 555 0100", "service": "Move-out"})
        leads = storage.load_user_leads(self.owner)
        self.assertEqual(len(leads), 1)
        ana = leads[0]
        self.assertEqual(ana["name"], "Ana")
        self.assertEqual(ana["phone"], "905 555 0100")
        self.assertTrue(ana["notes"].startswith("Website request"))
        self.assertIn("Weekly clean", ana["notes"])
        self.assertEqual(len(ana["website_requests"]), 1)
        self.assertIn("new request", ana["tags"])

    def test_accepts_the_juvalie_website_field_names(self):
        form_id = self.enable()["form_id"]
        body = {"name": "Fay", "phone": "416 555 0177", "email": "fay@example.com", "service": "Regular clean",
                "size": "2 bed condo", "preferredDate": "2026-12-20", "area": "Oakville", "message": "Has a cat",
                "source": "website", "submittedAt": "2026-12-12T02:00:00Z"}
        self.assertEqual(self.submit(form_id, body).status_code, 200)
        fay = next(lead for lead in storage.load_user_leads(self.owner) if lead.get("email") == "fay@example.com")
        for text in ("Regular clean", "2 bed condo", "2026-12-20", "Oakville", "Has a cat"):
            self.assertIn(text, fay["notes"])

    def test_phone_only_request_matches_by_phone(self):
        form_id = self.enable()["form_id"]
        self.submit(form_id, {"name": "Cy", "phone": "(416) 555-0123"})
        self.submit(form_id, {"name": "Cy", "phone": "+1 416 555 0123", "service": "Office"})
        cys = [lead for lead in storage.load_user_leads(self.owner) if lead.get("name") == "Cy"]
        self.assertEqual(len(cys), 1)
        self.assertEqual(len(cys[0]["website_requests"]), 2)

    def test_validation_and_unknown_or_disabled_forms(self):
        form_id = self.enable()["form_id"]
        self.assertEqual(self.submit(form_id, {"email": "x@example.com"}).status_code, 400)
        self.assertEqual(self.submit(form_id, {"name": "X"}).status_code, 400)
        self.assertEqual(self.submit(form_id, {"name": "X", "email": "not-an-email"}).status_code, 400)
        self.assertEqual(self.submit("short", {"name": "X", "email": "x@example.com"}).status_code, 404)
        self.assertEqual(self.submit("A" * 24, {"name": "X", "email": "x@example.com"}).status_code, 404)
        self.client(self.owner).post("/api/intake/settings", json={"action": "disable"}, headers=ORIGIN)
        self.assertEqual(self.submit(form_id, {"name": "X", "email": "x@example.com"}).status_code, 404)

    def test_rotate_invalidates_old_link(self):
        old = self.enable()["form_id"]
        new = self.client(self.owner).post("/api/intake/settings", json={"action": "rotate"}, headers=ORIGIN).get_json()["form_id"]
        self.assertNotEqual(old, new)
        self.assertEqual(self.submit(old, {"name": "X", "email": "x@example.com"}).status_code, 404)
        self.assertEqual(self.submit(new, {"name": "X", "email": "x@example.com"}).status_code, 200)

    def test_honeypot_is_accepted_silently_and_stores_nothing(self):
        form_id = self.enable()["form_id"]
        response = self.submit(form_id, {"name": "Bot", "email": "bot@example.com", "website": "http://spam"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(storage.load_user_leads(self.owner)), 1)
        self.assertEqual(self.notifications(), [])

    def test_per_ip_rate_limit(self):
        form_id = self.enable()["form_id"]
        headers = dict(WEBSITE, **{"CF-Connecting-IP": "203.0.113.9"})
        codes = [self.submit(form_id, {"name": f"P{i}", "email": f"p{i}@example.com"}, headers=headers).status_code for i in range(7)]
        self.assertEqual(codes[:5], [200] * 5)
        self.assertEqual(codes[5:], [429, 429])

    def test_form_encoded_posts_and_preflight(self):
        form_id = self.enable()["form_id"]
        response = self.client().post(f"/api/intake/{form_id}", data={"name": "Dee", "email": "dee@example.com"}, headers=WEBSITE)
        self.assertEqual(response.status_code, 200)
        preflight = self.client().options(f"/api/intake/{form_id}", headers=WEBSITE)
        self.assertEqual(preflight.status_code, 204)
        self.assertEqual(preflight.headers["Access-Control-Allow-Origin"], "*")

    def test_fields_are_trimmed_and_limited(self):
        form_id = self.enable()["form_id"]
        self.submit(form_id, {"name": "  Eve\x00  ", "email": "eve@example.com", "message": "x" * 5000})
        eve = next(lead for lead in storage.load_user_leads(self.owner) if lead.get("email") == "eve@example.com")
        self.assertEqual(eve["name"], "Eve")
        self.assertLess(len(eve["notes"]), 1700)

    def test_other_routes_still_reject_untrusted_origins(self):
        response = self.client(self.owner).post("/api/intake/settings", json={"action": "enable"}, headers=WEBSITE)
        self.assertEqual(response.status_code, 403)

    def test_account_purge_list_includes_form_link(self):
        import app_account

        self.assertIn("website_intake.json", app_account._WORKSPACE_JSON_FILES)


if __name__ == "__main__":
    unittest.main()

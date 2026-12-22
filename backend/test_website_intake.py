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
WEBSITE = {"Origin": "https://booking.example"}


class WebsiteIntakeTests(unittest.TestCase):
    def setUp(self):
        if os.path.exists(app_intake.INTAKE_FILE):
            os.remove(app_intake.INTAKE_FILE)
        rate_limit._MEMORY.clear()
        schema = patch.object(rate_limit, "_SCHEMA_READY", False)
        schema.start()
        self.addCleanup(schema.stop)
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

    def test_repeat_request_keeps_submitted_details_separate_from_saved_profile(self):
        form_id = self.enable()["form_id"]
        self.submit(form_id, {"name": "Ana", "email": "ana@example.com", "phone": "4165551111"})
        submitted = {"name": "Annie", "email": "ana@example.com", "phone": "4165552222"}
        self.submit(form_id, submitted)
        contact, = storage.load_user_leads(self.owner)
        self.assertEqual((contact["name"], contact["phone"]), ("Ana", "4165551111"))
        newest, prior = contact["website_requests"]
        self.assertEqual({key: newest[key] for key in submitted}, submitted)
        self.assertEqual(prior["phone"], "4165551111")

    def test_accepts_camel_case_website_fields(self):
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

    def test_owner_queue_done_and_repeat_stay_in_the_routed_workspace(self):
        form_id = self.enable()["form_id"]
        owner = self.client(self.owner)
        other = self.client(self.other)
        payload = {"name": "Fixture", "email": "fixture@example.invalid", "area": "Sample",
                   "size": "Studio", "preferredDate": "2027-01-04", "service": "Regular"}
        with patch.object(retainai, "send_email_with_template") as mail:
            self.assertEqual(self.submit(form_id, payload).status_code, 200)
            snapshot = owner.get("/api/leads").get_json()
            lead = next(row for row in snapshot["leads"] if row.get("source") == "website")
            self.assertIn("new request", lead["tags"])
            self.assertIn("Sample", lead["website_requests"][0]["note"])
            lead["tags"].remove("new request")
            lead["request_handled_at"] = app_intake._iso(app_intake._now())
            done = owner.post("/api/leads", headers=ORIGIN, json={
                "leads": snapshot["leads"], "base_revision": snapshot["revision"],
            })
            self.assertEqual(done.status_code, 200)
            self.assertFalse(any("new request" in row.get("tags", []) for row in owner.get("/api/leads").get_json()["leads"]))
            self.assertEqual(self.submit(form_id, dict(payload, service="Office")).status_code, 200)
            queue = [row for row in owner.get("/api/leads").get_json()["leads"] if "new request" in row.get("tags", [])]
            self.assertEqual([row["id"] for row in queue], [lead["id"]])
            self.assertEqual(len(queue[0]["website_requests"]), 2)
            self.assertIn("Office", queue[0]["website_requests"][0]["note"])
            self.assertEqual(other.get("/api/leads").get_json()["leads"], [])
            self.assertEqual(self.notifications(self.other), [])
            self.assertEqual([note["lead_id"] for note in self.notifications()], [lead["id"]] * 2)
            mail.assert_not_called()

    def test_shared_phone_with_different_email_does_not_misdirect_a_reply(self):
        contacts = [{"name": "Original", "phone": "4165550100", "email": "original@example.invalid"}]
        fields = app_intake._fields({"name": "New", "phone": "4165550100", "email": "new@example.invalid"})
        saved, created = app_intake.merge_request(contacts, fields, "2026-12-12T02:00:00Z")
        self.assertTrue(created)
        self.assertEqual(saved["email"], fields["email"])
        self.assertNotIn("website_requests", contacts[0])

    def test_household_stays_separate_when_phone_shared_and_contacts_return(self):
        form_id = self.enable()["form_id"]
        def request(name, email, service):
            return self.submit(form_id, {"name": name, "email": email, "service": service,
                                         "phone": "416-555-0100"}).status_code
        self.assertEqual(request("Alex", "alex@example.invalid", "First"), 200)
        self.assertEqual(request("Blair", "blair@example.invalid", "Second"), 200)
        self.assertEqual(request("Blair", "BLAIR@example.invalid", "Third"), 200)
        self.assertEqual(request("Alex", "alex@example.invalid", "Fourth"), 200)
        self.assertEqual(request("Casey", "", "Ambiguous"), 200)
        saved = {row["name"]: row for row in storage.load_user_leads(self.owner) if row.get("source") == "website"}
        self.assertEqual(set(saved), {"Alex", "Blair", "Casey"})
        for name, expected in (("Alex", ["Fourth", "First"]), ("Blair", ["Third", "Second"]), ("Casey", ["Ambiguous"])):
            row = saved[name]
            self.assertEqual([entry["note"].split("Service: ")[1] for entry in row["website_requests"]], expected)
            self.assertEqual(row["email"], "" if name == "Casey" else name.lower() + "@example.invalid")
        self.assertEqual(storage.load_user_leads(self.other), [])

    def test_stale_done_and_late_browser_retry_do_not_hide_a_newer_message(self):
        form_id = self.enable()["form_id"]
        owner = self.client(self.owner)
        first = {"name": "Ana", "email": "ana@example.com", "service": "First", "submittedAt": "2026-12-15T13:00:00.000Z"}
        second = dict(first, service="Second", submittedAt="2026-12-15T13:01:00.000Z")
        self.assertEqual(self.submit(form_id, first).status_code, 200)
        stale = owner.get("/api/leads").get_json()
        stale["leads"][0]["tags"].remove("new request")
        stale["leads"][0]["request_handled_at"] = "2026-12-15T13:02:00Z"
        self.assertEqual(self.submit(form_id, second).status_code, 200)
        result = owner.post("/api/leads", headers=ORIGIN, json={"leads": stale["leads"], "base_revision": stale["revision"]})
        self.assertEqual(result.status_code, 409)
        current = owner.get("/api/leads").get_json()
        self.assertIn("new request", current["leads"][0]["tags"])
        self.assertEqual(len(current["leads"][0]["website_requests"]), 2)
        self.assertEqual(self.submit(form_id, first).status_code, 200)
        refreshed = owner.get("/api/leads").get_json()
        requests = refreshed["leads"][0]["website_requests"]
        self.assertEqual(len(requests), 2)
        self.assertIn("Second", requests[0]["note"])
        self.assertEqual(refreshed["revision"], current["revision"])
        self.assertEqual(len(self.notifications()), 2)

    def test_simultaneous_delivery_of_one_timestamped_request_is_idempotent(self):
        import concurrent.futures
        form_id = self.enable()["form_id"]
        body = {"name": "Ana", "email": "ana@example.com", "service": "Single", "submittedAt": "2026-12-15T13:00:00.000Z"}
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.submit(form_id, body).status_code, range(2)))
        self.assertEqual(results, [200, 200])
        self.assertEqual(len(storage.load_user_leads(self.owner)[0]["website_requests"]), 1)
        self.assertEqual(len(self.notifications()), 1)

    def test_deliberate_repeat_and_modified_details_are_distinct(self):
        form_id = self.enable()["form_id"]
        first = {"name": "Ana", "email": "ana@example.com", "service": "Same", "submittedAt": "2026-12-15T13:00:00.000Z"}
        for message in (first, dict(first, submittedAt="2026-12-15T13:02:00.000Z"), dict(first, service="Different"),
                        dict(first, submittedAt=""), dict(first, submittedAt="")):
            self.assertEqual(self.submit(form_id, message).status_code, 200)
        self.assertEqual(len(storage.load_user_leads(self.owner)[0]["website_requests"]), 5)

    def test_retry_after_done_is_silent_but_a_new_request_reopens_the_queue(self):
        form_id = self.enable()["form_id"]
        owner = self.client(self.owner)
        first = {"name": "Ana", "email": "ana@example.com", "service": "Same", "submittedAt": "2026-12-15T13:00:00Z"}
        self.assertEqual(self.submit(form_id, first).status_code, 200)
        snapshot = owner.get("/api/leads").get_json()
        snapshot["leads"][0]["tags"].remove("new request")
        snapshot["leads"][0]["request_handled_at"] = "2026-12-15T13:03:00Z"
        done = owner.post("/api/leads", headers=ORIGIN, json={"leads": snapshot["leads"], "base_revision": snapshot["revision"]})
        self.assertEqual(done.status_code, 200)
        self.assertEqual(self.submit(form_id, first).status_code, 200)
        self.assertNotIn("new request", storage.load_user_leads(self.owner)[0]["tags"])
        self.assertEqual(len(self.notifications()), 1)
        self.assertEqual(self.submit(form_id, dict(first, submittedAt="2026-12-15T14:00:00Z")).status_code, 200)
        self.assertIn("new request", storage.load_user_leads(self.owner)[0]["tags"])
        self.assertEqual(len(self.notifications()), 2)

    def test_invalid_input_does_not_use_the_workspace_quota(self):
        form_id = self.enable()["form_id"]
        with patch.object(app_intake, "FORM_LIMIT", 1):
            self.assertEqual(self.submit(form_id, {"name": "Invalid"}).status_code, 400)
            valid = {"name": "Test", "phone": "4165550100"}
            self.assertEqual(self.submit(form_id, valid).status_code, 200)
            self.assertEqual(self.submit(form_id, valid).status_code, 429)
        self.assertFalse(rate_limit._MEMORY)

    def test_website_contacts_do_not_start_unsolicited_follow_up(self):
        now = app_intake._now()
        lead, _ = app_intake.merge_request([], app_intake._fields({
            "name": "Fixture", "email": "fixture@example.invalid",
        }), app_intake._iso(now))
        self.assertFalse(retainai.trigger_met({"type": "new_lead"}, lead))
        with patch.object(retainai, "now_utc", return_value=now + app_intake.dt.timedelta(days=7)):
            self.assertFalse(retainai.trigger_met({"type": "no_reply"}, lead))
        self.assertTrue(retainai.trigger_met({"type": "new_lead"}, dict(lead, source="manual")))

    def test_inactive_workspace_cannot_accept_a_request(self):
        form_id = self.enable()["form_id"]
        self.users[self.owner]["status"] = "inactive"
        response = self.submit(form_id, {"name": "Test", "email": "test@example.invalid"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(len(storage.load_user_leads(self.owner)), 1)
        self.assertEqual(self.notifications(), [])

    def test_disabled_link_is_rechecked_before_writing(self):
        form_id = self.enable()["form_id"]
        find = app_intake._find_workspace

        def disable_after_lookup(key):
            owner = find(key)
            app_intake.revoke_workspace(owner)
            return owner

        with patch.object(app_intake, "_find_workspace", side_effect=disable_after_lookup):
            response = self.submit(form_id, {"name": "Test", "email": "test@example.invalid"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(len(storage.load_user_leads(self.owner)), 1)

    def test_preserves_full_contact_notes_when_the_combined_text_would_be_too_long(self):
        existing = "a" * 4990 + "keep this"
        lead = {"name": "Example", "phone": "4165550100", "notes": existing}
        fields = app_intake._fields({"name": "Example", "phone": "4165550100", "service": "Office"})
        saved, created = app_intake.merge_request([lead], fields, "2026-12-12T02:00:00Z")
        self.assertFalse(created)
        self.assertEqual(saved["notes"], existing)
        self.assertIn("Office", saved["website_requests"][0]["note"])

    def test_alert_failure_does_not_ask_for_a_second_copy_of_a_saved_request(self):
        form_id = self.enable()["form_id"]
        with patch.object(retainai, "add_notification", side_effect=OSError("fixture")):
            response = self.submit(form_id, {"name": "Test", "email": "test@example.invalid"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("new request", storage.load_user_leads(self.owner)[-1]["tags"])

    def test_rejects_unusable_contact_details(self):
        for fields in ({"phone": "-------"}, {"email": "a" * 245 + "@example.invalid"},
                       {"phone": "+1 416 555 0199" + "2" * 30}):
            self.assertTrue(app_intake.validate(app_intake._fields({"name": "Fixture", **fields})))

    def test_account_purge_list_includes_form_link(self):
        import app_account

        self.assertIn("website_intake.json", app_account._WORKSPACE_JSON_FILES)


if __name__ == "__main__":
    unittest.main()

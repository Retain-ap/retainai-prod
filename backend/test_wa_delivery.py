"""Signed, offline WhatsApp routing and delivery checks."""
import hmac
import json
import os
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault("RUN_SCHEDULER", "0")
_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)

import app as a


class WhatsAppTests(unittest.TestCase):
    owner = "studio@example.test"
    other = "shop@example.test"
    number = "14165550101"

    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.users = {k: dict(email=k, role="owner", org_id=k, status="active")
                      for k in (self.owner, self.other)}
        self.contacts = {k: [dict(id="one", phone=self.number, owner=k)] for k in self.users}
        self.enterContext(patch.multiple(
            a, DATA_ROOT=root, WHATSAPP_PHONE_ID="shared", WHATSAPP_TOKEN="fake",
            APP_SECRET="test", load_users=lambda: self.users, load_leads=lambda: self.contacts,
            save_user_leads=Mock(), add_notification=Mock(), _MSG_CACHE={},
            **{key: os.path.join(root, key) for key in (
                "WA_WEBHOOK_EVENTS_FILE", "WA_UNMATCHED_FILE", "CHAT_FILE", "STATUS_FILE")}
        ))
        self.client = a.app.test_client()
        with self.client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, security_version=0)
        self.now = int(time.time())

    def incoming(self, receiver, mid, text="Private", stamp=None):
        message = {"from": self.number, "type": "text", "id": mid, "text": {"body": text},
                   "timestamp": str(stamp or self.now)}
        value = dict(metadata=dict(phone_number_id=receiver), messages=[message])
        raw = json.dumps(dict(object="whatsapp_business_account",
                              entry=[dict(changes=[dict(value=value)])])).encode()
        response = self.client.post("/api/whatsapp/webhook", data=raw, content_type="application/json",
                                    headers={"X-Hub-Signature-256": "sha256=" + hmac.digest(b"test", raw, "sha256").hex()})
        self.assertEqual(response.status_code, 200)

    def evidence(self, workspace, age=60):
        return dict(user_email=workspace, lead_id="one", to=self.number, phone_number_id="shared",
                    time=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(self.now-age)))

    def reconcile(self):
        return self.client.post("/api/whatsapp/reconcile", json={"lead_id": "one"}).json["matched_count"]

    def test_unknown_duplicate_and_ambiguous_are_private(self):
        self.incoming("unknown", "x")
        self.incoming("shared", "y")
        a.save_statuses({"1": self.evidence(self.owner), "2": self.evidence(self.other, 120)})
        self.incoming("shared", "z")
        a.save_statuses({"1": self.evidence(self.owner, 86401), "2": self.evidence(self.other, 90000)})
        self.incoming("shared", "old")
        for user in self.users.values():
            user["wa_phone_id"] = "duplicate"
        self.incoming("duplicate", "d")
        self.assertFalse(a.load_chats())
        self.assertEqual(len(a.load_wa_unmatched()), 5)
        self.users[self.owner]["wa_phone_id"] = "unknown"
        self.assertEqual(self.reconcile(), 0)
        self.assertEqual(self.client.get("/api/whatsapp/inbound-health").json["recent_unmatched"], [])

    def test_unique_shared_and_dedicated(self):
        a.save_statuses({"1": self.evidence(self.other)})
        self.incoming("shared", "shared-id")
        self.users[self.owner]["wa_phone_id"] = "own"
        self.incoming("own", "own-id")
        self.assertEqual(a.load_chats()[self.other]["one"][0]["id"], "shared-id")
        self.assertEqual(a.load_chats()[self.owner]["one"][0]["id"], "own-id")

    def connected(self):
        self.users[self.owner].update(wa_phone_id="own", wa_access_token_encrypted=a._encrypt_mfa_secret("fake"))
        self.enterContext(patch.object(a, "wa_resolve_waba_id", return_value="waba"))
        self.enterContext(patch.object(a, "within_24h", return_value=True))
        return self.enterContext(patch.object(a.pyrequests, "post", return_value=Mock(
            status_code=200, json=lambda: {"messages": [{"id": "out"}]})))

    def send(self):
        return self.client.post("/api/whatsapp/send", json=dict(to=self.number, lead_id="one", message="Hi"))

    def test_stop_survives_replay_reordering_and_replacement(self):
        post = self.connected()
        for mid, body, age in [("start", "START", 10), ("stop", "STOP", 2),
                               ("start", "START", 10), ("late", "START", 4), ("tie", "START", 2)]:
            self.incoming("own", mid, body, self.now-age)
        self.assertTrue(self.contacts[self.owner][0]["wa_opt_out"])
        self.contacts[self.owner] = [dict(id="one", phone="416-555-0101")]
        post.reset_mock()
        self.assertEqual(self.send().status_code, 403)
        post.assert_not_called()
        self.incoming("own", "resume", "START")
        self.assertEqual(self.send().status_code, 200)

    def test_the_conversation_says_whether_the_client_may_be_written_to(self):
        self.connected()

        def permission():
            data = self.client.get("/api/whatsapp/messages?lead_id=one").json
            return data["wa_opt_out"], data["wa_opt_out_number"]

        self.assertEqual(permission(), (False, ""))
        self.incoming("own", "stop", "STOP")
        self.assertEqual(permission(), (True, self.number))
        self.incoming("own", "resume", "START", self.now+1)
        self.assertEqual(permission(), (False, self.number))

    def test_reconcile_stop_and_late_automation_check(self):
        post = self.connected()
        lead = self.contacts[self.owner].pop()
        self.incoming("own", "stop", "STOP")
        self.contacts[self.owner].append(lead)
        self.assertEqual(self.reconcile(), 1)
        self.assertTrue(lead["wa_opt_out"])
        self.assertEqual(self.send().status_code, 403)
        self.incoming("own", "resume", "START", self.now+1)

        def during(*args):
            self.incoming("own", "last", "STOP", self.now+2)
            post.reset_mock()
            return True

        with patch.object(a, "within_24h", side_effect=during):
            a.send_whatsapp_with_window({}, {"text": "Hi"}, dict(lead), {},
                                        {"respect_quiet_hours": False}, {})
        post.assert_not_called()

    def test_abandoned_chat_lock_and_failed_save(self):
        self.connected()
        with open(a.CHAT_FILE + ".append.lock", "w"):
            pass
        self.incoming("own", "in")
        with patch.object(a, "save_chats", side_effect=OSError()):
            reply = self.send().json
        self.assertTrue(reply["ok"])
        self.assertFalse(reply["saved"])
        self.assertIn("sent", reply["warning"].lower())
        self.assertEqual(a.load_statuses()["out"]["user_email"], self.owner)

    @unittest.skipUnless(os.name == "posix", "Requires real flock")
    def test_dead_worker_releases_lock(self):
        import subprocess
        import sys
        code = ("import fcntl,sys,time; f=open(sys.argv[1],'a'); "
                "fcntl.flock(f,fcntl.LOCK_EX); print('locked',flush=True); time.sleep(30)")
        with subprocess.Popen([sys.executable, "-c", code, a.CHAT_FILE + ".append.lock"],
                              stdout=subprocess.PIPE) as worker:
            try:
                self.assertEqual(worker.stdout.readline().strip(), b"locked")
            finally:
                worker.kill()
                worker.wait()
        self.connected()
        self.incoming("own", "in")
        self.assertTrue(self.send().json["saved"])
        self.assertEqual(len(a.load_chats()[self.owner]["one"]), 2)

    def test_no_platform_fallback_without_shared_conversation(self):
        post = self.enterContext(patch.object(a.pyrequests, "post", return_value=Mock(status_code=200)))
        self.enterContext(patch.object(a, "within_24h", return_value=True))
        a.save_statuses({"other": self.evidence(self.other)})
        self.assertFalse(a.wa_credentials(self.owner)["token"])
        self.assertEqual(self.send().status_code, 409)
        post.assert_not_called()
        self.assertEqual(a.wa_env(self.other), ("fake", "shared"))
        self.users[self.other]["wa_phone_id"] = "partial"
        self.assertFalse(a.wa_credentials(self.other)["token"])

    def test_legacy_status_with_matching_provider_event(self):
        receipt = self.evidence(self.owner)
        receipt.pop("phone_number_id")
        a.save_statuses({"accepted": receipt})
        a.save_wa_webhook_events([dict(kind="status", phone_number_id="shared", message_id="accepted")])
        self.assertEqual(a.wa_env(self.owner), ("fake", "shared"))
        self.incoming("shared", "reply")
        self.assertEqual(a.load_chats()[self.owner]["one"][0]["id"], "reply")

    def test_legacy_replayed_start_cannot_lift_an_existing_flag(self):
        post = self.connected()
        self.contacts[self.owner][0]["wa_opt_out"] = True
        a.save_chats({self.owner: {"one": [dict(id="old-start", text="START", direction="inbound")]}})
        self.incoming("own", "old-start", "START", self.now-120)
        self.assertEqual(self.send().status_code, 403)
        post.assert_not_called()

    def test_stop_is_scoped_to_number_and_workspace_including_templates(self):
        post = self.connected()
        self.contacts[self.owner][0]["whatsapp"] = "14165550202"
        self.incoming("own", "stop", "STOP")
        with self.assertRaises(a.wa_delivery.Blocked):
            a.wa_send_template(self.number, "notice", "en", workspace_email=self.owner)
        post.assert_not_called()
        self.users[self.other].update(wa_phone_id="other", wa_access_token_encrypted=a._encrypt_mfa_secret("other"))
        a.wa_send_text(self.number, "Other", self.other)
        a.wa_send_text("14165550202", "Second number", self.owner)
        self.assertEqual(post.call_count, 2)

    def test_a_template_written_with_names_is_filled_in_by_name(self):
        post = self.connected()
        def sent(text, values):
            meta = a.wa_extract_template_metadata({"name": "notice", "language": "en", "status": "APPROVED",
                                                   "components": [{"type": "BODY", "text": text}]})
            a.wa_send_template(self.number, "notice", "en", values, len(values), self.owner, a._wa_parameter_names(meta))
            return post.call_args.kwargs["json"]["template"]["components"][0]["parameters"]
        self.assertEqual(sent("Hi {{first_name}}, {{business}} has openings.", ["Lily", "Maple Hair"]), [
            {"type": "text", "text": "Lily", "parameter_name": "first_name"},
            {"type": "text", "text": "Maple Hair", "parameter_name": "business"}])
        self.assertEqual(sent("Hi {{1}}.", ["Lily"]), [{"type": "text", "text": "Lily"}])

    def test_a_template_stays_known_as_one_whoever_sent_it(self):
        post = self.connected()
        notice = {"name": "notice", "language": "en", "status": "APPROVED",
                  "components": [{"type": "BODY", "text": "Hi {{1}}, we have openings."}]}
        def kinds():
            return [row.get("type") for row in self.client.get("/api/whatsapp/messages?lead_id=one").json["messages"]]
        self.send()
        with patch.object(a, "within_24h", return_value=False), patch.object(
                a.pyrequests, "get", return_value=Mock(status_code=200, json=lambda: {"data": [notice]})):
            post.return_value.json = lambda: {"messages": [{"id": "by-hand"}]}
            sent = self.client.post("/api/whatsapp/send", json=dict(
                to=self.number, lead_id="one", template_name="notice", language_code="en", template_params=["Lily"]))
            self.assertEqual(sent.status_code, 200, sent.data)
            post.return_value.json = lambda: {"messages": [{"id": "by-automation"}]}
            with patch.object(a, "choose_wa_template",
                              return_value=("notice", "en", 1, a.wa_extract_template_metadata(notice))):
                a.send_whatsapp_with_window({}, {"text": "Hi", "template": {"params": ["Lily"]}},
                                            dict(self.contacts[self.owner][0]), {}, {"respect_quiet_hours": False}, {})
        self.assertEqual(kinds(), ["text", "template", "template"])
        self.assertEqual(a.load_chats()[self.owner]["one"][1]["text"], "Hi Lily, we have openings.")
        # Rows saved without their kind are known by the receipt of the send.
        a.save_chats({self.owner: {"one": [dict(id=mid, direction="outbound", text="Hi")
                                          for mid in ("out", "by-hand", "by-automation", "before-receipts")]}})
        a._MSG_CACHE.clear()
        self.assertEqual(kinds(), [None, "template", "template", None])

    def test_accepted_but_disk_unavailable(self):
        self.connected()
        with patch.object(a, "save_chats", side_effect=OSError()), patch.object(a, "add_notification", side_effect=OSError()):
            response = self.send()
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json["saved"])

    def test_only_workspace_that_ever_wrote_gets_a_late_reply(self):
        a.save_statuses({"1": self.evidence(self.owner, 5 * 86400)})
        self.incoming("shared", "late")
        self.assertEqual([row["id"] for row in a.load_chats()[self.owner]["one"]], ["late"])
        self.assertNotIn(self.other, a.load_chats())

    def test_stop_on_shared_number_reaches_every_workspace_that_wrote(self):
        post = self.connected()
        self.users[self.owner].pop("wa_phone_id")
        self.users[self.owner].pop("wa_access_token_encrypted")
        a.save_statuses({"1": self.evidence(self.owner, 5 * 86400), "2": self.evidence(self.other, 3 * 86400)})
        self.incoming("shared", "stop", "stop")
        for workspace in self.users:
            self.assertTrue(self.contacts[workspace][0]["wa_opt_out"], workspace)
            with self.assertRaises(a.wa_delivery.Blocked):
                a.wa_send_text(self.number, "Hi", workspace)
        self.assertEqual(self.send().status_code, 403)
        post.assert_not_called()

    def test_stop_from_another_spelling_of_the_number_blocks_the_saved_one(self):
        post = self.connected()
        for saved, sender in (("+52 55 1234 5678", "5215512345678"), ("07911123456", "447911123456")):
            with self.subTest(saved=saved):
                self.contacts[self.owner] = [dict(id="one", phone=saved)]
                self.number = sender
                self.incoming("own", f"stop-{sender}", "STOP")
                self.assertTrue(self.contacts[self.owner][0]["wa_opt_out"])
                self.number = saved
                self.assertEqual(self.send().status_code, 403)
        post.assert_not_called()

    def test_start_from_another_country_does_not_lift_a_stop(self):
        self.connected()
        self.incoming("own", "stop", "STOP")
        self.number = "524165550101"
        self.incoming("own", "start", "START", self.now + 1)
        self.assertTrue(self.contacts[self.owner][0]["wa_opt_out"])
        self.number = "14165550101"
        self.assertEqual(self.send().status_code, 403)

    def test_stop_still_counts_when_the_client_is_deleted_and_added_again(self):
        self.connected()
        self.contacts[self.owner].clear()
        self.number = "5215512345678"
        self.incoming("own", "stop", "STOP")
        self.contacts[self.owner].append(dict(id="one", phone="+52 55 1234 5678"))
        self.number = "+52 55 1234 5678"
        self.assertEqual(self.send().status_code, 403)

    def test_reply_from_a_phone_saved_twice_joins_the_latest_conversation(self):
        self.connected()
        self.contacts[self.owner].append(dict(id="two", phone="416-555-0101"))
        a.save_chats({self.owner: {"two": [dict(id="out", direction="outbound", time="2026-12-01T10:00:00Z")]}})
        self.incoming("own", "reply", "I want to book")
        self.assertEqual(a.load_chats()[self.owner]["two"][-1]["id"], "reply")
        self.assertNotIn("one", a.load_chats()[self.owner])
        for contact in self.contacts[self.owner]:
            self.assertTrue(a.should_auto_stop({}, contact, {"created_at": "2026-12-01T10:00:00Z"}), contact["id"])

    def test_message_from_an_unsaved_number_tells_its_workspace(self):
        self.connected()
        self.contacts[self.owner].clear()
        self.incoming("own", "new", "Do you have time today?")
        self.assertEqual(a.add_notification.call_args.kwargs["user_email"], self.owner)
        self.assertEqual(self.client.get("/api/whatsapp/inbound-health").json["unmatched_count"], 1)
        self.contacts[self.owner].append(dict(id="one", phone=self.number))
        self.assertEqual(self.reconcile(), 1)
        self.assertEqual(self.client.get("/api/whatsapp/inbound-health").json["unmatched_count"], 0)

    def test_shared_number_is_kept_from_records_without_a_phone_id(self):
        receipt = self.evidence(self.owner)
        receipt.pop("phone_number_id")
        a.save_statuses({"old": receipt})
        self.assertEqual(a.wa_env(self.owner), ("fake", "shared"))
        a.save_statuses({})
        self.assertFalse(a.wa_credentials(self.owner)["token"])
        a.save_chats({self.owner: {"one": [dict(id="waauto_1", direction="outbound", status="automation_sent",
                                                time=receipt["time"])]}})
        self.assertEqual(a.wa_env(self.owner), ("fake", "shared"))
        self.users[self.owner]["wa_disconnected"] = True
        self.assertFalse(a.wa_credentials(self.owner)["token"])

    def test_workspace_that_saved_the_shared_number_still_works(self):
        self.users[self.owner].update(wa_phone_id="shared", wa_access_token_encrypted=a._encrypt_mfa_secret("mine"))
        self.assertEqual(a.wa_env(self.owner), ("mine", "shared"))
        self.incoming("shared", "reply")
        self.assertEqual(a.load_chats()[self.owner]["one"][0]["id"], "reply")

    def test_only_verified_connections_can_route_during_setup(self):
        import copy
        def save(users):
            self.users.update(copy.deepcopy(users))
        def validate(*args, **kwargs):
            self.incoming("pending", "test")
            return Mock(ok=False, content=True, json=lambda: {})
        initial = self.users
        with patch.object(a, "load_users", side_effect=lambda: copy.deepcopy(initial)), \
                patch.object(a, "save_users", side_effect=save), patch.object(a.pyrequests, "get", side_effect=validate):
            response = self.client.post("/api/integrations/whatsapp", json={
                "phone_id": "pending", "access_token": "fake", "waba_id": "fake"})
        self.assertEqual(response.status_code, 422)
        self.assertFalse(a.load_chats())

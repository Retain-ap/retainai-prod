"""A manual follow-up that was actually sent is recorded on the contact.

The rebooking list uses the contact time to stop showing a customer the owner
has just followed up with. Nothing here sends automatically: only a successful
owner-initiated send (or the owner marking the contact) records it.
"""

import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch


_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402

ORIGIN = {"Origin": "http://localhost:3000"}


class ContactRecordingTests(unittest.TestCase):
    def setUp(self):
        self.owner = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        self.users = {self.owner: {"email": self.owner, "role": "owner", "org_id": self.owner, "status": "active",
                                   "security_version": 0, "name": "Morgan", "business": "North Star Studio", "mailingAddress": "1 Main St, Toronto ON"}}
        patchers = [patch.object(retainai, "load_users", side_effect=lambda: self.users),
                    patch.object(retainai, "SG_TEMPLATE_FOLLOWUP_LEAD", "template-followup"),
                    patch.object(retainai, "add_notification"),
                    patch.object(retainai, "record_followup")]
        for patcher in patchers:
            patcher.start()
            self.addCleanup(patcher.stop)
        self.old = "2026-09-01T10:00:00Z"
        retainai.save_user_leads(self.owner, [
            {"id": "due", "name": "Ava Example", "email": "ava@example.com", "last_contacted": self.old, "status": "cold"},
            {"id": "opted-out", "name": "Ben Sample", "email": "ben@example.com", "email_opt_out": True, "last_contacted": self.old},
            {"id": "other", "name": "Cam Other", "email": "cam@example.com", "last_contacted": self.old},
        ])
        retainai.set_marketing_permission(self.owner, "ava@example.com", retainai.marketing_consent.fields("confirmed", "workspace_user", self.old))
        retainai.set_marketing_permission(self.owner, "ben@example.com", retainai.marketing_consent.fields("withdrawn", "customer_unsubscribe_link", self.old))
        self.client = retainai.app.test_client()
        with self.client.session_transaction() as signed:
            signed["user_email"] = signed["org_email"] = self.owner
            signed["security_version"] = 0

    def _lead(self, lead_id):
        return next(lead for lead in retainai.load_user_leads(self.owner) if lead["id"] == lead_id)

    def _send(self, lead_id, delivered=True):
        with patch.object(retainai, "send_email_with_template", return_value=delivered) as send:
            response = self.client.post("/api/send-ai-message", json={"leadId": lead_id, "message": "Time to rebook?", "promptType": "followup"}, headers=ORIGIN)
        return response, send

    def test_a_delivered_follow_up_records_the_contact_on_that_customer_only(self):
        response, send = self._send("due")
        self.assertEqual(response.status_code, 200, response.get_json())
        send.assert_called_once()
        lead = self._lead("due")
        self.assertGreater(lead["last_contacted"], self.old)
        self.assertEqual(lead["last_activity_at"], lead["last_contacted"])
        self.assertEqual(lead["last_outreach_at"], lead["last_contacted"])
        self.assertEqual(lead["status"], "active")
        self.assertEqual(self._lead("other")["last_contacted"], self.old)

    def test_a_failed_send_records_nothing(self):
        response, _ = self._send("due", delivered=False)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(self._lead("due")["last_contacted"], self.old)
        self.assertNotIn("last_outreach_at", self._lead("due"))

    def test_an_unsubscribed_customer_is_not_emailed_or_marked(self):
        response, send = self._send("opted-out")
        self.assertEqual(response.status_code, 403)
        send.assert_not_called()
        self.assertEqual(self._lead("opted-out")["last_contacted"], self.old)

    def test_marking_contacted_by_hand_uses_the_same_fields(self):
        response = self.client.post("/api/leads/contacted", json={"leadId": "due"}, headers=ORIGIN)
        self.assertEqual(response.status_code, 200)
        lead = self._lead("due")
        self.assertGreater(lead["last_contacted"], self.old)
        self.assertEqual((lead["last_activity_at"], lead["last_outreach_at"], lead["status"]), (lead["last_contacted"], lead["last_contacted"], "active"))
        self.assertEqual(self.client.post("/api/leads/contacted", json={"leadId": "missing"}, headers=ORIGIN).status_code, 404)

    def _undo(self, marked, lead_id="due"):
        return self.client.post("/api/leads/contacted/undo", headers=ORIGIN, json={
            "leadId": lead_id, "at": marked["lead"]["last_outreach_at"], "previous": marked["previous"]})

    def test_a_mistaken_mark_can_be_undone(self):
        before = self._lead("due")
        marked = self.client.post("/api/leads/contacted", json={"leadId": "due"}, headers=ORIGIN).get_json()
        response = self._undo(marked)
        self.assertEqual(response.status_code, 200, response.get_json())
        lead = self._lead("due")
        self.assertEqual({key: value for key, value in lead.items() if key != "updated_at"},
                         {key: value for key, value in before.items() if key != "updated_at"})
        self.assertNotIn("last_outreach_at", lead)
        self.assertEqual(self._lead("other")["last_contacted"], self.old)

    def test_undo_changes_nothing_once_something_newer_is_recorded(self):
        marked = self.client.post("/api/leads/contacted", json={"leadId": "due"}, headers=ORIGIN).get_json()
        self.assertEqual(self._send("due")[0].status_code, 200)
        sent = self._lead("due")
        self.assertEqual(self._undo(marked).status_code, 409)
        self.assertEqual(self._lead("due"), sent)

    def test_undo_changes_nothing_once_a_message_went_either_way(self):
        def sent(lead_id, when):
            retainai.append_chat_message(self.owner, lead_id, {"id": uuid.uuid4().hex, "direction": "outbound", "text": "Hi", "time": when})

        def received(lead_id, when):
            stamp = int(datetime.fromisoformat(when.replace("Z", "+00:00")).timestamp())
            retainai._wa_append_inbound(self.owner, lead_id, [], "14165550100", {"id": uuid.uuid4().hex, "timestamp": str(stamp)}, "Hello")

        def recorded(lead_id, when):
            leads = retainai.load_user_leads(self.owner)
            next(lead for lead in leads if lead["id"] == lead_id)["last_outbound_at"] = when
            retainai.save_user_leads(self.owner, leads)

        for exchange, lead_id in ((sent, "due"), (received, "opted-out"), (recorded, "other")):
            with self.subTest(exchange.__name__):
                def mark():
                    return self.client.post("/api/leads/contacted", json={"leadId": lead_id}, headers=ORIGIN).get_json()

                exchange(lead_id, "2026-09-02T10:00:00Z")
                self.assertEqual(self._undo(mark(), lead_id).status_code, 200)
                marked = mark()
                exchange(lead_id, (datetime.now(timezone.utc) + timedelta(seconds=2)).isoformat().replace("+00:00", "Z"))
                after = self._lead(lead_id)
                response = self._undo(marked, lead_id)
                self.assertEqual((response.status_code, response.get_json().get("error")), (409, "contact_changed"))
                self.assertEqual(self._lead(lead_id), after)

    def test_undo_sees_a_reply_dated_to_the_second_the_mark_was_made_in(self):
        def reply(second):
            retainai._wa_append_inbound(self.owner, "due", [], "14165550100", {"id": uuid.uuid4().hex, "timestamp": str(second)}, "Yes please")

        second = int(datetime.now(timezone.utc).timestamp())
        pressed = datetime.fromtimestamp(second, timezone.utc) + timedelta(milliseconds=200)
        press = {"leadId": "due", "at": pressed.isoformat().replace("+00:00", "Z")}
        mark = lambda: self.client.post("/api/leads/contacted", json=press, headers=ORIGIN).get_json()
        # One that was already there when the button was pressed is not news.
        reply(second)
        self.assertEqual(self._undo(mark()).status_code, 200)
        marked = mark()
        reply(second)
        after = self._lead("due")
        response = self._undo(marked)
        self.assertEqual((response.status_code, response.get_json().get("error")), (409, "contact_changed"))
        self.assertEqual(self._lead("due"), after)

    def test_a_press_answered_before_the_messages_were_marked_can_still_be_undone(self):
        def old_press():
            marked = self.client.post("/api/leads/contacted", json={"leadId": "due"}, headers=ORIGIN).get_json()
            del marked["previous"]["exchanges"]
            return marked

        self.assertEqual(self._undo(old_press()).status_code, 200)
        self.assertNotIn("last_outreach_at", self._lead("due"))
        marked = old_press()
        later = (datetime.now(timezone.utc) + timedelta(seconds=2)).isoformat().replace("+00:00", "Z")
        retainai.append_chat_message(self.owner, "due", {"id": uuid.uuid4().hex, "direction": "outbound", "text": "Hi", "time": later})
        self.assertEqual(self._undo(marked).status_code, 409)

    def test_undo_rejects_anything_but_the_recorded_fields(self):
        marked = self.client.post("/api/leads/contacted", json={"leadId": "due"}, headers=ORIGIN).get_json()
        after, previous = self._lead("due"), marked["previous"]
        for wrong in ({**previous, "status": {"$ne": ""}}, {"status": "cold"}, {**previous, "last_contacted": "x" * 65}, {**previous, "exchanges": 1}):
            marked["previous"] = wrong
            self.assertEqual(self._undo(marked).status_code, 400)
        self.assertEqual(self._lead("due"), after)
        marked["previous"] = {**previous, "email": "someone@else.example", "name": "Changed"}
        self.assertEqual(self._undo(marked).status_code, 200)
        self.assertEqual((self._lead("due")["email"], self._lead("due")["name"]), ("ava@example.com", "Ava Example"))


if __name__ == "__main__":
    unittest.main()

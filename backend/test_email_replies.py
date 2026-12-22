import os
import tempfile
import unittest
from unittest.mock import patch

os.environ.setdefault("RUN_SCHEDULER", "0")
_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)

import app as a


class EmailReplyTests(unittest.TestCase):
    def test_long_reply_retries_and_workspace_scope(self):
        owner, other, sender = "a@example.test", "b@example.test", "client@example.test"
        users = {w: dict(email=w, org_id=w, role="owner", status="active") for w in (owner, other)}
        leads = {w: [dict(id="one", email=sender)] for w in users}
        client = a.app.test_client()
        body = ("Long explanation " * 30) + "Please cancel."
        with tempfile.TemporaryDirectory() as root, patch.multiple(
            a, DATA_ROOT=root, NOTIFICATIONS_FILE=os.path.join(root, "notes.json"),
            INBOUND_EMAIL_WEBHOOK_SECRET="", load_leads=lambda: leads, load_users=lambda: users,
            save_user_leads=lambda *args: None,
        ):
            data = {"to": a.make_inbound_reply_address(owner, sender), "from": sender,
                    "text": body, "headers": "Message-ID: <test@client.test>\r\n"}
            for _ in range(2):
                self.assertEqual(client.post("/api/email/inbound", data=data).status_code, 200)
            notes = a.load_notifications()[owner]
            self.assertEqual(len(notes), 1)
            self.assertNotIn("Please cancel.", notes[0]["message"])
            url = "/api/email/replies/" + notes[0]["reply_id"]
            with client.session_transaction() as session:
                session.update(user_email=owner, org_email=owner, security_version=0)
            self.assertEqual(client.get(url).json["text"], body)
            with client.session_transaction() as session:
                session.update(user_email=other, org_email=other)
            self.assertEqual(client.get(url).status_code, 404)
            data.update(to=a.make_inbound_reply_address(other, sender), text="Other")
            self.assertEqual(client.post("/api/email/inbound", data=data).status_code, 200)
            self.assertEqual(len(a.load_notifications()[other]), 1)

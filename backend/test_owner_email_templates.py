"""The owner can check and upgrade the customer SendGrid templates without the key leaving the server."""

import os
import tempfile
import unittest
from unittest.mock import Mock, patch


_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import sendgrid_unsubscribe_footer as footer  # noqa: E402


USERS = {email: {"email": email, "org_id": email, "role": "owner", "status": "active", "security_version": 0}
         for email in ("owner@retainai.ca", "someone@example.com")}


def setUpModule():
    patcher = patch.object(retainai, "load_users", side_effect=lambda: dict(USERS))
    patcher.start()
    unittest.addModuleCleanup(patcher.stop)


def _client(email):
    client = retainai.app.test_client()
    with client.session_transaction() as signed:
        signed["user_email"] = email
        signed["org_email"] = email
        signed["security_version"] = 0
        signed["mfa_assured"] = True  # the Owner Console requires a two-factor sign-in
    return client


def _fake_sendgrid(html):
    session = Mock()
    template = {"versions": [{"active": 1, "name": "Birthday v1", "subject": "Hi", "html_content": html, "plain_content": ""}]}
    session.get.return_value = Mock(status_code=200, json=Mock(return_value=template))
    session.post.return_value = Mock(status_code=201, text="")
    return session


class OwnerEmailTemplateTests(unittest.TestCase):
    def test_only_the_platform_owner_can_check_or_upgrade(self):
        with patch.dict(os.environ, {"SENDGRID_API_KEY": "SG.test"}), patch.object(footer, "sendgrid_session") as make:
            self.assertEqual(_client("someone@example.com").get("/api/owner/email-templates").status_code, 403)
            self.assertEqual(_client("someone@example.com").post("/api/owner/email-templates").status_code, 403)
        make.assert_not_called()

    def test_check_reports_without_changing_and_upgrade_adds_the_footer(self):
        session = _fake_sendgrid("<body><p>Hi</p>" + footer.OLD_HTML_FOOTER + "</body>")
        owner = _client("owner@retainai.ca")
        with patch.dict(os.environ, {"SENDGRID_API_KEY": "SG.test"}), patch.object(footer, "sendgrid_session", return_value=session):
            report = owner.get("/api/owner/email-templates").get_json()
            self.assertFalse(report["applied"])
            self.assertEqual({row["status"] for row in report["templates"]}, {"missing"})
            session.post.assert_not_called()
            upgraded = owner.post("/api/owner/email-templates").get_json()
        self.assertTrue(upgraded["applied"])
        self.assertEqual({row["status"] for row in upgraded["templates"]}, {"fixed"})
        self.assertEqual(session.post.call_count, len(footer.CUSTOMER_TEMPLATES))
        sent = session.post.call_args.kwargs["json"]["html_content"]
        self.assertTrue(footer.has_sender_identity(sent))
        self.assertNotIn(footer.OLD_HTML_FOOTER, sent)

    def test_missing_server_key_is_reported_not_guessed(self):
        with patch.dict(os.environ, {"SENDGRID_API_KEY": ""}):
            response = _client("owner@retainai.ca").get("/api/owner/email-templates")
        self.assertEqual(response.status_code, 503)


if __name__ == "__main__":
    unittest.main()

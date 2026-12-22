"""Regression tests for the SendGrid unsubscribe-footer tool (no network)."""

import os
import tempfile
import unittest
from unittest.mock import patch


_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import sendgrid_unsubscribe_footer as footer  # noqa: E402


class SendGridPayloadTests(unittest.TestCase):
    def setUp(self):
        self.recipient = "customer@example.test"
        self.owner = "studio@example.test"
        self.sender = "sender@example.test"
        self.address = "12 Example Street"
        self.unsubscribe = "https://api.example.test/api/email/unsubscribe?token=signed.fixture"
        with_key = patch.multiple(retainai, SENDGRID_API_KEY="fixture", SENDER_EMAIL=self.sender)
        with_key.start()
        self.addCleanup(with_key.stop)
        provider = patch.object(retainai, "SendGridAPIClient", autospec=True)
        self.client = provider.start().return_value
        self.addCleanup(provider.stop)
        self.client.send.return_value.status_code = 202

    def test_success_and_provider_exception_do_not_log_message_data(self):
        from contextlib import redirect_stdout
        from io import StringIO
        output = StringIO()
        with redirect_stdout(output):
            for error in (None, RuntimeError(self.owner + " private content")):
                self.client.send.side_effect = error
                sent = retainai.send_email_with_template(self.recipient, "fixture",
                    {"text": "private content"}, "sensitive subject", reply_to_email=self.owner)
                self.assertEqual(sent, error is None)
        for private in (self.recipient, self.owner, "sensitive subject", "private content"):
            self.assertNotIn(private, output.getvalue())

    def payload(self):
        return self.client.send.call_args.args[0].get()

    def assert_customer_delivery(self, payload):
        self.assertEqual(payload["tracking_settings"], {"click_tracking": {"enable": False, "enable_text": False}})
        self.assertEqual(payload["headers"]["List-Unsubscribe"], f"<{self.unsubscribe}>")
        self.assertEqual(payload["headers"]["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
        self.assertEqual(payload["from"]["email"], self.sender)
        self.assertEqual(payload["personalizations"][0]["to"], [{"email": self.recipient}])

    def test_customer_template_passes_the_direct_url_and_customer_identity(self):
        self.assertTrue(retainai.send_birthday_email(
            self.recipient, "Avery", "Example Studio", self.unsubscribe, self.address, self.owner,
        ))
        payload = self.payload()
        self.assert_customer_delivery(payload)
        self.assertEqual(payload["template_id"], retainai.SG_TEMPLATE_BIRTHDAY)
        data = payload["personalizations"][0]["dynamic_template_data"]
        self.assertEqual(data["unsubscribe_url"], self.unsubscribe)
        self.assertEqual(data["unsubscribe_link"], self.unsubscribe)
        self.assertEqual(data["business_address"], self.address)
        self.assertEqual(data["business_contact"], self.owner)

    def test_inline_automation_requires_a_named_sender_before_contacting_sendgrid(self):
        with self.assertRaisesRegex(ValueError, "business name"):
            retainai.send_email_sendgrid_auto(self.recipient, "Hello", "<p>Hello</p>", "  ")
        self.client.send.assert_not_called()

    def test_inline_automation_has_the_direct_url_in_both_parts_and_preserves_reply_routing(self):
        body = '<p>Hi Avery, <a href="https://example.test/book?day=1&amp;hour=9">book a visit</a>.</p>'
        self.assertTrue(retainai.send_email_sendgrid_auto(
            self.recipient, "A visit", body, "Example Studio", self.owner, self.unsubscribe, self.address, self.owner,
        ))
        payload = self.payload()
        self.assert_customer_delivery(payload)
        self.assertEqual(payload["reply_to"]["email"], retainai.make_inbound_reply_address(self.owner, self.recipient))
        content = {part["type"]: part["value"] for part in payload["content"]}
        self.assertIn(f'href="{self.unsubscribe}"', content["text/html"])
        self.assertIn(self.unsubscribe, content["text/plain"])
        self.assertIn("book a visit", content["text/plain"])
        self.assertIn("https://example.test/book?day=1&hour=9", content["text/plain"])
        for part in content.values():
            self.assertIn("Example Studio", part)
            self.assertIn(self.address, part)
            self.assertIn(self.owner, part)

    def test_workspace_reminder_keeps_its_provider_tracking_defaults(self):
        self.assertTrue(retainai.send_birthday_reminder_to_user(
            self.owner, "Alex", "Avery", "Example Studio", "December 10",
        ))
        payload = self.payload()
        self.assertNotIn("tracking_settings", payload)
        self.assertNotIn("List-Unsubscribe", payload.get("headers", {}))
        self.assertEqual(payload["personalizations"][0]["to"], [{"email": self.owner}])


class SendGridFooterTests(unittest.TestCase):
    def test_covers_every_customer_facing_template_the_app_sends(self):
        self.assertEqual(
            set(footer.CUSTOMER_TEMPLATES),
            {
                retainai.SG_TEMPLATE_APPT_CONFIRM,
                retainai.SG_TEMPLATE_BIRTHDAY,
                retainai.SG_TEMPLATE_FOLLOWUP_LEAD,
                retainai.SG_TEMPLATE_REENGAGE_LEAD,
                retainai.SG_TEMPLATE_APOLOGY_LEAD,
                retainai.SG_TEMPLATE_UPSELL_LEAD,
            },
        )

    def test_footer_goes_before_body_close(self):
        html_body, plain = footer.add_footer("<html><body><p>Hi</p></body></html>", "Hi")
        self.assertTrue(footer.has_unsubscribe_link(html_body))
        self.assertLess(html_body.index("unsubscribe_url"), html_body.index("</body>"))
        self.assertIn("{{unsubscribe_url}}", plain)

    def test_footer_appended_without_body_tag_and_blank_plain_left_alone(self):
        html_body, plain = footer.add_footer("<p>Hi {{lead_name}}</p>", "")
        self.assertTrue(html_body.startswith("<p>Hi {{lead_name}}</p>"))
        self.assertTrue(footer.has_unsubscribe_link(html_body))
        self.assertEqual(plain, "")

    def test_upgrading_only_missing_format_is_idempotent(self):
        html_body = "<body>" + footer.HTML_FOOTER + "</body>"
        plain = "Check in: {{business_address}} {{unsubscribe_url}}"
        self.assertFalse(footer.has_sender_identity(plain))
        upgraded = footer.add_footer(html_body, plain)
        self.assertEqual(upgraded[0], html_body)
        self.assertTrue(footer.has_sender_identity(upgraded[1]))
        self.assertEqual(footer.add_footer(*upgraded), upgraded)

    def test_existing_links_are_detected(self):
        self.assertTrue(footer.has_unsubscribe_link('<a href="{{unsubscribe_url}}">x</a>'))
        self.assertTrue(footer.has_unsubscribe_link('<a href="{{{ unsubscribe_link }}}">x</a>'))
        self.assertFalse(footer.has_unsubscribe_link("<a href=\"<%asm_group_unsubscribe_raw_url%>\">x</a>"))


    def test_footer_identifies_the_sender_as_casl_requires(self):
        html_body, plain = footer.add_footer("<body><p>Hi</p></body>", "Hi")
        self.assertTrue(footer.has_sender_identity(html_body))
        for variable in ("business_name", "business_address", "business_contact", "unsubscribe_url"):
            self.assertIn(variable, html_body)
            self.assertIn(variable, plain)

    def test_old_footer_without_address_is_upgraded_not_duplicated(self):
        old_html = "<body><p>Hi</p>" + footer.OLD_HTML_FOOTER + "</body>"
        old_plain = "Hi" + footer.OLD_TEXT_FOOTER
        self.assertTrue(footer.has_unsubscribe_link(old_html))
        self.assertFalse(footer.has_sender_identity(old_html), "the old footer has no mailing address")
        html_body, plain = footer.add_footer(old_html, old_plain)
        self.assertTrue(footer.has_sender_identity(html_body))
        self.assertNotIn(footer.OLD_HTML_FOOTER, html_body)
        self.assertEqual(html_body.count("{{unsubscribe_url}}"), 1)
        self.assertEqual(plain.count("{{unsubscribe_url}}"), 1)


if __name__ == "__main__":
    unittest.main()

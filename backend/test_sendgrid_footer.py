"""Regression tests for the SendGrid unsubscribe-footer tool (no network)."""

import os
import tempfile
import unittest


_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import sendgrid_unsubscribe_footer as footer  # noqa: E402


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

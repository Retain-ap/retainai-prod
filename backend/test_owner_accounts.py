"""What the owner console does to an account: sign-outs, trials, failed payments, the private note."""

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
import storage  # noqa: E402

PLATFORM, SHOP, STAFF, OTHER = "owner@retainai.ca", "shop@example.com", "staff@example.com", "other@example.com"
ORIGIN = {"Origin": "http://localhost:3000"}


def _owner(email, **extra):
    return {"email": email, "role": "owner", "org_id": email, "status": "active", "security_version": 0, **extra}


class OwnerConsoleAccountTests(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.multiple(storage, USE_SQLITE=True, engine=None, SessionLocal=None,
                                         SQLITE_PATH=os.path.join(root, "owner.db")))
        self.enterContext(patch("app_owner.AUDIT_FILE", os.path.join(root, "audit.json")))
        storage.save_users({
            PLATFORM: _owner(PLATFORM),
            SHOP: _owner(SHOP),
            STAFF: {"email": STAFF, "role": "member", "org_id": SHOP, "status": "active"},
            f"user::{STAFF}": {"email": STAFF, "role": "member", "org_id": SHOP, "team_status": "active"},
            OTHER: _owner(OTHER),
        })
        self.addCleanup(storage.engine.dispose)
        self.console = self.client(PLATFORM)

    def client(self, email, org=None):
        client = retainai.app.test_client()
        with client.session_transaction() as signed:
            signed.update(user_email=email, org_email=org or email, security_version=0, mfa_assured=True)
        return client

    def change(self, **fields):
        users = storage.load_users()
        users[SHOP].update(fields)
        storage.save_users(users)

    def act(self, action, **data):
        return self.console.post(f"/api/owner/accounts/{SHOP}/action", json={"action": action, **data}, headers=ORIGIN)

    def row(self, path="accounts", rows="accounts"):
        found = [row for row in self.console.get(f"/api/owner/{path}").get_json()[rows] if row["email"] == SHOP]
        return found[0] if found else None

    def test_signing_out_an_account_signs_out_its_teammates_and_nobody_else(self):
        staff, other = self.client(STAFF, SHOP), self.client(OTHER)
        self.assertEqual(staff.get("/api/profile").status_code, 200)
        self.assertEqual(self.act("force_logout").status_code, 200)
        self.assertEqual(staff.get("/api/profile").get_json(), {"error": "session_revoked"})
        self.assertEqual(self.client(SHOP).get("/api/profile").status_code, 401)
        self.assertEqual(other.get("/api/profile").status_code, 200)

    def test_a_teammate_is_still_signed_out_after_a_suspended_account_comes_back(self):
        for close in ("suspend", "archive"):
            with self.subTest(close=close):
                before = storage.load_users()[STAFF].get("security_version", 0)
                self.assertEqual(self.act(close).status_code, 200)
                self.assertEqual(storage.load_users()[STAFF]["security_version"], before + 1)
                self.assertEqual(self.act("reactivate").status_code, 200)
                self.assertEqual(self.client(STAFF, SHOP).get("/api/profile").status_code, 401)

    def test_a_free_account_is_not_given_a_trial_that_would_lock_it_out(self):
        self.change(billing_exempt=True, complimentary_access=True, billing_status="complimentary", plan="Complimentary")
        refused = self.act("extend_trial", days=7)
        self.assertEqual(refused.status_code, 409)
        self.assertIn("free access", refused.get_json()["error"])
        shop = storage.load_users()[SHOP]
        self.assertEqual((shop["status"], shop["security_version"]), ("active", 0))
        self.assertTrue(retainai._account_has_access(shop))
        # Ending the free access first, as the message says, makes the trial work.
        self.act("revoke_complimentary")
        self.assertEqual(self.act("extend_trial", days=7).status_code, 200)
        self.assertTrue(retainai._account_has_access(storage.load_users()[SHOP]))

    def test_a_failed_payment_is_counted_and_followed_up_while_the_account_stays_active(self):
        self.change(whatsapp="+15550100", last_login="2026-12-01T10:00:00Z")
        before = self.console.get("/api/owner/overview").get_json()
        self.assertEqual(before["past_due"], 0)
        self.assertIsNone(self.row("support-queue", "queue"))
        self.change(billing_status="past_due")
        after = self.console.get("/api/owner/overview").get_json()
        self.assertEqual((after["past_due"], after["active_accounts"]), (1, before["active_accounts"] - 1))
        self.assertEqual(self.row("support-queue", "queue")["reasons"], ["Account needs billing or access attention"])
        row = self.row()
        self.assertEqual((row["status"], row["billing_status"]), ("active", "past_due"))
        self.assertEqual(row["risk_reasons"], ["Account access or billing needs attention"])

    def test_an_old_account_with_a_number_for_a_name_does_not_hide_the_others(self):
        self.change(business=1984)
        self.assertEqual(self.console.get("/api/owner/accounts").status_code, 200)
        self.assertEqual(self.row()["business"], 1984)

    def test_the_private_note_is_in_no_download(self):
        self.assertEqual(self.act("support_note", note="Asked twice about a refund").status_code, 200)
        self.assertEqual(self.row()["support_note"], "Asked twice about a refund")
        for client, path in ((self.client(SHOP), "/api/account/export"), (self.console, f"/api/owner/accounts/{SHOP}/export")):
            with self.subTest(path=path):
                response = client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("refund", response.get_data(as_text=True))
                self.assertEqual(response.get_json()["profile"]["email"], SHOP)


if __name__ == "__main__":
    unittest.main()

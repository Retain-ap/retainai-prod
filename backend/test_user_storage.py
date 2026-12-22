"""Saving accounts must not undo what another request saved in the meantime."""

import os
import tempfile
import threading
import unittest
from unittest.mock import patch

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-session-secret-that-is-not-an-encryption-key")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "test-data-encryption-key-that-is-independent")
os.environ.setdefault("RUN_SCHEDULER", "0")

import storage  # noqa: E402


class UserStorageContract:
    """The same promises for the SQLite store and the JSON fallback."""

    use_sqlite = True

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for name, value in (
            ("DATA_ROOT", self.tmp.name),
            ("USE_SQLITE", self.use_sqlite),
            ("SQLITE_PATH", os.path.join(self.tmp.name, "users.db")),
            ("USERS_JSON", os.path.join(self.tmp.name, "users.json")),
            ("LEADS_JSON", os.path.join(self.tmp.name, "leads.json")),
            ("LEADS_LOCK_FILE", os.path.join(self.tmp.name, ".leads.lock")),
            ("engine", None),
            ("SessionLocal", None),
        ):
            patcher = patch.object(storage, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.addCleanup(lambda: storage.engine is not None and storage.engine.dispose())
        storage.save_users({
            "ana@salon.test": {"email": "ana@salon.test", "name": "Ana", "status": "active", "settings": {"tone": "warm"}},
            "bo@salon.test": {"email": "bo@salon.test", "name": "Bo", "org_id": "ana@salon.test"},
        })

    def test_a_slow_request_does_not_restore_a_deleted_account(self):
        slow = storage.load_users()
        storage.delete_users(["bo@salon.test"])
        slow["ana@salon.test"]["name"] = "Ana Lima"
        storage.save_users(slow)
        users = storage.load_users()
        self.assertEqual(sorted(users), ["ana@salon.test"])
        self.assertEqual(users["ana@salon.test"]["name"], "Ana Lima")

    def test_changing_a_deleted_account_does_not_bring_it_back(self):
        slow = storage.load_users()
        storage.delete_users(["bo@salon.test"])
        slow["bo@salon.test"]["trial_email_sent"] = True
        storage.save_users(slow)
        self.assertNotIn("bo@salon.test", storage.load_users())

    def test_two_requests_changing_different_fields_both_keep_their_change(self):
        first, second = storage.load_users(), storage.load_users()
        first["ana@salon.test"]["status"] = "past_due"
        second["ana@salon.test"]["name"] = "Ana Lima"
        storage.save_users(first)
        storage.save_users(second)
        saved = storage.load_users()["ana@salon.test"]
        self.assertEqual((saved["status"], saved["name"]), ("past_due", "Ana Lima"))

    def test_nested_changes_and_removed_fields_are_saved(self):
        users = storage.load_users()
        users["ana@salon.test"]["settings"]["tone"] = "direct"
        del users["ana@salon.test"]["status"]
        storage.save_users(users)
        saved = storage.load_users()["ana@salon.test"]
        self.assertEqual(saved["settings"], {"tone": "direct"})
        self.assertNotIn("status", saved)

    def test_the_same_map_can_be_changed_and_saved_again(self):
        users = storage.load_users()
        users["new@salon.test"] = {"email": "new@salon.test", "status": "pending_payment"}
        storage.save_users(users)
        users["new@salon.test"]["status"] = "active"
        storage.save_users(users)
        self.assertEqual(storage.load_users()["new@salon.test"]["status"], "active")

        other = storage.load_users()
        other["new@salon.test"]["status"] = "canceled"
        storage.save_users(other)
        users["ana@salon.test"]["name"] = "Ana Lima"
        storage.save_users(users)
        self.assertEqual(storage.load_users()["new@salon.test"]["status"], "canceled")

    def test_a_new_signup_on_the_same_address_is_not_given_old_changes(self):
        users = storage.load_users()
        users["ana@salon.test"]["terms_accepted_at"] = "2026-01-01T00:00:00Z"
        storage.save_users(users)
        slow = storage.load_users()
        storage.delete_users(["ana@salon.test"])
        storage.save_users({"ana@salon.test": {"email": "ana@salon.test", "terms_accepted_at": "2026-12-01T00:00:00Z", "status": "pending_payment"}})
        slow["ana@salon.test"]["status"] = "active"
        storage.save_users(slow)
        self.assertEqual(storage.load_users()["ana@salon.test"]["status"], "pending_payment")

    def test_a_plain_map_is_written_as_given(self):
        storage.save_users({"ana@salon.test": {"email": "ana@salon.test", "name": "Only this"}})
        self.assertEqual(storage.load_users()["ana@salon.test"], {"email": "ana@salon.test", "name": "Only this"})

    def test_simultaneous_saves_keep_every_change(self):
        ready = threading.Barrier(8)
        errors = []

        def change(index):
            try:
                users = storage.load_users()
                ready.wait(timeout=10)
                users["ana@salon.test"][f"field_{index}"] = index
                storage.save_users(users)
            except Exception as exc:  # surfaced below: a thread cannot fail the test itself
                errors.append(exc)

        threads = [threading.Thread(target=change, args=(index,)) for index in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        saved = storage.load_users()["ana@salon.test"]
        self.assertEqual([saved.get(f"field_{index}") for index in range(8)], list(range(8)))


class SqliteUserStorageTests(UserStorageContract, unittest.TestCase):
    use_sqlite = True


class JsonUserStorageTests(UserStorageContract, unittest.TestCase):
    use_sqlite = False


if __name__ == "__main__":
    unittest.main()

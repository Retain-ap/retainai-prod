"""A cancelled or unpaid plan closes even when no Stripe webhook arrives."""

import copy
import datetime as dt
import logging
import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch


_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import subscription_sync  # noqa: E402

EMAIL = "owner@salon.test"


def plan(status="active", **fields):
    return {
        "id": "sub_1", "status": status, "current_period_end": 1_900_000_000, "cancel_at_period_end": False,
        "items": {"data": [{"quantity": 1, "price": {
            "unit_amount": 2000, "currency": "cad", "recurring": {"interval": "month", "interval_count": 1},
        }}]}, **fields,
    }


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.users = {EMAIL: {
            "email": EMAIL, "status": "active", "billing_status": "active", "stripe_subscription_id": "sub_1",
            "trial_start": "2026-01-01T00:00:00Z",
        }}
        self.saves = 0
        self.trials = MagicMock()
        self.stripe = MagicMock()

    def _save(self, users):
        self.users = copy.deepcopy(users)
        self.saves += 1

    def sync(self, *answers):
        self.stripe.Subscription.retrieve.side_effect = list(answers)
        changed = subscription_sync.sync_all(
            stripe=self.stripe, load_users=lambda: copy.deepcopy(self.users), save_users=self._save,
            administratively_blocked=retainai._administratively_blocked, record_trial_start=self.trials,
            logger=logging.getLogger("quiet-test"),
        )
        return changed, self.users.get(EMAIL)

    def test_a_cancelled_plan_closes_and_stays_closed(self):
        changed, user = self.sync(plan("canceled"))
        self.assertEqual((changed, user["status"], user["billing_status"]), (1, "inactive", "canceled"))
        self.assertEqual((user["stripe_subscription_id"], user["stripe_closed_subscription_ids"]), ("", ["sub_1"]))

    def _grant(self, days_left, **fields):
        until = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=days_left)
        self.users[EMAIL].update({
            "status": "trial", "billing_status": "trial", "trial_eligible": True,
            "trial_start": (until - dt.timedelta(days=retainai.TRIAL_DAYS)).isoformat(),
            "trial_granted_until": until.isoformat(), **fields,
        })

    def test_a_closed_plan_never_ends_a_trial_the_owner_granted(self):
        for status in ("unpaid", "incomplete_expired", "canceled"):
            with self.subTest(status=status):
                self.setUp()
                self._grant(20)
                _, user = self.sync(plan(status))
                self.assertEqual((user["status"], user["billing_status"]), ("trial", status))
                self.assertTrue(retainai._account_has_access(user))

    def test_a_granted_trial_outlasts_the_retries_of_a_failed_payment(self):
        self._grant(20)
        _, user = self.sync(plan("past_due"))
        self.assertEqual(user["status"], "active")
        _, user = self.sync(plan("unpaid"))
        self.assertEqual(user["status"], "trial")
        self.assertTrue(retainai._account_has_access(user))

    def test_a_grant_made_before_its_end_date_was_stored_still_counts(self):
        self._grant(20)
        self.users[EMAIL].pop("trial_granted_until")
        self.assertEqual(self.sync(plan("unpaid"))[1]["status"], "trial")

    def test_an_expired_grant_does_not_keep_a_closed_plan_open(self):
        self._grant(-1)
        _, user = self.sync(plan("unpaid"))
        self.assertEqual(user["status"], "inactive")
        self.assertFalse(retainai._account_has_access(user))

    def test_a_grant_never_overrides_a_suspension(self):
        self._grant(20, access_status="suspended")
        self.assertFalse(retainai._account_has_access(self.sync(plan("unpaid"))[1]))

    def test_an_unpaid_plan_closes_and_reopens_once_paid(self):
        _, user = self.sync(plan("unpaid"))
        self.assertEqual((user["status"], user["stripe_subscription_id"]), ("inactive", "sub_1"))
        _, user = self.sync(plan("active"))
        self.assertEqual((user["status"], user["billing_status"]), ("active", "active"))

    def test_a_failed_payment_is_flagged_while_stripe_retries(self):
        _, user = self.sync(plan("past_due"))
        self.assertEqual((user["status"], user["billing_status"]), ("active", "past_due"))
        first_seen = user["billing_issue_at"]
        self.assertTrue(first_seen)
        self.assertEqual(self.sync(plan("past_due"))[1]["billing_issue_at"], first_seen)
        self.assertEqual(self.sync(plan("active"))[1]["billing_issue_at"], "")

    def test_a_planned_cancellation_is_recorded(self):
        _, user = self.sync(plan("active", cancel_at_period_end=True))
        self.assertEqual((user["status"], user["cancel_at_period_end"], user["current_period_end"]), ("active", True, 1_900_000_000))

    def test_a_trial_nobody_recorded_starts_when_stripe_says_it_did(self):
        self.users[EMAIL].update(status="pending_payment", trial_start="", billing_status="")
        _, user = self.sync(plan("trialing", trial_start=1_790_000_000))
        self.assertEqual((user["status"], user["trial_start"][:4]), ("active", "2026"))
        self.trials.assert_called_once_with(EMAIL)
        self.sync(plan("trialing", trial_start=1_790_000_000))
        self.trials.assert_called_once_with(EMAIL)

    def test_an_unchanged_plan_is_not_written_again(self):
        self.sync(plan())
        self.assertEqual(self.sync(plan())[0], 0)
        self.assertEqual(self.saves, 1)

    def test_a_stripe_failure_never_closes_an_account(self):
        before = copy.deepcopy(self.users)
        self.assertEqual(self.sync(RuntimeError("Stripe is down")), (0, before[EMAIL]))
        self.assertEqual(self.saves, 0)

    def test_one_failure_does_not_stop_the_other_workspaces(self):
        self.users["second@salon.test"] = {"status": "active", "stripe_subscription_id": "sub_2"}
        changed, _ = self.sync(RuntimeError("timeout"), plan("canceled", id="sub_2"))
        self.assertEqual((changed, self.users["second@salon.test"]["status"], self.users[EMAIL]["status"]), (1, "inactive", "active"))

    def test_a_plan_replaced_during_the_check_is_left_alone(self):
        def replaced(_subscription_id):
            self.users[EMAIL]["stripe_subscription_id"] = "sub_new"
            return plan("canceled")
        self.stripe.Subscription.retrieve.side_effect = replaced
        changed = subscription_sync.sync_all(
            stripe=self.stripe, load_users=lambda: copy.deepcopy(self.users), save_users=self._save,
            administratively_blocked=retainai._administratively_blocked, record_trial_start=self.trials,
            logger=logging.getLogger("quiet-test"),
        )
        self.assertEqual((changed, self.users[EMAIL]["status"]), (0, "active"))

    def test_paused_and_leaving_accounts_are_not_reopened(self):
        self.users[EMAIL].update(status="suspended", access_status="suspended")
        self.assertEqual(self.sync(plan())[1]["status"], "suspended")
        self.users[EMAIL].update(status="inactive", access_status="", deletion_scheduled_for="2026-12-30")
        self.assertEqual(self.sync(plan())[1]["status"], "inactive")

    def test_accounts_without_a_plan_never_reach_stripe(self):
        self.users = {EMAIL: {"status": "active"}, "broken@salon.test": None}
        self.assertEqual(self.sync()[0], 0)
        self.stripe.Subscription.retrieve.assert_not_called()

    def test_the_job_does_nothing_without_a_stripe_key(self):
        with patch.object(retainai, "STRIPE_SECRET_KEY", ""), patch.object(subscription_sync, "sync_all") as sync_all:
            self.assertEqual(retainai.sync_subscriptions_with_stripe(), 0)
        sync_all.assert_not_called()


class MonthlyPriceTests(unittest.TestCase):
    def test_every_billing_interval_becomes_a_monthly_amount(self):
        for interval, count, cents, monthly in (("month", 1, 2000, 20.0), ("month", 3, 6000, 20.0), ("year", 1, 24000, 20.0), ("week", 1, 300, 13.0)):
            user = {}
            subscription = plan()
            subscription["items"]["data"][0]["price"].update(unit_amount=cents, recurring={"interval": interval, "interval_count": count})
            subscription_sync.apply_subscription(user, subscription, True, "now")
            self.assertEqual((user["subscription_mrr"], user["subscription_currency"]), (monthly, "CAD"), interval)


class WelcomeEmailTests(unittest.TestCase):
    """The return page and the webhook both welcome a customer; only one email goes out."""

    def setUp(self):
        self.users = {EMAIL: {"email": EMAIL, "name": "Ana", "status": "pending_payment", "trial_eligible": True}}
        self.send = MagicMock(return_value=True)
        for name, value in {
            "load_users": lambda: copy.deepcopy(self.users), "save_users": lambda users: self.users.update(copy.deepcopy(users)),
            "send_email_with_template": self.send, "record_trial_start": MagicMock(), "STRIPE_WEBHOOK_SECRET": "whsec_test",
        }.items():
            patcher = patch.object(retainai, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def return_page(self):
        checkout = {"metadata": {"user_email": EMAIL}, "customer": "cus_1", "payment_status": "no_payment_required", "subscription": plan("trialing")}
        with patch.object(retainai.stripe.checkout.Session, "retrieve", return_value=checkout):
            return retainai.app.test_client().get("/api/stripe/verify?session_id=cs_1")

    def webhook(self):
        event = {"id": "evt_1", "type": "checkout.session.completed", "created": 1, "data": {"object": {
            "id": "cs_1", "customer": "cus_1", "subscription": "sub_1", "metadata": {"user_email": EMAIL}, "payment_status": "no_payment_required",
        }}}
        with patch.object(retainai.stripe.Webhook, "construct_event", return_value=event):
            return retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"stripe-signature": "test"})

    def test_the_return_page_starts_the_trial_and_welcomes_once(self):
        self.assertEqual(self.return_page().status_code, 200)
        user = self.users[EMAIL]
        self.assertEqual((user["status"], user["billing_status"], user["subscription_mrr"]), ("active", "trialing", 20.0))
        self.assertTrue(user["trial_start"])
        self.webhook()
        self.return_page()
        self.assertEqual(self.send.call_count, 1)
        retainai.record_trial_start.assert_called_once_with(EMAIL)

    def test_a_failed_send_is_tried_again(self):
        self.send.return_value = False
        self.return_page()
        self.send.return_value = True
        self.webhook()
        self.assertEqual(self.send.call_count, 2)
        self.assertTrue(self.users[EMAIL]["welcome_email_sent_at"])

    def test_reopening_an_old_return_link_does_not_revive_a_closed_plan(self):
        self.users[EMAIL].update(status="inactive", stripe_closed_subscription_ids=["sub_1"])
        self.assertEqual(self.return_page().status_code, 402)
        self.assertEqual(self.users[EMAIL]["status"], "inactive")


if __name__ == "__main__":
    unittest.main()

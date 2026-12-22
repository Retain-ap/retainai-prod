"""A customer who is not paying yet must reach the right next step, with the trial they were promised."""

import os
import tempfile
import datetime
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import patch

_TEST_DATA = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _TEST_DATA.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "billing-recovery-test-session-secret-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "billing-recovery-test-data-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import app_account  # noqa: E402

EMAIL = "owner@salon.example"
PASSWORD = "Example password 123!"
PORTAL = "https://billing.stripe.com/p/session/test"
CHECKOUT = "https://checkout.stripe.com/c/pay/cs_test"


class BillingRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.client = retainai.app.test_client()
        self.users = {EMAIL: {
            "email": EMAIL, "role": "owner", "org_id": EMAIL, "name": "Sample Owner",
            "password": retainai.generate_password_hash(PASSWORD), "email_verified": True,
            "status": "pending_payment", "billing_status": "checkout_required",
            "trial_start": "", "trial_eligible": True, "auth_provider": "google", "google_sub": "sub-1",
        }}
        self.user = self.users[EMAIL]
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        enter = self.stack.enter_context
        enter(patch.object(retainai, "STRIPE_SECRET_KEY", "sk_test_value"))
        enter(patch.object(retainai, "STRIPE_PRICE_ID", "price_test"))
        enter(patch.object(retainai, "GOOGLE_CLIENT_ID", "test-google-client"))
        enter(patch.object(retainai, "load_users", return_value=self.users))
        enter(patch.object(app_account, "load_users", return_value=self.users))
        enter(patch.object(retainai, "save_users", side_effect=lambda users: self.users.update(users)))
        self.trial_used = enter(patch.object(retainai, "trial_previously_used", return_value=False))
        self.reconcile = enter(patch.object(retainai, "_reconcile_paid_subscription", return_value=False))
        self.checkout = enter(patch.object(retainai, "_create_or_reuse_billing_checkout", return_value={
            "url": CHECKOUT, "state": "new_checkout",
        }))
        self.portal = enter(patch.object(retainai.stripe.billing_portal.Session, "create", return_value=SimpleNamespace(url=PORTAL)))
        enter(patch.object(retainai.id_token, "verify_oauth2_token", return_value={
            "email": EMAIL, "email_verified": True, "sub": "sub-1", "aud": "test-google-client", "iss": "https://accounts.google.com",
        }))

    def login(self):
        return self.client.post("/api/login", json={"email": EMAIL, "password": PASSWORD})

    def google(self):
        return self.client.post("/api/oauth/google", json={"credential": "signed"})

    def sign_ins(self):
        return (("password", self.login), ("google", self.google))

    def existing(self, status):
        self.user.update(status="inactive", billing_status=status, stripe_customer_id="cus_1", stripe_subscription_id="sub_1", trial_start="2026-10-01T00:00:00+00:00")
        self.checkout.return_value = {
            "state": "existing_subscription", "url": "https://www.retainai.ca/login?billing=already_active", "subscriptionStatus": status,
        }

    def test_trial_ending_email_names_the_day_in_the_workspace_time_zone(self):
        # The last day at 2 a.m. UTC is still the evening before in Toronto.
        soon = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=2, minutes=5)
        end = soon.replace(hour=2, minute=0, second=0, microsecond=0)
        end += datetime.timedelta(days=1) if end < soon else datetime.timedelta()
        self.user.update(status="active", timezone="America/Toronto",
                         trial_start=(end - datetime.timedelta(days=retainai.TRIAL_DAYS)).isoformat())
        with patch.object(retainai, "send_trial_ending_email", return_value=True) as send:
            retainai.send_trial_ending_soon()
        self.assertEqual(send.call_args.kwargs["trial_end_date"],
                         (end - datetime.timedelta(days=1)).strftime("%B %d, %Y"))

    def test_unfinished_signup_keeps_its_free_trial(self):
        for name, sign_in in self.sign_ins():
            with self.subTest(name):
                result = sign_in()
                self.assertEqual(result.status_code, 402)
                body = result.get_json()
                self.assertEqual(self.checkout.call_args.kwargs["trial_days"], retainai.TRIAL_DAYS)
                self.assertEqual(body["account"]["reason"], "signup_incomplete")
                self.assertNotIn("ended", body["error"])
                self.assertIn("14-day", body["error"])

    def test_recovery_checkout_button_keeps_the_trial_too(self):
        self.google()
        result = self.client.post("/api/billing/checkout")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.checkout.call_args.kwargs["trial_days"], retainai.TRIAL_DAYS)

    def test_a_trial_is_never_granted_twice(self):
        for name, change in (
            ("history", lambda: setattr(self.trial_used, "return_value", True)),
            ("flag", lambda: self.user.update(trial_eligible=False)),
            ("started", lambda: self.user.update(trial_start="2026-10-01T00:00:00+00:00")),
            ("ended", lambda: self.user.update(status="inactive", trial_start="2026-10-01T00:00:00+00:00")),
        ):
            with self.subTest(name):
                before = dict(self.user)
                change()
                result = self.login()
                self.assertEqual(self.checkout.call_args.kwargs["trial_days"], 0)
                self.assertNotIn("14-day", result.get_json()["error"])
                self.trial_used.return_value = False
                self.user.clear()
                self.user.update(before)

    def test_unpaid_subscription_goes_to_the_billing_portal_not_back_to_login(self):
        for status in ("past_due", "unpaid", "incomplete", "paused"):
            for name, sign_in in self.sign_ins():
                with self.subTest(f"{status} {name}"):
                    self.existing(status)
                    body = sign_in().get_json()
                    self.assertEqual(body["account"]["checkoutUrl"], PORTAL)
                    self.assertEqual(body["account"]["reason"], "payment_problem")
                    self.assertEqual(self.portal.call_args.kwargs["customer"], "cus_1")

    def test_portal_failure_is_explained_instead_of_looping(self):
        self.existing("unpaid")
        self.portal.side_effect = RuntimeError("stripe down")
        body = self.login().get_json()
        self.assertIsNone(body["account"]["checkoutUrl"])
        self.assertTrue(body["account"]["billingError"])

    def test_locked_owner_can_open_billing_export_and_delete(self):
        self.existing("unpaid")
        self.login()
        result = self.client.post("/api/billing/portal")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.get_json()["url"], PORTAL)
        with patch("app_account.load_users", return_value=self.users), patch("app_account.load_leads", return_value={}):
            self.assertEqual(self.client.get("/api/account/export").status_code, 200)
            self.assertEqual(
                self.client.post("/api/account/deletion", json={"action": "delete_now", "confirmation": "no"}).get_json()["error"],
                "delete_confirmation_required",
            )

    def test_recovery_session_still_cannot_read_the_workspace(self):
        self.login()
        for path in ("/api/profile", "/api/leads", "/api/appointments"):
            with self.subTest(path):
                self.assertEqual(self.client.get(path).status_code, 402)

    def test_full_session_still_loses_access_when_the_account_does(self):
        self.user["status"] = "active"
        self.assertEqual(self.login().status_code, 200)
        self.user["status"] = "inactive"
        self.assertEqual(self.client.post("/api/billing/portal").status_code, 403)

    def test_google_sign_in_recovers_a_paid_account_when_the_webhook_is_late(self):
        def paid(_email, user):
            user["status"] = "active"
            return True
        self.reconcile.side_effect = paid
        self.assertEqual(self.google().status_code, 200)
        self.checkout.assert_not_called()

    def test_suspended_account_is_never_sold_a_plan(self):
        self.user.update(status="suspended", access_status="suspended")
        for name, sign_in in self.sign_ins():
            with self.subTest(name):
                result = sign_in()
                self.assertEqual(result.status_code, 403)
                self.assertEqual(result.get_json()["code"], "account_paused")
        self.checkout.assert_not_called()

    def test_a_locked_account_with_two_factor_still_needs_its_code(self):
        self.user.update(status="inactive", trial_start="2026-10-01T00:00:00+00:00", totp_enabled=True)
        for name, sign_in in self.sign_ins():
            with self.subTest(name):
                result = sign_in()
                self.assertEqual((result.status_code, result.get_json()["mfaRequired"]), (202, True))
                self.assertEqual(self.client.get("/api/account/export").status_code, 401)
        with patch.object(retainai, "_verify_mfa_code", return_value=True):
            unlocked = self.client.post("/api/auth/2fa/verify-login", json={"code": "123456"})
        self.assertEqual((unlocked.status_code, unlocked.get_json()["account"]["checkoutUrl"]), (402, CHECKOUT))
        self.assertEqual(self.client.get("/api/account/export").status_code, 200)

    def test_a_recovery_session_survives_the_session_check_and_returns_to_login(self):
        self.user.update(status="inactive", trial_start="2026-10-01T00:00:00+00:00")
        self.assertEqual(self.login().status_code, 402)
        status = self.client.get("/api/session")
        self.assertEqual((status.status_code, status.get_json()["recoveryOnly"]), (200, True))
        self.assertEqual(self.client.post("/api/billing/checkout").get_json()["url"], CHECKOUT)
        self.assertTrue(self.checkout.call_args.kwargs["cancel_url"].endswith("/login?billing=canceled"))

    def test_a_teammate_of_a_locked_workspace_is_told_who_can_fix_it(self):
        mate = "mate@salon.test"
        self.user["status"] = "inactive"
        self.users[f"user::{mate}"] = {"email": mate, "role": "member", "org_id": EMAIL, "team_status": "active"}
        self.users[mate] = {"email": mate, "role": "member", "org_id": EMAIL, "status": "active", "password": retainai.generate_password_hash(PASSWORD)}
        result = self.client.post("/api/login", json={"email": mate, "password": PASSWORD})
        self.assertEqual((result.status_code, result.get_json()["code"]), (403, "workspace_inactive"))
        wrong = self.client.post("/api/login", json={"email": mate, "password": "not-the-password"})
        self.assertEqual(wrong.status_code, 401)

    def test_signed_in_customer_with_a_plan_manages_it_in_the_portal(self):
        self.user.update(status="active", stripe_customer_id="cus_1", trial_start=retainai.datetime.datetime.now(retainai.datetime.timezone.utc).isoformat())
        self.assertEqual(self.login().status_code, 200)
        self.checkout.return_value = {"state": "existing_subscription", "url": "https://www.retainai.ca/login?billing=already_active", "subscriptionStatus": "trialing"}
        self.assertEqual(self.client.post("/api/billing/checkout").get_json()["url"], PORTAL)
        self.assertTrue(self.client.get(f"/api/user/{EMAIL}").get_json()["hasBillingProfile"])
        self.assertTrue(self.client.get("/api/profile").get_json()["hasBillingProfile"])

    def test_a_free_extension_after_a_closed_plan_offers_a_new_plan(self):
        now = retainai.datetime.datetime.now(retainai.datetime.timezone.utc)
        self.user.update(status="trial", billing_status="canceled", stripe_customer_id="cus_1", stripe_subscription_id="",
                         trial_start=now.isoformat(), trial_granted_until=(now + retainai.datetime.timedelta(days=20)).isoformat())
        self.assertEqual(self.login().status_code, 200)
        self.assertFalse(self.client.get("/api/profile").get_json()["hasBillingProfile"])
        self.assertEqual(self.client.post("/api/billing/checkout").get_json()["url"], CHECKOUT)
        self.user.update(billing_status="unpaid", stripe_subscription_id="sub_1")
        self.assertTrue(self.client.get("/api/profile").get_json()["hasBillingProfile"])


class CheckoutWebhookTrialTests(unittest.TestCase):
    def deliver(self, **session):
        user = {"email": EMAIL, "status": "pending_payment", "trial_eligible": True, "trial_start": "", "welcome_email_sent_at": "sent"}
        users = {EMAIL: user}
        event = {"id": "evt_1", "type": "checkout.session.completed", "created": 1, "data": {"object": {
            "id": "cs_1", "customer": "cus_1", "subscription": "sub_1", "metadata": {"user_email": EMAIL}, **session,
        }}}
        with patch.object(retainai.stripe.Webhook, "construct_event", return_value=event), \
                patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "whsec_test"), \
                patch.object(retainai, "load_users", return_value=users), patch.object(retainai, "save_users"), \
                patch.object(retainai, "record_trial_start") as record:
            result = retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"stripe-signature": "test"})
        self.assertEqual(result.status_code, 200)
        return user, record

    def test_trial_checkout_starts_the_trial(self):
        user, record = self.deliver(payment_status="no_payment_required", amount_total=0)
        self.assertEqual((user["status"], user["billing_status"]), ("active", "trialing"))
        self.assertTrue(user["trial_start"])
        record.assert_called_once_with(EMAIL)

    def test_checkout_that_charged_today_does_not_show_a_free_trial(self):
        user, record = self.deliver(payment_status="paid", amount_total=2000)
        self.assertEqual((user["status"], user["billing_status"]), ("active", "active"))
        self.assertEqual(user["trial_start"], "")
        record.assert_not_called()


class CheckoutReturnTests(unittest.TestCase):
    def verify(self, user, checkout):
        with patch.object(retainai.stripe.checkout.Session, "retrieve", **checkout), \
                patch.object(retainai, "load_users", return_value={EMAIL: user}), patch.object(retainai, "save_users"):
            return retainai.app.test_client().get("/api/stripe/verify?session_id=cs_1")

    def session(self, **fields):
        return {"return_value": {
            "metadata": {"user_email": EMAIL}, "customer": "cus_1", "payment_status": "no_payment_required",
            "customer_details": {"email": "bookkeeper@salon.test"}, "subscription": {"id": "sub_1", "status": "trialing"}, **fields,
        }}

    def test_the_return_page_knows_a_trial_started_and_that_the_email_is_unverified(self):
        user = {"email": EMAIL, "status": "pending_payment", "email_verified": False}
        body = self.verify(user, self.session()).get_json()
        self.assertEqual((body["trialing"], body["user"]["email"], body["user"]["emailVerified"]), (True, EMAIL, False))
        self.assertEqual(user["status"], "active")

    def test_paying_does_not_reopen_an_account_the_platform_paused(self):
        user = {"email": EMAIL, "status": "suspended", "access_status": "suspended"}
        self.verify(user, self.session())
        self.assertEqual(user["status"], "suspended")

    def test_a_stripe_failure_never_shows_its_internal_text(self):
        result = self.verify({"email": EMAIL}, {"side_effect": RuntimeError("secret detail")})
        self.assertEqual((result.status_code, result.get_json()), (502, {"ok": False, "error": "verification_unavailable"}))


class SubscriptionPeriodTests(unittest.TestCase):
    def deliver(self, user, kind, **subscription):
        users = {EMAIL: user}
        event = {"id": "evt_2", "type": kind, "created": 2, "data": {"object": {
            "id": "sub_1", "customer": "cus_1", "status": "active", "metadata": {"user_email": EMAIL}, **subscription,
        }}}
        with patch.object(retainai.stripe.Webhook, "construct_event", return_value=event), \
                patch.object(retainai, "STRIPE_WEBHOOK_SECRET", "whsec_test"), \
                patch.object(retainai, "load_users", return_value=users), patch.object(retainai, "save_users"):
            result = retainai.app.test_client().post("/api/stripe/webhook", data=b"{}", headers={"stripe-signature": "test"})
        self.assertEqual(result.status_code, 200)
        return user

    def member(self, **fields):
        return {"email": EMAIL, "status": "active", "billing_status": "active", "stripe_subscription_id": "sub_1", "stripe_customer_id": "cus_1", **fields}

    def test_a_cancelled_plan_is_shown_as_ending_with_its_last_day(self):
        for name, fields in (
            ("older Stripe shape", {"cancel_at_period_end": True, "current_period_end": 1798000000}),
            ("newer Stripe shape", {"cancel_at": 1798000000, "items": {"data": [{"current_period_end": 1798000000}]}}),
        ):
            with self.subTest(name):
                user = self.deliver(self.member(), "customer.subscription.updated", **fields)
                self.assertEqual((user["cancel_at_period_end"], user["current_period_end"]), (True, 1798000000))
                self.assertTrue(retainai._plan_summary(user)["cancelAtPeriodEnd"])

    def test_keeping_the_plan_after_all_clears_the_ending_notice(self):
        user = self.deliver(self.member(cancel_at_period_end=True), "customer.subscription.updated", cancel_at_period_end=False, current_period_end=1798000000)
        self.assertFalse(retainai._plan_summary(user)["cancelAtPeriodEnd"])
        self.assertEqual(user["current_period_end"], 1798000000)

    def test_an_ended_plan_has_no_next_payment(self):
        user = self.deliver(self.member(cancel_at_period_end=True, current_period_end=1798000000), "customer.subscription.deleted", status="canceled")
        self.assertEqual((user["cancel_at_period_end"], user["current_period_end"]), (False, 0))


class SubscriptionOwnershipTests(unittest.TestCase):
    """Anyone can type any billing email into Stripe; it never proves ownership."""

    OTHER = "other@salon.test"

    def stripe_with(self, subscription, customer="cus_other"):
        class Page(list):
            data = property(lambda self: list(self))

            def auto_paging_iter(self):
                return iter(self)

        self.live = Page([subscription])
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(retainai.stripe.Customer, "list", return_value=Page([{"id": customer}])))
        stack.enter_context(patch.object(retainai.stripe.Subscription, "list", side_effect=lambda **_: self.live))
        stack.enter_context(patch.object(retainai, "STRIPE_SECRET_KEY", "sk_test_value"))
        stack.enter_context(patch.dict(os.environ, {"STRIPE_SECRET_KEY": "sk_test_value"}))
        self.cancel = stack.enter_context(patch.object(retainai.stripe.Subscription, "cancel", side_effect=lambda _id: self.live.clear()))
        users = {EMAIL: {"email": EMAIL}, self.OTHER: {"email": self.OTHER, "stripe_customer_id": "cus_other", "stripe_subscription_id": "sub_other"}}
        stack.enter_context(patch.object(retainai, "load_users", return_value=users))
        stack.enter_context(patch.object(app_account, "load_users", return_value=users))

    def test_another_business_with_this_billing_email_keeps_its_plan(self):
        for name, metadata in (("named in metadata", {"user_email": self.OTHER}), ("stored on its account", {})):
            with self.subTest(name):
                self.stripe_with({"id": "sub_other", "status": "active", "metadata": metadata})
                user = {"email": EMAIL}
                self.assertEqual(app_account._cancel_workspace_subscriptions(user), 0)
                self.cancel.assert_not_called()
                self.assertFalse(retainai._reconcile_paid_subscription(EMAIL, user))
                self.assertIsNone(retainai._find_existing_billing_subscription(EMAIL, user))
                self.assertEqual(user, {"email": EMAIL})

    def test_a_missed_webhook_still_recovers_this_businesss_own_plan(self):
        self.stripe_with({"id": "sub_new", "status": "trialing", "metadata": {"user_email": EMAIL}}, customer="cus_new")
        user = {"email": EMAIL}
        self.assertTrue(retainai._reconcile_paid_subscription(EMAIL, user))
        self.assertEqual((user["stripe_customer_id"], user["stripe_subscription_id"]), ("cus_new", "sub_new"))
        self.assertEqual(app_account._cancel_workspace_subscriptions({"email": EMAIL}), 1)


if __name__ == "__main__":
    unittest.main()

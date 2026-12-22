"""Offline engine tests using real run files and delivery receipts."""
import datetime
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

_ROOT = tempfile.TemporaryDirectory()
os.environ.setdefault("DATA_ROOT", _ROOT.name)
os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as api  # noqa: E402


class AutomationRuns(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.owner = "owner@example.com"
        self.now = datetime.datetime(2026, 11, 18, 15, tzinfo=datetime.timezone.utc)
        self.client = {"id": "c", "owner": self.owner, "email": "client@example.com",
                       "email_consent_status": "confirmed", "phone": "14165550123", "created_at": self.now.isoformat()}
        self.clients = [self.client]
        self.visits = []
        self.flow = {"id": "flow", "owner": self.owner, "enabled": True, "trigger": {"type": "new_lead"},
                     "steps": [{"type": "send_email", "body": "Hello"}], "caps": {"respect_quiet_hours": False, "per_lead_per_day": 5}}
        self.flows = [self.flow]
        self.profile = {"business_name": "Salon", "timezone": "America/Toronto"}
        self.users = {self.owner: {"status": "active", "role": "owner", "email": self.owner}}
        self.mail = Mock(return_value=True)
        self.wa = Mock(return_value=Mock(status_code=200, json=lambda: {"messages": [{"id": "wamid.1"}]}))
        self.chat = Mock(return_value=[])
        self.notify = Mock()
        self.enterContext(patch.multiple(
            api, FILE_STATE=str(root / "runs.json"), FILE_EMAIL_DISPATCH=str(root / "dispatch.json"),
            FILE_AUTOMATIONS=str(root / "flows.json"), ensure_files=Mock(), now_utc=lambda: self.now,
            load_statuses=Mock(return_value={}), load_users=lambda: self.users, load_leads=lambda: {self.owner: self.clients},
            load_appointments=lambda: {self.owner: self.visits}, load_user_profile=lambda user: self.profile,
            _find_lead_by_id_for_owner=lambda user, key: next(c for c in self.clients if c["id"] == key),
            _workspace_sender_details=lambda *args: {"address": "1 Main", "contact": self.owner},
            _email_unsubscribe_url=Mock(return_value=""), send_email_sendgrid_auto=self.mail,
            add_notification=self.notify, record_followup=Mock(), append_chat_message=self.chat,
            wa_credentials=Mock(return_value={"token": "test", "phone_id": "own", "source": "workspace"}),
            wa_send_template=self.wa, wa_send_text=self.wa, within_24h=Mock(return_value=True),
            choose_wa_template=Mock(return_value=("approved", "en", 0, {}))))
        self.enterContext(patch.dict(api._MSG_CACHE, {}))

    def tick(self, ok=True):
        api.write_json(api.FILE_AUTOMATIONS, {"users": {self.owner: self.flows}})
        self.assertEqual(api.engine_tick(self.owner)["ok"], ok)

    def runs(self):
        return api.load_state()["workspaces"][self.owner]["flow"]

    def test_whatsapp_recovery_including_nested_template(self):
        for inside in (True, False):
            self.flow["id"] = str(inside)
            api.within_24h.return_value = inside
            send = {"type": "send_whatsapp", "text": "Hello"}
            self.flow["steps"] = [send if inside else {"type": "if_no_reply", "then": [send]}]
            original = api.save_state

            def save(state):
                if self.wa.called:
                    raise OSError("disk full")
                original(state)

            with patch.object(api, "save_state", save), patch.object(api.app.logger, "exception"):
                self.tick(ok=False)
            self.tick()
            self.wa.assert_called_once()
            self.wa.reset_mock()
            receipts = api.dispatch_safety.read_state(api.FILE_EMAIL_DISPATCH)["workspaces"][self.owner]
            self.assertTrue(all(r["provider_id"] == "wamid.1" and r["status"] == "sent" for r in receipts.values()))

    def test_a_template_is_recorded_in_the_words_the_client_got(self):
        api.within_24h.return_value = False
        self.client["name"] = r"Ada \1 Example"
        api.choose_wa_template.return_value = ("check_in", "en", 2, {
            "body_text": "Hi {{1}}, {{2}} has openings this week.", "body_param_keys": ["1", "2"]})
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "My own words", "template": {
            "name": "check_in", "language": "en", "params": ["{{lead.full_name}}", "{{business_name}}"]}}]
        self.tick()
        self.wa.assert_called_once()
        words = r"Hi Ada \1 Example, Salon has openings this week."
        self.assertEqual(self.chat.call_args.args[2]["text"], words)
        info = next(event["info"] for event in self.runs()["c"]["events"] if event.get("info"))
        self.assertEqual((info["text"], info["template"]["name"]), (words, "check_in"))

    def test_whatsapp_waits_for_a_connection_with_one_notice(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        api.wa_credentials.return_value = {"token": "", "phone_id": "", "source": "disconnected"}
        def saved():
            return {self.owner: [{"subject": c.kwargs["subject"], "message": c.kwargs["message"],
                                  "timestamp": self.now.isoformat()} for c in self.notify.call_args_list]}
        with patch.object(api, "load_notifications", saved):
            self.tick()
            self.tick()
        self.wa.assert_not_called()
        self.assertEqual(self.runs()["c"]["step"], 0)
        self.assertEqual(self.notify.call_count, 1)
        api.wa_credentials.return_value = {"token": "test", "phone_id": "own", "source": "workspace"}
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.wa.assert_called_once()

    def test_whatsapp_timeout_is_held(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        self.wa.side_effect = TimeoutError()
        self.tick()
        self.tick()
        self.wa.assert_called_once()
        self.assertEqual(self.runs()["c"]["step"], 0)

    def visit(self, key, status="completed", **fields):
        visit = {"id": key, "lead_id": "c", "lead_email": self.client["email"], "status": status,
                 "appointment_time": (self.now - datetime.timedelta(hours=1)).isoformat(), **fields}
        self.visits.append(visit)
        return visit

    def test_repeat_visits_and_unambiguous_client_matching(self):
        self.clients.append(dict(self.client, id="other"))
        self.flow["trigger"] = {"type": "appointment_completed"}
        self.visit("1")
        self.visit("ambiguous", lead_id="")
        self.visit("wrong", lead_id="absent")
        self.tick()
        self.assertEqual(self.mail.call_count, 1)
        self.tick()
        self.now += datetime.timedelta(minutes=30)
        self.visit("2")
        self.tick()
        self.assertEqual(self.mail.call_count, 2)
        self.assertEqual({r["appointment_id"] for r in self.runs().values()}, {"1", "2"})
        self.assertEqual({r["lead_id"] for r in api._automation_history_for_user(self.owner)}, {"c"})

    def test_two_missed_visits_with_unique_legacy_email(self):
        self.flow["trigger"] = {"type": "appointment_no_show"}
        self.visit("1", "no-show", lead_id="")
        self.tick()
        self.now += datetime.timedelta(minutes=30)
        self.visit("2", "no-show", lead_id=None)
        self.tick()
        self.tick()
        self.assertEqual(self.mail.call_count, 2)

    def test_legacy_completion_skips_old_visits_and_allows_new_ones(self):
        self.flow["trigger"] = {"type": "appointment_completed"}
        api.write_json(api.FILE_STATE, {"flow": {"c": {"done": True, "step": 1}}})
        self.visit("old")
        self.tick()
        self.mail.assert_not_called()
        self.now += datetime.timedelta(days=1)
        self.visit("new")
        self.tick()
        self.mail.assert_called_once()

    def test_visits_from_before_this_engine_are_never_written_about_again(self):
        # The old engine wrote once per contact and stamped the finish.
        self.flow["trigger"] = {"type": "appointment_completed", "within_days": 14}
        finished = (self.now - datetime.timedelta(days=16)).isoformat()
        api.write_json(api.FILE_STATE, {"flow": {"c": {"done": True, "step": 1, "completed_at": finished}}})
        for days in (12, 8, 5, 1):
            self.visit(f"v{days}", appointment_time=(self.now - datetime.timedelta(days=days)).isoformat())
        for _ in range(4):
            self.tick()
            self.now += datetime.timedelta(days=1)
        self.mail.assert_not_called()
        self.visit("next")
        self.tick()
        self.mail.assert_called_once()

    def test_covered_visits_stay_covered_through_edits_pauses_and_a_new_contact(self):
        self.flow.update(trigger={"type": "appointment_completed", "within_days": 14}, enabled=False)
        api.write_json(api.FILE_STATE, {"flow": {"c": {"done": True, "step": 1}}})
        old = self.visit("old")
        reopened = self.visit("reopened", "scheduled")
        self.tick()
        self.now += datetime.timedelta(days=5)
        reopened["status"] = "completed"
        later = self.visit("later", appointment_time=(self.now - datetime.timedelta(days=1)).isoformat())
        self.flow["enabled"] = True
        self.tick()  # The visit made while the flow was paused is new.
        self.mail.assert_called_once()
        old["appointment_time"] = (self.now - datetime.timedelta(minutes=5)).isoformat()
        self.tick()
        self.visits.remove(later)
        self.client["id"] = old["lead_id"] = reopened["lead_id"] = "added-again"
        self.now += datetime.timedelta(days=1)
        self.tick()
        self.mail.assert_called_once()

    def test_a_returning_client_marked_completed_after_the_upgrade_still_hears(self):
        self.flow["trigger"] = {"type": "appointment_completed"}
        earlier = (self.now - datetime.timedelta(days=30)).isoformat()
        api.write_json(api.FILE_STATE, {"flow": {"c": {"done": True, "step": 1, "created_at": earlier}}})
        visit = self.visit("yesterday", "scheduled")
        self.tick()
        self.mail.assert_not_called()
        visit["status"] = "completed"
        self.tick()
        self.mail.assert_called_once()

    def test_one_visit_in_the_calendar_twice_is_written_about_once(self):
        for kind, status, fields in (("appointment_completed", "completed", {}),
                                     ("appointment_no_show", "no-show", {"appointment_time": "soon", "updated_at": self.now.isoformat()})):
            with self.subTest(kind=kind):
                self.mail.reset_mock()
                self.visits.clear()
                self.flow.update(id=kind, trigger={"type": kind})
                self.visit("a-import", status, **fields)
                self.tick()
                self.visit("typed-in", status, **fields)
                self.tick()
                self.mail.assert_called_once()

    def test_publishing_after_several_visits_writes_about_the_latest_once(self):
        self.flow["trigger"] = {"type": "appointment_completed", "within_days": 14}
        for days in (12, 7, 2):
            self.visit(f"v{days}", appointment_time=(self.now - datetime.timedelta(days=days)).isoformat())
        for _ in range(4):
            self.tick()
            self.now += datetime.timedelta(days=1)
        self.mail.assert_called_once()
        self.assertEqual([run["appointment_id"] for run in self.runs().values()], ["v2"])
        self.visits.pop()
        self.tick()
        self.mail.assert_called_once()

    def test_messages_blocked_for_days_are_not_sent_late(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Welcome"}]
        connected = api.wa_credentials.return_value
        api.wa_credentials.return_value = {"token": "", "phone_id": "", "source": "disconnected"}
        self.tick()
        self.now += datetime.timedelta(days=20)
        self.clients.append(dict(self.client, id="new", created_at=self.now.isoformat()))
        self.tick()
        api.wa_credentials.return_value = connected
        self.tick()
        self.wa.assert_called_once()
        runs = self.runs()
        self.assertTrue(runs["c"]["done"])
        self.assertIn("more than three days", runs["c"]["events"][-1]["label"])
        self.assertEqual([event["type"] for event in runs["new"]["events"]][:3], ["entered", "waiting", "sent"])

    def test_a_message_blocked_inside_a_branch_is_not_sent_late(self):
        send = {"type": "send_whatsapp", "text": "Hello"}
        self.flow["steps"] = [{"type": "if_no_reply", "then": [send, {"type": "wait", "days": 5}, send]}]
        connected = api.wa_credentials.return_value
        api.wa_credentials.return_value = {"token": "", "phone_id": "", "source": "disconnected"}
        self.tick()
        self.now += datetime.timedelta(days=14)
        api.wa_credentials.return_value = connected
        self.tick()
        self.wa.assert_not_called()
        self.assertTrue(self.runs()["c"]["done"])
        self.flow["id"], self.client["created_at"] = "again", self.now.isoformat()
        self.tick()
        self.now += datetime.timedelta(days=5)
        self.tick()  # A planned wait does not make the next message late.
        self.assertEqual(self.wa.call_count, 2)

    def test_a_booking_made_while_a_message_waits_cancels_the_ask_to_book(self):
        self.flow["steps"] = [{"type": "if_no_booking", "then": [{"type": "send_whatsapp", "text": "Book now"}]}]
        accepted = self.wa.return_value
        self.wa.return_value = Mock(status_code=429, json=lambda: {"error": {"code": 130429}})
        self.tick()
        self.wa.return_value = accepted
        self.visit("booked", "scheduled", updated_at=self.now.isoformat())
        self.tick()
        self.tick()
        self.wa.assert_called_once()
        self.assertTrue(self.runs()["c"]["done"])

    def test_a_branch_that_no_longer_applies_does_not_end_the_flow(self):
        self.flow["steps"] = [{"type": "if_no_booking", "within_days": 30, "then": [{"type": "send_whatsapp", "text": "Book now"}]},
                              {"type": "send_email", "body": "Hello"}]
        self.wa.return_value = Mock(status_code=429, json=lambda: {"error": {"code": 130429}})
        self.tick()
        self.visit("booked", "scheduled", updated_at=self.now.isoformat())
        self.now += datetime.timedelta(days=4)
        self.tick()
        self.tick()
        self.wa.assert_called_once()
        self.mail.assert_called_once()

    def test_reminders_never_wait_behind_other_messages(self):
        self.flow["caps"]["per_lead_per_day"] = 1
        self.tick()
        self.flow.update(id="reminder", trigger={"type": "appointment_reminder"})
        self.visit("two", "scheduled", appointment_time="2026-11-19T14:00")
        self.visit("three", "scheduled", appointment_time="2026-11-19T15:00")
        self.tick()
        self.tick()
        self.assertEqual(self.mail.call_count, 3)

    def test_other_workspaces_can_use_the_calendar_during_a_send(self):
        self.flow["trigger"] = {"type": "appointment_completed"}
        self.visit("1")
        free = []

        def send(*args, **kwargs):
            with api.dispatch_safety.exclusive(api.APPOINTMENTS_FILE) as acquired:
                free.append(acquired)
            return True

        self.mail.side_effect = send
        self.tick()
        self.assertEqual(free, [True])

    def test_a_cleared_message_box_sends_the_original_text(self):
        for step, expected in (({"body": " ", "html": "<p>Real message</p>"}, "Real message"), ({"body": ""}, "checking in")):
            self.assertIn(expected, api._automation_email_html(step, self.client, {}, self.profile))

    def test_whatsapp_refusals_that_pass_are_tried_again(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        accepted = self.wa.return_value
        for name, status, code, notices in (("limit", 429, 130429, 0), ("token", 401, 190, 1), ("payment", 400, 131042, 1)):
            with self.subTest(name=name):
                self.flow["id"] = name
                self.wa.reset_mock()
                self.notify.reset_mock()
                self.wa.return_value = Mock(status_code=status, json=lambda: {"error": {"code": code}})
                self.tick()
                row = next(r for r in api._automation_history_for_user(self.owner) if r["flow_id"] == name)
                self.assertEqual((row["messages_sent"], row["messages_failed"], row["messages_held"]), (0, 0, 0))
                self.assertEqual(self.notify.call_count, notices)
                self.wa.return_value = accepted
                self.tick()
                self.tick()
                self.assertEqual(self.wa.call_count, 2)
                row = next(r for r in api._automation_history_for_user(self.owner) if r["flow_id"] == name)
                self.assertEqual((row["status"], row["messages_sent"]), ("completed", 1))

    def test_owner_can_retry_a_corrected_rejection(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        accepted = self.wa.return_value
        self.wa.return_value = Mock(status_code=400, json=lambda: {"error": {"code": 131026}})
        self.tick()
        self.tick()
        self.wa.assert_called_once()
        self.wa.return_value = accepted
        with api.app.test_request_context(method="POST"), patch.object(api, "user_from_request", return_value=self.owner):
            self.assertEqual(api.retry_automation_run("flow", "c")[1], 200)
        self.tick()
        self.tick()
        self.assertEqual(self.wa.call_count, 2)
        self.assertEqual(api._automation_history_for_user(self.owner)[0]["status"], "completed")

    def retry(self, flow="flow"):
        with api.app.test_request_context(method="POST"), patch.object(api, "user_from_request", return_value=self.owner):
            return api.retry_automation_run(flow, "c")[1]

    def test_retry_is_refused_after_the_steps_were_rearranged(self):
        email, message = self.flow["steps"][0], {"type": "send_whatsapp", "text": "Hello"}
        self.flow["steps"] = [email, message]
        self.wa.return_value = Mock(status_code=400, json=lambda: {"error": {"code": 131026}})
        self.tick()
        self.tick()
        self.flow["steps"] = [{"type": "wait", "minutes": 1}, email, message]
        self.tick()
        self.assertEqual(self.retry(), 409)
        self.tick()
        self.mail.assert_called_once()
        self.flow["steps"] = [email, dict(message, text="Corrected")]
        self.tick()
        self.assertEqual(self.retry(), 200)

    def test_retry_is_refused_after_two_whatsapp_steps_swapped_places(self):
        first, second = ({"type": "send_whatsapp", "text": text} for text in ("First", "Second"))
        for wrap in (list, lambda steps: [{"type": "if_no_reply", "then": steps}]):
            self.flow["id"] = f"flow-{wrap is list}"
            self.flow["steps"] = wrap([first, second])
            accepted = Mock(status_code=200, json=lambda: {"messages": [{"id": "wamid.1"}]})
            self.wa.side_effect = [accepted, Mock(status_code=400, json=lambda: {"error": {"code": 131026}})]
            self.tick()
            self.tick()
            self.flow["steps"] = wrap([second, first])
            self.tick()
            self.assertEqual(self.retry(self.flow["id"]), 409)

    def test_a_late_whatsapp_failure_offers_no_retry_of_the_next_step(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}, {"type": "wait", "days": 1}]
        self.tick()
        with patch.object(api, "load_statuses", return_value={"wamid.1": {"status": "failed"}}):
            self.tick()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["status"], row["delivery_failed"]), ("failed", True))
        self.assertEqual(self.retry(), 409)

    def test_email_follow_up_still_goes_out_when_whatsapp_never_arrived(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}, {"type": "wait", "days": 1},
                              {"type": "send_email", "body": "Hello"}]
        self.tick()
        with patch.object(api, "load_statuses", return_value={"wamid.1": {"status": "failed"}}):
            for _ in range(3):
                self.now += datetime.timedelta(days=1)
                self.tick()
        self.wa.assert_called_once()
        self.mail.assert_called_once()
        self.assertTrue(self.runs()["c"]["done"])

    def test_nested_wait_resumes_once_without_repeating_previous_action(self):
        self.flow["steps"] = [{"type": "if_no_reply", "then": [
            {"type": "push_owner", "title": "First"}, {"type": "if_no_booking", "then": [
                {"type": "wait", "hours": 24}, {"type": "send_email", "body": "Hello"}]}]}]
        self.tick()
        self.mail.assert_not_called()
        self.now += datetime.timedelta(hours=23)
        self.tick()
        self.mail.assert_not_called()
        self.now += datetime.timedelta(hours=1)
        self.tick()
        self.tick()
        self.mail.assert_called_once()
        self.notify.assert_called_once()

    def test_quiet_hours_suspend_the_branch(self):
        self.flow["steps"] = [{"type": "if_no_booking", "then": self.flow["steps"]}]
        self.flow["caps"]["respect_quiet_hours"] = True
        self.profile.update(quiet_hours_start="09:00", quiet_hours_end="11:00")
        self.tick()
        self.mail.assert_not_called()
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.mail.assert_called_once()

    def test_first_wait_outlives_trigger_window(self):
        self.flow["steps"].insert(0, {"type": "wait", "hours": 48})
        self.tick()
        self.now += datetime.timedelta(hours=49)
        self.tick()
        self.tick()
        self.mail.assert_called_once()

    def test_cancelled_during_wait_is_no_longer_a_visit(self):
        self.flow["trigger"] = {"type": "appointment_completed"}
        visit = self.visit("1")
        self.flow["steps"].insert(0, {"type": "wait", "minutes": 1})
        self.tick()
        self.now += datetime.timedelta(hours=1)
        self.tick()
        visit["status"] = "cancelled"
        self.tick()
        self.mail.assert_not_called()

    def test_all_builtin_email_edits_match_preview_and_delivery(self):
        checked = 0
        for template in api.builtin_templates():
            for _, step in api._walk_automation_steps(template["steps"]):
                if step["type"] != "send_email":
                    continue
                checked += 1
                step["body"] = "Changed & saved for {{business_name}}"
                flow = dict(self.flow, steps=[{"type": "if_no_reply", "then": [
                    {"type": "if_no_booking", "then": [step]}]}])
                preview = api._flow_actions_preview(flow, self.client, self.profile)[-1]["info"]["html"]
                self.assertEqual(preview, "Changed &amp; saved for Salon")
                api.execute_step(flow, step, self.client, {}, flow["caps"], self.profile)
                self.assertEqual(self.mail.call_args.args[2], preview)
        self.assertGreaterEqual(checked, 3)

    def test_daily_allowance_counts_both_channels_and_flows_until_local_midnight(self):
        self.now = self.now.replace(hour=23)
        self.flow["caps"]["per_lead_per_day"] = 2
        self.flow["steps"] *= 3
        self.tick()
        self.tick()
        self.assertEqual(self.mail.call_count, 2)
        self.flows.insert(0, dict(self.flow, id="second", steps=[{"type": "send_whatsapp", "text": "Hi"}]))
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.wa.assert_not_called()
        self.assertEqual(self.mail.call_count, 2)
        self.now += datetime.timedelta(hours=4)
        self.tick()
        self.wa.assert_called_once()
        self.assertEqual(self.mail.call_count, 3)

    def test_daily_allowance_one_across_flows_and_recovery(self):
        self.flow["caps"]["per_lead_per_day"] = 1
        self.flows.append(dict(self.flow, id="second", steps=[{"type": "send_whatsapp", "text": "Hi"}]))
        self.tick()
        self.tick()
        self.mail.assert_called_once()
        self.wa.assert_not_called()

    def test_live_test_bypasses_daily_limit_only_when_requested(self):
        self.flow["caps"]["per_lead_per_day"] = 1
        self.flow["steps"] *= 2
        for bypass, count in ((False, 1), (True, 3)):
            with api.app.test_request_context("/api/automations/test-live", method="POST", json={
                "flow": self.flow, "lead_email": self.client["email"], "confirm_live": True,
                "bypass_rate_limits": bypass,
            }), patch.object(api, "user_from_request", return_value=self.owner):
                self.assertEqual(api.automations_test_live()[1], 200)
            self.assertEqual(self.mail.call_count, count)

    def test_skips_and_uncertain_actions_are_not_sends(self):
        self.client["email_consent_status"] = "withdrawn"
        self.tick()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["messages_sent"], row["messages_skipped"]), (0, 1))
        self.flow["id"] = "uncertain"
        self.client["email_consent_status"] = "confirmed"
        self.mail.return_value = False
        self.tick()
        row = next(r for r in api._automation_history_for_user(self.owner) if r["flow_id"] == "uncertain")
        self.assertEqual((row["status"], row["messages_sent"], row["messages_held"]), ("held", 0, 1))

    def test_late_whatsapp_failure_matches_chat_and_original_run_once(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        self.tick()
        self.tick()
        self.assertEqual(self.chat.call_args.args[2]["message_id"], "wamid.1")
        self.assertEqual(api._automation_history_for_user(self.owner)[0]["messages_sent"], 1)
        self.notify.reset_mock()
        with patch.object(api, "load_statuses", return_value={"wamid.1": {"status": "failed"}}):
            row = api._automation_history_for_user(self.owner)[0]
            self.assertEqual((row["status"], row["messages_sent"], row["messages_failed"]), ("failed", 0, 1))
            self.tick()
            self.assertIn("could not deliver", self.runs()["c"]["error"])
        self.notify.assert_called_once()
        self.wa.assert_called_once()

    def test_nested_success_kept_when_next_send_is_held(self):
        self.flow["steps"] = [{"type": "if_no_reply", "then": [
            {"type": "send_email", "body": "Hello"}, {"type": "send_whatsapp", "text": "Hello"}]}]
        self.wa.side_effect = TimeoutError()
        self.tick()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["messages_sent"], row["messages_held"]), (1, 1))

    def test_explicit_whatsapp_rejection_is_failed(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        self.wa.return_value = Mock(status_code=400, json=lambda: {"error": {"code": 100}})
        self.tick()
        self.tick()
        self.wa.assert_called_once()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["status"], row["messages_sent"], row["messages_failed"]), ("failed", 0, 1))

    def test_held_receipt_visible_even_before_run_error_was_saved(self):
        self.mail.return_value = False
        self.tick()
        state = api.load_state()
        run = state["workspaces"][self.owner]["flow"]["c"]
        run.pop("delivery_held", None)
        run["events"] = []
        api.save_state(state)
        row = api._automation_history_for_user(self.owner)[0]
        self.assertTrue(row["delivery_held"])
        self.assertTrue(row["attempted_at"])
        self.assertEqual(row["status"], "held")
        self.assertIn("support", row["failure_reason"].lower())
        self.assertEqual(row["messages_held"], 1)

    def test_a_create_sent_twice_is_one_automation(self):
        client = api.app.test_client()
        self.users[self.owner]["security_version"] = 0
        with client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, role="owner", security_version=0)
        api.write_json(api.FILE_AUTOMATIONS, {"users": {self.owner: self.flows}})
        for name in ("Check in", "Check in, softer"):
            sent = client.post("/api/automations/", json={"flow": {"id": "made-here", "name": name, "steps": []}})
            self.assertEqual(sent.get_json()["flow"]["id"], "made-here")
        self.assertEqual([(flow["id"], flow.get("name")) for flow in api.load_user_flows(self.owner)],
                         [("flow", self.flow.get("name")), ("made-here", "Check in, softer")])

    def test_a_create_sent_again_does_not_replace_what_someone_changed_since(self):
        client = api.app.test_client()
        self.users[self.owner]["security_version"] = 0
        with client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, role="owner", security_version=0)
        api.write_json(api.FILE_AUTOMATIONS, {"users": {self.owner: []}})
        mine = {"id": "made-here", "name": "Check in", "steps": []}
        create = lambda flow: client.post("/api/automations/", json={"flow": flow})
        self.assertEqual(create(mine).status_code, 200)
        self.assertEqual(client.put("/api/automations/made-here", json={"flow": {"name": "Theirs"}}).status_code, 200)
        refused = create(mine)
        self.assertEqual((refused.status_code, refused.get_json()["code"], refused.get_json()["flow"]["name"]),
                         (409, "automation_changed", "Theirs"))
        self.assertEqual([flow["name"] for flow in api.load_user_flows(self.owner)], ["Theirs"])
        # The same words as are kept now are no conflict.
        self.assertEqual(create({**mine, "name": "Theirs"}).status_code, 200)
        self.assertEqual(client.post("/api/automations/enable/made-here", json={"enabled": True}).status_code, 200)
        self.assertEqual(create(mine).status_code, 409)
        self.assertTrue(api.load_user_flows(self.owner)[0]["enabled"])

    def test_a_flow_that_needs_the_booking_link_stays_off_until_there_is_one(self):
        client = api.app.test_client()
        self.users[self.owner]["security_version"] = 0
        with client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, role="owner", security_version=0)
        needs_link = (
            [{"type": "send_email", "body": "Book here: {{booking_link}}"}],
            [{"type": "send_email", "subject": "Time for a visit"}],
            [{"type": "wait", "minutes": 5}, {"type": "if_no_reply", "then": [{"type": "send_whatsapp", "text": "{{booking_link}}"}]}],
            [{"type": "ai_draft"}, {"type": "send_whatsapp"}],
            [{"type": "ai_draft"}, {"type": "send_email", "body": "{{last_ai_text}}"}],
        )
        self.flow["trigger"] = {"type": "no_reply", "days": 30}
        for steps in needs_link:
            with self.subTest(steps=steps):
                self.profile.pop("booking_link", None)
                self.flow.update(enabled=False, steps=steps)
                api.write_json(api.FILE_AUTOMATIONS, {"users": {self.owner: self.flows}})
                refused = client.post("/api/automations/enable/flow", json={"enabled": True})
                self.assertEqual(refused.status_code, 422, refused.data)
                self.assertIn("booking link", refused.get_json()["validation_errors"][0])
                self.assertFalse(api.load_user_flows(self.owner)[0]["enabled"])
                self.profile["booking_link"] = "https://book.example/salon"
                # A WhatsApp step can still be refused for its template, never for the link.
                again = client.post("/api/automations/enable/flow", json={"enabled": True})
                self.assertNotIn("booking link", again.get_data(as_text=True))
                self.assertEqual(again.status_code, 422 if "send_whatsapp" in str(steps) else 200)
        self.profile.pop("booking_link")
        self.assertEqual(api.flow_activation_errors({"steps": [{"type": "send_email", "body": "Hello"}]}, self.owner), [])
        thanks = {"trigger": {"type": "appointment_completed"}, "steps": [{"type": "ai_draft"}, {"type": "send_email", "body": "{{last_ai_text}}"}]}
        self.assertEqual(api.flow_activation_errors(thanks, self.owner), [])

    def test_an_automation_that_emails_waits_for_the_mailing_address(self):
        email = {"steps": [{"type": "wait", "days": 1}, {"type": "send_email", "body": "Hello"}]}
        with patch.object(api, "_workspace_sender_details", return_value={"address": "", "contact": ""}):
            self.assertIn("step 2: add your business mailing address", api.flow_activation_errors(email, self.owner)[0])
            self.assertEqual(api.flow_activation_errors({"steps": [{"type": "add_tag", "tag": "x"}]}, self.owner), [])
        self.assertEqual(api.flow_activation_errors(email, self.owner), [])

    def test_messages_use_the_workspace_name_until_automations_has_its_own(self):
        self.users[self.owner]["business"] = "Maple Hair"
        self.profile["business_name"] = " "
        self.assertEqual(api._automation_profile(self.owner)["business_name"], "Maple Hair")
        self.profile["business_name"] = "Maple"
        self.assertEqual(api._automation_profile(self.owner)["business_name"], "Maple")

    def test_saving_another_setting_does_not_store_the_workspace_name(self):
        self.users[self.owner]["business"] = "Maple Hair"
        self.profile = {"timezone": "America/Toronto"}
        client = api.app.test_client()
        with client.session_transaction() as session:
            session.update(user_email=self.owner, org_email=self.owner, role="owner", security_version=0)
        path = "/api/automations/user/profile"
        with patch.object(api, "save_user_profile", lambda user, profile: setattr(self, "profile", profile)):
            shown = client.get(path).json["profile"]
            self.assertEqual((shown["business_name"], shown["workspace_business_name"]), ("", "Maple Hair"))
            client.post(path, json={**shown, "booking_link": "https://example.com/book"})
            self.users[self.owner]["business"] = "Maple Studio"
            self.assertEqual(api._automation_profile(self.owner)["business_name"], "Maple Studio")
            client.post(path, json={**shown, "business_name": "Maple"})
            self.assertEqual(client.get(path).json["profile"]["business_name"], "Maple")
        self.assertEqual(api._automation_profile(self.owner)["business_name"], "Maple")

    def test_automation_permissions_follow_stored_role_not_cookie(self):
        client = api.app.test_client()
        actor = "team@example.com"
        prefix = "/api/automations"
        for role in ("member", "manager", "owner"):
            email = self.owner if role == "owner" else actor
            self.users[actor] = {"email": actor, "org_id": self.owner, "role": role}
            with client.session_transaction() as session:
                session.update(user_email=email, org_email=self.owner, role="owner", security_version=0)
            api.write_json(api.FILE_AUTOMATIONS, {"users": {self.owner: self.flows}})
            api.write_json(api.FILE_STATE, {"flow": {"c": {"error": "failed"}}})
            before = Path(api.FILE_AUTOMATIONS).read_bytes()
            for path in ("/", "/history", "/templates", "/dashboard"):
                self.assertEqual(client.get(prefix + path).status_code, 200)
            for method, path, body in [
                ("POST", "/", {"flow": {"id": "new"}}),
                ("PUT", "/flow", {"flow": {"name": "Edited"}}),
                ("POST", "/enable/flow", {"enabled": True}),
                ("POST", "/enable/flow", {"enabled": False}),
                ("POST", "/history/flow/c/retry", {}),
                ("POST", "/run", {}),
                ("POST", "/test-live", {"confirm_live": True, "flow": self.flow, "lead_email": self.client["email"]}),
                ("POST", "/test", {"mode": "execute", "flow": self.flow, "lead_email": self.client["email"]}),
                ("POST", "/user/profile", {"business_name": "Salon"}),
                ("DELETE", "/flow", {}),
            ]:
                with self.subTest(role=role, path=path), patch.object(api, "save_user_profile"):
                    response = client.open(prefix + path, method=method, json=body)
                    self.assertEqual(response.status_code, 403 if role == "member" else 200, response.data)
            if role == "member":
                self.mail.assert_not_called()
                self.assertEqual(Path(api.FILE_AUTOMATIONS).read_bytes(), before)

    def test_reminder_local_day_and_rescheduled_slot(self):
        self.now = datetime.datetime(2026, 11, 19, 2, tzinfo=datetime.timezone.utc)
        self.flow["trigger"] = {"type": "appointment_reminder"}
        self.flow["steps"] = [{"type": "send_email", "body": "Tomorrow at {{appointment_time}}"}]
        visit = self.visit("slot", "scheduled", appointment_time="2026-11-20T01:00:00Z")
        self.visit("cancel", "cancelled", appointment_time=visit["appointment_time"])
        self.visit("today", "scheduled", appointment_time="2026-11-19T04:00:00Z")
        self.tick()
        self.tick()
        self.mail.assert_called_once()
        self.assertIn("8:00 PM", self.mail.call_args.args[2])
        visit["appointment_time"] = "2026-11-19T20:00:00-05:00"
        self.tick()
        self.mail.assert_called_once()
        visit["appointment_time"] = "2026-11-20T09:00"
        self.tick()
        self.mail.assert_called_once()
        self.now += datetime.timedelta(days=1)
        self.tick()
        self.tick()
        self.assertEqual(self.mail.call_count, 2)

    def test_a_booking_in_the_first_or_last_year_stops_nobodys_reminder(self):
        self.flow["trigger"] = {"type": "appointment_reminder"}
        self.visit("last", "scheduled", appointment_time="9999-12-31T23:59:59")
        self.visit("last-elsewhere", "scheduled", appointment_time="9999-12-31T23:59:59-12:00")
        self.visit("first", "scheduled", appointment_time="0001-01-01T00:00:00Z")
        self.visit("slot", "scheduled", appointment_time="2026-11-19T09:00")
        self.tick()
        self.mail.assert_called_once()

    def test_a_reminder_with_two_messages_sends_both_once(self):
        self.flow["trigger"] = {"type": "appointment_reminder"}
        self.flow["steps"] = [{"type": "send_email", "body": "Tomorrow"}, {"type": "send_whatsapp", "text": "Tomorrow"}]
        self.visit("slot", "scheduled", appointment_time="2026-11-19T09:00")
        for _ in range(4):
            self.tick()
        self.mail.assert_called_once()
        self.wa.assert_called_once()

    def test_only_messages_count_as_failed_messages(self):
        self.flow["steps"] = [{"type": "add_tag", "tag": "VIP"}]
        with patch.object(api, "execute_step", side_effect=OSError("disk full")):
            self.tick()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["status"], row["messages_failed"]), ("failed", 0))

    def test_reminder_rechecks_time_before_dispatch(self):
        self.flow["trigger"] = {"type": "appointment_reminder"}
        visit = self.visit("slot", "scheduled", appointment_time="2026-11-19T09:00")

        def move(*args):
            visit["appointment_time"] = "2026-11-20T10:00"
            return ""

        api._email_unsubscribe_url.side_effect = move
        self.tick()
        api._email_unsubscribe_url.assert_called_once()
        self.mail.assert_not_called()

    def test_reminder_does_not_follow_stale_wait_after_move_or_cancellation(self):
        self.flow["trigger"] = {"type": "appointment_reminder"}
        self.flow["steps"].insert(0, {"type": "wait", "hours": 1})
        visit = self.visit("slot", "scheduled", appointment_time="2026-11-19T09:00")
        self.tick()
        self.assertEqual(len(self.runs()), 1)
        visit["appointment_time"] = "2026-11-19T10:00"
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.tick()
        self.mail.assert_not_called()
        visit["status"] = "cancelled"
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.tick()
        self.mail.assert_not_called()

    def test_reminder_template_is_ready_to_review(self):
        template = next(t for t in api.builtin_templates() if t["id"] == "appointment-reminder")
        self.assertEqual(template["trigger"], {"type": "appointment_reminder"})
        self.assertEqual(template["steps"][0]["type"], "send_email")
        self.assertFalse(template["enabled"])

    def test_workspace_zone_fallback_for_reminders_and_daily_limit(self):
        self.profile.pop("timezone")
        self.users[self.owner]["timezone"] = "America/Vancouver"
        self.now = datetime.datetime(2026, 11, 19, 6, tzinfo=datetime.timezone.utc)
        self.flow["trigger"] = {"type": "appointment_reminder"}
        self.flow["caps"]["per_lead_per_day"] = 1
        self.visit("slot", "scheduled", appointment_time="2026-11-19T13:00")
        self.tick()
        self.mail.assert_called_once()
        self.flows.append(dict(self.flow, id="next", trigger={"type": "new_lead"}))
        self.now += datetime.timedelta(hours=2)
        self.tick()
        self.assertEqual(self.mail.call_count, 2)

    def test_missed_receipt_save_is_held_without_counting_a_failure(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        original = api.dispatch_safety.write_state

        def save(path, data):
            if self.wa.called:
                raise OSError("disk full")
            original(path, data)

        with patch.object(api.dispatch_safety, "write_state", save):
            self.tick()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual((row["messages_failed"], row["messages_held"]), (0, 1))
        self.assertEqual(row["provider_id"], "wamid.1")
        self.tick()
        self.wa.assert_called_once()

    def test_whatsapp_acceptance_survives_window_change_before_recovery(self):
        self.flow["steps"] = [{"type": "send_whatsapp", "text": "Hello"}]
        original = api.save_state

        def save(state):
            if self.wa.called:
                raise OSError("disk full")
            original(state)

        with patch.object(api, "save_state", save), patch.object(api.app.logger, "exception"):
            self.tick(ok=False)
        api.within_24h.return_value = False
        api.choose_wa_template.return_value = (None, None, 0, {})
        self.tick()
        self.wa.assert_called_once()
        row = api._automation_history_for_user(self.owner)[0]
        self.assertEqual(row["messages_sent"], 1)
        self.assertEqual(row["events"][-1]["info"]["provider_id"], "wamid.1")

    def test_reminder_trigger_checks_tomorrow_and_skips_terminal_status(self):
        trigger = {"type": "appointment_reminder"}
        visit = self.visit("appointment", "booked", appointment_time="2026-11-19T11:30")
        contact = dict(self.client, appointments=[visit])
        self.assertTrue(api.trigger_met(trigger, contact))
        visit["status"] = "cancelled"
        self.assertFalse(api.trigger_met(trigger, contact))

    def test_legacy_same_day_send_still_counts_after_upgrade(self):
        self.flow["caps"]["per_lead_per_day"] = 1
        self.flows.append(dict(self.flow, id="old", enabled=False))
        api.write_json(api.FILE_STATE, {"old": {"c": {
            "step": 1, "done": True, "last_sent": {"whatsapp": self.now.isoformat()},
        }}})
        self.tick()
        self.mail.assert_not_called()
        self.now += datetime.timedelta(days=1)
        self.tick()
        self.mail.assert_called_once()


"""No real provider calls. POSIX integration cases exercise production file locks."""

import datetime as dt
import json
import multiprocessing
import os
import re
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from zoneinfo import ZoneInfo

import lead_reminders as reminders


NOW = dt.datetime(2026, 11, 18, 14, tzinfo=dt.timezone.utc)  # 09:00 Toronto
ZONE = ZoneInfo("America/Toronto")
OWNER = "owner@example.invalid"
LEADS = [{"id": "lead-1", "name": "Synthetic contact", "createdAt": "2026-10-01T12:00:00Z"}]


class FixedDateTime(dt.datetime):
    moment = NOW

    @classmethod
    def now(cls, tz=None):
        return cls.moment.astimezone(tz) if tz else cls.moment.replace(tzinfo=None)


def prepared(_now):
    return LEADS, 14, ZONE


def record_at(now=NOW, leads=LEADS):
    return {"attempted_at": now.isoformat(), "attempted_fingerprint": reminders.reminder_fingerprint(leads, 14)}


def concurrent_sender(path, ready, results):
    ready.wait(5)
    sent = reminders.send_if_due(path, OWNER, now=NOW, prepare=prepared, send=lambda *_: True)
    results.put(sent)


EXAMPLES = json.loads((Path(__file__).parents[1] / "frontend/src/components/clientAttention.examples.json").read_text(encoding="utf-8"))


def visit(lead_id, written, zone):
    """A row as GET /api/appointments returns it, from "2026-11-14 10:00 completed"."""
    day, time, status = written.split()
    return {"lead_id": lead_id, "date": day, "time": time, "status": status, "timezone": zone,
            "appointment_time": f"{day}T{time}:00", "done": status != "scheduled"}


class WhoNeedsAttentionTests(unittest.TestCase):
    """The email names the people the app lists; clientHealth.test.js runs the same examples."""

    def overdue(self, example, interval):
        zone, clients = example["timeZone"], example["clients"]
        rows = [visit(lead["id"], written, zone) for lead in clients for written in lead.get("visits", [])]
        rows += [{**visit("", written, zone), "lead_email": lead["email"].strip().lower()}
                 for lead in clients for written in lead.get("visitsByEmail", [])]
        rows += [visit("no-longer-here", written, zone) for written in example.get("formerClientsVisits", [])]
        now = reminders.utc(example["now"])
        return reminders.overdue_leads(clients, interval, now, rows, example["user"], ZoneInfo(zone))

    def named(self, example, interval):
        return [lead["id"] for lead in self.overdue(example, interval)]

    def test_email_names_the_clients_the_app_lists(self):
        for example in EXAMPLES:
            with self.subTest(example["what"]):
                self.assertEqual(self.named(example, 7), example["attention"])

    def test_a_longer_period_only_leaves_people_out(self):
        for example in EXAMPLES:
            with self.subTest(example["what"]):
                self.assertEqual(self.named(example, 14), example["attentionAfter14"])

    def test_the_last_contact_is_dated_as_the_app_dates_it(self):
        for example in EXAMPLES:
            with self.subTest(example["what"]):
                seen = {lead["id"]: lead["last_seen_on"] for lead in self.overdue(example, 7)}
                expected = example.get("lastSeen", {})
                self.assertEqual({key: seen[key] for key in expected}, expected)

    def test_a_date_nobody_can_show_does_not_stop_the_email(self):
        edges = ("0001-01-01", "0001-01-01T00:00:00Z", "0001-01-01T23:59:59-12:00", "9999-12-31", "9999-12-31T23:59:59Z", "9999-12-31T23:59:59-12:00")
        for zone in ("UTC", "America/Toronto", "Asia/Tokyo"):
            for edge in edges:
                with self.subTest(zone=zone, edge=edge):
                    rows = [{"lead_id": "lead-1", "date": edge[:10], "time": "00:00", "status": "completed"},
                            {"lead_id": "lead-1", "appointment_time": edge, "status": "completed"}]
                    contacted = {**LEADS[0], "last_contacted": edge, "last_inbound_at": edge}
                    named = reminders.overdue_leads([contacted, {"id": "added", "createdAt": edge}], 14, NOW, rows, {}, ZoneInfo(zone))
                    # Year one, and a moment after year 9999, are no date: with nothing else recorded they are named.
                    dateless = [("added", "")] if edge.startswith("0001") or edge.endswith("59-12:00") else []
                    self.assertEqual([(lead["id"], lead["last_seen_on"]) for lead in named], [("lead-1", ""), *dateless])

    def test_a_day_whose_midnight_the_clocks_skipped_is_still_that_day(self):
        lead = {**LEADS[0], "last_contacted": "2026-04-24"}  # Cairo went from 00:00 to 01:00
        self.assertEqual(reminders.overdue_leads([lead], 14, NOW, zone=ZoneInfo("Africa/Cairo"))[0]["last_seen_on"], "2026-04-24")

    def test_the_last_visit_is_dated_by_the_calendar_it_was_booked_on(self):
        lead = {"id": "lead-1", "last_contacted": "2026-08-01T12:00:00Z"}
        rows = [visit("lead-1", "2026-09-01 21:30 completed", "America/Vancouver")]
        named = reminders.overdue_leads([lead], 14, NOW, rows, {}, ZoneInfo("America/Vancouver"))
        self.assertEqual((named[0]["last_seen_on"], named[0]["days_since_contact"]), ("2026-09-01", 77))
        never = reminders.overdue_leads(LEADS, 14, NOW)
        self.assertEqual((never[0]["last_seen_on"], never[0]["days_since_contact"]), ("", 48))

    def test_a_booking_with_an_unreadable_date_does_not_stop_the_email(self):
        rows = [{"lead_id": "lead-1", "date": "soon", "status": "completed"}, {"lead_id": "lead-1", "appointment_time": None}, None]
        self.assertEqual(len(reminders.overdue_leads(LEADS, 14, NOW, rows)), 1)

    def test_a_booking_without_a_client_id_counts_for_the_only_one_with_its_address(self):
        booked = [{"lead_email": "One@example.invalid", "date": "2026-11-25", "time": "10:00", "status": "scheduled"}]
        one = {**LEADS[0], "email": "one@example.invalid"}
        self.assertEqual(reminders.overdue_leads([one], 14, NOW, booked), [])
        self.assertEqual(len(reminders.overdue_leads([one, {**one, "id": "lead-2"}], 14, NOW, booked)), 2)

    def test_the_calendar_outranks_an_old_copy_of_the_same_booking_on_the_client(self):
        lead = {**LEADS[0], "appointments": [{"date": "2026-11-25", "time": "10:00"}]}
        self.assertEqual(reminders.overdue_leads([lead], 14, NOW), [])
        cancelled = [visit("lead-1", "2026-11-25 10:00 cancelled", "America/Toronto")]
        self.assertEqual(len(reminders.overdue_leads([lead], 14, NOW, cancelled)), 1)

    def test_thousands_of_clients_are_read_in_one_pass(self):
        # Ten times the clients may not take a hundred times as long.
        def seconds(count):
            clients = [{"id": f"c{at}", "email": f"c{at}@example.invalid", "createdAt": "2025-01-01T00:00:00Z"} for at in range(count)]
            rows = [visit(f"c{at}", f"2026-{month:02}-0{1 + at % 9} 10:00 completed", "America/Toronto")
                    for at in range(count) for month in range(1, 9)]
            started = time.process_time()
            self.assertEqual(len(reminders.overdue_leads(clients, 14, NOW, rows, {}, ZONE)), count)
            return time.process_time() - started

        small = min(seconds(300) for _ in range(3))
        self.assertLess(seconds(3000), small * 40)


class LeadReminderPolicyTests(unittest.TestCase):
    def test_first_send_waits_for_local_daytime(self):
        fp = reminders.reminder_fingerprint(LEADS, 14)
        self.assertFalse(reminders.reminder_due({}, fp, NOW - dt.timedelta(minutes=1), ZONE))
        self.assertTrue(reminders.reminder_due({}, fp, NOW, ZONE))
        self.assertTrue(reminders.reminder_due({}, fp, NOW + dt.timedelta(minutes=59), ZONE))
        self.assertTrue(reminders.reminder_due({}, fp, NOW + dt.timedelta(hours=7, minutes=59), ZONE))
        self.assertFalse(reminders.reminder_due({}, fp, NOW + dt.timedelta(hours=8), ZONE))

    def test_timezone_prefers_profile_then_account_and_falls_back_to_utc(self):
        self.assertEqual(str(reminders.reminder_timezone({"timezone": "Asia/Tokyo"}, {"timezone": "Europe/London"})), "Asia/Tokyo")
        self.assertEqual(str(reminders.reminder_timezone({}, {"time_zone": "Europe/London"})), "Europe/London")
        for profile in ({}, {"timezone": "Not/AZone"}):
            self.assertEqual(str(reminders.reminder_timezone(profile, {})), "UTC")

    def test_daylight_saving_still_starts_at_nine_local(self):
        fp = reminders.reminder_fingerprint(LEADS, 14)
        summer = dt.datetime(2026, 7, 3, 13, tzinfo=dt.timezone.utc)
        self.assertTrue(reminders.reminder_due({}, fp, summer, ZONE))
        self.assertFalse(reminders.reminder_due({}, fp, summer - dt.timedelta(minutes=1), ZONE))
        self.assertFalse(reminders.reminder_due({}, fp, summer + dt.timedelta(hours=8), ZONE))

    def test_unchanged_set_waits_seven_days_across_restarts(self):
        record = json.loads(json.dumps(record_at()))
        fp = reminders.reminder_fingerprint(LEADS, 14)
        for days in range(7):
            self.assertFalse(reminders.reminder_due(record, fp, NOW + dt.timedelta(days=days), ZONE))
        self.assertTrue(reminders.reminder_due(record, fp, NOW + dt.timedelta(days=7), ZONE))

    def test_material_change_waits_until_another_local_day(self):
        changed = LEADS + [{"id": "lead-2", "createdAt": "2026-10-02T00:00:00Z"}]
        fp = reminders.reminder_fingerprint(changed, 14)
        self.assertFalse(reminders.reminder_due(record_at(), fp, NOW + dt.timedelta(minutes=30), ZONE))
        self.assertTrue(reminders.reminder_due(record_at(), fp, NOW + dt.timedelta(days=1), ZONE))

    def test_fingerprint_ignores_aging_order_and_notes_but_detects_contact_changes(self):
        lead = LEADS[0]
        fp = reminders.reminder_fingerprint([lead], 14)
        self.assertEqual(fp, reminders.reminder_fingerprint([{**lead, "days_since_contact": 99, "notes": "changed", "name": "Edited name"}], 14))
        two = [lead, {"id": "lead-2", "createdAt": "2026-10-02T00:00:00Z"}]
        self.assertEqual(reminders.reminder_fingerprint(two, 14), reminders.reminder_fingerprint(two[::-1], 14))
        self.assertNotEqual(fp, reminders.reminder_fingerprint([{**lead, "last_contacted": "2026-10-31T00:00:00Z"}], 14))
        self.assertNotEqual(fp, reminders.reminder_fingerprint(two, 14))
        self.assertNotEqual(fp, reminders.reminder_fingerprint([lead], 30))

    def test_overdue_selection_keeps_weekly_eligibility_and_does_not_mutate_contacts(self):
        before = json.dumps(LEADS)
        leads = LEADS + [{"id": "new", "createdAt": NOW.isoformat()}, {"id": "broken", "last_contacted": "invalid"}, None]
        selected = reminders.overdue_leads(leads, 14, NOW)
        self.assertEqual([item["id"] for item in selected], ["lead-1", "broken"])
        self.assertGreater(selected[0]["days_since_contact"], 16)
        self.assertEqual(json.dumps(LEADS), before)

    def test_offset_timestamps_are_compared_as_instants(self):
        when = NOW - dt.timedelta(days=14)
        selected = reminders.overdue_leads([{"id": "offset", "createdAt": when.astimezone(ZONE).isoformat()}], 14, NOW)
        self.assertEqual(selected[0]["days_since_contact"], 14)

    def test_invalid_or_future_state_cannot_trigger_a_send(self):
        fp = reminders.reminder_fingerprint(LEADS, 14)
        with self.assertRaises(ValueError):
            reminders.reminder_due({"attempted_at": "broken"}, fp, NOW, ZONE)
        self.assertFalse(reminders.reminder_due(record_at(NOW + dt.timedelta(days=1)), fp, NOW, ZONE))


@unittest.skipUnless(os.name == "posix", "Production file-lock integration requires POSIX; run in Linux CI")
class LeadReminderStoreTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = os.path.join(self.directory.name, reminders.STATE_FILE)

    def send(self, **kwargs):
        return reminders.send_if_due(self.path, OWNER, now=kwargs.pop("now", NOW), prepare=kwargs.pop("prepare", prepared), **kwargs)

    def state(self):
        return json.loads(Path(self.path).read_text())[OWNER]

    def test_accepted_marker_persists_and_independent_call_does_not_repeat(self):
        provider = Mock(return_value=True)
        self.assertTrue(self.send(send=provider))
        self.assertEqual(self.state()["last_sent_at"], NOW.isoformat())
        self.assertFalse(self.send(send=provider, now=NOW + dt.timedelta(days=1)))
        self.assertEqual(provider.call_count, 1)

    def test_two_real_processes_cannot_both_claim_one_briefing(self):
        context = multiprocessing.get_context("fork")
        ready, results = context.Event(), context.Queue()
        workers = [context.Process(target=concurrent_sender, args=(self.path, ready, results)) for _ in range(2)]
        for worker in workers:
            worker.start()
        try:
            ready.set()
            outcomes = [results.get(timeout=10) for _ in workers]
            for worker in workers:
                worker.join(10)
                self.assertEqual(worker.exitcode, 0)
            self.assertEqual(sorted(outcomes), [False, True])
        finally:
            for worker in workers:
                if worker.is_alive():
                    worker.terminate()
                    worker.join()
            results.close()

    def test_rejected_provider_is_not_recorded_as_sent_and_is_not_hammered(self):
        provider = Mock(return_value=False)
        self.assertFalse(self.send(send=provider))
        self.assertNotIn("last_sent_at", self.state())
        self.assertFalse(self.send(send=provider, now=NOW + dt.timedelta(days=1)))
        self.assertEqual(provider.call_count, 1)
        self.assertFalse(self.send(send=provider, now=NOW + dt.timedelta(days=7)))
        self.assertEqual(provider.call_count, 2)

    def test_lost_provider_response_keeps_claim_without_success_receipt(self):
        provider = Mock(side_effect=TimeoutError("synthetic uncertain outcome"))
        with self.assertRaises(TimeoutError):
            self.send(send=provider)
        self.assertNotIn("last_sent_at", self.state())
        self.assertFalse(self.send(send=provider, now=NOW + dt.timedelta(minutes=15)))
        self.assertEqual(provider.call_count, 1)

    def test_failure_after_provider_acceptance_does_not_repeat_after_restart(self):
        import value_receipt as store
        real_write = store._write
        writes = 0

        def interrupted_write(path, state):
            nonlocal writes
            writes += 1
            if writes == 2:
                raise OSError("synthetic disk failure")
            real_write(path, state)

        provider = Mock(return_value=True)
        with patch.object(store, "_write", side_effect=interrupted_write), self.assertRaises(OSError):
            self.send(send=provider)
        self.assertNotIn("last_sent_at", self.state())
        self.assertFalse(self.send(send=provider, now=NOW + dt.timedelta(days=1)))
        self.assertEqual(provider.call_count, 1)

    def test_corrupt_store_or_failed_claim_never_calls_provider(self):
        import value_receipt as store
        provider = Mock(return_value=True)
        Path(self.path).write_text("broken json")
        with self.assertRaises(store.EvidenceStoreError):
            self.send(send=provider)
        Path(self.path).unlink()
        with patch.object(store, "_write", side_effect=OSError("synthetic disk failure")), self.assertRaises(OSError):
            self.send(send=provider)
        provider.assert_not_called()

    def test_guard_runs_inside_claim_and_can_refuse_removed_account(self):
        provider = Mock(return_value=True)
        self.assertFalse(self.send(send=provider, prepare=lambda _now: None))
        provider.assert_not_called()
        self.assertFalse(os.path.exists(self.path))

    def test_claims_are_per_account_and_material_changes_wait_until_tomorrow(self):
        provider = Mock(return_value=True)
        self.assertTrue(self.send(send=provider))
        self.assertTrue(reminders.send_if_due(self.path, "other@example.invalid", now=NOW, prepare=prepared, send=provider))
        changed = LEADS + [{"id": "lead-2", "createdAt": "2026-10-01T12:00:00Z"}]
        prepare_changed = lambda _now: (changed, 14, ZONE)
        self.assertFalse(self.send(send=provider, prepare=prepare_changed, now=NOW + dt.timedelta(minutes=30)))
        self.assertTrue(self.send(send=provider, prepare=prepare_changed, now=NOW + dt.timedelta(days=1)))
        self.assertEqual(provider.call_count, 3)


@unittest.skipUnless(os.name == "posix", "Flask/storage integration requires POSIX; run in Linux CI")
class LeadReminderSchedulerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = tempfile.TemporaryDirectory()
        os.environ.setdefault("DATA_ROOT", cls.data.name)
        os.environ.setdefault("RUN_SCHEDULER", "0")
        os.environ.setdefault("SESSION_SECRET", "test-only-lead-reminder-session-secret-long-enough")
        os.environ.setdefault("DATA_ENCRYPTION_KEY", "test-only-independent-lead-reminder-data-key-long-enough")
        import app
        cls.core = app

    @classmethod
    def tearDownClass(cls):
        cls.data.cleanup()

    def test_existing_mailer_propagates_acceptance(self):
        with patch.object(self.core, "load_users", return_value={}), patch.object(self.core, "send_email_with_template", return_value=False):
            self.assertFalse(self.core.send_warning_summary_email(OWNER, LEADS, 14))
        with patch.object(self.core, "load_users", return_value={}), patch.object(self.core, "send_email_with_template", return_value=True):
            self.assertTrue(self.core.send_warning_summary_email(OWNER, LEADS, 14))

    def test_email_says_what_it_counts_and_opens_that_list(self):
        rows = [visit("lead-1", "2026-09-01 10:00 completed", "America/Toronto")]
        never = {"id": "lead-2", "name": "Synthetic <b>two</b>", "createdAt": "2026-10-01T12:00:00Z"}
        named = reminders.overdue_leads(LEADS + [never], 14, NOW, rows, {}, ZONE)
        with patch.object(self.core, "load_users", return_value={}), patch.object(self.core, "send_email_with_template", return_value=True) as mail:
            self.core.send_warning_summary_email(OWNER, named, 14)
            self.core.send_warning_summary_email(OWNER, named[:1], 7)
        both, one = (call.kwargs for call in mail.call_args_list)
        self.assertEqual(both["subject"], "2 clients have had no contact or visit in 14 days")
        self.assertEqual(one["subject"], "1 client has had no contact or visit in 7 days")
        self.assertTrue(both["dynamic_data"]["crm_link"].endswith("/app?section=dashboard&filter=attention"))
        text = re.sub(r"<[^>]+>|&nbsp;", "", both["dynamic_data"]["lead_list"])
        self.assertIn("Last contact or visit: 2026-09-01 (78 days ago)", text)
        self.assertIn("No contact or visit recorded. Added 48 days ago.", text)
        self.assertIn("booked, not due yet, or newly added and not past due is left out", text)
        self.assertNotIn("<b>two</b>", both["dynamic_data"]["lead_list"])

    def test_email_does_not_guess_when_a_client_without_a_date_was_added(self):
        named = reminders.overdue_leads([{"id": "lead-1", "name": "Synthetic contact", "createdAt": "0001-01-01"}], 14, NOW)
        with patch.object(self.core, "load_users", return_value={}), patch.object(self.core, "send_email_with_template", return_value=True) as mail:
            self.core.send_warning_summary_email(OWNER, named, 14)
        text = re.sub(r"<[^>]+>|&nbsp;", " ", mail.call_args.kwargs["dynamic_data"]["lead_list"])
        self.assertIn("No contact or visit recorded.", text)
        self.assertNotIn("days ago", text)

    def test_no_type_of_business_is_told_about_someone_the_app_calls_in_touch(self):
        self.assertGreaterEqual(min(self.core.BUSINESS_TYPE_INTERVALS.values()), 7)

    def test_scheduler_leaves_out_the_booked_and_reads_the_calendars_own_clock(self):
        core = self.core
        active = {"email": OWNER, "org_id": OWNER, "role": "owner", "status": "active", "businessType": "Barber"}
        class VancouverMorning(FixedDateTime):  # 09:30 there
            moment = dt.datetime(2026, 11, 18, 17, 30, tzinfo=dt.timezone.utc)
        people = [{"id": name, "name": name, "createdAt": "2026-01-01T00:00:00Z"} for name in ("booked", "due-today", "late")]
        saved = [
            {"id": "1", "lead_id": "booked", "appointment_time": "2026-09-01T10:00:00", "status": "completed"},
            {"id": "2", "lead_id": "booked", "appointment_time": "2026-11-19T04:00:00Z", "status": "scheduled"},  # the 18th there
            {"id": "3", "lead_id": "due-today", "appointment_time": "2026-10-21T10:00:00", "done": True},
            {"id": "4", "lead_id": "late", "appointment_time": "2026-10-21T03:00:00Z", "status": "completed"},  # the 20th there
            {"id": "5", "lead_id": "late", "appointment_time": "not a time", "status": "scheduled"},
            {"id": "6", "lead_id": "late", "appointment_time": "0001-01-01T00:00:00Z", "status": "completed"},
            {"id": "7", "lead_id": "late", "appointment_time": "9999-12-31T23:59:59", "status": "completed"},
        ]
        with tempfile.TemporaryDirectory() as directory, patch.object(core, "DATA_ROOT", directory), \
             patch.object(core.datetime, "datetime", VancouverMorning), \
             patch.object(core, "load_users", return_value={OWNER: active}), \
             patch.object(core, "load_user_profile", return_value={"timezone": "America/Vancouver"}), \
             patch.object(core, "load_user_leads", return_value=people), \
             patch.object(core, "load_appointments", return_value={OWNER: saved}), \
             patch.object(core, "send_warning_summary_email", return_value=True) as provider:
            core.check_for_lead_reminders()
        provider.assert_called_once()
        workspace, named, interval = provider.call_args.args
        self.assertEqual((workspace, [lead["id"] for lead in named], interval), (OWNER, ["late"], 14))

    def test_inactive_account_quiet_hours_and_current_guard_block_sends(self):
        core = self.core
        active = {"email": OWNER, "org_id": OWNER, "role": "owner", "status": "active"}
        for current_users, profile in (({}, {}), ({OWNER: {**active, "status": "suspended"}}, {}), ({OWNER: active}, {"timezone": "America/Toronto", "quiet_hours_start": "08:00", "quiet_hours_end": "10:00"})):
            with self.subTest(current_users=bool(current_users), quiet=bool(profile)), tempfile.TemporaryDirectory() as directory:
                with patch.object(core, "DATA_ROOT", directory), patch.object(core.datetime, "datetime", FixedDateTime), \
                     patch.object(core, "load_users", side_effect=[{OWNER: active}, current_users]), \
                     patch.object(core, "load_user_profile", return_value=profile), \
                     patch.object(core, "send_warning_summary_email") as provider:
                    core.check_for_lead_reminders()
                provider.assert_not_called()

    def test_scheduler_repeated_ticks_send_once_without_extra_notification(self):
        core = self.core
        active = {"email": OWNER, "org_id": OWNER, "role": "owner", "status": "active"}
        with tempfile.TemporaryDirectory() as directory, patch.object(core, "DATA_ROOT", directory), \
             patch.object(core.datetime, "datetime", FixedDateTime), \
             patch.object(core, "load_users", return_value={OWNER: active}), \
             patch.object(core, "load_user_profile", return_value={"timezone": "America/Toronto"}), \
             patch.object(core, "load_user_leads", return_value=LEADS), \
             patch.object(core, "log_notification") as notification, \
             patch.object(core, "send_warning_summary_email", return_value=True) as provider:
            core.check_for_lead_reminders()
            core.check_for_lead_reminders()
            provider.assert_called_once()
            notification.assert_not_called()

    def test_deleted_workspace_is_not_recreated_after_accepted_send(self):
        import app_account
        core = self.core
        active = {"email": OWNER, "org_id": OWNER, "role": "owner", "status": "active"}
        users = {OWNER: active}
        real_send_if_due = reminders.send_if_due
        with tempfile.TemporaryDirectory() as directory:
            notes = Path(directory) / "notifications.json"
            notes.write_text(json.dumps({OWNER: [{"subject": "Earlier notification"}]}))

            def send_then_finish_deletion(*args, **kwargs):
                result = real_send_if_due(*args, **kwargs)
                self.assertTrue(result)
                # Deletion can finish once the receipt lock is released, before
                # the scheduler resumes. Neither a receipt nor a notification
                # may then restore the deleted workspace.
                users.clear()
                app_account._purge_workspace_json(OWNER)
                return result

            with patch.object(core, "DATA_ROOT", directory), \
                 patch.object(core, "NOTIFICATIONS_FILE", str(notes)), \
                 patch.object(app_account, "DATA_ROOT", directory), \
                 patch.object(core.datetime, "datetime", FixedDateTime), \
                 patch.object(core, "load_users", side_effect=lambda: dict(users)), \
                 patch.object(core, "load_user_profile", return_value={"timezone": "America/Toronto"}), \
                 patch.object(core, "load_user_leads", return_value=LEADS), \
                 patch.object(core, "send_warning_summary_email", return_value=True) as provider, \
                 patch.object(reminders, "send_if_due", side_effect=send_then_finish_deletion):
                core.check_for_lead_reminders()
            provider.assert_called_once()
            self.assertNotIn(OWNER, json.loads(notes.read_text()))
            self.assertNotIn(OWNER, json.loads((Path(directory) / reminders.STATE_FILE).read_text()))

    def test_scheduler_waits_until_quiet_hours_end_during_daytime(self):
        core = self.core
        active = {"email": OWNER, "org_id": OWNER, "role": "owner", "status": "active"}
        class LaterClock(FixedDateTime):
            moment = NOW + dt.timedelta(hours=2)
        with tempfile.TemporaryDirectory() as directory, patch.object(core, "DATA_ROOT", directory), \
             patch.object(core, "load_users", return_value={OWNER: active}), \
             patch.object(core, "load_user_profile", return_value={"timezone": "America/Toronto", "quiet_hours_start": "22:00", "quiet_hours_end": "11:00"}), \
             patch.object(core, "load_user_leads", return_value=LEADS), \
             patch.object(core, "log_notification"), \
             patch.object(core, "send_warning_summary_email", return_value=True) as provider:
            with patch.object(core.datetime, "datetime", FixedDateTime):
                core.check_for_lead_reminders()
            provider.assert_not_called()
            with patch.object(core.datetime, "datetime", LaterClock):
                core.check_for_lead_reminders()
            provider.assert_called_once()

    def test_account_purge_includes_reminder_state(self):
        import app_account
        with tempfile.TemporaryDirectory() as directory, patch.object(app_account, "DATA_ROOT", directory):
            path = Path(directory) / reminders.STATE_FILE
            path.write_text(json.dumps({OWNER: record_at(), "other@example.invalid": record_at()}))
            app_account._purge_workspace_json(OWNER)
            self.assertEqual(set(json.loads(path.read_text())), {"other@example.invalid"})


if __name__ == "__main__":
    unittest.main()

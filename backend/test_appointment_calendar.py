"""Regression coverage for appointment and Google Calendar time semantics."""

import datetime
import json
import os
import tempfile
import unittest
import urllib.parse
from unittest.mock import patch


os.environ.setdefault("USE_SQLITE", "false")
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-with-adequate-length")
os.environ.setdefault("DATA_ENCRYPTION_KEY", "different-test-data-encryption-key-with-adequate-length")
os.environ.setdefault("RUN_SCHEDULER", "0")

import app as retainai  # noqa: E402
import app_imports as google_imports  # noqa: E402
import app_wa_auto_appointments as wa_appointments  # noqa: E402


def _users():
    return {
        "owner@example.com": {
            "email": "owner@example.com",
            "name": "Owner",
            "business": "Example Studio",
            "status": "active",
            "security_version": 0,
        }
    }


class _GoogleResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code
        self.text = json.dumps(payload)

    def json(self):
        return self._payload


class AppointmentTimeTests(unittest.TestCase):
    def _client(self):
        client = retainai.app.test_client()
        with client.session_transaction() as signed_session:
            signed_session["user_email"] = "owner@example.com"
            signed_session["org_email"] = "owner@example.com"
            signed_session["security_version"] = 0
        return client

    def test_mutations_share_provider_lock_and_confirm_after_unlock(self):
        import value_receipt
        from contextlib import contextmanager

        owner = "owner@example.com"
        events = []

        @contextmanager
        def record_lock(path):
            if path == retainai.APPOINTMENTS_FILE:
                events.append("lock")
                yield
                events.append("unlock")
            else:
                yield

        with tempfile.TemporaryDirectory() as directory, patch.object(
            retainai, "APPOINTMENTS_FILE", os.path.join(directory, "appointments.json")
        ), patch.object(wa_appointments, "FILE_APPTS", retainai.APPOINTMENTS_FILE), patch.object(
            value_receipt, "_locked", record_lock
        ), patch.object(retainai, "load_users", return_value=_users()), patch.object(
            retainai, "load_user_profile", return_value={}
        ), patch.object(retainai, "load_leads", return_value={owner: [
            {"id": "1", "email": "j@example.com"}
        ]}), patch.object(retainai, "create_ics_file"), patch.object(
            retainai, "_appointment_email_footer", return_value={"unsubscribe_url": "https://example.com"}
        ), patch.object(retainai, "add_notification"), patch.object(
            retainai, "send_email_with_template",
            side_effect=lambda **kw: events.append(("confirm", len(retainai.load_appointments()[owner]))) or True,
        ):
            client = self._client()
            url = "/api/appointments/" + owner
            with patch.object(retainai, "load_appointments", side_effect=self._observe(
                retainai.load_appointments, events, "read"
            )), patch.object(retainai, "save_appointments", side_effect=self._observe(
                retainai.save_appointments, events, "write"
            )):
                response = client.post(url, json={"lead_id": "1", "appointment_time": "2030-07-02T10:30"})
                self.assertEqual(response.status_code, 201)
                target = url + "/" + response.get_json()["appointment"]["id"]
                self.assertEqual(client.put(target, json={"status": "completed"}).status_code, 200)
                self.assertEqual(client.delete(target).status_code, 200)
            cycle = ["lock", "read", "write", "unlock"]
            self.assertEqual(events, cycle + ["read", ("confirm", 1)] + cycle * 2)
            events.clear()
            with retainai.app.app_context():
                wa_appointments._add_appointment(owner, {"id": "wa"})
                wa_appointments.mark_wa_auto_appointment_done(owner, "wa")
                wa_appointments.delete_wa_auto_appointment(owner, "wa")
            self.assertEqual(events, ["lock", "unlock"] * 3)

    @staticmethod
    def _observe(fn, events, name):
        def observed(*args):
            events.append(name)
            return fn(*args)
        return observed

    def test_appointment_alerts_stay_read_and_hide_terminal_visits(self):
        owner = "owner@example.com"
        soon = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=1)).isoformat()
        rows = [{"id": status, "status": status, "appointment_time": soon}
                for status in ("scheduled", "completed", "canceled", "no_show", "no-show")]
        rows.append({"id": "old", "done": True, "appointment_time": soon})
        with tempfile.TemporaryDirectory() as directory, patch.object(
            retainai, "NOTIFICATIONS_FILE", os.path.join(directory, "notifications.json")
        ), patch.object(retainai, "load_users", return_value=_users()), patch.object(
            retainai, "load_appointments", return_value={owner: rows}
        ):
            client = self._client()
            url = "/api/notifications/" + owner
            for _ in range(2):
                retainai.add_notification(owner, "Appointment no-show", channel="appointment",
                                          extra={"appointment_id": "no_show"})
            def alerts():
                return client.get(url).get_json()["notifications"]
            self.assertCountEqual([n["appointment_id"] for n in alerts()], ["scheduled", "no_show", "no-show"])
            for alert in alerts():
                self.assertEqual(client.post(f"{url}/{alert['id']}/mark_read").status_code, 200)
            self.assertTrue(all(n["read"] for n in alerts()))
            rows[0]["status"] = "cancelled"
            self.assertEqual(len(alerts()), 2)
            self.assertEqual(client.post(url + "/appt_upcoming_unknown/mark_read").status_code, 404)

    def test_a_booking_in_the_first_or_last_year_stops_nobody_elses(self):
        owner = "owner@example.com"
        now = datetime.datetime.now(datetime.timezone.utc)
        edges = [{"id": f"edge-{number}", "appointment_time": when, "timezone": zone, "status": "scheduled"}
                 for number, (when, zone) in enumerate((
                     ("9999-12-31T23:59:59", "America/Toronto"), ("9999-12-31T23:59:59-12:00", "America/Toronto"),
                     ("9999-12-31T23:59:59Z", "Asia/Tokyo"), ("0001-01-01T00:00:00", "Asia/Tokyo"),
                     ("0001-01-01T00:00:00+12:00", "America/Toronto")))]
        soon = {"id": "soon", "appointment_time": (now + datetime.timedelta(days=1)).isoformat(), "status": "scheduled"}
        over = {"id": "over", "appointment_time": (now - datetime.timedelta(hours=2)).isoformat(), "status": "scheduled"}
        with tempfile.TemporaryDirectory() as directory, patch.multiple(
            retainai, NOTIFICATIONS_FILE=os.path.join(directory, "notifications.json"), ICS_DIR=directory,
            load_users=_users, load_user_profile=lambda email: {"timezone": "America/Toronto"},
            load_appointments=lambda: {owner: [*edges, soon, over]}, save_appointments=lambda rows: None,
            _account_has_access=lambda user: True,
        ), patch.object(retainai.dispatch_safety, "dispatch_once") as dispatch:
            alerts = self._client().get(f"/api/notifications/{owner}").get_json()["notifications"]
            self.assertEqual([alert["appointment_id"] for alert in alerts], ["soon"])
            retainai.send_post_appointment_update_prompts()
            self.assertEqual([call.args[1][2] for call in dispatch.call_args_list], ["over"])
            # It can still be cancelled or given a real day, and no new one is accepted.
            url = f"/api/appointments/{owner}/edge-0"
            self.assertEqual(self._client().put(url, json={"status": "cancelled"}).status_code, 200)
            self.assertEqual(self._client().put(url, json={"appointment_time": "2030-01-02T10:00:00"}).status_code, 200)
            self.assertEqual(self._client().put(url, json={"appointment_time": "9999-12-31T23:59:59"}).status_code, 400)

    def test_a_refused_change_comes_back_with_the_booking_as_it_is_now(self):
        row = {"id": "a", "appointment_time": "2030-01-02T10:00:00", "status": "scheduled", "notes": "moved",
               "updated_at": "2029-12-01T10:00:00Z"}
        with patch.multiple(
            retainai, load_users=_users, load_user_profile=lambda email: {"timezone": "America/Toronto"},
            load_appointments=lambda: {"owner@example.com": [row]},
        ), patch.object(retainai, "save_appointments") as save:
            client = self._client()
            refused = client.put("/api/appointments/owner@example.com/a", json={"notes": "mine", "if_updated_at": "2029-11-01T10:00:00Z"})
            self.assertEqual(refused.status_code, 409)
            self.assertEqual(refused.get_json()["appointment"], client.get("/api/appointments/owner@example.com").get_json()["appointments"][0])
            save.assert_not_called()

    def test_create_interprets_datetime_local_in_workspace_timezone(self):
        saved = {}
        users = _users()
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(
            retainai,
            "load_leads",
            return_value={"owner@example.com": [{"id": "lead-1", "name": "Jenna"}]},
        ), patch.object(retainai, "load_appointments", return_value={}), patch.object(
            retainai, "save_appointments", side_effect=lambda rows: saved.update(rows)
        ), patch.object(retainai, "create_ics_file"), patch.object(
            retainai, "send_email_with_template", return_value=False
        ), patch.object(retainai, "add_notification"):
            response = self._client().post(
                "/api/appointments/owner@example.com",
                json={
                    "lead_id": "lead-1",
                    "title": "Consultation",
                    "appointment_time": "2030-07-02T10:30:00",
                    "duration": 30,
                },
            )

        self.assertEqual(response.status_code, 201)
        created = saved["owner@example.com"][0]
        self.assertEqual(created["appointment_time"], "2030-07-02T10:30:00-04:00")
        self.assertEqual(created["timezone"], "America/Toronto")
        self.assertEqual(created["status"], "scheduled")
        self.assertFalse(created["done"])

    def test_rejected_confirmation_returns_a_warning_without_losing_the_booking(self):
        with patch.object(retainai, "load_users", return_value=_users()), patch.object(
            retainai, "load_leads", return_value={"owner@example.com": [{"id": "1", "email": "j@example.com"}]}
        ), patch.object(retainai, "load_appointments", return_value={}), patch.object(
            retainai, "save_appointments"
        ) as save, patch.object(retainai, "create_ics_file"), patch.object(
            retainai, "_appointment_email_footer", return_value={"unsubscribe_url": "https://example.com"}
        ), patch.object(retainai, "send_email_with_template", side_effect=[False, OSError("offline")]), patch.object(
            retainai, "add_notification"
        ):
            for attempt in (1, 2):
                response = self._client().post("/api/appointments/owner@example.com",
                                               json={"lead_id": "1", "appointment_time": "2030-07-02T10:30"})
                self.assertEqual(save.call_count, attempt)
                self.assertEqual(response.status_code, 201)
                self.assertEqual(response.get_json()["confirmation_reason"], "delivery_failed")
                self.assertIn("email service", response.get_json()["message"])

    def test_a_confirmation_goes_only_to_the_address_the_form_showed(self):
        for shown, reason, words in (
            ({}, None, "confirmation sent"),
            ({"lead_email": " J@Example.com "}, None, "confirmation sent"),
            ({"lead_email": ""}, "client_email_missing", "has no email address"),
            ({"lead_email": None}, "client_email_missing", "has no email address"),
            ({"lead_email": "new@example.com"}, "client_email_changed", "was just changed"),
        ):
            with self.subTest(shown=shown), patch.object(retainai, "load_users", return_value=_users()), patch.object(
                retainai, "load_leads", return_value={"owner@example.com": [{"id": "1", "name": "Jenna", "email": "j@example.com"}]}
            ), patch.object(retainai, "load_appointments", return_value={}), patch.object(
                retainai, "save_appointments"
            ) as save, patch.object(retainai, "create_ics_file"), patch.object(
                retainai, "_appointment_email_footer", return_value={"unsubscribe_url": "https://example.com"}
            ), patch.object(retainai, "send_email_with_template", return_value=True) as send, patch.object(
                retainai, "add_notification"
            ) as notify:
                response = self._client().post("/api/appointments/owner@example.com",
                                               json={"lead_id": "1", "appointment_time": "2030-07-02T10:30", **shown})
            self.assertEqual(response.status_code, 201)
            save.assert_called_once()
            payload = response.get_json()
            self.assertEqual(payload["confirmation_reason"], reason)
            self.assertIn(words, payload["message"])
            self.assertEqual(payload["confirmation_skipped"], bool(reason))
            self.assertEqual([call.kwargs["to_email"] for call in send.call_args_list], [] if reason else ["j@example.com"])
            if reason:
                self.assertIn(words, notify.call_args.kwargs["message"])

    def test_a_visit_entered_after_the_fact_sends_no_email(self):
        client_row = {"id": "1", "name": "Jenna Park", "email": "j@example.com"}
        for body in (
            {"appointment_time": "2020-07-02T10:30"},
            {"appointment_time": "2030-07-02T10:30", "status": "completed"},
        ):
            with self.subTest(body=body), patch.object(retainai, "load_users", return_value=_users()), patch.object(
                retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
            ), patch.object(retainai, "load_leads", return_value={"owner@example.com": [client_row]}), patch.object(
                retainai, "load_appointments", return_value={}
            ), patch.object(retainai, "save_appointments") as save, patch.object(retainai, "create_ics_file"), patch.object(
                retainai, "_appointment_email_footer", return_value={"unsubscribe_url": "https://example.com"}
            ), patch.object(retainai, "send_email_with_template") as send, patch.object(retainai, "add_notification") as notify:
                response = self._client().post("/api/appointments/owner@example.com", json={"lead_id": "1", **body})
            self.assertEqual(response.status_code, 201)
            save.assert_called_once()
            send.assert_not_called()
            payload = response.get_json()
            self.assertEqual(payload["confirmation_reason"], "visit_in_past")
            self.assertTrue(payload["confirmation_skipped"])
            self.assertFalse(payload["confirmation_sent"])
            self.assertEqual(notify.call_args.kwargs["subject"], "Appointment created")
            self.assertRegex(notify.call_args.kwargs["message"], r"^Visit on \w+, July 2 at 10:30 AM added for Jenna Park\.$")

    def test_a_saved_change_is_told_as_what_happened(self):
        before = {"lead_full_name": "Jenna Park", "appointment_time": "2030-07-02T10:30:00-04:00",
                  "timezone": "America/Toronto", "status": "scheduled"}
        for change, sentence in (
            ({"status": "completed"}, "Jenna Park's visit was completed."),
            ({"status": "no-show"}, "Jenna Park was marked as a no-show."),
            ({"status": "cancelled"}, "Jenna Park's booking was cancelled."),
            ({"appointment_time": "2030-07-03T00:05:00-04:00"},
             "Jenna Park's booking was moved to Wednesday, July 3 at 12:05 AM."),
            ({"notes": "Prefers mornings"}, "Jenna Park's booking was edited."),
        ):
            with self.subTest(change=change):
                self.assertEqual(retainai._appointment_change(before, {**before, **change}), sentence)
        self.assertEqual(
            retainai._appointment_change({**before, "status": "completed"}, before), "Jenna Park's booking is open again."
        )
        # Rows saved by older builds: no status, a status we no longer know, a time without a zone.
        old = {"lead_email": "j@example.com", "appointment_time": "2030-07-02T10:30:00", "timezone": "America/Toronto"}
        self.assertEqual(retainai._appointment_change(old, {**old, "status": "scheduled"}), "j@example.com's booking was edited.")
        self.assertEqual(retainai._appointment_change({**old, "done": True}, {**old, "status": "completed"}),
                         "j@example.com's booking was edited.")
        self.assertEqual(retainai._appointment_change({**old, "status": "mystery"}, {**old, "status": "completed"}),
                         "j@example.com's visit was completed.")

    def test_emailed_appointment_requires_business_before_any_side_effect(self):
        users = _users()
        users["owner@example.com"].update(business="", businessName=" ", businessType="Salon")
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai, "load_leads", return_value={"owner@example.com": [{"id": "lead-1", "name": "Jenna", "email": "jenna@example.com"}]}), patch.object(
            retainai, "save_appointments"
        ) as save, patch.object(retainai, "create_ics_file") as create_ics, patch.object(retainai, "send_email_with_template") as send:
            response = self._client().post("/api/appointments/owner@example.com", json={"lead_id": "lead-1", "appointment_time": "2030-07-02T10:30:00", "duration": 30})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["code"], "business_profile_required")
        save.assert_not_called(); create_ics.assert_not_called(); send.assert_not_called()

    def test_no_email_appointment_can_be_saved_before_business_setup(self):
        users = _users()
        users["owner@example.com"].update(business="", businessName="")
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai, "load_leads", return_value={"owner@example.com": [{"id": "lead-1", "name": "Jenna"}]}), patch.object(
            retainai, "load_appointments", return_value={}
        ), patch.object(retainai, "save_appointments") as save, patch.object(retainai, "create_ics_file"), patch.object(retainai, "send_email_with_template") as send, patch.object(retainai, "add_notification"):
            response = self._client().post("/api/appointments/owner@example.com", json={"lead_id": "lead-1", "appointment_time": "2030-07-02T10:30:00", "duration": 30})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.get_json()["appointment"]["business_name"], "")
        self.assertTrue(response.get_json()["confirmation_skipped"])
        save.assert_called_once(); send.assert_not_called()

    def test_get_normalizes_legacy_nested_store_and_naive_time(self):
        users = _users()
        legacy = {
            "owner@example.com": [
                {
                    "id": "legacy-1",
                    "appointment_time": "2030-01-02T10:30:00",
                    "status": "booked",
                }
            ]
        }
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai, "load_appointments", return_value=legacy):
            response = self._client().get("/api/appointments/owner@example.com")

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["timezone"], "America/Toronto")
        row = payload["appointments"][0]
        self.assertEqual(row["appointment_time"], "2030-01-02T10:30:00-05:00")
        self.assertEqual(row["date"], "2030-01-02")
        self.assertEqual(row["time"], "10:30")

    def test_nonexistent_dst_wall_time_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "daylight-saving transition"):
            retainai._appointment_time(
                "2030-03-10T02:30:00",
                "America/Toronto",
            )

    def test_calendar_durations_use_elapsed_time_during_fall_back(self):
        for offset, start, end in [("-04:00", "053000", "060000"), ("-05:00", "063000", "070000")]:
            with self.subTest(offset=offset), tempfile.TemporaryDirectory() as directory, patch.object(
                retainai, "ICS_DIR", directory
            ):
                appointment = {"id": "a", "timezone": "America/Toronto", "duration": 30,
                               "appointment_time": "2026-11-01T01:30:00" + offset}
                filename = retainai.create_ics_file(appointment)
                with open(os.path.join(directory, filename), encoding="utf-8") as handle:
                    contents = handle.read()
                self.assertIn(f"DTSTART:20261101T{start}Z", contents)
                self.assertIn(f"DTEND:20261101T{end}Z", contents)
                query = urllib.parse.urlparse(retainai.make_google_calendar_link(appointment)).query
                self.assertEqual(urllib.parse.parse_qs(query)["dates"], [f"20261101T{start}Z/20261101T{end}Z"])

    def test_ics_and_google_link_represent_the_same_instant(self):
        appointment = {
            "id": "appointment-1",
            "appointment_time": "2030-07-02T10:30:00-04:00",
            "timezone": "America/Toronto",
            "duration": 45,
            "user_name": "Owner",
            "business_name": "Example Studio",
        }
        with tempfile.TemporaryDirectory() as directory, patch.object(
            retainai, "ICS_DIR", directory
        ):
            filename = retainai.create_ics_file(appointment)
            with open(os.path.join(directory, filename), "r", encoding="utf-8") as handle:
                contents = handle.read()

        self.assertIn("DTSTART:20300702T143000Z", contents)
        self.assertIn("DTEND:20300702T151500Z", contents)
        query = urllib.parse.parse_qs(
            urllib.parse.urlparse(retainai.make_google_calendar_link(appointment)).query
        )
        self.assertEqual(query["dates"], ["20300702T143000Z/20300702T151500Z"])
        self.assertEqual(query["ctz"], ["America/Toronto"])

    def test_update_reschedule_and_completion_stay_consistent(self):
        users = _users()
        appointments = {
            "owner@example.com": [
                {
                    "id": "appointment-1",
                    "appointment_time": "2030-01-02T10:30:00-05:00",
                    "timezone": "America/Toronto",
                    "duration": 30,
                    "title": "Consultation",
                    "status": "scheduled",
                }
            ]
        }
        saved = {}
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai, "load_appointments", return_value=appointments), patch.object(
            retainai, "save_appointments", side_effect=lambda rows: saved.update(rows)
        ), patch.object(retainai, "create_ics_file"), patch.object(
            retainai, "add_notification"
        ):
            response = self._client().put(
                "/api/appointments/owner@example.com/appointment-1",
                json={
                    "appointment_time": "2030-01-03T09:15:00",
                    "timezone": "America/Toronto",
                    "done": True,
                },
            )

        self.assertEqual(response.status_code, 200)
        updated = saved["owner@example.com"][0]
        self.assertEqual(updated["appointment_time"], "2030-01-03T09:15:00-05:00")
        self.assertEqual(updated["status"], "completed")
        self.assertTrue(updated["done"])
        self.assertTrue(updated["completed"])
        self.assertTrue(updated["is_done"])

    def test_explicit_no_show_takes_precedence_over_completion_flags(self):
        appointments = {"owner@example.com": [{
            "id": "appointment-1",
            "appointment_time": "2030-01-02T10:30:00-05:00",
            "timezone": "America/Toronto",
            "duration": 30,
            "title": "Consultation",
            "status": "scheduled",
        }]}
        saved = {}
        with patch.object(retainai, "load_users", return_value=_users()), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai, "load_appointments", return_value=appointments), patch.object(
            retainai, "save_appointments", side_effect=lambda rows: saved.update(rows)
        ), patch.object(retainai, "create_ics_file"), patch.object(retainai, "add_notification"):
            response = self._client().put(
                "/api/appointments/owner@example.com/appointment-1",
                json={
                    "status": "no_show",
                    "done": True,
                    "is_done": True,
                    "completed": False,
                    "notes": "Customer did not attend; contact before rebooking.",
                },
            )

        self.assertEqual(response.status_code, 200)
        updated = saved["owner@example.com"][0]
        self.assertEqual(updated["status"], "no-show")
        self.assertTrue(updated["done"])
        self.assertTrue(updated["is_done"])
        self.assertFalse(updated["completed"])
        self.assertEqual(updated["notes"], "Customer did not attend; contact before rebooking.")
        self.assertEqual(response.get_json()["appointment"], updated)


class GoogleCalendarContractTests(unittest.TestCase):
    def _client(self):
        client = retainai.app.test_client()
        with client.session_transaction() as signed_session:
            signed_session["user_email"] = "owner@example.com"
            signed_session["org_email"] = "owner@example.com"
            signed_session["security_version"] = 0
        return client

    def test_auth_url_requests_read_only_scope(self):
        users = _users()
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "GOOGLE_CLIENT_ID", "client-id"
        ), patch.object(retainai, "GOOGLE_CLIENT_SECRET", "client-secret"), patch.object(
            retainai, "GOOGLE_REDIRECT_URI", "https://api.example.com/api/google/oauth-callback"
        ):
            response = self._client().get("/api/google/auth-url")

        self.assertEqual(response.status_code, 200)
        query = urllib.parse.parse_qs(
            urllib.parse.urlparse(response.get_json()["url"]).query
        )
        scopes = query["scope"][0].split()
        self.assertIn("https://www.googleapis.com/auth/calendar.calendarlist.readonly", scopes)
        self.assertIn("https://www.googleapis.com/auth/calendar.events.readonly", scopes)
        self.assertNotIn("https://www.googleapis.com/auth/calendar.readonly", scopes)
        self.assertNotIn("https://www.googleapis.com/auth/calendar", scopes)

    def test_auth_url_fails_clearly_when_server_is_not_configured(self):
        with patch.object(retainai, "load_users", return_value=_users()), patch.object(
            retainai, "GOOGLE_CLIENT_ID", ""
        ), patch.object(retainai, "GOOGLE_CLIENT_SECRET", ""), patch.object(
            retainai, "GOOGLE_REDIRECT_URI", ""
        ):
            response = self._client().get("/api/google/auth-url")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["error"], "google_calendar_not_configured")

    def test_events_are_paginated_and_normalized_to_workspace_timezone(self):
        users = _users()
        users["owner@example.com"].update({
            "gcal_connected": True,
            "gcal_access_token": "access-token",
            "gcal_refresh_token": "refresh-token",
            "gcal_calendars": [{"id": "primary", "primary": True}],
        })
        responses = [
            _GoogleResponse({
                "items": [
                    {
                        "id": "timed",
                        "summary": "Timed event",
                        "start": {"dateTime": "2030-07-02T14:30:00Z", "timeZone": "UTC"},
                        "end": {"dateTime": "2030-07-02T15:00:00Z", "timeZone": "UTC"},
                    },
                    {
                        "id": "all-day",
                        "summary": "All-day event",
                        "start": {"date": "2030-07-03"},
                        "end": {"date": "2030-07-04"},
                    },
                ],
                "nextPageToken": "page-2",
            }),
            _GoogleResponse({
                "items": [{
                    "id": "second-page",
                    "summary": "Second page",
                    "start": {"dateTime": "2030-07-04T09:00:00-04:00"},
                    "end": {"dateTime": "2030-07-04T10:00:00-04:00"},
                }]
            }),
        ]
        persisted_users = {}
        with patch.object(retainai, "load_users", return_value=users), patch.object(
            retainai, "save_users", side_effect=lambda rows: persisted_users.update(rows)
        ), patch.object(
            retainai, "load_user_profile", return_value={"timezone": "America/Toronto"}
        ), patch.object(retainai.pyrequests, "get", side_effect=responses) as mocked_get:
            response = self._client().get(
                "/api/google/events/owner@example.com?calendarId=primary"
                "&timeMin=2030-07-01T00:00:00-04:00&timeMax=2030-08-01T00:00:00-04:00"
            )

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload["raw_count"], 3)
        self.assertEqual(payload["timezone"], "America/Toronto")
        self.assertEqual(payload["items"][0]["start"]["dateTime"], "2030-07-02T10:30:00-04:00")
        self.assertEqual(payload["items"][1]["start"]["date"], "2030-07-03")
        self.assertTrue(payload["items"][1]["allDay"])
        self.assertEqual(mocked_get.call_count, 2)
        self.assertEqual(mocked_get.call_args_list[1].kwargs["params"]["pageToken"], "page-2")
        self.assertEqual(mocked_get.call_args_list[0].kwargs["params"]["timeZone"], "America/Toronto")
        migrated = persisted_users["owner@example.com"]
        self.assertNotIn("gcal_access_token", migrated)
        self.assertNotIn("gcal_refresh_token", migrated)
        self.assertTrue(migrated["gcal_access_token_encrypted"])
        self.assertTrue(migrated["gcal_refresh_token_encrypted"])


class GooglePeopleTokenStorageTests(unittest.TestCase):
    def test_people_tokens_are_encrypted_and_legacy_plaintext_is_migrated(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            google_imports, "TOKENS_FILE", os.path.join(directory, "google_tokens.json")
        ):
            google_imports._set_token("owner@example.com", {
                "access_token": "access-secret",
                "refresh_token": "refresh-secret",
                "scope": "contacts.readonly",
            })
            stored = google_imports._load_json(google_imports.TOKENS_FILE, {})[
                "owner@example.com"
            ]
            self.assertNotIn("access_token", stored)
            self.assertNotIn("refresh_token", stored)
            self.assertNotIn("access-secret", json.dumps(stored))
            self.assertNotIn("refresh-secret", json.dumps(stored))
            loaded = google_imports._get_token("owner@example.com")
            self.assertEqual(loaded["access_token"], "access-secret")
            self.assertEqual(loaded["refresh_token"], "refresh-secret")

            google_imports._save_json(
                google_imports.TOKENS_FILE,
                {"legacy@example.com": {
                    "access_token": "legacy-access",
                    "refresh_token": "legacy-refresh",
                }},
            )
            migrated = google_imports._get_token("legacy@example.com")
            self.assertEqual(migrated["access_token"], "legacy-access")
            disk_record = google_imports._load_json(
                google_imports.TOKENS_FILE, {}
            )["legacy@example.com"]
            self.assertNotIn("access_token", disk_record)
            self.assertNotIn("refresh_token", disk_record)


class WhatsAppAppointmentCompatibilityTests(unittest.TestCase):
    def test_nested_legacy_store_is_migrated_without_losing_rows(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            wa_appointments, "FILE_APPTS", os.path.join(directory, "appointments.json")
        ):
            wa_appointments._write_json(
                wa_appointments.FILE_APPTS,
                {"appointments": {"owner@example.com": [{"id": "legacy"}]}},
            )
            self.assertEqual(
                wa_appointments._get_appointments("owner@example.com")[0]["id"],
                "legacy",
            )
            wa_appointments._save_appointments(
                "owner@example.com",
                [{"id": "legacy"}, {"id": "new"}],
            )
            stored = wa_appointments._read_json(wa_appointments.FILE_APPTS, {})

        self.assertNotIn("appointments", stored)
        self.assertEqual(len(stored["owner@example.com"]), 2)

    def test_time_proposal_uses_business_timezone_even_on_utc_server(self):
        now = datetime.datetime(2030, 7, 1, 18, 0, tzinfo=datetime.timezone.utc)
        parsed = wa_appointments.parse_datetime_from_text(
            "okay tomorrow at 3 pm",
            "America/Toronto",
            now=now,
        )
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed.isoformat(), "2030-07-02T15:00:00-04:00")


class WhatsAppAppointmentLeadValidationTests(unittest.TestCase):
    """Appointments may only reference leads that belong to the signed-in workspace."""

    LEADS = {
        "owner@example.com": [{"id": "lead-own", "name": "Own Lead"}],
        "other@example.com": [{"id": "lead-other", "name": "Other Lead"}],
    }
    BODY = {"appointment_time": "2030-07-02T15:00", "timezone": "America/Toronto"}

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        for name, value in {
            "FILE_APPTS": os.path.join(directory.name, "appointments.json"),
            "FILE_NOTIFS": os.path.join(directory.name, "notifications.json"),
        }.items():
            patcher = patch.object(wa_appointments, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        for target, name, value in (
            (retainai, "load_users", _users()),
            (wa_appointments, "load_leads", self.LEADS),
        ):
            patcher = patch.object(target, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.client = retainai.app.test_client()
        with self.client.session_transaction() as signed_session:
            signed_session["user_email"] = "owner@example.com"
            signed_session["org_email"] = "owner@example.com"
            signed_session["security_version"] = 0

    def _stored(self):
        return wa_appointments._get_appointments("owner@example.com")

    def test_lead_route_rejects_unknown_and_other_workspace_leads(self):
        for lead_id in ("probe1", "lead-other"):
            response = self.client.post(
                f"/api/wa-auto/leads/owner@example.com/{lead_id}/appointments", json=self.BODY
            )
            self.assertEqual(response.status_code, 404, lead_id)
            self.assertEqual(response.get_json()["error"], "lead_not_found")
        self.assertEqual(self._stored(), [])

    def test_lead_route_books_a_workspace_lead(self):
        response = self.client.post(
            "/api/wa-auto/leads/owner@example.com/lead-own/appointments", json=self.BODY
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["lead_id"] for row in self._stored()], ["lead-own"])

    def test_global_route_validates_a_supplied_lead_but_allows_none(self):
        rejected = self.client.post(
            "/api/wa-auto/appointments/owner@example.com", json={**self.BODY, "lead_id": "lead-other"}
        )
        self.assertEqual(rejected.status_code, 404)
        self.assertEqual(self._stored(), [])

        without_lead = self.client.post("/api/wa-auto/appointments/owner@example.com", json=self.BODY)
        self.assertEqual(without_lead.status_code, 200)
        self.assertEqual([row["lead_id"] for row in self._stored()], [""])


if __name__ == "__main__":
    unittest.main()

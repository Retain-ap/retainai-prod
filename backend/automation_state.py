"""Workspace-scoped automation progress and conservative legacy migration.

Unowned/ambiguous legacy runs stay quarantined; their flow IDs cannot start
fresh runs. Quarantined history is never returned through a workspace API.
"""

import copy
import datetime
import hashlib
from collections import Counter, defaultdict


SCHEMA_VERSION = 2
LEGACY_HELD_REASON = "We could not match this earlier run to a workspace. Contact support to review it. No messages were restarted."
LATE_FAILURE = "WhatsApp could not deliver this message. Check the client's number and conversation."
VISIT_TRIGGERS = ("appointment_no_show", "appointment_completed")


def scoped_state(raw, flows_db):
    if not isinstance(raw, dict):
        raise ValueError("Automation state is unreadable.")
    if raw.get("schema_version") == SCHEMA_VERSION:
        if not isinstance(raw.get("workspaces"), dict) or not isinstance(raw.get("legacy_unresolved"), dict):
            raise ValueError("Automation state is unreadable.")
        return raw
    if "schema_version" in raw:
        raise ValueError("Unsupported automation state schema; delivery is held.")
    owners = {}
    for owner, flows in (flows_db.get("users") or {}).items():
        for flow in flows if isinstance(flows, list) else []:
            if isinstance(flow, dict) and flow.get("id") is not None:
                owners.setdefault(str(flow["id"]), set()).add(str(owner).strip().lower())
    migrated = {"schema_version": SCHEMA_VERSION, "workspaces": {}, "legacy_unresolved": {}}
    for flow_id, runs in raw.items():
        if not isinstance(runs, dict):
            raise ValueError("Legacy automation state is unreadable; delivery is held.")
        candidates = owners.get(str(flow_id), set())
        if len(candidates) == 1:
            owner = next(iter(candidates))
            workspace_state(migrated, owner)[str(flow_id)] = copy.deepcopy(runs)
        else:
            migrated["legacy_unresolved"][str(flow_id)] = copy.deepcopy(runs)
    return migrated


def workspace_state(state, workspace):
    key = str(workspace).strip().lower()
    if not key:
        raise ValueError("Automation workspace is required.")
    result = state["workspaces"].setdefault(key, {})
    if not isinstance(result, dict):
        raise ValueError("Workspace automation state is unreadable.")
    return result


def legacy_held(state, flow_id):
    return str(flow_id) in state.get("legacy_unresolved", {})


def calendar_contacts(contacts, appointments):
    """Never let a shared email override a booking's explicit contact."""
    def email(value):
        return str(value or "").strip().lower()

    contacts = [c for c in contacts if isinstance(c, dict) and c.get("id") is not None]
    counts = Counter(email(c.get("email")) for c in contacts)
    by_id, by_email = defaultdict(list), defaultdict(list)
    for visit in appointments:
        if not isinstance(visit, dict):
            continue
        key = str(visit.get("lead_id") or "").strip()
        address = email(visit.get("lead_email"))
        if key:
            by_id[key].append(visit)
        elif address and counts[address] == 1:
            by_email[address].append(visit)
    for contact in contacts:
        visits = by_id[str(contact["id"])] + by_email[email(contact.get("email"))]
        yield dict(contact, appointments=visits)


def visit_matches_status(visit, kind):
    status = str(visit.get("status") or "").strip().lower().replace("_", "-")
    if kind == "appointment_no_show":
        return status == "no-show"
    if visit.get("cancelled") or visit.get("canceled") or visit.get("no_show"):
        return False
    if status:
        return status in ("completed", "complete", "done")
    return any(visit.get(flag) is True for flag in ("completed", "done", "is_done"))


def reminders(contacts, slot_for):
    for contact in contacts:
        for visit in contact["appointments"]:
            slot = slot_for(visit)
            if not slot or not visit.get("id"):
                continue
            visit_id = str(visit["id"])
            instant = slot.timestamp()
            identity = f"{visit_id}@{instant}"
            key = "reminder-" + hashlib.sha256(identity.encode()).hexdigest()
            yield dict(contact, reminder_slot=instant, appointment_time=slot.strftime("%I:%M %p").lstrip("0")), key, visit_id


def visit_key(contact_id, visit):
    return str(visit.get("id") or f"{contact_id}@{visit.get('appointment_time') or visit.get('updated_at')}")


def take_over(state, flows_db, contacts, appointments, now, parse):
    """Once, before the first tick: list the visits earlier runs already covered.

    Runs used to be keyed by contact and wrote once for everything a contact had
    finished. Keep the booking IDs, so a later edit, a pause or a client who is
    deleted and added again cannot make one of those visits look new. A visit
    from before its run counts whatever its status: it may have been reopened.
    """
    if state.get("visits_taken_over"):
        return

    def earlier(visit, run):
        when = parse(visit.get("appointment_time")) or parse(visit.get("updated_at"))
        return bool(when and when <= (parse(run.get("created_at")) or now))

    for owner, flows in (flows_db.get("users") or {}).items():
        saved = state["workspaces"].get(str(owner).strip().lower()) or {}
        visits = [visit for visit in appointments.get(owner) or [] if isinstance(visit, dict)]
        owned = [(str(visit.get("lead_id") or ""), visit) for visit in visits]
        owned += [(str(contact["id"]), visit) for contact in calendar_contacts(contacts.get(owner) or [], visits)
                  for visit in contact["appointments"]]
        for flow in flows if isinstance(flows, list) else []:
            trigger = flow.get("trigger") if isinstance(flow, dict) else None
            kind = trigger.get("type") if isinstance(trigger, dict) else None
            runs = saved.get(str(flow.get("id"))) if kind in VISIT_TRIGGERS else None
            if not isinstance(runs, dict):
                continue
            for contact_id, visit in owned:
                run = runs.get(contact_id)
                if isinstance(run, dict) and (earlier(visit, run) or visit_matches_status(visit, kind)):
                    covered = run.setdefault("covered_visits", [])
                    if visit_key(contact_id, visit) not in covered:
                        covered.append(visit_key(contact_id, visit))
    state["visits_taken_over"] = True


def candidates(contacts, trigger, runs, parse, matches):
    oldest = datetime.datetime.min.replace(tzinfo=datetime.timezone.utc)
    covered, handled = set(), defaultdict(lambda: oldest)
    for run in runs.values():
        if not isinstance(run, dict):
            continue
        covered.update(run.get("covered_visits") or ())
        handled[run.get("lead_id")] = max(handled[run.get("lead_id")], parse(run.get("visit_time")) or oldest)
    for contact in contacts:
        key = str(contact["id"])
        if trigger.get("type") not in VISIT_TRIGGERS:
            yield contact, key, None
            continue

        def rank(visit):
            when = parse(visit.get("appointment_time")) or parse(visit.get("updated_at")) or oldest
            return when, visit_key(key, visit)

        # Publishing a flow or importing bookings can match several visits at
        # once. The client hears about the latest, not the same text every day,
        # and never about an older one if that latest visit is removed.
        latest = max((rank(visit) for visit in contact["appointments"]
                      if visit_key(key, visit) not in covered and visit_matches_status(visit, trigger["type"])
                      and matches(trigger, dict(contact, appointments=[visit]))), default=None)
        for visit in contact["appointments"]:
            when, visit_id = rank(visit)
            run_key = "visit-" + hashlib.sha256(visit_id.encode()).hexdigest()
            if visit_id in covered:
                # Only work already in progress continues, under its old key.
                run_key = key
                if key not in runs or runs[key].get("appointment_id") not in (None, visit_id):
                    continue
            run = runs.get(run_key) or {}
            if run.get("done") or str(run.get("lead_id", key)) != key:
                continue
            if not visit_matches_status(visit, trigger["type"]):
                continue
            if not run and ((when, visit_id) != latest or when <= handled[key]):
                continue
            yield dict(contact, visit_time=when.isoformat()), run_key, visit_id


def record_actions(run, step_index, event):
    actions = run.pop("_action_log", [])
    for action in actions:
        kind = action["type"]
        status = action["status"]
        info = action["info"]
        label = f"{kind.replace('_', ' ').title()} {status}"
        if info.get("reason"):
            label += ". " + info["reason"]
        event(run, status, label, action=kind, step_index=step_index, info=info)
    return bool(actions)


def outcomes(events):
    totals = Counter()
    for event in events:
        status = event.get("type")
        if status == "failed" and event.get("action") not in (None, "send_email", "send_whatsapp", "if_no_reply", "if_no_booking"):
            continue  # A tag or wait that failed was never a message.
        if status in ("sent", "held", "failed"):
            totals[status] += 1
        elif status in ("skipped", "blocked") and (
            event.get("action") in ("send_email", "send_whatsapp")
            or event.get("label", "").startswith(("Send Email ", "Send Whatsapp "))
        ):
            totals["skipped"] += 1
    return {"messages_" + key: totals[key] for key in ("sent", "skipped", "held", "failed")}


def reconcile_failures(runs_by_flow, workspace, statuses, notify):
    """Called under the run-state lock on history reads and scheduler ticks."""
    changed = False
    for runs in runs_by_flow.values():
        for run in runs.values():
            if not isinstance(run, dict):
                continue
            for event in run.get("events") or []:
                reference = (event.get("info") or {}).get("provider_id")
                if not reference or event.get("type") != "sent":
                    continue
                status = statuses.get(reference) or {}
                if status.get("status") != "failed" or status.get("user_email") not in (None, "", workspace):
                    continue
                notify(workspace, "WhatsApp delivery failed", LATE_FAILURE)
                event.update(type="failed", label=LATE_FAILURE, failed_at=status.get("updated_at"))
                # The next step may be the email that reaches this client instead.
                run["error"] = LATE_FAILURE
                changed = True
    return changed

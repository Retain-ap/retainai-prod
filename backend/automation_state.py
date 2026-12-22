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


def candidates(contacts, trigger, runs, now, parse, matches):
    oldest = datetime.datetime.min.replace(tzinfo=datetime.timezone.utc)
    for contact in contacts:
        key = str(contact["id"])
        if trigger.get("type") not in ("appointment_no_show", "appointment_completed"):
            yield contact, key, None
            continue

        # Old runs were keyed by contact. Keep that key (and its receipts)
        # for work in progress. The old engine wrote once per contact, so every
        # visit from before this one took over is covered, however recent.
        legacy = runs.get(key)
        cutoff = None
        if legacy is not None:
            cutoff = parse(legacy.setdefault("visit_cutoff", now().isoformat())) or now()

        def new_visit(visit):
            return visit_matches_status(visit, trigger["type"]) and matches(trigger, dict(contact, appointments=[visit]))

        # Publishing a flow or importing bookings can match several visits at
        # once. The client hears about the latest, not the same text every day.
        latest = max((parse(visit.get("appointment_time") or visit.get("updated_at")) or oldest
                      for visit in contact["appointments"] if new_visit(visit)), default=oldest)
        for visit in contact["appointments"]:
            when = visit.get("appointment_time") or visit.get("updated_at")
            visit_id = str(visit.get("id") or f"{key}@{when}")
            run_key = "visit-" + hashlib.sha256(visit_id.encode()).hexdigest()
            visit_time = parse(when)
            if legacy is not None and (legacy.get("appointment_id") == visit_id or
                                       not visit_time or visit_time <= cutoff):
                if legacy.get("done") or legacy.get("appointment_id") not in (None, visit_id):
                    continue
                run_key = key
            run = runs.get(run_key, {})
            if run.get("done") or str(run.get("lead_id", key)) != key:
                continue
            if not visit_matches_status(visit, trigger["type"]):
                continue
            if not run and (not new_visit(visit) or (visit_time or oldest) < latest):
                continue
            yield contact, run_key, visit_id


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
                reason = "WhatsApp could not deliver this message. Check the client's number and conversation."
                notify(workspace, "WhatsApp delivery failed", reason)
                event.update(type="failed", label=reason, failed_at=status.get("updated_at"))
                # The next step may be the email that reaches this client instead.
                run["error"] = reason
                changed = True
    return changed

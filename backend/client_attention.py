"""Which clients the owner should get in touch with, by the rules the app uses.

The app works this out in the browser: frontend/src/rebooking.js (when a client is
next expected), components/clientActivity.js (the last contact or visit) and
onSchedule() in components/clientHealth.js. The reminder email has to name the same
people, so the rules are repeated here. Both sides are tested on
frontend/src/components/clientAttention.examples.json; change them together.

Bookings are the rows GET /api/appointments returns: `date` and `time` in the
booking's own time zone, `status` one of scheduled, completed, cancelled, no-show.
"""

import datetime as dt
import math
from collections import defaultdict


UTC = dt.timezone.utc
NEW_CLIENT_DAYS = 7
MIN_INTERVAL_DAYS, MAX_INTERVAL_DAYS = 7, 365
SAME_VISIT_DAYS = 3
DEFAULT_INTERVALS = {"barber": 28, "salon": 42, "general": 60}
SALON_WORDS = ("salon", "hair", "beauty", "nail", "lash", "brow", "spa", "stylist")
CONTACT_FIELDS = ("last_inbound_at", "last_reply_at", "last_outbound_at", "last_outreach_at",
                  "last_contacted", "lastContacted", "last_contact")


def _key(value):
    return str(value or "").strip().lower()


def instant(value, zone=UTC):
    """An ISO time as UTC. One without an offset is a local time in `zone`.

    Year one stands for no date at all, and cannot be shown in every zone.
    """
    try:
        parsed = dt.datetime.fromisoformat(str(value or "").strip().replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            local = parsed.replace(tzinfo=zone)
            # An hour the clocks skipped never happened.
            if local.astimezone(UTC).astimezone(zone).replace(tzinfo=None) != parsed:
                return None
            parsed = local
        parsed = parsed.astimezone(UTC)
        return parsed if parsed.year > 1 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _contacted(value, zone):
    """When a contact was recorded, as UTC. A day without a time is that day in `zone`."""
    try:
        day = dt.date.fromisoformat(str(value or "").strip())
        # From its first moment, also where the clocks skipped midnight.
        return dt.datetime.combine(day, dt.time(), zone).astimezone(UTC) if day.year > 1 else None
    except (ValueError, OverflowError):
        return instant(value)


def _day(row):
    try:
        day = dt.date.fromisoformat(str(row.get("date") or row.get("appointment_time") or "")[:10])
    except ValueError:
        return None
    return day if 2000 <= day.year <= 2100 else None


def _status(row):
    return _key(row.get("status")).replace("_", "-")


def _completed(row):
    status = _status(row)
    return status == "completed" if status else row.get("done") is True


def _came_in(row):
    status = _status(row)
    if status:
        return status in ("completed", "complete", "done")
    return any(row.get(flag) is True for flag in ("done", "completed", "is_done"))


def _slot(row):
    return str(row.get("date")), str(row.get("time") or "00:00")[:5], _key(row.get("title") or "appointment")


def _median(values):
    values = sorted(values)
    middle = len(values) // 2
    # Halves round up, as Math.round does.
    return values[middle] if len(values) % 2 else (values[middle - 1] + values[middle] + 1) // 2


def _business_kind(owner):
    words = _key(owner.get("businessType"))
    if "barber" in words:
        return "barber"
    if any(word in words for word in SALON_WORDS) or _key(owner.get("setup_preset")) == "salon_barber":
        return "salon"
    return "general"


def _visits(rows, today):
    """(completed days, whether one is still ahead). Rows close together are one visit."""
    done = sorted({day for row in rows if _completed(row) and (day := _day(row)) and day <= today})
    done = [day for at, day in enumerate(done) if not at or (day - done[at - 1]).days >= SAME_VISIT_DAYS]
    booked = any(not _completed(row) and row.get("done") is not True and (day := _day(row)) and day >= today
                 and _status(row) not in ("cancelled", "canceled", "no-show") for row in rows)
    return done, booked


def _gaps(done):
    gaps = [(after - before).days for before, after in zip(done, done[1:])]
    return [gap for gap in gaps if MIN_INTERVAL_DAYS <= gap <= MAX_INTERVAL_DAYS]


def _set_by_owner(lead):
    try:
        days = float(lead.get("rebook_interval_days"))
    except (TypeError, ValueError):
        return None
    return math.floor(days + 0.5) if MIN_INTERVAL_DAYS <= days <= MAX_INTERVAL_DAYS else None


def _rows_by_client(leads, appointments):
    """[(lead, their bookings)] and the bookings that belong to no one on the list."""
    addresses = defaultdict(int)
    for lead in leads:
        addresses[_key(lead.get("email"))] += 1
    rows = defaultdict(list)
    for row in appointments:
        if not isinstance(row, dict):
            continue
        email = _key(row.get("lead_email"))
        if _key(row.get("lead_id")):
            rows["id", _key(row["lead_id"])].append(row)
        # A shared email address does not say which client came in.
        elif email and addresses[email] < 2:
            rows["email", email].append(row)
    clients = []
    for lead in leads:
        own = rows.pop(("id", _key(lead.get("id"))), []) + rows.pop(("email", _key(lead.get("email"))), [])
        known = {_slot(row) for row in own}
        # Older clients still carry bookings from before those had a list of their own.
        old = lead.get("appointments")
        own += [row for row in (old if isinstance(old, list) else []) if isinstance(row, dict) and _slot(row) not in known]
        clients.append((lead, own))
    return clients, list(rows.values())


def _last_seen(lead, rows, zone, now):
    """The latest contact or completed visit up to now, or None."""
    latest = max((at for field in CONTACT_FIELDS if (at := _contacted(lead.get(field), zone)) and at <= now), default=None)
    for row in rows:
        if not _came_in(row):
            continue
        at = instant(row.get("appointment_time") or f"{row.get('date')}T{row.get('time') or '00:00'}", zone)
        if at and at <= now and (latest is None or at > latest):
            latest = at
    return latest


def out_of_touch(leads, appointments, owner, days, now, zone=UTC):
    """[(lead, last contact or visit, days since)] for each client to get in touch with.

    That is everyone without contact or a completed visit in the last `days` days,
    except those who are booked, not due yet, or added in the last week and not past
    due. Where nothing is recorded the last contact is None and the days run from
    when the client was added. Without that date either, they are always named and
    the days are None too: nothing says anyone was ever in touch.
    """
    leads = [lead for lead in leads if isinstance(lead, dict)] if isinstance(leads, list) else []
    today = now.astimezone(zone).date()
    clients, others = _rows_by_client(leads, appointments or [])
    lines = [(lead, rows, *_visits(rows, today)) for lead, rows in clients]
    # What is usual here is worked out from everyone's visits, deleted clients' too.
    every = [_gaps(done) for _, _, done, _ in lines] + [_gaps(_visits(rows, today)[0]) for rows in others]
    usual = [_median(gaps) for gaps in every if len(gaps) >= 2]
    standard = _median(usual) if len(usual) >= 3 else DEFAULT_INTERVALS[_business_kind(owner or {})]

    result = []
    for lead, rows, done, booked in lines:
        if booked:
            continue
        added = instant(lead.get("createdAt") or lead.get("created_at"))
        if done:
            gaps = _gaps(done)
            interval = _set_by_owner(lead) or (_median(gaps) if gaps else standard)
            if (today - done[-1]).days <= interval:
                continue
        elif added and now - added < dt.timedelta(days=NEW_CLIENT_DAYS):
            continue
        last = _last_seen(lead, rows, zone, now)
        since = last or added
        passed = (now - since).days if since else None
        if passed is None or passed >= days:
            result.append((lead, last, passed))
    return result

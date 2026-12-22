// Personalized rebooking: when is each customer next likely to need a visit?
//
// Based only on completed visits RetainAI has recorded. Each suggestion says
// where its interval comes from, from most to least specific:
//   1. an interval the owner set on the contact (rebook_interval_days)
//   2. the customer's own completed-visit history
//   3. the typical interval across this workspace's customers
//   4. a default for the business type (salon/barber presets, else general)

import { appointmentDateKey, appointmentTimeKey } from "./components/appointmentDateTime";

const DAY = 24 * 60 * 60 * 1000;
// After the owner contacts a due customer, give them this long to book before
// the customer comes back to the "contact now" list.
export const CONTACT_SNOOZE_DAYS = 7;
export const MIN_INTERVAL_DAYS = 7;
export const MAX_INTERVAL_DAYS = 365;
// Visits closer together than this are treated as one visit (split or duplicate records).
const SAME_VISIT_DAYS = 3;

export const DEFAULT_INTERVALS = {
  barber: { days: 28, label: "barbershop default (4 weeks)" },
  salon: { days: 42, label: "salon default (6 weeks)" },
  general: { days: 60, label: "general default (60 days)" },
};

export function businessKind(user) {
  const preset = String(user?.setup_preset || "").toLowerCase();
  const text = `${user?.businessType || ""} ${user?.lineOfBusiness || ""}`.toLowerCase();
  if (/barber/.test(text)) return "barber";
  if (/salon|hair|beauty|nail|lash|brow|spa|stylist/.test(text) || preset === "salon_barber") return "salon";
  return "general";
}

/** A real calendar day (YYYY-MM-DD...) as UTC midnight ms, or null. */
export function dayStart(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateKey || ""));
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 2000 || year > 2100) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  // Date.UTC rolls 2026-02-31 over to March: reject instead of guessing.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return ms;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

const clampInterval = (days) => Math.max(MIN_INTERVAL_DAYS, Math.min(MAX_INTERVAL_DAYS, Math.round(days)));

function leadKeyOf(lead) {
  return String(lead?.id || lead?.email || "").toLowerCase();
}

const emailKey = (email) => String(email || "").trim().toLowerCase();

/**
 * The client each email address belongs to, for older bookings that carry only
 * that. An address two clients share does not say who came in: it has none.
 */
export function clientsByEmail(leads = []) {
  const out = new Map();
  leads.forEach((lead) => {
    const email = emailKey(lead?.email);
    if (email) out.set(email, out.has(email) ? null : lead);
  });
  return out;
}

/**
 * Completed and upcoming visits per contact key. A visit dated after
 * `todayMs` can't have been completed yet, so it is never completion evidence.
 * With `leads`, a booking without a client's id counts for the one with its address.
 */
export function visitsByLead(appointments = [], todayMs = null, leads = []) {
  const out = new Map();
  const byEmail = clientsByEmail(leads);
  appointments.forEach((appt) => {
    const named = appt?.lead?.id || appt?.lead_id;
    const client = named ? null : byEmail.get(emailKey(appt?.lead?.email || appt?.lead_email));
    // An address two clients share: no one's visit, and no one's usual gap.
    if (!named && client === null && appt?.lead_email) return;
    const key = leadKeyOf(client || appt?.lead) || String(appt?.lead_id || appt?.lead_email || "").toLowerCase();
    const day = dayStart(appt?.date || appt?.appointment_time);
    if (!key || day === null) return;
    const status = String(appt?.status || "").toLowerCase().replace(/_/g, "-");
    const fromBackend = Boolean(appt?._backend || status);
    // Backend "done" is also set for cancelled and no-show visits.
    const markedDone = fromBackend ? status === "completed" : Boolean(appt?.done);
    const completed = markedDone && (todayMs === null || day <= todayMs);
    const upcoming = !markedDone && !appt?.done && !["completed", "cancelled", "canceled", "no-show"].includes(status);
    const entry = out.get(key) || { completed: [], upcoming: [], startTimes: new Map() };
    if (completed) {
      entry.completed.push(day);
      // Latest known start time per completed day; "" once any visit that day has none.
      const time = /^\d{2}:\d{2}/.test(String(appt?.time || "")) ? String(appt.time).slice(0, 5) : "";
      const known = entry.startTimes.get(day);
      entry.startTimes.set(day, known === undefined ? time : known && time ? (time > known ? time : known) : "");
    }
    else if (upcoming) entry.upcoming.push(day);
    out.set(key, entry);
  });
  out.forEach((entry) => {
    const days = [...new Set(entry.completed)].sort((a, b) => a - b);
    entry.completed = days.filter((day, index) => index === 0 || (day - days[index - 1]) / DAY >= SAME_VISIT_DAYS);
    entry.upcoming.sort((a, b) => a - b);
  });
  return out;
}

function personalIntervals(completed) {
  const gaps = [];
  for (let i = 1; i < completed.length; i += 1) gaps.push((completed[i] - completed[i - 1]) / DAY);
  return gaps.filter((gap) => gap >= MIN_INTERVAL_DAYS && gap <= MAX_INTERVAL_DAYS);
}

// Made once: a formatter per client is most of the work with hundreds of them.
const longDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const formatDay = (ms) => longDay.format(ms);

/**
 * Suggestions for every contact with at least one completed visit.
 * `today` is a YYYY-MM-DD string in the workspace's timezone, and `timeZone`
 * is that zone, so outreach instants are compared as the same local days.
 */
export function rebookingSuggestions({ leads = [], appointments = [], user, today, timeZone = "UTC" }) {
  const todayMs = dayStart(today);
  const visits = visitsByLead(appointments, todayMs, leads);
  const kind = businessKind(user);

  const personal = new Map();
  visits.forEach((entry, key) => {
    const gaps = personalIntervals(entry.completed);
    if (gaps.length) personal.set(key, { days: median(gaps), count: gaps.length });
  });
  const workspaceMedians = [...personal.values()].filter((value) => value.count >= 2).map((value) => value.days);
  const workspaceInterval = workspaceMedians.length >= 3 ? clampInterval(median(workspaceMedians)) : null;

  const out = [];
  leads.forEach((lead) => {
    const key = leadKeyOf(lead);
    const entry = visits.get(key);
    if (!entry || !entry.completed.length || todayMs === null) return;
    const lastVisit = entry.completed[entry.completed.length - 1];
    const own = personal.get(key);
    const override = Number(lead?.rebook_interval_days);
    let interval;
    let basis;
    let reason;
    const once = entry.completed.length === 1;
    const unknown = once ? "Only 1 completed visit recorded" : "Their completed visits show no usual gap yet";
    if (Number.isFinite(override) && override >= MIN_INTERVAL_DAYS && override <= MAX_INTERVAL_DAYS) {
      interval = Math.round(override);
      basis = "override";
      reason = `You set a ${interval}-day rebooking interval for this client.`;
    } else if (own && own.count >= 2) {
      interval = clampInterval(own.days);
      basis = "personal";
      reason = `Visits about every ${interval} days (median of ${own.count} gaps between ${entry.completed.length} completed visits).`;
    } else if (own) {
      interval = clampInterval(own.days);
      basis = "personal_single";
      reason = `One gap of ${interval} days between ${entry.completed.length > 2 ? `2 of their ${entry.completed.length}` : "their 2"} completed visits. More visits will make this more reliable.`;
    } else if (workspaceInterval) {
      interval = workspaceInterval;
      basis = "workspace";
      reason = `${unknown}, so this uses your clients' typical ${interval}-day interval.`;
    } else {
      interval = DEFAULT_INTERVALS[kind].days;
      basis = "default";
      reason = `${unknown}${once ? " and not enough history yet" : ""}, so this uses the ${DEFAULT_INTERVALS[kind].label}.`;
    }
    const due = lastVisit + interval * DAY;
    const nextBooked = entry.upcoming.find((day) => day >= todayMs);
    // Only real outreach (a delivered follow-up or the owner marking the contact)
    // after the last completed visit counts. last_contacted is not used: it is
    // also stamped when a contact is first created.
    // last_outreach_at is a UTC instant: take its calendar day in the workspace
    // zone, the same zone `today` uses (a Toronto evening is already tomorrow in UTC).
    // A day without a time is that day, wherever it is read.
    const contactDay = dayStart(appointmentDateKey(lead?.last_outreach_at, timeZone));
    // Outreach on the day of the last visit counts when it was at or after the
    // visit's start time, or when that visit has no recorded time.
    const visitTime = entry.startTimes.get(lastVisit) || "";
    const sameDayAfterVisit = contactDay === lastVisit && (!visitTime || appointmentTimeKey(lead.last_outreach_at, timeZone) >= visitTime);
    const contacted = contactDay !== null && (contactDay > lastVisit || sameDayAfterVisit) && contactDay <= todayMs ? contactDay : null;
    out.push({
      lead,
      intervalDays: interval,
      basis,
      completedVisits: entry.completed.length,
      visitDates: entry.completed.map((day) => new Date(day).toISOString().slice(0, 10)),
      lastVisit: new Date(lastVisit).toISOString().slice(0, 10),
      dueDate: new Date(due).toISOString().slice(0, 10),
      daysUntilDue: Math.round((due - todayMs) / DAY),
      bookedFor: nextBooked ? new Date(nextBooked).toISOString().slice(0, 10) : "",
      contactedOn: contacted !== null ? new Date(contacted).toISOString().slice(0, 10) : "",
      waitingUntil: contacted !== null ? new Date(contacted + CONTACT_SNOOZE_DAYS * DAY).toISOString().slice(0, 10) : "",
      contactedRecently: contacted !== null && (todayMs - contacted) / DAY < CONTACT_SNOOZE_DAYS,
      reasons: [
        `Last completed visit ${formatDay(lastVisit)}.`,
        reason,
        nextBooked ? `Already booked for ${formatDay(nextBooked)}.` : "",
      ].filter(Boolean),
    });
  });
  return out.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

/**
 * Customers to contact now: due within `aheadDays` or overdue, not already
 * booked, and not contacted in the last CONTACT_SNOOZE_DAYS days.
 */
export function dueForRebooking(suggestions, aheadDays = 7) {
  return suggestions.filter((item) => !item.bookedFor && item.daysUntilDue <= aheadDays && !item.contactedRecently);
}

/** Due customers the owner contacted recently, waiting to see if they book. */
export function waitingToBook(suggestions, aheadDays = 7) {
  return suggestions.filter((item) => !item.bookedFor && item.daysUntilDue <= aheadDays && item.contactedRecently);
}

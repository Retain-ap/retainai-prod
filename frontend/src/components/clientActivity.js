import { appointmentDateTimeParts, isValidTimeZone } from "./appointmentDateTime";

// Naive message timestamps are UTC. Profile edits and imports aren't contact.
const fields = ["last_inbound_at", "last_reply_at", "last_outbound_at", "last_outreach_at",
  "last_contacted", "lastContacted", "last_contact"];

/** A recorded time in milliseconds, or NaN. Year one stands for no date at all. */
export function instant(value) {
  const raw = String(value || "").trim();
  if (!/^(?!000[01])\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?$/.test(raw)) return NaN;
  const day = raw.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(raw.length === 10 || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : raw + "Z");
}

const DAY = 86400000;
// A visit's written time and its true instant are never further apart than this.
const ZONE_SLACK = 26 * 3600000;

const visitRaw = (row) => row.appointment_time || row.date + "T" + (row.time || "00:00");

/** The time a completed visit was written down as; NaN for any other booking. */
function writtenTime(row) {
  const status = String(row?.status || "").trim().toLowerCase();
  if (status ? !["completed", "complete", "done"].includes(status)
    : ![row?.done, row?.completed, row?.is_done].includes(true)) return NaN;
  return instant(visitRaw(row));
}

const knownZones = new Map();
function validZone(zone) {
  if (!knownZones.has(zone)) knownZones.set(zone, isValidTimeZone(zone));
  return knownZones.get(zone);
}

// What a written local time is as an instant. Kept, because it is slow to work
// out and the same bookings are read again whenever any client changes.
const instants = new Map();
function localInstant(raw, wall, timezone) {
  const key = `${timezone} ${raw}`;
  if (instants.has(key)) return instants.get(key);
  if (instants.size > 20000) instants.clear();
  const time = readLocalInstant(wall, timezone);
  instants.set(key, time);
  return time;
}

function readLocalInstant(wall, timezone) {
  if (!validZone(timezone)) return NaN;
  let time = wall;
  for (let pass = 0; pass < 3; pass++) {
    const parts = appointmentDateTimeParts(new Date(time).toISOString(), timezone);
    const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, time % 1000);
    if (local === wall) return time;
    time += wall - local;
  }
  return NaN;
}

/** When a contact was recorded. A day without a time is that day in the workspace's zone. */
function contactTime(value, zone) {
  const raw = String(value || "").trim();
  const wall = instant(raw);
  if (raw.length !== 10 || !Number.isFinite(wall)) return wall;
  const start = localInstant(raw, wall, zone);
  if (Number.isFinite(start)) return start;
  // Where the clocks skipped midnight, that day started at one.
  const later = localInstant(`${raw}T01:00`, wall + 3600000, zone);
  return Number.isFinite(later) ? later : wall;
}

function visitTime(row, zone) {
  const raw = visitRaw(row);
  const wall = writtenTime(row);
  if (!Number.isFinite(wall) || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return wall;
  // Legacy visits store a local date and time. Match the server's workspace
  // clock, rejecting a skipped hour instead of shifting it into a real visit.
  return localInstant(raw, wall, row.timezone || zone);
}

/**
 * The latest visit up to now. Turning a local time into an instant is slow, and
 * a list has thousands of visits, so only the ones that could be latest are.
 */
function latestVisit(rows = [], zone, now, floor) {
  let best = floor;
  const written = rows.map((row) => ({ row, wall: writtenTime(row) }))
    .filter(({ wall }) => Number.isFinite(wall))
    .sort((a, b) => b.wall - a.wall);
  for (const { row, wall } of written) {
    if (wall + ZONE_SLACK < best) break;
    const time = visitTime(row, zone);
    if (time <= now && time > best) best = time;
  }
  return best;
}

const key = value => String(value || "").trim().toLowerCase();
const slot = row => [row?.date, String(row?.time || "00:00").slice(0, 5), key(row?.title || "appointment")].join(" ");

export function clientActivity(leads, appointments = [], zone = "UTC", now = Date.now()) {
  const visits = new Map();
  // A shared email address does not say which client came in.
  const shared = new Set();
  const seen = new Set();
  for (const lead of leads) {
    const email = key(lead.email);
    if (seen.has(email)) shared.add(email);
    seen.add(email);
  }
  for (const row of appointments) {
    const id = key(row?.lead_id || row?.lead?.id);
    const email = key(row?.lead_email || row?.lead?.email);
    const client = id ? `id:${id}` : email && !shared.has(email) ? `email:${email}` : "";
    if (!client) continue;
    if (visits.has(client)) visits.get(client).push(row);
    else visits.set(client, [row]);
  }
  return new Map(leads.map(lead => {
    const contact = fields.map(field => contactTime(lead[field], zone)).reduce((best, time) => time <= now && time > best ? time : best, -Infinity);
    const own = [...(visits.get(`id:${key(lead.id)}`) || []), ...(visits.get(`email:${key(lead.email)}`) || [])];
    // The calendar outranks an old copy of the same booking on the client.
    const known = new Set(own.map(slot));
    const copies = (Array.isArray(lead.appointments) ? lead.appointments : []).filter(row => !known.has(slot(row)));
    const latest = latestVisit([...own, ...copies], zone, now, contact);
    const last = Number.isFinite(latest) ? new Date(latest) : null;
    const days = last ? Math.floor((now - latest) / DAY) : null;
    const status = days === null || days >= 14 ? "cold" : days >= 7 ? "warning" : "active";
    return [lead, { last, days, status }];
  }));
}

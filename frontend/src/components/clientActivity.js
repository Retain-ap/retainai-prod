import { appointmentDateTimeParts, isValidTimeZone } from "./appointmentDateTime";

// Naive message timestamps are UTC. Profile edits and imports aren't contact.
const fields = ["last_inbound_at", "last_reply_at", "last_outbound_at", "last_outreach_at",
  "last_contacted", "lastContacted", "last_contact"];

function instant(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?$/.test(raw)) return NaN;
  const day = raw.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(raw.length === 10 || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : raw + "Z");
}

function visitTime(row, zone) {
  const status = String(row?.status || "").trim().toLowerCase();
  if (status ? !["completed", "complete", "done"].includes(status)
    : ![row?.done, row?.completed, row?.is_done].includes(true)) return NaN;
  const raw = row.appointment_time || row.date + "T" + (row.time || "00:00");
  const wall = instant(raw);
  if (!Number.isFinite(wall) || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return wall;

  // Legacy visits store a local date and time. Match the server's workspace
  // clock, rejecting a skipped hour instead of shifting it into a real visit.
  const timezone = row.timezone || zone;
  if (!isValidTimeZone(timezone)) return NaN;
  let time = wall;
  for (let pass = 0; pass < 3; pass++) {
    const parts = appointmentDateTimeParts(new Date(time).toISOString(), timezone);
    const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, time % 1000);
    if (local === wall) return time;
    time += wall - local;
  }
  return NaN;
}

export function clientActivity(leads, appointments = [], zone = "UTC", now = Date.now()) {
  const visits = new Map();
  const key = value => String(value || "").trim().toLowerCase();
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
    const time = visitTime(row, zone);
    if (client && time <= now && time > (visits.get(client) ?? -Infinity)) visits.set(client, time);
  }
  return new Map(leads.map(lead => {
    const times = [...fields.map(field => instant(lead[field])),
      visits.get(`id:${key(lead.id)}`), visits.get(`email:${key(lead.email)}`),
      ...(Array.isArray(lead.appointments) ? lead.appointments.map(row => visitTime(row, zone)) : [])];
    const latest = times.reduce((best, time) => time <= now && time > best ? time : best, -Infinity);
    const last = Number.isFinite(latest) ? new Date(latest) : null;
    const days = last ? Math.floor((now - latest) / 86400000) : null;
    const status = days === null || days >= 14 ? "cold" : days >= 7 ? "warning" : "active";
    return [lead, { last, days, status }];
  }));
}

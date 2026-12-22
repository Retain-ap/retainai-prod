import { vi } from "vitest";
import { dayKeyNow } from "./appointmentDateTime";
import examples from "./clientAttention.examples.json";
import { clientActivity } from "./clientActivity";
import { clientHealth, onSchedule } from "./clientHealth";
import { clientVisits } from "./clientVisits";

const DAY = 86400000;
const hoursAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
const late = { daysUntilDue: -20, dueDate: "", bookedFor: "" };

// A visit is written "2026-11-14 10:00 completed" to keep the examples readable.
const booking = (lead) => (visit) => {
  const [date, time, status] = visit.split(" ");
  const row = { lead_id: lead.id, date, time, status, appointment_time: `${date}T${time}:00`, done: status !== "scheduled" };
  return { ...row, lead, _backend: row };
};
// As the server lists an older booking: it names no client.
const byEmail = (lead) => (visit) => {
  const { lead: _, ...row } = booking(lead)(visit);
  return { ...row, lead_id: "", lead_email: lead.email.trim().toLowerCase() };
};
// The dashboard leaves out an old copy of a booking the calendar still has.
const oldCopies = (lead) => (lead.appointments || [])
  .filter((row) => !(lead.visits || []).some((visit) => visit.startsWith(`${row.date} ${row.time}`)))
  .map((row) => ({ ...row, lead }));

describe("the clients who need attention, on the examples the reminder email is tested on too", () => {
  // A browser's own clock is hardly ever on UTC, which hides a time that is read as local.
  beforeEach(() => { vi.stubEnv("TZ", "America/Toronto"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  test.each(examples.map((example) => [example.what, example]))("%s", (_, { now, timeZone, user, clients, formerClientsVisits = [], attention, lastSeen = {} }) => {
    expect(new Date("2026-11-18T12:00:00").toISOString()).toBe("2026-11-18T17:00:00.000Z");
    const at = Date.parse(now);
    const appointments = [
      ...clients.flatMap((lead) => (lead.visits || []).map(booking(lead))),
      ...clients.flatMap((lead) => (lead.visitsByEmail || []).map(byEmail(lead))),
      ...clients.flatMap(oldCopies),
      ...formerClientsVisits.map(booking({ id: "no-longer-here" })),
    ];
    const visits = clientVisits({ leads: clients, appointments, user, today: dayKeyNow(timeZone, now), timeZone });
    const activity = clientActivity(clients, appointments, timeZone, at);
    expect(clients.filter((lead) => activity.get(lead).status !== "active" && !onSchedule(lead, visits.get(lead), at)).map((lead) => lead.id))
      .toEqual(attention);
    const seen = (id) => activity.get(clients.find((lead) => lead.id === id)).last;
    expect(Object.fromEntries(Object.keys(lastSeen).map((id) => [id, seen(id) ? dayKeyNow(timeZone, seen(id)) : ""]))).toEqual(lastSeen);
  });
});

test("a client added today is on schedule only while their visits do not say they are late", () => {
  const added = { createdAt: hoursAgo(1) };
  expect(onSchedule(added, null)).toBe(true);
  expect(onSchedule(added, { ...late, daysUntilDue: 20 })).toBe(true);
  expect(onSchedule(added, late)).toBe(false);
  expect(onSchedule(added, { ...late, bookedFor: "2099-01-01" })).toBe(true);
  expect(onSchedule({ createdAt: hoursAgo(8 * 24) }, null)).toBe(false);
});

test("a late client is called out of touch from the day they are added", () => {
  const added = { createdAt: hoursAgo(1) };
  const away = { last: new Date(Date.now() - 60 * DAY), days: 60, status: "cold" };
  expect(clientHealth(added, away, late)).toMatchObject({ kind: "risk", label: "Out of touch", steady: false });
  expect(clientHealth(added, { last: null, days: null, status: "cold" })).toMatchObject({ kind: "steady", steady: true });
});

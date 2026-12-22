import { clientActivity } from "./clientActivity";

const NOW = Date.parse("2026-12-22T15:00:00Z");
const visit = { status: "completed", appointment_time: "2026-12-20T15:00:00Z" };
const status = (leads, visits) => leads.map(lead => clientActivity(leads, visits, "UTC", NOW).get(lead).status);

test("a visit known only by a shared email counts for neither client", () => {
  const leads = [{ id: "a", email: "family@example.com" }, { id: "b", email: "Family@example.com" }];
  expect(status(leads, [{ ...visit, lead_email: "family@example.com" }])).toEqual(["cold", "cold"]);
  expect(status(leads, [{ ...visit, lead_id: "b", lead_email: "family@example.com" }])).toEqual(["cold", "active"]);
});

test("a day without a time is that day where the business is, also where the clocks skip midnight", () => {
  const at = (last_contacted, zone, now) => {
    const lead = { id: "a", last_contacted };
    return clientActivity([lead], [], zone, now).get(lead);
  };
  expect(at("2026-10-01", "America/Toronto", NOW).last.toISOString()).toBe("2026-10-01T04:00:00.000Z");
  expect(at("2026-04-24", "Africa/Cairo", NOW).last.toISOString()).toBe("2026-04-23T22:00:00.000Z");
  // In Tokyo it is already the 22nd, and in UTC it is not.
  expect(at("2026-12-22", "Asia/Tokyo", Date.parse("2026-12-21T23:00:00Z")).days).toBe(0);
  expect(at("2026-10-01", "not a zone", NOW).days).toBe(82);
});

test("a visit known by one client's own email still counts", () => {
  const leads = [{ id: "a", email: "solo@example.com" }, { id: "b", email: "" }, { id: "c" }];
  expect(status(leads, [{ ...visit, lead_email: "Solo@example.com" }])).toEqual(["active", "cold", "cold"]);
});

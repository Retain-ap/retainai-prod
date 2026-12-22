import { clientActivity } from "./clientActivity";

const NOW = Date.parse("2026-12-22T15:00:00Z");
const visit = { status: "completed", appointment_time: "2026-12-20T15:00:00Z" };
const status = (leads, visits) => leads.map(lead => clientActivity(leads, visits, "UTC", NOW).get(lead).status);

test("a visit known only by a shared email counts for neither client", () => {
  const leads = [{ id: "a", email: "family@example.com" }, { id: "b", email: "Family@example.com" }];
  expect(status(leads, [{ ...visit, lead_email: "family@example.com" }])).toEqual(["cold", "cold"]);
  expect(status(leads, [{ ...visit, lead_id: "b", lead_email: "family@example.com" }])).toEqual(["cold", "active"]);
});

test("a visit known by one client's own email still counts", () => {
  const leads = [{ id: "a", email: "solo@example.com" }, { id: "b", email: "" }, { id: "c" }];
  expect(status(leads, [{ ...visit, lead_email: "Solo@example.com" }])).toEqual(["active", "cold", "cold"]);
});

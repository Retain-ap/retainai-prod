import { followUpContext } from "./followUpContext";

const visit = { completedVisits: 3, lastVisit: "2026-11-01", intervalDays: 30, basis: "personal", daysUntilDue: -20, bookedFor: "" };

test("only someone who is due is called due", () => {
  expect(followUpContext(visit)).toMatch(/^Due to rebook: last completed visit Nov 1; they usually return about every 30 days/);
  expect(followUpContext({ ...visit, daysUntilDue: 7 })).toMatch(/^Due to rebook: /);
  expect(followUpContext({ ...visit, daysUntilDue: 8 })).toMatch(/^Not due yet: last completed visit Nov 1; /);
  expect(followUpContext({ ...visit, bookedFor: "2026-12-30" })).toMatch(/^Next visit already booked for Dec 30\. Last completed visit Nov 1; /);
});

test("a client without a completed visit gets no invented one", () => {
  expect(followUpContext({ completedVisits: 0, bookedFor: "2026-12-30" })).toBe("Next visit already booked for Dec 30.");
  expect(followUpContext({ completedVisits: 0, bookedFor: "" })).toBe("");
});

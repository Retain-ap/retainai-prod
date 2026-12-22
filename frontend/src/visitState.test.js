import { rebookingSuggestions } from "./rebooking";
import { daysFromToday, lastInWords, longGone, rhythmWords, shortDay, visitSentence, visitState, visitWords } from "./visitState";

const TODAY = "2026-12-22";
const item = (over = {}) => ({
  visitDates: ["2026-10-01", "2026-11-01"], completedVisits: 2, intervalDays: 31, basis: "personal_single",
  dueDate: "2026-12-02", daysUntilDue: -20, bookedFor: "", contactedRecently: false, contactedOn: "", ...over,
});

test("one client reads the same in the line, in words and aloud", () => {
  const lead = { id: "1", name: "Ben" };
  const done = (date) => ({ lead, date, status: "completed", _backend: {} });
  const [ben] = rebookingSuggestions({ leads: [lead], appointments: [done("2026-10-01"), done("2026-11-01")], today: TODAY });
  expect(ben.visitDates).toEqual(["2026-10-01", "2026-11-01"]);
  expect(visitState(ben)).toBe("late");
  expect(visitWords(ben, TODAY)).toBe(`${-ben.daysUntilDue} days late`);
  expect(visitSentence(ben, TODAY)).toBe(`2 completed visits, most recently Oct 1, Nov 1. Expected ${shortDay(ben.dueDate, TODAY)}.`);
});

test.each([
  [{ daysUntilDue: -1, dueDate: "2026-12-21" }, "late", "1 day late"],
  [{ daysUntilDue: 0, dueDate: TODAY }, "soon", "Due today"],
  [{ daysUntilDue: 1, dueDate: "2026-12-23" }, "soon", "Due tomorrow"],
  [{ daysUntilDue: 7, dueDate: "2026-12-29" }, "soon", "Due Dec 29"],
  [{ daysUntilDue: 8, dueDate: "2026-12-30" }, "ok", "Due Dec 30"],
  [{ bookedFor: TODAY }, "booked", "Booked today"],
  [{ bookedFor: "2027-01-04" }, "booked", "Booked Jan 4"],
  [{ contactedRecently: true, contactedOn: TODAY }, "waiting", "Contacted today"],
  [{ contactedRecently: true, contactedOn: "2026-12-20" }, "waiting", "Contacted Dec 20"],
  // A booking matters more than having reached out.
  [{ bookedFor: "2027-01-04", contactedRecently: true, contactedOn: TODAY }, "booked", "Booked Jan 4"],
  // Reaching out long before the visit is due does not change what they are.
  [{ daysUntilDue: 20, dueDate: "2027-01-11", contactedRecently: true, contactedOn: TODAY }, "ok", "Due Jan 11"],
])("%j is %s and says %s", (over, state, words) => {
  expect(visitState(item(over))).toBe(state);
  expect(visitWords(item(over), TODAY)).toBe(words);
});

test.each([
  [{ basis: "personal" }, "last in Nov 1, every 31 days"],
  [{ basis: "override" }, "last in Nov 1, every 31 days"],
  // Too few visits to call it their habit.
  [{ basis: "personal_single" }, "last in Nov 1, 2 visits so far"],
  [{ basis: "workspace", completedVisits: 1 }, "last in Nov 1, 1 visit so far"],
])("%j reads %s in the list of clients", (over, words) => {
  expect(lastInWords(item({ lastVisit: "2026-11-01", ...over }), TODAY)).toBe(words);
});

test("someone without visits is never called late", () => {
  expect(visitState(null)).toBe("none");
  expect(visitWords(null, TODAY)).toBe("No visits recorded");
  expect(visitSentence(null, TODAY)).toBe("No completed visits recorded.");
});

test("long gone needs both three months and more than two usual gaps", () => {
  expect(longGone(item({ daysUntilDue: -90 }))).toBe(false);
  expect(longGone(item({ daysUntilDue: -91 }))).toBe(true);
  expect(longGone(item({ daysUntilDue: -150, intervalDays: 90 }))).toBe(false);
  expect(longGone(item({ daysUntilDue: -181, intervalDays: 90 }))).toBe(true);
  expect(longGone(item({ daysUntilDue: -400, bookedFor: "2027-01-04" }))).toBe(false);
});

test("a date says its year only when that would be unclear", () => {
  expect(shortDay("2027-01-04", TODAY)).toBe("Jan 4");
  expect(shortDay("2025-12-04", TODAY)).toMatch(/Dec 4.*2025/);
  expect(shortDay("", TODAY)).toBe("");
  expect(daysFromToday("2026-12-31", TODAY)).toBe(9);
});

test("only a measured pattern is called the client's habit", () => {
  expect(rhythmWords(item({ basis: "personal", intervalDays: 28 }))).toBe("usually every 28 days");
  expect(rhythmWords(item({ basis: "personal_single", intervalDays: 1 }))).toBe("1 day between 2 visits");
  // One of their two gaps was too short or too long to go by.
  expect(rhythmWords(item({ basis: "personal_single", completedVisits: 3 }))).toBe("31 days between 2 of 3 visits");
  expect(rhythmWords(item({ basis: "override" }))).toBe("every 31 days, set by you");
  expect(rhythmWords(item({ basis: "workspace", completedVisits: 1 }))).toBe("1 visit, 31 days is typical here");
  expect(rhythmWords(item({ basis: "default", completedVisits: 1 }))).toBe("1 visit, 31 days assumed");
  // Two visits days apart show no gap, and are still two visits.
  expect(rhythmWords(item({ basis: "workspace" }))).toBe("2 visits, 31 days is typical here");
  expect(rhythmWords(item({ basis: "default" }))).toBe("2 visits, 31 days assumed");
});

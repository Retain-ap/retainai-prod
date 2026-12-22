// What a client's line of visits says today, in one word for the drawing and
// one short phrase for the reader. Fed by rebookingSuggestions(), so the line,
// the list order and the wording always come from the same dates.

const DAY = 24 * 60 * 60 * 1000;
const MONTH_DAY = { month: "short", day: "numeric", timeZone: "UTC" };
// Kept, because a long list writes hundreds of dates and each new formatter is slow.
const withoutYear = new Intl.DateTimeFormat(undefined, MONTH_DAY);
const withYear = new Intl.DateTimeFormat(undefined, { ...MONTH_DAY, year: "numeric" });

const ms = (dateKey) => Date.parse(`${String(dateKey || "").slice(0, 10)}T00:00:00Z`);

/** Whole days from today to a YYYY-MM-DD date; negative in the past. */
export function daysFromToday(dateKey, today) {
  return Math.round((ms(dateKey) - ms(today)) / DAY);
}

/** "Dec 4", with the year when it isn't this one: "Dec 4, 2025". */
export function shortDay(dateKey, today = "") {
  const at = ms(dateKey);
  if (!Number.isFinite(at)) return String(dateKey || "");
  const otherYear = today && String(dateKey).slice(0, 4) !== String(today).slice(0, 4) && Math.abs(daysFromToday(dateKey, today)) > 180;
  return (otherYear ? withYear : withoutYear).format(at);
}

export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * booked   a visit is on the calendar
 * waiting  past or nearly due, and the owner has reached out in the last week
 * late     past the usual gap between visits
 * soon     due within a week
 * ok       not due yet
 */
export function visitState(item) {
  if (!item) return "none";
  if (item.bookedFor) return "booked";
  if (item.contactedRecently && item.daysUntilDue <= 7) return "waiting";
  if (item.daysUntilDue < 0) return "late";
  if (item.daysUntilDue <= 7) return "soon";
  return "ok";
}

/**
 * Past due for so long that a gentle "it's time" no longer fits: more than
 * two usual gaps, and at least three months. They keep their own list, so the
 * people who are only a little late stay at the top.
 */
export function longGone(item) {
  return visitState(item) === "late" && -item.daysUntilDue > Math.max(90, item.intervalDays * 2);
}

/** The phrase beside the line: "23 days late", "Due Dec 29", "Booked Jan 4". */
export function visitWords(item, today) {
  switch (visitState(item)) {
    case "booked": return item.bookedFor === today ? "Booked today" : `Booked ${shortDay(item.bookedFor, today)}`;
    case "waiting": return `Contacted ${item.contactedOn === today ? "today" : shortDay(item.contactedOn, today)}`;
    case "late": return `${plural(-item.daysUntilDue, "day")} late`;
    case "soon": return item.daysUntilDue === 0 ? "Due today" : item.daysUntilDue === 1 ? "Due tomorrow" : `Due ${shortDay(item.dueDate, today)}`;
    case "ok": return `Due ${shortDay(item.dueDate, today)}`;
    default: return "No visits recorded";
  }
}

/**
 * Where the gap comes from, in a few words. Only a measured pattern may be
 * called the client's habit; the longer reasons are in item.reasons.
 */
export function rhythmWords(item) {
  if (!item) return "";
  const days = plural(item.intervalDays, "day");
  switch (item.basis) {
    case "personal": return `usually every ${days}`;
    // Other gaps were too short or too long to go by.
    case "personal_single": return `${days} between ${item.completedVisits > 2 ? `2 of ${item.completedVisits}` : "2"} visits`;
    case "override": return `every ${days}, set by you`;
    case "workspace": return `${plural(item.completedVisits, "visit")}, ${days} is typical here`;
    default: return `${plural(item.completedVisits, "visit")}, ${days} assumed`;
  }
}

/** When a client was last in, and how often they come: "last in Nov 1, every 28 days". */
export function lastInWords(item, today) {
  const often = ["personal", "override"].includes(item.basis)
    ? `every ${plural(item.intervalDays, "day")}`
    : `${plural(item.completedVisits, "visit")} so far`;
  return `last in ${shortDay(item.lastVisit, today)}, ${often}`;
}

/** The drawing said aloud. */
export function visitSentence(item, today) {
  if (!item) return "No completed visits recorded.";
  const dates = item.visitDates.slice(-6).map((day) => shortDay(day, today)).join(", ");
  const expected = item.bookedFor
    ? `Booked for ${shortDay(item.bookedFor, today)}.`
    : `Expected ${shortDay(item.dueDate, today)}.`;
  if (!item.completedVisits) return `No completed visits yet. ${expected}`;
  return `${plural(item.completedVisits, "completed visit")}, most recently ${dates}. ${expected}`;
}

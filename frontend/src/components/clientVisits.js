import { rebookingSuggestions, visitsByLead } from "../rebooking";
import { longGone, visitState } from "../visitState";

const keyOf = (lead) => String(lead?.id || lead?.email || "").toLowerCase();
const DAY = 24 * 60 * 60 * 1000;

/**
 * Every client's line of visits, by client. rebookingSuggestions() covers the
 * ones with a completed visit; someone whose first visit is still ahead has a
 * line too, with only the booking on it. Everyone else is not in the map.
 */
export function clientVisits({ leads = [], appointments = [], user, today, timeZone }) {
  const out = new Map(
    rebookingSuggestions({ leads, appointments, user, today, timeZone }).map((item) => [item.lead, item])
  );
  const from = Date.parse(`${today}T00:00:00Z`);
  const known = visitsByLead(appointments, from);
  leads.forEach((lead) => {
    if (out.has(lead)) return;
    const next = known.get(keyOf(lead))?.upcoming.find((day) => day >= from);
    if (next === undefined) return;
    const bookedFor = new Date(next).toISOString().slice(0, 10);
    out.set(lead, {
      lead, visitDates: [], completedVisits: 0, bookedFor, dueDate: bookedFor, daysUntilDue: Math.round((next - from) / DAY),
    });
  });
  return out;
}

/** The list a client belongs to: due, quiet, soon, waiting, booked, ok or none. */
export function clientGroup(item) {
  const state = visitState(item);
  if (state !== "late") return state;
  return longGone(item) ? "quiet" : "due";
}

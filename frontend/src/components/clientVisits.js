import { rebookingSuggestions, visitsByLead } from "../rebooking";
import { longGone, visitState } from "../visitState";
import { fold, formatPhone } from "./clientText";

const keyOf = (lead) => String(lead?.id || lead?.email || "").toLowerCase();
const DAY = 24 * 60 * 60 * 1000;

// The answer to the last question asked. The list and the client opened from it
// ask the same one, and working it out for hundreds of clients can be felt.
let last = { visits: null };

/** Every client's line of visits, kept for as long as nothing it is made from changes. */
export function clientVisits({ leads, appointments, user, today, timeZone }) {
  const same = last.visits && last.leads === leads && last.appointments === appointments
    && last.user === user && last.today === today && last.timeZone === timeZone;
  if (!same) last = { leads, appointments, user, today, timeZone, visits: allVisits({ leads, appointments, user, today, timeZone }) };
  return last.visits;
}

/**
 * Every client's line of visits, by client. rebookingSuggestions() covers the
 * ones with a completed visit; someone whose first visit is still ahead has a
 * line too, with only the booking on it. Everyone else is not in the map.
 */
function allVisits({ leads = [], appointments = [], user, today, timeZone }) {
  const out = new Map(
    rebookingSuggestions({ leads, appointments, user, today, timeZone }).map((item) => [item.lead, item])
  );
  const from = Date.parse(`${today}T00:00:00Z`);
  const known = visitsByLead(appointments, from, leads);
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

/**
 * For clients who share a name: a function that gives the email address or
 * phone number to show beside it, and nothing for everyone else.
 */
export function namesakes(leads) {
  const nameOf = (lead) => fold(lead.name).trim();
  const count = new Map();
  leads.forEach((lead) => count.set(nameOf(lead), (count.get(nameOf(lead)) || 0) + 1));
  return (lead) => (nameOf(lead) && count.get(nameOf(lead)) > 1 ? lead.email || formatPhone(lead.phone || lead.whatsapp) || "" : "");
}

/** The list a client belongs to: due, quiet, soon, waiting, booked, ok or none. */
export function clientGroup(item) {
  const state = visitState(item);
  if (state !== "late") return state;
  return longGone(item) ? "quiet" : "due";
}

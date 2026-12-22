import { shortDay } from "../visitState";

/**
 * Factual context for a drafted follow-up, or "" when there is no visit to
 * speak of. It says where the interval comes from: only a measured visit
 * pattern may be described as the client's habit.
 */
export function followUpContext(rebook) {
  const booked = rebook.bookedFor ? `Next visit already booked for ${shortDay(rebook.bookedFor)}.` : "";
  if (!rebook.completedVisits) return booked;
  const days = rebook.intervalDays;
  const unknown = rebook.completedVisits === 1 ? "only one completed visit recorded" : `no usual gap known from their ${rebook.completedVisits} completed visits`;
  const basis = {
    personal: `they usually return about every ${days} days (measured from their completed visits)`,
    personal_single: `one gap of ${days} days between ${rebook.completedVisits > 2 ? `two of their ${rebook.completedVisits}` : "their two"} completed visits so far`,
    override: `the owner set a ${days}-day rebooking interval for this client`,
    workspace: `${unknown}; planning uses this business's typical ${days}-day interval, not a habit of this client`,
    default: `${unknown}; planning uses a standard ${days}-day interval, not a habit of this client`,
  }[rebook.basis] || `planning uses a ${days}-day interval`;
  const last = `completed visit ${shortDay(rebook.lastVisit)}; ${basis}.`;
  if (booked) return `${booked} Last ${last}`;
  return `${rebook.daysUntilDue > 7 ? "Not due yet" : "Due to rebook"}: last ${last}`;
}

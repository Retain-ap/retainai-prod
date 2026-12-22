import { appointmentDateTimeParts, dateKeyFromParts, timeKeyFromParts } from "./appointmentDateTime";

/** Provider imports use `done` for all terminal visits, including cancellations.
 * Only the explicit outcome tells us whether a customer actually attended.
 * Older locally saved appointments have just a completion flag.
 */
export function appointmentStatus(appointment) {
  const status = String(appointment?.status || "").trim().toLowerCase().replace(/[- ]/g, "_");
  if (status === "cancelled" || status === "canceled") return "cancelled";
  if (status === "no_show" || status === "noshow") return "no_show";
  if (status === "completed") return "completed";
  return (appointment?.done ?? appointment?.completed ?? appointment?.is_done)
    ? "completed"
    : "scheduled";
}

/** Why a client who could expect an email got none. A visit that is over is not one of those. */
export function bookingConfirmationWarning(result) {
  if (result?.confirmation_reason === "visit_in_past") return "";
  if (result?.confirmation_sent !== false && !result?.confirmation_reason) return "";
  return result.message || "Booking saved. The email service could not send the confirmation. Please contact the client directly.";
}

export function appointmentStatusLabel(status) {
  return { cancelled: "Cancelled", no_show: "No-show", completed: "Complete" }[status] || "Scheduled";
}

export function appointmentTimezoneLabel(timeZone) {
  const zone = String(timeZone || "").trim();
  if (!zone) return "";
  if (zone === "UTC" || zone === "Etc/UTC") return "UTC";
  // Keep Etc/GMT offsets intact: their IANA sign has the opposite convention
  // from an ordinary displayed UTC offset.
  if (zone.startsWith("Etc/")) return zone;
  return `${zone.split("/").pop().replace(/_/g, " ")} time`;
}

/** A stored booking as the app shows it: the same time can be written with and without its zone. */
function asShown(row) {
  const parts = appointmentDateTimeParts(row.appointment_time, row.timezone);
  return {
    appointment_time: `${dateKeyFromParts(parts)} ${timeKeyFromParts(parts)}`,
    title: String(row.title || ""),
    notes: String(row.notes || ""),
    duration: Number(row.duration) || 0,
    status: appointmentStatus(row),
  };
}

/** Whether what `change` is about became something else since `seen`. An outcome is about the visit at its time. */
export function clashes(seen, now, change) {
  const [before, after, wanted] = [seen, now, { ...seen, ...change }].map(asShown);
  return ["status", ...(change.status ? ["appointment_time"] : []), ...Object.keys(change)].some((field) => after[field] !== before[field] && after[field] !== wanted[field]);
}

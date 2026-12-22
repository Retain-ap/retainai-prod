import { plural, visitState } from "../visitState";
import { instant } from "./clientActivity";

const DAY = 24 * 60 * 60 * 1000;

export const HEALTH_LABELS = {
  healthy: "In touch", vip: "VIP", attention: "Follow up", risk: "Out of touch", inactive: "Inactive", steady: "On schedule or new",
};

/** Who falls under each word. The four that follow the calendar come in the order the screen lists them. */
export const HEALTH_RULES = {
  healthy: "Contact or a visit in the last 7 days",
  attention: "7 to 13 days since the last contact or visit",
  risk: "14 to 90 days since the last contact or visit",
  inactive: "More than 90 days, or nothing recorded",
  vip: "In touch in the last 7 days, with $1,000 or more recorded",
  steady: "Booked, not due yet, or added in the last 7 days and not past due",
};

/**
 * True for a client there is nothing to do about, however long ago the last
 * contact was: booked, not due yet, or only just added. `item` is their line
 * of visits, and it outranks the day they were added: a list brought in today
 * can hold people who are weeks late. Without a date they were added, no one
 * counts as new: with no contact or visit either, they need attention.
 *
 * The reminder email to the owner follows the same rule on the server, in
 * backend/client_attention.py. Both are tested on clientAttention.examples.json.
 */
export function onSchedule(lead, item, now = Date.now()) {
  const state = visitState(item);
  if (state === "late") return false;
  return ["booked", "soon", "ok"].includes(state)
    || now - instant(lead.createdAt || lead.created_at) < 7 * DAY;
}

/**
 * How recently a client was in touch or came in, as a number out of 100, with
 * every part that went into it. A fixed sum, so the screen can show its working.
 * `steady` clients keep their score, but no word is said about them.
 */
export function clientHealth(lead, activity, item = null) {
  const { last, status } = activity;
  const days = activity.days ?? 120;
  const recency = Math.max(10, 100 - Math.min(days, 100));
  const vip = [lead.status, ...(lead.tags || [])].some((value) => String(value || "").trim().toLowerCase() === "vip");
  const parts = [
    { label: "Every client starts at", points: 100 },
    { label: last ? (days ? `${plural(days, "day")} since the last contact or visit` : "In touch or in today") : "No contact or visit recorded", points: recency - 100 },
  ];
  if (lead.email) parts.push({ label: "Email address on file", points: 4 });
  if (lead.phone || lead.phone_number) parts.push({ label: "Phone number on file", points: 4 });
  if (vip) parts.push({ label: "Marked as VIP", points: 12 });
  const sum = parts.reduce((total, part) => total + part.points, 0);
  const score = Math.min(100, sum);
  if (sum > 100) parts.push({ label: "The most a client can have is 100", points: 100 - sum });

  const steady = onSchedule(lead, item);
  let kind = "healthy";
  if (status !== "active" && steady) kind = "steady";
  else if (days > 90) kind = "inactive";
  else if (status === "cold") kind = "risk";
  else if (status === "warning") kind = "attention";
  const spend = Number(lead.total_spend || lead.lifetime_value || lead.value || 0);
  if (spend >= 1000 && status === "active") kind = "vip";
  return { score, kind, label: HEALTH_LABELS[kind], steady, days, last, spend, parts };
}

export function leadName(lead) {
  return lead.name || [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.email || "Unnamed client";
}

export function money(value) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
}

/** The value the owner recorded for this client, or null. Never a made-up default. */
export function recordedValue(lead) {
  for (const field of ["next_value", "average_sale", "value"]) {
    const amount = Number(lead?.[field]);
    if (Number.isFinite(amount) && amount > 0) return amount;
  }
  return null;
}

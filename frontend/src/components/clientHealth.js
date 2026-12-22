import { plural } from "../visitState";

export const HEALTH_LABELS = { healthy: "In touch", vip: "VIP", attention: "Follow up", risk: "At risk", inactive: "Inactive" };

/** Who falls under each word. The four that follow the calendar come in the order the screen lists them. */
export const HEALTH_RULES = {
  healthy: "Contact or a visit in the last 7 days",
  attention: "7 to 13 days since the last contact or visit",
  risk: "14 to 90 days since the last contact or visit",
  inactive: "More than 90 days, or nothing recorded",
  vip: "In touch in the last 7 days, with $1,000 or more recorded",
};

/**
 * How recently a client was in touch or came in, as a number out of 100, with
 * every part that went into it. A fixed sum, so the screen can show its working.
 */
export function clientHealth(lead, activity) {
  const { last, status } = activity;
  const days = activity.days ?? 120;
  const recency = Math.max(10, 100 - Math.min(days, 100));
  const vip = String(lead.status || "").toLowerCase().includes("vip");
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

  let kind = "healthy";
  if (days > 90) kind = "inactive";
  else if (status === "cold") kind = "risk";
  else if (status === "warning") kind = "attention";
  const spend = Number(lead.total_spend || lead.lifetime_value || lead.value || 0);
  if (spend >= 1000 && status === "active") kind = "vip";
  return { score, kind, label: HEALTH_LABELS[kind], days, last, spend, parts };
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

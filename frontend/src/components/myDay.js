// Pure summaries for the "My day" owner screen. Kept separate from the
// component so the numbers can be tested without rendering.
import {
  addDaysToDateKey,
  calendarDayDistance,
  compareAppointmentToNow,
  dayKeyNow,
  parseAppointmentDateTime,
} from "./appointmentDateTime";

const CLOSED_STATUSES = new Set(["cancelled", "canceled", "no-show", "no_show"]);
const NEW_REQUEST_TAG = "new request";

export function isCancelled(appointment) {
  return CLOSED_STATUSES.has(String(appointment?.status || "").toLowerCase());
}

export function appointmentName(appointment) {
  return (
    appointment?.lead?.name ||
    appointment?.lead_full_name ||
    appointment?.lead?.email ||
    appointment?.lead_email ||
    "Client"
  );
}

// Today's bookings (earliest first) and the count for the next 7 days.
export function bookingSummary(appointments, timeZone, now = new Date()) {
  const today = dayKeyNow(timeZone, now);
  const weekEnd = addDaysToDateKey(today, 6);
  const live = (appointments || []).filter((a) => a && a.date && !isCancelled(a));
  const todays = live
    .filter((a) => a.date === today)
    .sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
  const week = live.filter((a) => {
    const distance = calendarDayDistance(today, a.date);
    return Number.isFinite(distance) && distance >= 0 && a.date <= weekEnd;
  });
  const next = live
    .filter((a) => compareAppointmentToNow(a.date, a.time, timeZone, now) > 0 && a.date !== today)
    .sort((a, b) => `${a.date}T${a.time || ""}`.localeCompare(`${b.date}T${b.time || ""}`))[0] || null;
  return {
    today: todays,
    remainingToday: todays.filter((a) => !a.done && compareAppointmentToNow(a.date, a.time, timeZone, now) >= 0).length,
    weekCount: week.length,
    next,
  };
}

function leadCreated(lead) {
  return parseAppointmentDateTime(lead?.createdAt || lead?.created_at || lead?.created || "");
}

export function isNewWebsiteRequest(lead) {
  const tags = Array.isArray(lead?.tags) ? lead.tags.map((t) => String(t).toLowerCase()) : [];
  return tags.includes(NEW_REQUEST_TAG);
}

export function withoutNewRequestTag(lead, now = new Date()) {
  const tags = (Array.isArray(lead?.tags) ? lead.tags : []).filter(
    (t) => String(t).toLowerCase() !== NEW_REQUEST_TAG
  );
  return { tags, request_handled_at: now.toISOString() };
}

export function clientSummary(leads, now = new Date()) {
  const list = (leads || []).filter((l) => l && (l.name || l.email || l.phone));
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const newThisMonth = list.filter((l) => {
    const created = leadCreated(l);
    if (!created) return false;
    const key = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}`;
    return key === month;
  }).length;
  const requests = list
    .filter(isNewWebsiteRequest)
    .sort((a, b) => (leadCreated(b)?.getTime() || 0) - (leadCreated(a)?.getTime() || 0));
  return { total: list.length, newThisMonth, requests };
}

function unixToDate(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
}

// Stripe invoices as serialized by /api/stripe/invoices. Amounts in different
// currencies are never added together: the totals use the currency most
// invoices are in, and `otherCurrencies` names the rest.
export const INVOICE_PAGE_LIMIT = 100;

export function moneySummary(invoices, now = new Date()) {
  const list = Array.isArray(invoices) ? invoices : [];
  const counts = {};
  list.forEach((inv) => {
    const c = String(inv?.currency || "").toUpperCase();
    if (c) counts[c] = (counts[c] || 0) + 1;
  });
  const ranked = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  const currency = ranked[0] || "CAD";
  const sameMonth = (d) => d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  let paidThisMonth = 0;
  let waiting = 0;
  let waitingCount = 0;
  const overdue = [];
  list.forEach((inv) => {
    if (String(inv?.currency || currency).toUpperCase() !== currency) return;
    const status = String(inv?.status || "").toLowerCase();
    if (status === "paid") {
      const paidAt = unixToDate(inv.paid_at) || unixToDate(inv.created);
      if (!paidAt || sameMonth(paidAt)) paidThisMonth += Number(inv.amount_paid || inv.amount_total || 0);
    } else if (status === "open") {
      // Only what is still owed: a partly paid invoice counts its balance.
      waiting += Math.max(0, Number(inv.amount_due || 0) - Number(inv.amount_paid || 0));
      waitingCount += 1;
      const due = unixToDate(inv.due_date);
      if (due && due.getTime() < now.getTime()) overdue.push(inv);
    }
  });
  const round = (n) => Math.round(n * 100) / 100;
  return {
    currency,
    otherCurrencies: ranked.slice(1),
    partial: list.length >= INVOICE_PAGE_LIMIT,
    paidThisMonth: round(paidThisMonth),
    waiting: round(waiting),
    waitingCount,
    overdue,
  };
}

export function formatMoney(amount, currency = "CAD") {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount) || 0);
  } catch {
    return `$${(Number(amount) || 0).toFixed(2)}`;
  }
}

export function greeting(now = new Date(), timeZone) {
  let h = now.getHours();
  try {
    if (timeZone) {
      h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
    }
  } catch {
    h = now.getHours();
  }
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

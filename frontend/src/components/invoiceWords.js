// How an invoice is described and ordered on the Invoices screen. Kept apart
// from the component so the wording can be tested without rendering.
import { calendarDayDistance, dayKeyNow, formatDateKey } from "./appointmentDateTime";
import { plural } from "../visitState";

const DAY = { month: "short", day: "numeric" };

// The same list as ZERO_DECIMAL in backend/app.py.
const NO_CENTS = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);

/** Whether amounts in this currency are whole numbers: Stripe takes no cents in it. */
export const hasNoCents = (currency) => NO_CENTS.has(String(currency || "").toLowerCase());

/** What is wrong with a price such as 12.50 in a currency without cents, or "". */
export const priceProblem = (price, currency) => (hasNoCents(currency) && !Number.isInteger(Number(price || 0))
  ? `${currency.toUpperCase()} has no cents. Enter a whole number for the price.` : "");

export const invoiceStatus = (invoice) => String(invoice?.status || "").toLowerCase();

const numberOr = (value, fallback) => (typeof value === "number" ? value : fallback);

/** What the row shows: the balance while an invoice is open, its total otherwise. */
export function invoiceAmount(invoice) {
  return numberOr(invoice.amount_display, numberOr(invoice.amount_due, invoice.amount_total));
}

function dayKey(unixSeconds, timeZone) {
  const seconds = Number(unixSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? dayKeyNow(timeZone, new Date(seconds * 1000)) : "";
}

/** "Dec 4", with the year when it isn't this one. */
export function invoiceDay(unixSeconds, timeZone, now = new Date()) {
  const key = dayKey(unixSeconds, timeZone);
  if (!key) return "";
  return formatDateKey(key, key.slice(0, 4) === dayKeyNow(timeZone, now).slice(0, 4) ? DAY : { ...DAY, year: "numeric" });
}

export function isOverdue(invoice, now = new Date()) {
  const due = Number(invoice?.due_date);
  return invoiceStatus(invoice) === "open" && due > 0 && due * 1000 < now.getTime();
}

/** The invoice's state in words: "8 days overdue", "Due tomorrow", "Paid Dec 4". */
export function invoiceWords(invoice, timeZone, now = new Date()) {
  switch (invoiceStatus(invoice)) {
    case "open": {
      const key = dayKey(invoice.due_date, timeZone);
      if (!key) return "Not paid yet";
      const days = calendarDayDistance(dayKeyNow(timeZone, now), key);
      if (days < 0) return `${plural(-days, "day")} overdue`;
      if (days === 0) return isOverdue(invoice, now) ? "Was due earlier today" : "Due today";
      return days === 1 ? "Due tomorrow" : `Due in ${days} days`;
    }
    case "paid": {
      const day = invoiceDay(invoice.paid_at, timeZone, now);
      return day ? `Paid ${day}` : "Paid";
    }
    case "draft": return "Draft, not sent";
    case "void": return "Cancelled";
    case "uncollectible": return "Written off";
    default: return "State not known";
  }
}

const newestFirst = (field) => (a, b) => (Number(b[field]) || 0) - (Number(a[field]) || 0);

/**
 * Unpaid first, the longest overdue at the top. Then what was paid, newest
 * first. Then what nobody is waiting for: drafts, cancelled and written off.
 */
export function groupInvoices(invoices) {
  const unpaid = [];
  const paid = [];
  const closed = [];
  invoices.forEach((invoice) => {
    const status = invoiceStatus(invoice);
    (status === "open" ? unpaid : status === "paid" ? paid : closed).push(invoice);
  });
  unpaid.sort((a, b) => (Number(a.due_date) || Infinity) - (Number(b.due_date) || Infinity) || newestFirst("created")(a, b) || 0);
  paid.sort((a, b) => (Number(b.paid_at) || Number(b.created) || 0) - (Number(a.paid_at) || Number(a.created) || 0));
  return [
    { key: "unpaid", title: "Unpaid", rows: unpaid },
    { key: "paid", title: "Paid", rows: paid },
    { key: "closed", title: "Drafts and cancelled", rows: closed },
  ].filter((group) => group.rows.length);
}

/** What is still owed, one figure per currency, largest first. */
export function owedTotals(invoices) {
  const totals = new Map();
  invoices.filter((invoice) => invoiceStatus(invoice) === "open").forEach((invoice) => {
    const currency = String(invoice.currency || "").toLowerCase();
    const left = numberOr(invoice.amount_remaining, numberOr(invoiceAmount(invoice), 0));
    totals.set(currency, (totals.get(currency) || 0) + left);
  });
  return [...totals].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
    .filter((total) => total.amount > 0).sort((a, b) => b.amount - a.amount);
}

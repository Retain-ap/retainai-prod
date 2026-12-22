// What each notification says in one line, where its button goes, and which
// day it belongs under. Kept apart from the screen so it can be tested.
import { dayKeyNow, formatDateKey, timeKeyNow, formatTimeKey } from "./appointmentDateTime";

export function safeStr(value) {
  return value == null ? "" : String(value);
}

export function receivedAt(raw) {
  const text = safeStr(raw).trim();
  if (!text) return null;
  // A time without a zone is the reader's own clock, which is how the browser
  // reads it once it has seconds.
  const date = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? `${text}:00` : text);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function normalizeNotification(n, idx) {
  const rawTimestamp = n.timestamp || n.created_at || n.time || "";
  return {
    ...n,
    subject: n.subject || n.title || n.type || "Notification",
    message: n.message || n.body || n.text || "",
    channel: safeStr(n.channel || n.type || "").toLowerCase(),
    lead_email: n.lead_email || n.leadEmail || n.email || "",
    lead_name: n.lead_name || n.leadName || "",
    read: n.read ?? false,
    at: receivedAt(rawTimestamp),
    _id: String(n.id ?? n._id ?? n.uuid ?? idx),
    _idx: idx,
  };
}

/** Who it is about, as well as it is known. */
export const clientOf = (notif) => notif.lead_name || notif.lead_email || "";

/** A reminder of a booking still to come. Its time is the booking's, not when it arrived. */
export const isUpcoming = (notif) => safeStr(notif._id).startsWith("appt_upcoming_");

export function actionForNotification(notif) {
  if (notif.channel === "email" && notif.reply_id) return { label: "Read full reply" };
  if (notif.kind === "website_request") return { label: "Open Today", section: "myday" };
  if (notif.channel === "invoice") return { label: "Open invoices", section: "invoices" };
  const text = `${notif.subject || ""} ${notif.message || ""} ${notif.channel || ""}`.toLowerCase();
  if (text.includes("unmatched")) return { label: "Match reply", section: "messages" };
  if (text.includes("whatsapp") || text.includes("reply")) return { label: "Open conversation", section: "messages" };
  if (text.includes("automation")) return { label: "Open automations", section: "automations" };
  if (text.includes("appointment")) return { label: "Open calendar", section: "calendar" };
  if (text.includes("invoice") || text.includes("payment")) return { label: "Open invoices", section: "invoices" };
  if (text.includes("trial") || text.includes("integration") || text.includes("disconnect")) return { label: "Open Settings", section: "settings" };
  return { label: "Open Overview", section: "overview" };
}

// These messages are whole sentences that repeat their subject.
const SAYS_IT_ALL = /^(appointment (confirmation sent|created|updated|canceled|no-show)|upcoming appointment|invoice (paid|payment failed|overdue)|new website request|automation (email|whatsapp) sent|ai email sent|whatsapp (sent|message from a new number))\b/i;

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Older alerts name the client by address or first name only. */
function withFullName(message, name, email) {
  if (!name) return message;
  if (email && message.includes(email)) return message.split(email).join(name);
  if (message.includes(name)) return message;
  const first = name.split(/\s+/)[0];
  return message.replace(new RegExp(`(^|\\b(?:for|to|with) )${escaped(first)}(?=[ .])`), (_, before) => before + name);
}

// The server's own booking alerts are stored with "appointment" in them. An
// alert from an automation is in the owner's words, so it stays as written.
const isBookingAlert = (notif) => notif.channel !== "automation" && /^(upcoming )?appointment\b/i.test(notif.subject);
const bookingWords = (text) => text.replace(/\ban appointment\b/g, "a booking").replace(/\bappointment/g, "booking").replace(/\bAppointment/g, "Booking");

const ISO_DAY = /\b\d{4}-\d{2}-\d{2}\b/g;
const readableDays = (message) => message.replace(ISO_DAY, (key) => formatDateKey(key, { month: "short", day: "numeric", year: "numeric" }) || key);

/**
 * who    the client, when the sentence doesn't already name them
 * what   what happened
 * said   the client's own words, or the detail behind a short subject
 */
export function newsLine(notif) {
  const name = clientOf(notif);
  const [subject, message] = isBookingAlert(notif) ? [bookingWords(notif.subject), bookingWords(notif.message)] : [notif.subject, notif.message];
  if (notif.type === "inbound" || /^(email|whatsapp) received$/i.test(subject)) {
    return { who: name || "Someone", what: notif.channel === "whatsapp" ? "wrote on WhatsApp" : "replied by email", said: message };
  }
  if (message && SAYS_IT_ALL.test(notif.subject)) return { who: "", what: readableDays(withFullName(message, notif.lead_name, notif.lead_email)), said: "" };
  const named = name && !`${subject} ${message}`.includes(name);
  return { who: named ? name : "", what: subject, said: message };
}

const TIME = { hour: "numeric", minute: "2-digit" };
const clock = (date, timeZone) => formatTimeKey(timeKeyNow(timeZone, date), TIME);

/** "Jonah Friesen is booked today at 2:15 PM." */
export function upcomingLine(notif, timeZone, now = new Date()) {
  const name = clientOf(notif) || "A client";
  if (!notif.at) return `${name} has a booking coming up.`;
  const key = dayKeyNow(timeZone, notif.at);
  const day = key === dayKeyNow(timeZone, now) ? "today"
    : key === dayKeyNow(timeZone, new Date(now.getTime() + 86400000)) ? "tomorrow"
      : `on ${formatDateKey(key, { month: "short", day: "numeric" })}`;
  return `${name} is booked ${day} at ${clock(notif.at, timeZone)}.`;
}

/** The time for today and yesterday, the date before that. */
export function newsTime(notif, group, timeZone, now = new Date()) {
  if (!notif.at) return "";
  if (group !== "earlier") return clock(notif.at, timeZone);
  const key = dayKeyNow(timeZone, notif.at);
  const sameYear = key.slice(0, 4) === dayKeyNow(timeZone, now).slice(0, 4);
  return formatDateKey(key, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Grouped by the day the news arrived. */
export function groupNews(items, timeZone, now = new Date()) {
  const today = dayKeyNow(timeZone, now);
  const yesterday = dayKeyNow(timeZone, new Date(now.getTime() - 86400000));
  const groups = [
    { key: "today", title: "Today", rows: [] },
    { key: "yesterday", title: "Yesterday", rows: [] },
    { key: "earlier", title: "Earlier", rows: [] },
  ];
  items.forEach((notif) => {
    const day = notif.at ? dayKeyNow(timeZone, notif.at) : "";
    groups[day >= today ? 0 : day === yesterday ? 1 : 2].rows.push(notif);
  });
  return groups.filter((group) => group.rows.length);
}

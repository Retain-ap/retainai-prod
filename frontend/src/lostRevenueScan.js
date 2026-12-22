// Free lost revenue scan: which regulars stopped coming back, and what that costs.
//
// Runs entirely in the browser. A bookings export (one row per visit, as from
// Square Appointments, Calendly, Fresha or a spreadsheet) goes through the same
// rebooking logic the app uses (rebooking.js): each client's usual rhythm from
// their completed visits, else the file's typical rhythm, else a business-type
// default. A customer list (one row per client with a last visit, a visit count
// and total spend, as from a Square customer export) uses the same intervals.

import { DEFAULT_INTERVALS, MAX_INTERVAL_DAYS, MIN_INTERVAL_DAYS, dayStart, rebookingSuggestions } from "./rebooking";

const DAY = 24 * 60 * 60 * 1000;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 20000;
// A client who has gone this long without a visit is counted as gone, not lapsed.
export const LONG_GONE_DAYS = 730;
export const DEFAULT_TICKET = 60;

export class ScanError extends Error {}

export function normalizeHeader(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Header aliases after normalizeHeader. The first alias present in a file wins.
const ALIASES = {
  client: ["client", "client name", "customer", "customer name", "invitee name", "invitee", "guest", "guest name",
    "patient", "patient name", "full name", "name", "contact", "contact name", "display name"],
  firstName: ["first name", "firstname", "given name", "customer first name", "client first name", "invitee first name"],
  lastName: ["last name", "lastname", "surname", "family name", "customer last name", "client last name", "invitee last name"],
  email: ["email", "email address", "e mail", "invitee email", "customer email", "client email", "guest email", "e mail address"],
  phone: ["phone", "phone number", "mobile", "mobile phone", "cell", "cell phone", "customer phone", "client phone",
    "invitee phone", "guest phone", "text reminder number", "telephone"],
  date: ["start date time", "start date and time", "start date", "start time", "appointment date", "appointment date time",
    "appointment time", "booking date", "booking time", "visit date", "service date", "event date", "event start time",
    "scheduled date", "scheduled for", "date time", "date", "start"],
  status: ["status", "appointment status", "booking status", "event status", "canceled", "cancelled", "state"],
  amount: ["price", "service price", "amount", "total", "total price", "net sales", "gross sales", "net total",
    "total collected", "collected", "amount paid", "paid", "revenue", "charge", "sale amount", "cost"],
  lastVisit: ["last visit", "last visit date", "most recent visit", "latest visit", "most recent appointment", "last appointment", "last appointment date", "last seen", "last booking",
    "last booking date", "last transaction", "last transaction date", "last purchase", "last purchase date"],
  firstVisit: ["first visit", "first visit date", "first appointment", "first appointment date", "first booking",
    "first transaction", "first transaction date", "customer since"],
  visits: ["transaction count", "visit count", "visits", "total visits", "number of visits", "appointment count",
    "total appointments", "appointments", "booking count", "total bookings", "bookings"],
  spend: ["total spend", "total spent", "lifetime spend", "lifetime value", "total sales", "spend", "lifetime sales"],
};

export const COLUMN_LABELS = {
  client: "Client name",
  email: "Email",
  phone: "Phone",
  date: "Visit date",
  status: "Status",
  amount: "Price",
  lastVisit: "Last visit",
  visits: "Visit count",
  spend: "Total spend",
};

/** RFC 4180 CSV with a sniffed delimiter. Returns { headers, rows, truncated }. */
export function parseCsv(text) {
  const source = String(text || "").replace(/^﻿/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] || "";
  const delimiter = [",", ";", "\t", "|"].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best, ",");
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  let truncated = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) { record.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      record.push(field); field = "";
      records.push(record); record = [];
      if (records.length > MAX_ROWS) { truncated = true; break; }
    } else field += char;
  }
  if (!truncated && (field !== "" || record.length)) { record.push(field); records.push(record); }
  const nonEmpty = records.filter((values) => values.some((value) => String(value).trim()));
  if (!nonEmpty.length) throw new ScanError("The file is empty.");
  const seen = {};
  const headers = nonEmpty[0].map((value, index) => {
    let header = String(value || "").trim() || `Column ${index + 1}`;
    seen[header] = (seen[header] || 0) + 1;
    if (seen[header] > 1) header = `${header} (${seen[header]})`;
    return header;
  });
  const rows = nonEmpty.slice(1, MAX_ROWS + 1).map((values) =>
    Object.fromEntries(headers.map((header, index) => [header, String(values[index] ?? "").trim()])));
  return { headers, rows, truncated: truncated || nonEmpty.length - 1 > MAX_ROWS };
}

/** Best guess for each column, by header name. Empty string when absent. */
export function detectColumns(headers) {
  const byNormal = new Map();
  headers.forEach((header) => { const key = normalizeHeader(header); if (!byNormal.has(key)) byNormal.set(key, header); });
  const pick = (aliases, exclude = []) => {
    const alias = aliases.find((name) => byNormal.has(name) && !exclude.includes(byNormal.get(name)));
    return alias ? byNormal.get(alias) : "";
  };
  const columns = {};
  for (const key of ["lastVisit", "firstVisit", "visits", "spend", "email", "phone", "firstName", "lastName", "status"]) {
    columns[key] = pick(ALIASES[key]);
  }
  const taken = Object.values(columns).filter(Boolean);
  columns.client = pick(ALIASES.client, taken);
  columns.date = pick(ALIASES.date, taken);
  columns.amount = pick(ALIASES.amount, [...taken, columns.client, columns.date]);
  return columns;
}

/**
 * Rows that share an email or phone belong to one client, even when another
 * row for that client is missing one of them. Returns a key resolver.
 */
function identityResolver(identities) {
  const parent = new Map();
  const find = (id) => {
    let root = id;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root);
    parent.set(id, root);
    return root;
  };
  identities.forEach(({ ids }) => {
    ids.forEach((id) => { if (!parent.has(id)) parent.set(id, id); });
    for (let i = 1; i < ids.length; i += 1) {
      const [a, b] = [find(ids[0]), find(ids[i])];
      if (a !== b) parent.set(b, a);
    }
  });
  return (identity) => (identity.ids.length ? find(identity.ids[0]) : "");
}

/** "bookings" (one row per visit) or "customers" (one row per client); `columns.mode` wins when set. */
export function detectMode(columns) {
  if (columns.mode === "bookings" || columns.mode === "customers") return columns.mode;
  if (columns.date) return "bookings";
  if (columns.lastVisit) return "customers";
  return "";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDay(year, month, day) {
  const fullYear = year < 100 ? 2000 + year : year;
  const key = `${fullYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return dayStart(key) === null ? null : key;
}

const NUMERIC_DATE = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/;

/** Whether slash dates in this column read day-first ("dmy") or month-first ("mdy"). */
export function detectDateOrder(values) {
  for (const value of values) {
    const match = NUMERIC_DATE.exec(String(value || ""));
    if (!match) continue;
    if (Number(match[1]) > 12) return "dmy";
    if (Number(match[2]) > 12) return "mdy";
  }
  return "mdy";
}

/**
 * How the file's numeric dates (03/05/2026) are read. `open` when the visits that
 * count do not settle it, so the owner's choice counts: both orders fit every date
 * and give different days, or neither fits them all. Until there is a choice, a
 * cancelled row's date can still tell. A date that exists in neither order never does.
 */
export function readDateOrder(rows, columns) {
  const bookings = detectMode(columns) !== "customers";
  const read = (bookings ? [columns.date] : [columns.lastVisit, columns.firstVisit]).filter(Boolean);
  const datesIn = (list) => read.flatMap((column) => list.map((row) => row[column]))
    .filter((value) => NUMERIC_DATE.test(value) && (parseDay(value, "mdy") || parseDay(value, "dmy")));
  const values = datesIn(bookings && columns.status ? rows.filter((row) => !isCancelled(columns.status, row[columns.status])) : rows);
  const numeric = values.map((value) => NUMERIC_DATE.exec(value));
  const monthFirst = numeric.every((match) => Number(match[1]) <= 12);
  const dayFirst = numeric.every((match) => Number(match[2]) <= 12);
  const open = monthFirst === dayFirst && numeric.some((match) => Number(match[1]) !== Number(match[2]));
  return { open, order: open ? columns.dateOrder || detectDateOrder(datesIn(rows)) : detectDateOrder(values) };
}

/** A calendar day (YYYY-MM-DD) from the date formats booking tools export, or null. */
export function parseDay(value, order = "mdy") {
  const text = String(value || "").trim();
  if (!text) return null;
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (match) return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(text);
  if (match) {
    const [a, b, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return order === "dmy" ? isoDay(year, b, a) : isoDay(year, a, b);
  }
  const lower = text.toLowerCase();
  // "March 5, 2026", "Thu, Mar 5 2026 10:00 AM"
  match = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/.exec(lower);
  if (match) return isoDay(Number(match[3]), MONTHS.indexOf(match[1]) + 1, Number(match[2]));
  // "5 March 2026", "05-Mar-2026"
  match = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s,-]+(\d{4})/.exec(lower);
  if (match) return isoDay(Number(match[3]), MONTHS.indexOf(match[2]) + 1, Number(match[1]));
  return null;
}

/** A money amount ("$1,234.50", "CA$45", "45,00 €") as a number, or null. */
export function parseAmount(value) {
  let text = String(value || "").replace(/[^\d.,-]/g, "");
  if (!text || !/\d/.test(text)) return null;
  if (/^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(text) || /^-?\d+,\d{1,2}$/.test(text)) text = text.replace(/\./g, "").replace(",", ".");
  else text = text.replace(/,/g, "");
  const amount = Number(text);
  return Number.isFinite(amount) ? amount : null;
}

const CANCELLED = /cancel|no.?show|declin|reject|void|refund|deleted|missed/;

function isCancelled(header, value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return false;
  if (/^cancell?ed$/.test(normalizeHeader(header))) return /^(true|yes|y|1|cancell?ed)$/.test(text);
  return CANCELLED.test(text);
}

// North American numbers match with or without +1; any other country code is kept.
function phoneKey(value) {
  const text = String(value || "").trim();
  const international = text.startsWith("+") || text.startsWith("00");
  const digits = text.replace(/\D/g, "").replace(international && text.startsWith("00") ? /^00/ : /^$/, "");
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return international ? `+${digits}` : digits;
}

function clientIdentity(row, columns) {
  const email = String(row[columns.email] || "").trim().toLowerCase();
  const phoneDigits = phoneKey(row[columns.phone]);
  const joined = [row[columns.firstName], row[columns.lastName]].filter(Boolean).join(" ");
  const name = String(row[columns.client] || "").trim() || joined.trim();
  // Email and phone both identify a client; a name only when neither is present.
  const ids = [email.includes("@") && `e:${email}`, phoneDigits.length >= 7 && `p:${phoneDigits}`].filter(Boolean);
  if (!ids.length && name) ids.push(`n:${name.toLowerCase().replace(/\s+/g, " ")}`);
  return { key: ids[0] || "", ids, name: name || email || String(row[columns.phone] || "").trim(), email, phone: String(row[columns.phone] || "").trim() };
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const clamp = (days) => Math.max(MIN_INTERVAL_DAYS, Math.min(MAX_INTERVAL_DAYS, Math.round(days)));
const round2 = (value) => Math.round(value * 100) / 100;

/**
 * Lapsed: past their usual rhythm by half an interval (at least 14 days), with
 * nothing booked. Value per year assumes they would have kept their rhythm.
 */
function lapseOf({ intervalDays, daysSinceLast, ticket }) {
  const grace = Math.max(14, Math.round(intervalDays / 2));
  const overdueDays = daysSinceLast - intervalDays;
  const visitsPerYear = 365 / intervalDays;
  const missedVisits = Math.min(Math.floor(daysSinceLast / intervalDays), Math.ceil(visitsPerYear));
  return {
    lapsed: overdueDays >= grace,
    overdueDays,
    visitsPerYear: round2(visitsPerYear),
    yearlyValue: round2(visitsPerYear * ticket),
    missedVisits,
    missedValue: round2(missedVisits * ticket),
  };
}

function bookingClients({ rows, columns, today, businessType }) {
  const { order } = readDateOrder(rows, columns);
  const todayMs = dayStart(today);
  const clients = new Map();
  const appointments = [];
  let skipped = 0;
  const visits = [];
  rows.forEach((row) => {
    const identity = clientIdentity(row, columns);
    const date = parseDay(row[columns.date], order);
    if (!identity.key || !date) { skipped += 1; return; }
    if (columns.status && isCancelled(columns.status, row[columns.status])) return;
    visits.push({ row, identity, date });
  });
  // Only visits that count: a cancelled row can hold one client's email and another's phone.
  const resolve = identityResolver(visits.map(({ identity }) => identity));
  visits.forEach(({ row, identity, date }) => {
    const who = { ...identity, key: resolve(identity) };
    const client = clients.get(who.key) || { ...who, amounts: [] };
    if (!client.email && who.email) client.email = who.email;
    if (!client.name && who.name) client.name = who.name;
    if (!client.phone && who.phone) client.phone = who.phone;
    const future = dayStart(date) > todayMs;
    const amount = columns.amount ? parseAmount(row[columns.amount]) : null;
    if (!future && amount !== null && amount >= 0) client.amounts.push(amount);
    clients.set(who.key, client);
    appointments.push({ lead: { id: who.key }, date, status: future ? "scheduled" : "completed", _backend: {} });
  });
  const leads = [...clients.keys()].map((id) => ({ id }));
  const suggestions = rebookingSuggestions({ leads, appointments, user: { businessType }, today });
  const fileAmounts = [...clients.values()].flatMap((client) => client.amounts);
  // A $0 visit counts as $0, but a file whose prices are all $0 has no prices.
  const priced = fileAmounts.some((amount) => amount > 0);
  const fileTicket = priced ? mean(fileAmounts) : null;
  const out = suggestions.map((item) => {
    const client = clients.get(item.lead.id);
    return {
      name: client.name, email: client.email, phone: client.phone,
      visits: item.completedVisits,
      lastVisit: item.lastVisit,
      visitDates: item.visitDates,
      intervalDays: item.intervalDays,
      rhythmFromOwnVisits: item.basis === "personal" || item.basis === "personal_single",
      booked: Boolean(item.bookedFor),
      // Appointments the rebooking logic merges into one visit (same day, or
      // within a few days) are one visit's revenue, so divide by visits.
      ticket: priced && client.amounts.length
        ? client.amounts.reduce((total, amount) => total + amount, 0) / Math.min(item.completedVisits, client.amounts.length)
        : null,
    };
  });
  return { clients: out, fileTicket, skipped, dateOrder: order };
}

function customerVisitCount(value) {
  const text = String(value ?? "").trim();
  // A missing count would turn lifetime spend into the price of a single visit.
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.0+)?$/.test(text)) return null;
  const count = Number(text.replace(/[,\s]/g, ""));
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

function customerClients({ rows, columns, today, businessType }) {
  if (!columns.visits) {
    throw new ScanError("Choose the Visit count column so the scan can identify repeat clients. If your customer list has no visit counts, use a bookings export with one row per visit.");
  }
  const { order } = readDateOrder(rows, columns);
  const kind = /barber/i.test(businessType) ? "barber" : /salon|hair|beauty|nail|lash|brow|spa|esthet/i.test(businessType) ? "salon" : "general";
  const todayMs = dayStart(today);
  let skipped = 0;
  let missingVisitCounts = 0;
  const parsed = [];
  rows.forEach((row) => {
    const who = clientIdentity(row, columns);
    const lastVisit = parseDay(row[columns.lastVisit], order);
    if (!who.key || !lastVisit || dayStart(lastVisit) > todayMs) { skipped += 1; return; }
    const visits = customerVisitCount(row[columns.visits]);
    if (visits === null) { missingVisitCounts += 1; return; }
    const firstVisit = columns.firstVisit ? parseDay(row[columns.firstVisit], order) : null;
    const spend = columns.spend ? parseAmount(row[columns.spend]) : null;
    const span = firstVisit ? (dayStart(lastVisit) - dayStart(firstVisit)) / DAY : 0;
    parsed.push({ ...who, visits, lastVisit, ownInterval: visits >= 2 && span > 0 ? span / (visits - 1) : null,
      ticket: spend !== null && spend >= 0 ? spend / visits : null });
  });
  if (!parsed.length && missingVisitCounts) {
    throw new ScanError("No clients had a usable visit count. Choose a column with whole numbers of 1 or more, or use a bookings export with one row per visit.");
  }
  const own = parsed.filter((client) => client.ownInterval && client.visits >= 3).map((client) => client.ownInterval).sort((a, b) => a - b);
  const typical = own.length >= 3 ? clamp(own[Math.floor(own.length / 2)]) : DEFAULT_INTERVALS[kind].days;
  const tickets = parsed.map((client) => client.ticket).filter((ticket) => ticket !== null);
  const priced = tickets.some((ticket) => ticket > 0);
  if (!priced) parsed.forEach((client) => { client.ticket = null; });
  const clients = parsed.map((client) => ({
    name: client.name, email: client.email, phone: client.phone, visits: client.visits, lastVisit: client.lastVisit,
    // A customer list only names its last visit, so that is the only one drawn.
    visitDates: [client.lastVisit],
    intervalDays: client.ownInterval ? clamp(client.ownInterval) : typical,
    rhythmFromOwnVisits: Boolean(client.ownInterval), booked: false, ticket: client.ticket,
  }));
  return { clients, fileTicket: priced ? mean(tickets) : null, skipped, missingVisitCounts, dateOrder: order };
}

/**
 * Scan rows with the given columns. `today` is YYYY-MM-DD in the owner's zone.
 * `averageTicket` prices visits when the file has no prices.
 */
export function runScan({ rows, columns, today, businessType = "", averageTicket = DEFAULT_TICKET }) {
  const mode = detectMode(columns);
  if (!mode || (mode === "bookings" && !columns.date) || (mode === "customers" && !columns.lastVisit)) {
    throw new ScanError(mode === "customers"
      ? "We couldn't find a last visit column. Pick it below."
      : "We couldn't find a visit date or last visit column. Pick the file type and the date column below.");
  }
  if (!(columns.client || columns.email || columns.phone || columns.firstName)) {
    throw new ScanError("We couldn't find a client name, email or phone column. Pick one below.");
  }
  const todayMs = dayStart(today);
  const base = mode === "bookings" ? bookingClients({ rows, columns, today, businessType }) : customerClients({ rows, columns, today, businessType });
  const fallbackTicket = Number(averageTicket) > 0 ? Number(averageTicket) : DEFAULT_TICKET;
  const ticketSource = base.fileTicket !== null ? "file" : "input";
  const typicalTicket = base.fileTicket !== null ? base.fileTicket : fallbackTicket;

  const regulars = [];
  const oneTimers = [];
  let active = 0;
  let booked = 0;
  let longGone = 0;
  base.clients.forEach((client) => {
    const daysSinceLast = Math.round((todayMs - dayStart(client.lastVisit)) / DAY);
    const ticket = round2(client.ticket !== null && client.ticket !== undefined ? client.ticket : typicalTicket);
    if (client.booked) { booked += 1; return; }
    if (daysSinceLast > LONG_GONE_DAYS) { longGone += 1; return; }
    const lapse = lapseOf({ intervalDays: client.intervalDays, daysSinceLast, ticket });
    if (!lapse.lapsed) { active += 1; return; }
    const entry = { ...client, ...lapse, daysSinceLast, ticket };
    if (client.visits >= 2) regulars.push(entry);
    else oneTimers.push(entry);
  });
  regulars.sort((a, b) => b.yearlyValue - a.yearlyValue || b.overdueDays - a.overdueDays);
  const sum = (list, field) => round2(list.reduce((total, item) => total + item[field], 0));
  if (!base.clients.length) {
    throw new ScanError("No visits could be read. Check that the date column is right, then scan again.");
  }
  return {
    mode,
    dateOrder: base.dateOrder,
    totalClients: base.clients.length,
    missingVisitCounts: base.missingVisitCounts ?? 0,
    skippedRows: base.skipped,
    active,
    booked,
    longGone,
    lapsedRegulars: regulars,
    oneTimers: oneTimers.length,
    yearlyAtRisk: sum(regulars, "yearlyValue"),
    missedSoFar: sum(regulars, "missedValue"),
    ticketSource,
    typicalTicket: round2(typicalTicket),
  };
}

export function scanCount(n, singular) {
  return `${n.toLocaleString("en-CA")} ${n === 1 ? singular : singular + "s"}`;
}

const verb = (n, one, many) => (n === 1 ? one : many);

/** The plain-language facts under the scan totals, with singular and plural wording. */
export function scanFacts(result) {
  const onRhythm = `${scanCount(result.active, "client")} ${verb(result.active, "is", "are")} on rhythm`;
  const booked = result.booked > 0 ? ` and ${result.booked.toLocaleString("en-CA")} already ${verb(result.booked, "has", "have")} a visit booked` : "";
  const facts = [result.mode === "customers"
    ? `${onRhythm}.${result.lapsedRegulars?.length === 0 ? "" : " Check upcoming bookings before following up with anyone on this list."}`
    : `${onRhythm}${booked}.`];
  if (result.oneTimers > 0) facts.push(result.mode === "customers"
    ? `${scanCount(result.oneTimers, "client")} past due ${verb(result.oneTimers, "has", "have")} only one recorded visit (excluded from the totals).`
    : `${scanCount(result.oneTimers, "first-time client")} never booked a second visit (not counted above).`);
  if (result.longGone > 0) facts.push(`${scanCount(result.longGone, "client")} ${verb(result.longGone, "hasn’t", "haven’t")} visited in over 2 years (not counted above).`);
  return facts;
}

/** "of 1 client" / "of 12 clients" under the lapsed count. */
export function clientTotal(n) { return scanCount(n, "client"); }

/** The skipped-rows note, or "" when nothing was skipped. */
export function skippedRowsFact(n) {
  return n > 0 ? `${scanCount(n, "row")} had no readable client or date and ${verb(n, "was", "were")} skipped.` : "";
}

/** A lapsed client in the shape the visit line draws, from the dates the scan already worked out. */
export function visitLineItem(client) {
  return {
    visitDates: client.visitDates,
    completedVisits: client.visits,
    intervalDays: client.intervalDays,
    dueDate: new Date(dayStart(client.lastVisit) + client.intervalDays * DAY).toISOString().slice(0, 10),
    daysUntilDue: -client.overdueDays,
    bookedFor: "",
  };
}

/** Today's calendar day in the browser's zone, as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// Spreadsheet apps run cells that start with these characters as formulas.
// A plain international phone number ("+45 1234 5678") is left as is, so the
// contact import keeps its country code; it cannot run as a formula.
function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text) && !/^\+[\d\s().-]+$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The lapsed regulars as a CSV RetainAI's contact import reads (name, email, phone, notes). */
export function winBackCsv(result) {
  const header = ["Name", "Email", "Phone", "Last visit", "Usual rhythm (days)", "Days overdue", "Visits", "Estimated value per year", "Notes"];
  const lines = result.lapsedRegulars.map((client) => [
    client.name, client.email, client.phone, client.lastVisit, client.intervalDays, client.overdueDays, client.visits,
    client.yearlyValue.toFixed(2),
    `Win-back: last visit ${client.lastVisit}, usually every ${client.intervalDays} days.`,
  ].map(csvCell).join(","));
  return [header.join(","), ...lines].join("\r\n");
}

/** A realistic salon bookings export, relative to `today`, for trying the scan without a file. */
export function sampleBookingsCsv(today) {
  const todayMs = dayStart(today);
  const names = ["Ava Martin", "Liam Tremblay", "Olivia Roy", "Noah Gagnon", "Emma Côté", "Lucas Bouchard", "Mia Gauthier",
    "Leo Morin", "Chloe Lavoie", "Ethan Fortin", "Zoe Gagné", "Jack Ouellet", "Lily Pelletier", "Owen Bélanger",
    "Grace Lévesque", "Ben Bergeron", "Ella Leblanc", "Sam Girard", "Nora Simard", "Max Boucher", "Ruby Caron",
    "Theo Beaulieu", "Ivy Cloutier", "Finn Dubé", "Jade Poirier", "Eli Fournier", "Rose Lapointe", "Adam Leclerc"];
  const services = [["Cut & style", 65], ["Colour", 140], ["Balayage", 210], ["Men's cut", 40], ["Blowout", 50]];
  const lines = ["Client Name,Email,Service,Start Date,Status,Price"];
  names.forEach((name, index) => {
    const rhythm = [28, 35, 42, 49, 56, 70][index % 6];
    const [service, price] = services[index % services.length];
    // Most clients are on rhythm; every third has gone quiet for a while.
    const quietFor = index % 3 === 0 ? rhythm * (1.8 + (index % 4) * 0.6) : rhythm * (0.2 + (index % 5) * 0.15);
    const visits = 2 + (index % 5);
    const email = `${name.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, "").replace(" ", ".")}@example.com`;
    for (let visit = 0; visit < visits; visit += 1) {
      const day = new Date(todayMs - (quietFor + visit * rhythm) * DAY).toISOString().slice(0, 10);
      lines.push([name, email, service, day, visit === 0 && index % 7 === 3 ? "Cancelled" : "Completed", price.toFixed(2)].join(","));
    }
    if (index % 9 === 1) lines.push([name, email, service, new Date(todayMs + 6 * DAY).toISOString().slice(0, 10), "Accepted", price.toFixed(2)].join(","));
  });
  ["Kai Wong", "Maya Singh", "Aria Chen"].forEach((name, index) => {
    const day = new Date(todayMs - (90 + index * 40) * DAY).toISOString().slice(0, 10);
    lines.push([name, `${name.toLowerCase().replace(" ", ".")}@example.com`, "Cut & style", day, "Completed", "65.00"].join(","));
  });
  return lines.join("\n");
}

/** The sample export, scanned: the example the public pages show. */
export function sampleScan(today) {
  const { headers, rows } = parseCsv(sampleBookingsCsv(today));
  return runScan({ rows, columns: detectColumns(headers), today, businessType: "Hair salon" });
}

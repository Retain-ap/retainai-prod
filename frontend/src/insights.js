// The three questions Insights answers, worked out from what is recorded:
// are more regulars coming back, who is drifting, and what brought new clients.
// Everything about visits comes from rebookingSuggestions(), so a client counted
// here is in the same state on Today and in Clients.

import { appointmentStatus } from "./components/appointmentStatus";
import { longGone, visitState } from "./visitState";

const DAY = 24 * 60 * 60 * 1000;
// Most clients need this long before anyone can say they did or didn't return,
// so months closer than this to the first recorded visit are left out.
export const SETTLE_DAYS = 56;
const MONTHS_SHOWN = 9;
// Before the 8th there is too little of a month to compare.
const FIRST_FAIR_DAY = 8;
// One client more or less, or under a tenth, is not a difference worth a headline.
const slack = (most) => Math.max(1, most * 0.1);

const pad = (value) => String(value).padStart(2, "0");
const utc = (dateKey) => Date.parse(`${String(dateKey).slice(0, 10)}T00:00:00Z`);
const monthOf = (dateKey) => String(dateKey).slice(0, 7);
const dayOf = (dateKey) => Number(String(dateKey).slice(8, 10));
const daysIn = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

export function addMonths(month, count) {
  const at = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + count, 1));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
}

/** "December", or "December 2025" when it isn't this year. */
export function monthName(month, today = "", style = "long") {
  const at = new Date(utc(`${month}-01`));
  const otherYear = today && month.slice(0, 4) !== today.slice(0, 4);
  return at.toLocaleDateString(undefined, { month: style, ...(otherYear && style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).replace(".", "");
}

/** "October 23", with the year when it isn't this one. */
export function longDay(dateKey, today = "") {
  const otherYear = today && String(dateKey).slice(0, 4) !== today.slice(0, 4);
  return new Date(utc(dateKey)).toLocaleDateString(undefined, { month: "long", day: "numeric", ...(otherYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

export const clientName = (lead) =>
  String(lead?.name || [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || lead?.email || lead?.phone || "Unnamed client");

/**
 * Clients who came back, by calendar month. Someone comes back in a month when
 * they have a completed visit in it and an earlier one on record; each client
 * counts once a month. This month is only ever compared with the same days of
 * the last one. Bookings that have passed without an outcome are counted too:
 * enough of them can explain a quiet month on their own.
 */
export function comingBack(rhythm, today, appointments = []) {
  const thisMonth = monthOf(today);
  const returns = new Map();
  const firsts = new Map();
  let since = "";
  let visits = 0;
  rhythm.forEach(({ lead, visitDates }) => {
    visits += visitDates.length;
    if (visitDates.length && (!since || visitDates[0] < since)) since = visitDates[0];
    visitDates.forEach((date, index) => {
      const month = monthOf(date);
      if (index === 0) firsts.set(month, (firsts.get(month) || 0) + 1);
      else {
        const seen = returns.get(month) || new Map();
        if (!seen.has(lead)) seen.set(lead, date);
        returns.set(month, seen);
      }
    });
  });
  if (!since) return { visits: 0, since: "", ready: false, months: [], unmarked: 0, returnedThisMonth: [] };

  const settled = new Date(utc(since) + SETTLE_DAYS * DAY).toISOString().slice(0, 10);
  const firstMonth = dayOf(settled) === 1 ? monthOf(settled) : addMonths(monthOf(settled), 1);
  const upTo = dayOf(today);
  const soFar = upTo >= FIRST_FAIR_DAY;
  const row = (month) => {
    const people = [...(returns.get(month) || new Map())].map(([lead, date]) => ({ lead, date }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const cut = month === thisMonth ? upTo : Math.min(upTo, daysIn(month));
    return {
      month,
      people,
      total: people.length,
      // Everything counts as early when whole months are compared.
      early: soFar ? people.filter((item) => dayOf(item.date) <= cut).length : people.length,
      cut,
      whole: cut === daysIn(month),
      firstVisits: firsts.get(month) || 0,
      current: month === thisMonth,
    };
  };
  const last = soFar ? thisMonth : addMonths(thisMonth, -1);
  const months = [];
  for (let month = firstMonth; month <= last; month = addMonths(month, 1)) months.push(row(month));
  const shown = months.slice(-MONTHS_SHOWN);
  const ready = shown.length >= 2;
  const now = shown[shown.length - 1];
  const before = shown[shown.length - 2];
  const change = ready ? now.early - before.early : 0;
  const steady = ready && Math.abs(change) <= slack(Math.max(now.early, before.early));
  const unmarked = ready ? appointments.filter((visit) => {
    const day = String(visit?.date || visit?.appointment_time || "").slice(0, 10);
    return monthOf(day) === now.month && day < today && appointmentStatus(visit) === "scheduled";
  }).length : 0;
  return {
    visits,
    since,
    ready,
    soFar,
    months: ready ? shown : [],
    now,
    before,
    unmarked,
    direction: !ready ? "" : steady ? (now.early ? "same" : unmarked ? "unmarked" : "none") : change > 0 ? "more" : unmarked >= -change ? "unmarked" : "fewer",
    // The day this page can first compare two months.
    readyOn: `${addMonths(firstMonth, 1)}-${pad(FIRST_FAIR_DAY)}`,
    returnedThisMonth: row(thisMonth).people,
  };
}

/**
 * Regulars past their own usual gap, furthest first for that gap: 20 days late
 * means more for someone who comes every 3 weeks than every 10. A regular's gap
 * was measured between their own visits, or set by the owner, never assumed.
 */
export function drifting(rhythm) {
  const stretch = (item) => -item.daysUntilDue / item.intervalDays;
  const late = rhythm.filter((item) => visitState(item) === "late");
  const regular = (item) => ["personal", "personal_single", "override"].includes(item.basis);
  return {
    regulars: rhythm.filter(regular).length,
    once: rhythm.filter((item) => !regular(item) && item.completedVisits === 1).length,
    // They came again, but too soon or too long after for that gap to say anything.
    uneven: rhythm.filter((item) => !regular(item) && item.completedVisits > 1).length,
    drifting: late.filter((item) => regular(item) && !longGone(item))
      .sort((a, b) => stretch(b) - stretch(a)),
    // The same two lists as in Clients, so the counts match what opens.
    pastDue: late.filter((item) => !longGone(item)).length,
    quiet: late.filter(longGone).length,
    quietRegulars: late.filter((item) => regular(item) && longGone(item)),
  };
}

const CHANNELS = [
  [/^referr(al|ed)s?\b/, "Referrals"],
  [/^walk[\s-]?ins?$/, "Walk-ins"],
  [/^(instagram|insta|ig)$/, "Instagram"],
  [/^(facebook|fb)$/, "Facebook"],
  [/^tik\s?tok$/, "TikTok"],
  [/^google(\s(search|maps|business))?$/, "Google"],
  [/^yelp$/, "Yelp"],
  [/^website$/, "Your website"],
];
const TOOLS = { website: "Your website form", square: "Square bookings", calendly: "Calendly bookings", whatsapp: "WhatsApp" };
const NOT_A_CHANNEL = new Set(["", "csv", "vcard", "import", "imported", "manual", "direct", "other", "unknown"]);

const channelNamed = (text) => {
  const key = String(text || "").trim().toLowerCase();
  return CHANNELS.find(([pattern]) => pattern.test(key))?.[1] || "";
};

/** Came in on a list, so neither when nor how they found the business is known. */
export function fromList(lead) {
  return Boolean(lead?.imported_at) || ["csv", "vcard", "import", "imported"].includes(String(lead?.source || "").trim().toLowerCase());
}

/** What brought a client: a tag the owner added, else the recorded source. "" when it isn't known. */
export function channelOf(lead) {
  const tagged = (Array.isArray(lead?.tags) ? lead.tags : []).map(channelNamed).find(Boolean);
  if (tagged) return tagged;
  const source = String(lead?.source || "").trim();
  const key = source.toLowerCase();
  if (NOT_A_CHANNEL.has(key)) return "";
  return TOOLS[key] || channelNamed(source) || source.charAt(0).toUpperCase() + source.slice(1);
}

/** Clients added in the last 12 months by what brought them, and how many came back. `top` holds every source about level with the best one. */
export function newClients(leads, rhythm, today, dayKeyOf) {
  const from = `${addMonths(monthOf(today), -12)}-${pad(Math.min(dayOf(today), daysIn(addMonths(monthOf(today), -12))))}`;
  const visits = new Map(rhythm.map((item) => [item.lead, item]));
  const groups = new Map();
  const unknown = [];
  let listed = 0;
  let total = 0;
  leads.forEach((lead) => {
    if (fromList(lead)) {
      listed += 1;
      return;
    }
    const added = dayKeyOf(lead?.createdAt || lead?.created_at || lead?.created || "") || visits.get(lead)?.visitDates[0] || "";
    if (!added || added < from || added > today) return;
    total += 1;
    const person = { lead, returned: (visits.get(lead)?.completedVisits || 0) >= 2 };
    const channel = channelOf(lead);
    if (!channel) unknown.push(person);
    else groups.set(channel, [...(groups.get(channel) || []), person]);
  });
  const rows = [...groups].map(([name, people]) => ({
    name,
    people: people.sort((a, b) => b.returned - a.returned || clientName(a.lead).localeCompare(clientName(b.lead))),
    total: people.length,
    returned: people.filter((item) => item.returned).length,
  })).sort((a, b) => b.total - a.total || b.returned - a.returned || a.name.localeCompare(b.name));
  return {
    rows,
    unknown,
    listed,
    total,
    top: rows.filter((item) => rows[0].total - item.total <= slack(rows[0].total)).map((item) => item.name),
  };
}

// Words that are only capitals at the start of a sentence, unlike "Instagram".
const PLAIN = /^(Referrals|Walk-ins|Your website|Your website form)$/;
export const midSentence = (name) => (PLAIN.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);

/** "Ana", "Ana and Bo", "Ana, Bo and Cy". */
export function inWords(names) {
  if (names.length < 2) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

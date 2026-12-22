// src/components/Appointments.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { LuPlus, LuSearch } from "react-icons/lu";
import { API_BASE } from "../apiBase";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { plural } from "../visitState";
import { conflictMessage, createLeadsApi, diffLeads, hasChanges, sameValue, saveFreshLeadChanges } from "../leadSync";
import { clientsByEmail } from "../rebooking";
import FlipScope from "./FlipScope";
import useNow from "./useNow";
import usePressOnce from "./usePressOnce";
import { fold } from "./clientText";
import { useNotify } from "./Notices";
import { BookingRow, BookingState, DEFAULT_LENGTH, NO_ADDRESS, NowRule, clockTime, isAhead, lengthWords, noAddressWords, noEmailTo, savedBookingWords, sentence } from "./BookingParts";
import { BookingDialog, ConfirmDialog, VisitNoteDialog } from "./BookingDialogs";
import { appointmentStatus, appointmentStatusLabel, appointmentTimezoneLabel, bookingConfirmationWarning, clashes } from "./appointmentStatus";
import {
  addDaysToDateKey,
  appointmentDateTimeParts,
  buildAppointmentTimestamp,
  calendarDayDistance,
  compareAppointmentToNow,
  dateKeyFromParts,
  dayKeyNow,
  formatDateKey,
  parseAppointmentDateTime,
  timeKeyFromParts,
  timeKeyNow,
} from "./appointmentDateTime";
import "./product-system.css";
import "./Appointments.css";

const ROWS_SHOWN = 60;
// Visits without an outcome come first, but never push today off the screen.
const PAST_SHOWN = 3;
// These calendars own their bookings: a cancellation has to be made there.
const KEPT_ELSEWHERE = ["square", "calendly"];
const OPEN = "scheduled";

/* ---------- this browser's memory ---------- */
const slotsKey = (email) => `appt_slots_${email || "anon"}`;
// Changes that were still on their way used to be kept here, and could outlive
// the change itself. They are only held while the page is open now. So were
// counts of each client's bookings, which nothing reads any more.
const leftoverKeys = (email) => [
  ...["hidden", "done", "time"].map((name) => `appt_${name}_${email || "anon"}`),
  `retainai_backend_appt_counts_${email || "anon"}`,
];

const loadJSON = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
};
const saveJSON = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value || {}));
  } catch {}
};

const uuid = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/* ---------- telling bookings apart ---------- */
const safe = (value) => (value == null ? "" : String(value));
const serverId = (row) =>
  row?.id ?? row?._id ?? row?.appointment_id ?? row?.appointmentId ?? row?.appointmentID
  ?? row?.record_id ?? row?.recordId ?? row?.aid ?? row?.uuid ?? null;

const contentOf = (row) => [
  safe(row.lead_id ?? row.lead_email ?? row.lead_first_name),
  safe(row.appointment_time),
  safe(row.title),
  safe(row.notes),
].join("|");
const stableKey = (row) => [contentOf(row), safe(row.created_at || row.updated_at || row.appointment_time), safe(row.title)].join("~");

/** Older rows may have no id: give identical ones a remembered id each. */
function assignRowIds(rows, slots) {
  const sorted = rows.map((row) => ({ ...row })).sort((a, b) => {
    const [first, second] = [stableKey(a), stableKey(b)];
    return first < second ? -1 : first > second ? 1 : 0;
  });
  const nextSlots = { ...slots };
  const seen = new Map();
  sorted.forEach((row) => {
    const id = serverId(row);
    if (id) {
      row._rid = String(id);
      return;
    }
    const content = contentOf(row);
    const place = seen.get(content) || 0;
    seen.set(content, place + 1);
    const known = Array.isArray(nextSlots[content]) ? [...nextSlots[content]] : [];
    if (!known[place]) known[place] = uuid();
    nextSlots[content] = known;
    row._rid = known[place];
  });
  return { rows: sorted, slots: nextSlots };
}

/**
 * The key that identifies one appointment stored on a contact. Appointments
 * saved before keys were stored get one from their contact, fields and
 * position, so two appointments with the same title and time stay distinct.
 */
export function localAppointmentKey(leadId, appointment, index) {
  if (appointment?._localKey) return String(appointment._localKey);
  return `${String(leadId)}|${String(appointment?.title)}|${String(appointment?.date)}|${String(appointment?.time || "")}|${index}`;
}

const newLocalAppointmentKey = (leadId) => `${String(leadId)}|local|${uuid()}`;

/* ---------- one shape for both kinds of booking ---------- */
function fromServer(row, fallbackZone, leadsById, byEmail) {
  const at = parseAppointmentDateTime(row?.appointment_time);
  const timeZone = row?.timezone || fallbackZone;
  const parts = appointmentDateTimeParts(row?.appointment_time, timeZone);
  if (!at || !parts) return null;
  // Older and imported bookings can carry only an address.
  const lead = (row.lead_id ? leadsById.get(String(row.lead_id)) : byEmail.get(safe(row.lead_email).trim().toLowerCase())) || null;
  return {
    id: row._rid,
    server: row,
    leadId: String(row.lead_id || lead?.id || ""),
    clientName: lead?.name
      || row.lead_full_name
      || [row.lead_first_name, row.lead_last_name].filter(Boolean).join(" ")
      || row.lead_name
      || row.lead_email
      || "Client",
    email: row.lead_email || lead?.email || "",
    title: row.title || "Appointment",
    date: dateKeyFromParts(parts),
    time: timeKeyFromParts(parts),
    timeZone,
    at: at.getTime(),
    duration: Number(row.duration) || 0,
    notes: row.notes || "",
    status: appointmentStatus(row),
    source: row.source || "",
  };
}

function fromClient(lead, visit, index, timeZone) {
  const at = parseAppointmentDateTime(`${visit.date}T${visit.time || "00:00"}`);
  if (!at) return null;
  return {
    id: localAppointmentKey(lead.id, visit, index),
    kept: visit,
    leadId: String(lead.id || ""),
    clientName: lead.name || lead.email || "Client",
    email: lead.email || "",
    title: visit.title || "Appointment",
    date: visit.date,
    time: visit.time || "",
    timeZone,
    at: at.getTime(),
    duration: Number(visit.duration) || 0,
    notes: visit.notes || "",
    status: appointmentStatus(visit),
    source: visit.source || "",
  };
}

const sameVisit = (booking) => [booking.leadId || booking.email, `${booking.date}T${booking.time || "00:00"}`, booking.title]
  .map((part) => safe(part).trim().toLowerCase()).join("|");

/** A problem that is said in its own words. With `reread`, what was pressed stays on screen until the list is there. */
const problemOf = (words, reread = null) => Object.assign(new Error(words), { ownWords: true, reread });
const lostOn = (booking, reread) => problemOf(`RetainAI could not be reached. Check ${booking.clientName}'s booking before trying again.`, reread);
const newerThan = (booking, reread = null) => Object.assign(
  problemOf(`Something newer is recorded for ${booking.clientName}'s booking, so it was left as it is.`, reread),
  { newer: true }
);

const withNote = (notes, note) => (safe(notes).includes(note) ? notes : [safe(notes).trim(), note].filter(Boolean).join("\n\n"));

const dayAndMonth = (dateKey, today) => formatDateKey(dateKey, {
  month: "long", day: "numeric",
  ...(Math.abs(calendarDayDistance(today, dateKey)) > 180 ? { year: "numeric" } : {}),
});
const longDay = (dateKey, today) => `${formatDateKey(dateKey, { weekday: "long" })}, ${dayAndMonth(dateKey, today)}`;
const shortDay = (dateKey) => formatDateKey(dateKey, { weekday: "short", month: "short", day: "numeric" });

/** Half an hour from now, on the quarter, in the workspace's time zone. */
function soonest(timeZone) {
  const next = new Date(Date.now() + 30 * 60 * 1000);
  next.setMinutes(Math.ceil(next.getMinutes() / 15) * 15, 0, 0);
  const parts = appointmentDateTimeParts(next, timeZone);
  return { date: dateKeyFromParts(parts), time: timeKeyFromParts(parts) };
}

/** How many weeks out this kind of business usually suggests. */
function usualWeeks(user) {
  const business = String(user?.businessType || user?.lineOfBusiness || user?.business || "").toLowerCase();
  if (/barber|hair|nail|salon|beauty|spa/.test(business)) return 4;
  if (/dental|chiro|physio|therapy|wellness/.test(business)) return 6;
  if (/clean|hvac|maintenance|home service/.test(business)) return 12;
  return 4;
}

/** "4 complete, 1 no-show" */
function tally(bookings) {
  return ["completed", "no_show", "cancelled"].map((status) => {
    const count = bookings.filter((booking) => booking.status === status).length;
    return count ? `${count} ${appointmentStatusLabel(status).toLowerCase()}` : "";
  }).filter(Boolean).join(", ");
}

const NO_LEADS = [];
const CLOSED = { kind: "", booking: null };
const CLIENT_GONE = "That client is no longer in your list. Choose another one.";

/**
 * The bookings list. It starts with what the page's `appointmentFeed` already
 * holds. With `opened`, a new { id } for each booking pressed on the calendar,
 * it is only the dialogs of that booking, over the page it is on, and reads
 * from that feed alone.
 */
export default function Appointments({ user, leads = NO_LEADS, clientFeed = null, setLeads, saveLeads, opened = null, appointmentFeed = null, onGone, onOpenBusinessSettings }) {
  const notify = useNotify();
  const onlyDialogs = Boolean(opened);
  const now = useNow();
  const workspace = getWorkspaceEmail(user);
  const activeWorkspace = useRef(workspace);
  activeWorkspace.current = workspace;
  const latestLeads = useRef(leads);
  latestLeads.current = leads;

  /* ---------- the list from the server ---------- */
  const pageRows = appointmentFeed?.appointments;
  const pageZone = appointmentFeed?.timezone;
  const [ownFeed, setFeed] = useState(() => (pageRows?.length
    ? { workspace, rows: pageRows, timezone: pageZone || "" }
    : { workspace: "", rows: [], timezone: "" }));
  const feed = useMemo(
    () => (onlyDialogs ? { workspace, rows: pageRows || [], timezone: pageZone || "" } : ownFeed),
    [onlyDialogs, ownFeed, pageRows, pageZone, workspace]
  );
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const newestRead = useRef({ turn: 0, done: null });

  // An answer that was overtaken by a later question is dropped, and whoever
  // waited for it waits for the later one: an old list never comes back.
  const fetchBackend = () => {
    if (!workspace) return Promise.resolve(null);
    if (onlyDialogs) return Promise.resolve(appointmentFeed?.reload());
    const turn = newestRead.current.turn + 1;
    newestRead.current.turn = turn;
    const superseded = () => newestRead.current.turn !== turn;
    const elsewhere = () => activeWorkspace.current !== workspace;
    newestRead.current.done = (async () => {
      setLoading(true);
      try {
        const response = await fetch(`${API_BASE}/api/appointments/${encodeURIComponent(workspace)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || `Appointments request failed (${response.status})`);
        if (!Array.isArray(data?.appointments)) throw new Error("Appointments response was incomplete");
        if (elsewhere()) return null;
        if (superseded()) return newestRead.current.done;
        setFeed({ workspace, rows: data.appointments, timezone: data.timezone || "" });
        setLoadError("");
        return data.appointments;
      } catch (error) {
        if (elsewhere()) return null;
        if (superseded()) return newestRead.current.done;
        setLoadError(error?.message || "Bookings could not be loaded");
        return null;
      } finally {
        if (!elsewhere() && !superseded()) setLoading(false);
      }
    })();
    return newestRead.current.done;
  };

  // Not read again here for its own changes. A list that has been left can still
  // take one back, and the one that is open now has to hear of it.
  const self = useRef({});
  const announce = () => window.dispatchEvent(new CustomEvent("appointments:changed", { detail: { from: self.current } }));

  const slots = useRef({});
  useEffect(() => {
    slots.current = loadJSON(slotsKey(workspace), {});
    try {
      leftoverKeys(workspace).forEach((key) => localStorage.removeItem(key));
    } catch {}
    setLoadError("");
    setMessage("");
    setOutcomes({});
    setRemoved({});
    setProblems({});
    if (onlyDialogs) return undefined;
    fetchBackend();
    const onChanged = (event) => {
      if (event.detail?.from !== self.current) fetchBackend();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") fetchBackend();
    };
    window.addEventListener("appointments:changed", onChanged);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("appointments:changed", onChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace]);

  /* ---------- the list on the page ---------- */
  // What was just pressed, shown at once and kept until the server's own list
  // says the same: { [booking id]: { status } }.
  const [outcomes, setOutcomes] = useState({});
  const [removed, setRemoved] = useState({});
  const [problems, setProblems] = useState({});
  const [message, setMessage] = useState("");
  const [fresh, setFresh] = useState("");

  // Empty until it is known: this browser's own zone is never given out as the workspace's.
  const zone = (feed.workspace === workspace && feed.timezone) || pageZone || user?.timezone || "";
  const assigned = useMemo(
    () => assignRowIds(feed.workspace === workspace ? feed.rows : [], slots.current),
    [feed, workspace]
  );
  useEffect(() => {
    if (JSON.stringify(slots.current) === JSON.stringify(assigned.slots)) return;
    slots.current = assigned.slots;
    saveJSON(slotsKey(workspace), assigned.slots);
  }, [assigned.slots, workspace]);

  const bookings = useMemo(() => {
    const leadsById = new Map(leads.map((lead) => [String(lead.id), lead]));
    const byEmail = clientsByEmail(leads);
    const shared = assigned.rows.map((row) => fromServer(row, zone, leadsById, byEmail)).filter(Boolean);
    const known = new Set(shared.map(sameVisit));
    const local = leads.flatMap((lead) => (lead.appointments || []).map((visit, index) => fromClient(lead, visit, index, zone)))
      .filter((booking) => booking && !known.has(sameVisit(booking)));
    return [...shared, ...local]
      .filter((booking) => !removed[booking.id])
      .map((booking) => (outcomes[booking.id] ? { ...booking, status: outcomes[booking.id].status } : booking))
      .sort((a, b) => a.at - b.at);
  }, [assigned.rows, leads, outcomes, removed, zone]);

  const [view, setView] = useState("upcoming");
  const [search, setSearch] = useState("");
  const [rowsShown, setRowsShown] = useState(ROWS_SHOWN);
  const [allPast, setAllPast] = useState(false);
  const changeView = (next) => {
    setView(next);
    setRowsShown(ROWS_SHOWN);
    setAllPast(false);
  };

  const today = dayKeyNow(zone, now);
  const started = (booking) => compareAppointmentToNow(booking.date, booking.time || "00:00", booking.timeZone, now, booking.server?.appointment_time) <= 0;
  const isUpcoming = (booking) => {
    const day = dayKeyNow(booking.timeZone, now);
    return booking.status === OPEN || (booking.date === day && booking.status !== "cancelled");
  };
  const upcoming = bookings.filter(isUpcoming);
  const history = bookings.filter((booking) => booking.status !== OPEN).reverse();
  const query = fold(search.trim());
  const matches = (booking) => !query || fold([
    booking.clientName, booking.email, booking.title, booking.notes, booking.date, appointmentStatusLabel(booking.status),
    formatDateKey(booking.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
  ].join(" ")).includes(query);
  const inView = (view === "upcoming" ? upcoming : history).filter(matches);
  const inOther = query ? (view === "upcoming" ? history : upcoming).filter(matches).length : 0;

  const groups = [];
  const intoGroup = (key, title, booking, more = {}) => {
    let group = groups.find((item) => item.key === key);
    if (!group) {
      group = { key, title, bookings: [], ...more };
      groups.push(group);
    }
    group.bookings.push(booking);
  };
  // Newest first: the visits that are easiest to remember.
  const isPast = (booking) => view === "upcoming" && booking.date < dayKeyNow(booking.timeZone, now);
  const past = inView.filter(isPast).reverse();
  const pastShown = allPast || query ? past : past.slice(0, PAST_SHOWN);
  const rest = inView.filter((booking) => !isPast(booking));
  const listed = rest.slice(0, rowsShown);
  pastShown.forEach((booking) => intoGroup("past", "Needs an outcome", booking, {
    dated: true,
    count: plural(past.length, "visit"),
    line: "Say how each visit ended. Only completed visits count towards when a client is due back.",
  }));
  if (view === "upcoming") {
    listed.forEach((booking) => {
      const name = booking.date === today ? "Today" : booking.date === addDaysToDateKey(today, 1) ? "Tomorrow" : "";
      intoGroup(booking.date, name || formatDateKey(booking.date, { weekday: "long" }), booking, name
        ? { when: shortDay(booking.date) }
        : { date: dayAndMonth(booking.date, today) });
    });
  } else {
    listed.forEach((booking) => intoGroup(
      booking.date.slice(0, 7), formatDateKey(booking.date, { month: "long", year: "numeric" }), booking, { dated: true }
    ));
  }
  const order = groups.map((group) => `${group.key}:${group.bookings.map((booking) => booking.id).join(",")}`).join("|");

  const services = useMemo(() => {
    const count = new Map();
    bookings.forEach(({ title }) => { if (title !== "Appointment") count.set(title, (count.get(title) || 0) + 1); });
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([title]) => title);
  }, [bookings]);

  /* ---------- where the keyboard goes when a row leaves ---------- */
  const list = useRef(null);
  const landed = useRef(null);
  const pressOnce = usePressOnce();
  // A dialog hands the focus back when it has left, so this waits for that.
  const focusRow = (id) => {
    const giveUp = Date.now() + 1500;
    const attempt = () => {
      if (!list.current || Date.now() > giveUp) return;
      if (document.querySelector('[role="dialog"]')) {
        setTimeout(attempt, 40);
        return;
      }
      requestAnimationFrame(() => {
        if (document.activeElement?.closest("input, textarea, select")) return;
        const row = [...(list.current?.querySelectorAll("[data-flip]") || [])].find((item) => item.dataset.flip === `${view}-${id}`);
        const target = row?.querySelector("button") || list.current?.parentElement.querySelector('.appts-views [aria-pressed="true"]');
        target?.focus({ preventScroll: true });
        landed.current = target;
        // The page only moves for someone who is on the keyboard.
        if (target?.matches(":focus-visible")) target.scrollIntoView?.({ block: "nearest" });
      });
    };
    setTimeout(attempt, 40);
  };
  /** The row the keyboard goes to once `booking` ended as `status`: its own if it stays. */
  const rowAfter = (booking, status) => {
    const stays = status && (view === "history" ? status !== OPEN : isUpcoming({ ...booking, status }));
    if (stays) return booking.id;
    const ids = groups.flatMap((group) => group.bookings.map((item) => item.id));
    const place = ids.indexOf(booking.id);
    return ids[place + 1] || ids[place - 1] || "";
  };

  /* ---------- saving ---------- */
  const readAgain = () => {
    announce();
    return fetchBackend();
  };
  async function request(booking, method, body) {
    const id = serverId(booking.server);
    if (!workspace || !id) throw new Error("This booking has no number on the server, so it can't be changed here.");
    const response = await fetch(`${API_BASE}/api/appointments/${encodeURIComponent(workspace)}/${encodeURIComponent(String(id))}`, {
      method,
      credentials: "include",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).catch(() => {
      // The answer was lost, and maybe not the change.
      throw lostOn(booking, readAgain());
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 404) {
      if (method === "DELETE") return {};
      throw problemOf(`${booking.clientName}'s booking has been deleted, so this was not saved.`, readAgain());
    }
    if (response.status === 409) return { refused: true, now: payload?.appointment };
    if (!response.ok) throw new Error(payload?.error || `The booking could not be ${method === "DELETE" ? "deleted" : "saved"} (HTTP ${response.status}).`);
    return { stored: payload?.appointment };
  }

  const timeFields = (stamp) => ({ appointment_time: stamp, date: stamp.slice(0, 10), time: stamp.slice(11, 16) });
  const statusFields = (status) => ({ status, done: status !== OPEN, is_done: status !== OPEN, completed: status === "completed" });

  /**
   * Saves `change`, and adds `note` to the notes. What someone else saved since
   * this page read the booking stays: the change is made on top of it, or not
   * at all if it is about the same thing. `since` is the save an undo takes
   * back, which has to be the last one.
   */
  async function putBooking(booking, { note, ...change }, since) {
    let row = booking.server;
    for (let tries = since ? 1 : 3; tries; tries -= 1) {
      const { stored, refused, now: newer } = await request(booking, "PUT", {
        ...change,
        ...(note ? { notes: withNote(row.notes, note) } : {}),
        if_updated_at: since || row.updated_at || "",
      });
      if (!refused) {
        // The list already agrees with the server while the next read is under way.
        if (stored) {
          setFeed((current) => (current.workspace !== workspace ? current : {
            ...current,
            rows: current.rows.map((item) => (String(serverId(item)) === String(serverId(booking.server)) ? { ...item, ...stored } : item)),
          }));
        }
        return stored;
      }
      if (!newer || clashes(booking.server, newer, change)) break;
      row = newer;
    }
    throw newerThan(booking, readAgain());
  }

  // Appointments kept on a contact are saved as a change to those contacts
  // only, never as a blind whole-list replacement. Inside the dashboard its
  // shared save is used (confirmed list + revision, retry on conflict);
  // standalone, the latest list is loaded and saved with its revision.
  const tell = (text) => (onlyDialogs ? notify(text, { tone: "bad" }) : setMessage(text));
  const settle = (conflicts = [], booking) => {
    if (booking && conflicts.some(({ field }) => field === "appointments")) throw newerThan(booking);
    if (conflicts.length) tell(conflictMessage(conflicts));
  };
  /**
   * With `booking`, the change is about that visit: it fails if someone else's change was kept instead.
   * With `onlyWith`, it is for the one client who has that address. Returns what was not saved.
   */
  async function updateLeads(change, booking, about = booking, onlyWith = "") {
    if (typeof setLeads !== "function" && typeof saveLeads !== "function") throw new Error("Client records are unavailable.");
    const current = Array.isArray(latestLeads.current) ? latestLeads.current : [];
    const next = change(current);
    const changes = diffLeads(current, next, onlyWith);
    if (!hasChanges(changes)) return [];
    const send = async () => {
      if (typeof saveLeads === "function") return saveLeads(next, current, change, onlyWith);
      if (!workspace) throw new Error("Your workspace session is unavailable.");
      const result = await saveFreshLeadChanges(createLeadsApi(workspace), [changes]);
      setLeads(result.leads);
      return result;
    };
    const result = await send().catch((error) => {
      if (!error?.lost || !about) throw error;
      window.dispatchEvent(new Event("leads:changed"));
      throw lostOn(about);
    });
    settle(result?.conflicts, booking);
    return result?.conflicts || [];
  }

  const visitOf = (current, booking) => {
    const lead = current.find(({ id }) => String(id) === booking.leadId);
    return (lead?.appointments || []).find((item, index) => localAppointmentKey(lead.id, item, index) === booking.id);
  };

  /** The visit as it is kept now. If it is gone, ended another way than `from`, or has other `edits`, it stays as it is. */
  const keptVisit = (current, booking, from = booking.status, edits = {}) => {
    const visit = visitOf(current, booking);
    const same = visit && appointmentStatus(visit) === from
      && Object.keys(edits).every((field) => [booking.kept[field], edits[field]].some((value) => sameValue(visit[field] || "", value || "")));
    if (!same) throw newerThan(booking);
    return visit;
  };

  /** Change one appointment kept on a contact; return null from `change` to remove it. */
  const updateLocal = (booking, change, from) => updateLeads((current) => {
    const visit = keptVisit(current, booking, from);
    return current.map((lead) => (String(lead.id) !== booking.leadId ? lead : {
      ...lead,
      appointments: lead.appointments.map((item) => (item === visit ? change(visit) : item)).filter(Boolean),
    }));
  }, booking);

  // Each booking is busy on its own: the others stay usable meanwhile.
  const busy = useRef(new Set());
  const withBooking = async (booking, work) => {
    if (busy.current.has(booking.id)) throw new Error("The last change to this booking is still being saved. Try again in a moment.");
    busy.current.add(booking.id);
    setMessage("");
    setProblems(({ [booking.id]: _gone, ...others }) => others);
    try {
      return { stored: await work() };
    } finally {
      busy.current.delete(booking.id);
    }
  };

  /** Shows the new status at once, saves it, and lets go once the list has it too. An undo says which save and status it takes back. */
  const saveStatus = (booking, status, { since, from } = {}) => withBooking(booking, async () => {
    const held = { status };
    let saved;
    const letGo = () => setOutcomes((current) => {
      if (current[booking.id] !== held) return current;
      const { [booking.id]: _gone, ...others } = current;
      return others;
    });
    setOutcomes((current) => ({ ...current, [booking.id]: held }));
    try {
      if (booking.server) {
        saved = await putBooking(booking, statusFields(status), since);
        fetchBackend().then(letGo);
      } else {
        await updateLocal(booking, (visit) => (status === "completed" || status === OPEN
          ? {
            ...visit,
            done: status !== OPEN,
            ...(visit.status ? { status } : {}),
            ...("completed" in visit ? { completed: status !== OPEN } : {}),
            ...("is_done" in visit ? { is_done: status !== OPEN } : {}),
          }
          : { ...visit, status, done: true, completed: false, is_done: true }), from);
        letGo();
      }
      announce();
      return saved;
    } catch (error) {
      if (error.reread) error.reread.then(letGo);
      else letGo();
      throw error;
    }
  });

  const reportOn = (booking) => (error) => {
    const problem = error.ownWords ? error.message : `Not saved. ${error?.message || "Please try again."}`;
    // A booking that turns out to have changed may not be in this list any more.
    if (onlyDialogs || error.ownWords) notify(problem, { tone: "bad" });
    else setProblems((current) => ({ ...current, [booking.id]: problem }));
    // The keyboard comes back with it, unless the person has gone on meanwhile.
    if (!onlyDialogs && [document.body, landed.current].includes(document.activeElement)) focusRow(booking.id);
    return false;
  };
  // Undo leaves with its button, so the keyboard goes to the booking it brought back.
  const backTo = (booking) => (onlyDialogs ? onGone?.() : focusRow(booking.id));
  const isBack = (booking) => `${booking.clientName}'s booking is back as it was.`;
  const undoTo = (booking, status, from, { stored }) => ({
    undo: async () => {
      backTo(booking);
      await saveStatus(booking, status, { since: stored?.updated_at, from });
      return isBack(booking);
    },
  });

  /* ---------- the dialogs ---------- */
  const [dialog, setDialog] = useState(CLOSED);
  const openDialog = useRef("");
  openDialog.current = dialog.kind;
  // The booking stays while its dialog leaves, so the words don't vanish first.
  const closeDialog = () => {
    openDialog.current = "";
    setDialog((current) => (current.kind ? { ...current, kind: "", left: current.kind } : current));
  };
  // While it leaves, its buttons can still be pressed from the keyboard.
  const whileOpen = (act) => (...given) => { if (openDialog.current) act(...given); };
  const openBooking = (booking, focus = "") => setDialog({ kind: "booking", booking, focus });

  async function complete(booking) {
    const next = rowAfter(booking, "completed");
    focusRow(next);
    setFresh(booking.id);
    const saved = await saveStatus(booking, "completed").catch(reportOn(booking));
    if (!saved) return;
    if (openDialog.current) {
      // Something else was opened meanwhile: it is not taken away for the note.
      notify(`${booking.clientName}'s visit is complete.`, undoTo(booking, OPEN, "completed", saved));
      return;
    }
    // The note goes on top of the save that was just made.
    const completed = { ...booking, status: "completed", ...(booking.server ? { server: { ...booking.server, ...saved.stored } } : {}) };
    setDialog({ kind: "note", booking: completed, next, undo: undoTo(booking, OPEN, "completed", saved) });
  }

  async function missed(booking) {
    focusRow(rowAfter(booking, "no_show"));
    const saved = await saveStatus(booking, "no_show").catch(reportOn(booking));
    if (saved) notify(`${booking.clientName} marked as a no-show.`, undoTo(booking, OPEN, "no_show", saved));
  }

  async function reopen(booking) {
    focusRow(rowAfter(booking, OPEN));
    closeDialog();
    const saved = await saveStatus(booking, OPEN).catch(reportOn(booking));
    if (saved) notify(`${booking.clientName}'s visit is no longer marked complete.`, undoTo(booking, "completed", OPEN, saved));
  }

  async function cancel(booking) {
    focusRow(rowAfter(booking, "cancelled"));
    closeDialog();
    const saved = await saveStatus(booking, "cancelled").catch(reportOn(booking));
    if (saved) notify(`${booking.clientName}'s booking is cancelled.`, undoTo(booking, OPEN, "cancelled", saved));
  }

  async function remove(booking) {
    focusRow(rowAfter(booking));
    closeDialog();
    setRemoved((current) => ({ ...current, [booking.id]: true }));
    const back = () => setRemoved(({ [booking.id]: _gone, ...others }) => others);
    const gone = await withBooking(booking, async () => {
      if (booking.server) {
        await request(booking, "DELETE");
        setFeed((current) => ({ ...current, rows: current.rows.filter((row) => String(serverId(row)) !== String(serverId(booking.server))) }));
        fetchBackend().then(back);
      } else {
        await updateLocal(booking, () => null);
        back();
      }
      announce();
    }).catch((error) => {
      if (error.reread) error.reread.then(back);
      else back();
      return reportOn(booking)(error);
    });
    if (!gone) return;
    notify(`${booking.clientName}'s booking is deleted.`);
    onGone?.();
  }

  async function saveBooking(form) {
    const booking = dialog.booking;
    const appointmentTime = buildAppointmentTimestamp(form.date, form.time);
    if (!appointmentTime) throw new Error("Choose a valid day and time.");
    const title = form.title.trim();
    const notes = form.notes || "";
    const moved = booking && (form.date !== booking.date || form.time !== booking.time);
    const when = `${longDay(form.date, today)} at ${clockTime(form.time)}`;

    if (!booking) {
      const result = await createBooking({ ...form, title, notes }, appointmentTime);
      const name = leads.find((lead) => String(lead.id) === String(form.leadId))?.name || "The client";
      const unsent = Boolean(bookingConfirmationWarning(result));
      const reason = result?.confirmation_reason;
      // What the owner still has to do stays on the page. A client without an address was said in the form.
      setMessage(!unsent || reason === "client_email_missing" ? ""
        : reason === "sender_address_required" ? noAddressWords(user)
          : `The confirmation email to ${name} could not be sent. Please let them know yourself.`);
      closeDialog();
      notify(savedBookingWords(name, when, result, unsent));
      return;
    }

    // Only what was changed here is sent: the rest may have changed elsewhere.
    const before = { title: booking.title, notes: booking.notes, duration: booking.duration || DEFAULT_LENGTH };
    const edits = Object.fromEntries(Object.entries({ title, notes, duration: form.duration }).filter(([field, value]) => value !== before[field]));
    if (!moved && !Object.keys(edits).length && String(form.leadId) === booking.leadId) {
      closeDialog();
      return;
    }
    const { stored } = await withBooking(booking, async () => {
      let saved;
      if (booking.server) {
        saved = await putBooking(booking, { ...edits, ...(moved ? timeFields(appointmentTime) : {}) });
        await fetchBackend();
      } else {
        const key = booking.kept._localKey || newLocalAppointmentKey(form.leadId);
        const local = { ...edits, ...(moved ? { date: form.date, time: form.time } : {}) };
        await updateLeads((current) => {
          if (!current.some((lead) => String(lead.id) === String(form.leadId))) throw new Error(CLIENT_GONE);
          const visit = keptVisit(current, booking, booking.status, local);
          return current.map((lead) => {
            const visits = lead.appointments || [];
            const kept = visits.filter((item) => item !== visit);
            if (String(lead.id) === String(form.leadId)) return { ...lead, appointments: [...kept, { ...visit, ...local, _localKey: key }] };
            return kept.length === visits.length ? lead : { ...lead, appointments: kept };
          });
        }, booking);
      }
      announce();
      return saved;
    }).catch((error) => {
      throw error.newer ? new Error(`${error.message} Close this and open it again to see it.`) : error;
    });
    closeDialog();
    const untold = booking.status === OPEN && isAhead(form.date, form.time, booking.timeZone) ? ` ${noEmailTo(booking.clientName)}` : "";
    notify(moved ? `${sentence(`${booking.clientName} is moved to ${when}`)}${untold}` : `${booking.clientName}'s booking is saved.`, booking.server ? {
      undo: async () => {
        backTo(booking);
        await withBooking(booking, async () => {
          await putBooking(booking, {
            ...Object.fromEntries(Object.keys(edits).map((field) => [field, before[field]])),
            ...(moved ? timeFields(booking.server.appointment_time) : {}),
          }, stored?.updated_at);
          await fetchBackend();
          announce();
        });
        return isBack(booking);
      },
    } : {});
  }

  async function createBooking({ leadId, title, notes, duration }, appointmentTime) {
    const lead = leads.find((item) => String(item.id) === String(leadId));
    if (!lead) throw new Error(CLIENT_GONE);
    const fullName = safe(lead.name).trim();
    const names = fullName ? fullName.split(/\s+/) : [];
    const response = await fetch(`${API_BASE}/api/appointments/${encodeURIComponent(workspace)}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        lead_id: lead.id || "",
        lead_email: lead.email || "",
        lead_first_name: names[0] || lead.first_name || lead.firstName || "Client",
        lead_last_name: names.length > 1 ? names.slice(1).join(" ") : lead.last_name || lead.lastName || "",
        lead_full_name: fullName,
        user_name: user?.name || "",
        user_email: workspace,
        business_name: user?.business || user?.businessType || "",
        appointment_time: appointmentTime,
        // Without one the server uses the workspace's own.
        timezone: zone || undefined,
        appointment_location: lead.location || user?.location || "",
        duration,
        notes,
        status: OPEN,
        title,
      }),
    }).catch(() => {
      throw problemOf(`RetainAI could not be reached. ${fullName || "The client"}'s booking may have been added, so check before trying again.`, readAgain());
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result?.error || "The booking could not be added. Please try again.");
    await fetchBackend();
    announce();
    return result;
  }

  // A booking can outlive its client's record; its note is then on the booking alone.
  const hasClient = (booking) => leads.some((lead) => String(lead.id) === booking?.leadId);
  const written = useRef({});
  async function saveVisitNote(note) {
    const booking = dialog.booking;
    const status = note.outcome === "No-show" ? "no_show" : "completed";
    const summary = [
      `Visit outcome: ${note.outcome}`,
      note.details && `Service notes: ${note.details.trim()}`,
      note.preferences && `Preferences: ${note.preferences.trim()}`,
      note.followUp && `Follow-up: ${note.followUp.trim()}`,
      note.rebook && `Suggested rebook: ${formatDateKey(note.rebook, { month: "long", day: "numeric", year: "numeric" })}`,
    ].filter(Boolean).join("\n");
    // Pressed again after a lost answer, it is still the same note.
    if (written.current.dialog !== dialog) written.current = { dialog, id: uuid(), at: new Date().toISOString() };
    const { id: noteId, at: capturedAt } = written.current;

    if (booking.server) await putBooking(booking, { ...statusFields(status), note: summary });
    // Found by its address alone, the client can have changed since the dialog opened.
    const onlyWith = booking.server && !booking.server.lead_id ? booking.email.trim().toLowerCase() : "";
    const notSaved = await updateLeads((current) => {
      // Its own note is there already when the answer to an earlier press was lost.
      const mine = (current.find(({ id }) => String(id) === booking.leadId)?.updates || []).some((item) => item?.id === noteId);
      const kept = booking.server ? null : mine ? visitOf(current, booking) : keptVisit(current, booking);
      const noted = (visit) => (visit === kept ? { ...visit, done: true, status, notes: withNote(visit.notes, summary) } : visit);
      return current.map((lead) => (String(lead.id) !== booking.leadId ? lead : {
        ...lead,
        updates: [...(Array.isArray(lead.updates) ? lead.updates : []).filter((item) => item?.id !== noteId), { id: noteId, type: "note", text: summary, date: capturedAt, author: "user" }],
        last_appointment_note: summary,
        last_appointment_note_at: capturedAt,
        rebook_recommended_for: note.rebook || lead.rebook_recommended_for || "",
        ...(kept ? { appointments: lead.appointments.map(noted) } : {}),
      }));
    }, undefined, booking, onlyWith);
    await fetchBackend();
    announce();
    closeDialog();
    focusRow(dialog.next);
    notify(hasClient(booking) && !notSaved.some(({ reason }) => reason === "address_moved") ? sentence(`Saved to ${booking.clientName}`) : "Saved to this booking.");
  }

  const skipVisitNote = () => {
    const { booking, next, undo } = dialog;
    closeDialog();
    focusRow(next);
    if (undo) notify(`${booking.clientName}'s visit is complete.`, undo);
  };

  // The reminder sent after a visit links here with ?capture=1.
  const captured = useRef(false);
  useEffect(() => {
    if (onlyDialogs || captured.current || !bookings.length || new URLSearchParams(window.location.search).get("capture") !== "1") return;
    const last = bookings.filter((booking) => booking.status === OPEN && (booking.server
      ? booking.at <= Date.now()
      : compareAppointmentToNow(booking.date, booking.time || "00:00", booking.timeZone) <= 0)).pop();
    if (!last) return;
    captured.current = true;
    setDialog({ kind: "note", booking: last });
  }, [bookings, onlyDialogs]);

  // "Add booking" on another page, or on a client, links here with ?book=<client id>
  // or ?book=new. It opens the form once: a reload or Back must not open it again.
  const addButton = useRef(null);
  const book = onlyDialogs ? "" : new URLSearchParams(window.location.search).get("book") || "";
  const inList = leads.some(({ id }) => String(id) === book);
  // The clients on screen can be an earlier list, so one who is missing may still come.
  const waiting = !inList && !(book === "new" && leads.length) && (clientFeed ? clientFeed.loading : book !== "new" && !leads.length);
  useEffect(() => {
    if (!book || waiting) return;
    const address = new URL(window.location.href);
    address.searchParams.delete("book");
    window.history.replaceState(window.history.state, "", address);
    if (openDialog.current) return;
    // The form gives the keyboard back to where it was: the button that was pressed is gone.
    addButton.current?.focus({ preventScroll: true });
    setDialog({ kind: "booking", booking: null, leadId: inList ? book : "" });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, waiting]);

  useEffect(() => {
    const booking = opened && bookings.find(({ id }) => id === opened.id);
    if (booking) openBooking(booking);
  // Once for each press: the list may change while the dialog is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  /* ---------- the page ---------- */
  const row = (booking, dated) => {
    const open = booking.status === OPEN;
    const canCancel = !KEPT_ELSEWHERE.includes(booking.source);
    const time = booking.time ? clockTime(booking.time) : "Any time";
    return (
      <BookingRow
        key={booking.id}
        id={`${view}-${booking.id}`}
        label={booking.title}
        when={dated ? shortDay(booking.date) : time}
        under={dated ? time : lengthWords(booking.duration)}
        name={booking.clientName}
        detail={booking.title}
        note={booking.notes}
        zone={booking.timeZone && booking.timeZone !== zone ? booking.timeZone : ""}
        problem={problems[booking.id]}
        className={`${dated ? "is-dated" : ""}${fresh === booking.id ? " is-fresh" : ""}`}
        onOpen={() => openBooking(booking)}
        state={open ? null : <BookingState status={booking.status} />}
        actions={started(booking) ? (
          <>
            <button type="button" className="product-button" aria-label={`Complete ${booking.clientName}`} onClick={() => complete(booking)}>Complete</button>
            <button type="button" className="product-button quiet" aria-label={`No-show ${booking.clientName}`} onClick={() => missed(booking)}>No-show</button>
          </>
        ) : (
          <>
            <button type="button" className="product-button quiet" aria-label={`Reschedule ${booking.clientName}`} onClick={() => openBooking(booking, "day")}>Reschedule</button>
            {canCancel ? <button type="button" className="product-button quiet bk-wide bk-lesser" aria-label={`Cancel booking for ${booking.clientName}`} onClick={() => setDialog({ kind: "cancel", booking })}>Cancel booking</button> : null}
          </>
        )}
      />
    );
  };
  const clock = timeKeyNow(zone, now);
  const rowsOf = (group) => {
    const rows = group.bookings.map((booking) => row(booking, group.dated));
    if (view === "upcoming" && group.key === today) {
      const next = group.bookings.findIndex((booking) => booking.time > clock);
      rows.splice(next === -1 ? rows.length : next, 0, <NowRule key="now" time={clock} />);
    }
    return rows;
  };
  // One booking in a day needs no counting.
  const lineOf = (group) => group.count
    || (view === "history" ? tally(group.bookings) : group.bookings.length > 1 ? `${group.bookings.length} booked` : "");

  const editing = dialog.booking;
  const start = editing
    ? { leadId: editing.leadId, title: editing.title, date: editing.date, time: editing.time, duration: editing.duration || DEFAULT_LENGTH, notes: editing.notes }
    : { leadId: dialog.leadId || "", title: "", ...(zone ? soonest(zone) : { date: "", time: "" }), duration: DEFAULT_LENGTH, notes: "" };
  // Asked from the editor, the question lies over it: keeping the booking goes back to what was typed.
  const asking = dialog.kind === "cancel" || dialog.kind === "delete";
  const editorOpen = dialog.kind === "booking" || (asking && Boolean(dialog.over));
  const takenOn = (date) => (editorOpen ? bookings : [])
    .filter((booking) => booking.date === date && booking.status === OPEN && booking.time && booking.id !== editing?.id)
    .map((booking) => clockTime(booking.time));

  const nothing = !loading && !loadError && !bookings.length;
  const zoneWords = appointmentTimezoneLabel(zone);

  const dialogs = (
    <>
      <BookingDialog
        open={editorOpen}
        booking={editing}
        start={start}
        focus={dialog.focus}
        leads={leads}
        user={user}
        timeZone={editing?.timeZone || zone}
        services={services}
        takenOn={takenOn}
        fixedClient={Boolean(editing?.server)}
        started={Boolean(editing && started(editing))}
        canCancel={Boolean(editing && !KEPT_ELSEWHERE.includes(editing.source))}
        onSave={saveBooking}
        onClose={closeDialog}
        onComplete={whileOpen((booking) => {
          closeDialog();
          complete(booking);
        })}
        onMissed={whileOpen((booking) => {
          closeDialog();
          missed(booking);
        })}
        onReopen={whileOpen(reopen)}
        onCancelBooking={whileOpen((booking) => setDialog({ kind: "cancel", booking, over: true }))}
        onDelete={whileOpen((booking) => setDialog({ kind: "delete", booking, over: true }))}
      />
      <ConfirmDialog
        open={asking}
        booking={editing}
        action={asking ? dialog.kind : dialog.left}
        onConfirm={whileOpen(() => asking && (dialog.kind === "cancel" ? cancel(editing) : remove(editing)))}
        onClose={() => {
          if (asking && dialog.over) setDialog({ kind: "booking", booking: editing, left: dialog.kind });
          else if (asking) closeDialog();
        }}
      />
      <VisitNoteDialog
        open={dialog.kind === "note"}
        booking={editing}
        toClient={hasClient(editing)}
        timeZone={zone}
        weeks={usualWeeks(user)}
        onSave={saveVisitNote}
        onClose={whileOpen(skipVisitNote)}
      />
    </>
  );
  if (onlyDialogs) return dialogs;

  return (
    <div className="appts">
      <div className="appts-bar">
        <div className="appts-views" role="group" aria-label="Which bookings">
          <button type="button" aria-pressed={view === "upcoming"} onClick={() => changeView("upcoming")}>Upcoming</button>
          <button type="button" aria-pressed={view === "history"} onClick={() => changeView("history")}>History</button>
        </div>
        <label className="appts-search">
          <span className="ui-sr">Search bookings</span>
          <LuSearch aria-hidden="true" />
          <input
            type="search"
            className="product-input"
            value={search}
            placeholder="Search client, service or date"
            onChange={(event) => {
              setSearch(event.target.value);
              setRowsShown(ROWS_SHOWN);
            }}
          />
        </label>
        <button ref={addButton} type="button" className="product-button primary" onClick={() => setDialog({ kind: "booking", booking: null })}>
          <LuPlus aria-hidden="true" /> Add booking
        </button>
      </div>

      {loadError ? (
        <div className="ui-notice bad" role="alert">
          <span>{!bookings.length ? "Bookings could not be loaded."
            : feed.workspace === workspace ? "Bookings could not be refreshed. This is the list from the last time they loaded."
              : "Bookings could not be loaded. Only visits kept with a client are shown."}</span>
          <button type="button" className="product-button" onClick={fetchBackend} disabled={loading}>{loading ? "Trying" : "Try again"}</button>
        </div>
      ) : null}
      <div role="status">
        {message ? (
          <div className="ui-notice">
            <span>{message}</span>
            {message === NO_ADDRESS && onOpenBusinessSettings ? (
              <button type="button" className="product-button" onClick={onOpenBusinessSettings}>Open Settings</button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div ref={list} onClickCapture={pressOnce}>
        {/* The first rows are simply there; only what changes later moves. */}
        <FlipScope key={groups.length ? "rows" : "none"} dep={order} className="bk appts-list">
          {groups.map((group) => (
            <section key={`${view}-${group.key}`} className="bk-group" aria-labelledby={`appts-${group.key}`}>
              <header className="bk-head" data-flip={`head-${view}-${group.key}`}>
                <h2 id={`appts-${group.key}`}>{group.title}{group.date ? <><i>, </i><span>{group.date}</span></> : null}</h2>
                {group.when ? <span>{group.when}</span> : null}
                {lineOf(group) ? <span>{lineOf(group)}</span> : null}
                {group.line ? <p>{group.line}</p> : null}
              </header>
              <ul className="bk-list">
                {rowsOf(group)}
                {group.key === "past" && past.length > pastShown.length ? (
                  <li className="bk-more">
                    <button
                      type="button"
                      className="product-button quiet"
                      onClick={() => {
                        setAllPast(true);
                        focusRow(past[pastShown.length].id);
                      }}
                    >
                      Show {past.length - pastShown.length} older
                    </button>
                  </li>
                ) : null}
              </ul>
            </section>
          ))}
        </FlipScope>
      </div>

      {rest.length > listed.length ? (
        <button
          type="button"
          className="product-button appts-more"
          onClick={() => {
            setRowsShown((current) => current + ROWS_SHOWN * 2);
            focusRow(rest[listed.length].id);
          }}
        >
          Show {Math.min(rest.length - listed.length, ROWS_SHOWN * 2)} more
        </button>
      ) : null}
      {groups.length && zoneWords ? <p className="appts-zone" title={zone}>Times are in {zoneWords}.</p> : null}

      <p className="ui-sr" role="status">
        {!query || (loading && !bookings.length) ? "" : inView.length ? `${plural(inView.length, "booking")} found.` : "No matching bookings."}
      </p>
      {groups.length ? null : loading && !bookings.length ? <p className="ui-loading" role="status">Loading bookings</p>
        : loadError && !bookings.length ? null : (
          <div className="bk-empty">
            {nothing && !leads.length ? (
              <>
                <h2>Start with a client</h2>
                <p>A booking belongs to a client. Add your first one, then book their visit here.</p>
                <button type="button" className="product-button" onClick={() => window.dispatchEvent(new CustomEvent("retainai:navigate", { detail: "dashboard" }))}>Open clients</button>
              </>
            ) : nothing ? (
              <>
                <h2>No bookings yet</h2>
                <p>Add the next visit you have planned. It shows here, on the calendar and on Today.</p>
              </>
            ) : query ? (
              <>
                <h2>No {view === "upcoming" ? "upcoming" : "past"} booking matches “{search.trim()}”</h2>
                {inOther ? (
                  <button type="button" className="product-button" onClick={() => { changeView(view === "upcoming" ? "history" : "upcoming"); focusRow(); }}>
                    See {inOther} in {view === "upcoming" ? "History" : "Upcoming"}
                  </button>
                ) : <p>Try a first name, a service or a month.</p>}
              </>
            ) : view === "upcoming" ? (
              <>
                <h2>Nothing booked ahead</h2>
                <p>Visits that are over are in History.</p>
              </>
            ) : (
              <>
                <h2>Nothing in History yet</h2>
                <p>A booking moves here once it is complete, missed or cancelled.</p>
              </>
            )}
          </div>
        )}

      {dialogs}
    </div>
  );
}

// src/components/Appointments.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import { LuPlus, LuSearch } from "react-icons/lu";
import { API_BASE } from "../apiBase";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { plural } from "../visitState";
import { conflictMessage, createLeadsApi, diffLeads, hasChanges, saveFreshLeadChanges } from "../leadSync";
import FlipScope from "./FlipScope";
import useNow from "./useNow";
import { useNotify } from "./Notices";
import { BookingRow, BookingState, DEFAULT_LENGTH, NowRule, clockTime, lengthWords } from "./BookingParts";
import { BookingDialog, ConfirmDialog, VisitNoteDialog } from "./BookingDialogs";
import { appointmentStatus, appointmentStatusLabel, appointmentTimezoneLabel, bookingConfirmationWarning } from "./appointmentStatus";
import {
  addDaysToDateKey,
  appointmentDateTimeParts,
  buildAppointmentTimestamp,
  calendarDayDistance,
  compareAppointmentToNow,
  dateKeyFromParts,
  dayKeyNow,
  formatDateKey,
  getBrowserTimeZone,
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
const countsKey = (email) => `retainai_backend_appt_counts_${String(email || "").trim().toLowerCase() || "anon"}`;
const slotsKey = (email) => `appt_slots_${email || "anon"}`;
// Changes that were still on their way used to be kept here, and could outlive
// the change itself. They are only held while the page is open now.
const leftoverKeys = (email) => ["hidden", "done", "time"].map((name) => `appt_${name}_${email || "anon"}`);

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
function fromServer(row, fallbackZone, leadsById) {
  const at = parseAppointmentDateTime(row?.appointment_time);
  const timeZone = row?.timezone || fallbackZone;
  const parts = appointmentDateTimeParts(row?.appointment_time, timeZone);
  if (!at || !parts) return null;
  const lead = leadsById.get(String(row.lead_id || "")) || null;
  return {
    id: row._rid,
    server: row,
    leadId: String(row.lead_id || ""),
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
    keyed: Boolean(visit._localKey),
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

/**
 * The appointment list. With `opened`, a new { id } for each booking pressed on
 * the calendar, it is only the dialogs of that booking, over the page it is on,
 * and reads from that page's `appointmentFeed`.
 */
export default function Appointments({ user, leads = NO_LEADS, setLeads, saveLeads, opened = null, appointmentFeed = null, onGone }) {
  const notify = useNotify();
  const onlyDialogs = Boolean(opened);
  const now = useNow();
  const workspace = getWorkspaceEmail(user);
  const activeWorkspace = useRef(workspace);
  activeWorkspace.current = workspace;
  const latestLeads = useRef(leads);
  latestLeads.current = leads;

  /* ---------- the list from the server ---------- */
  const [ownFeed, setFeed] = useState({ workspace: "", rows: [], timezone: "" });
  const pageRows = appointmentFeed?.appointments;
  const pageZone = appointmentFeed?.timezone;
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
        shareCounts(data.appointments);
        return data.appointments;
      } catch (error) {
        if (elsewhere()) return null;
        if (superseded()) return newestRead.current.done;
        setLoadError(error?.message || "Appointments could not be loaded");
        return null;
      } finally {
        if (!elsewhere() && !superseded()) setLoading(false);
      }
    })();
    return newestRead.current.done;
  };

  // Overview and Clients show how many bookings each client has.
  function shareCounts(rows) {
    const byId = {};
    const byEmail = {};
    rows.forEach((row) => {
      const id = safe(row?.lead_id).trim();
      const email = safe(row?.lead_email).trim().toLowerCase();
      if (id) byId[id] = (byId[id] || 0) + 1;
      if (email) byEmail[email] = (byEmail[email] || 0) + 1;
    });
    saveJSON(countsKey(workspace), { byId, byEmail, updatedAt: new Date().toISOString() });
    setLeads?.((current) => (Array.isArray(current) ? current : []).map((lead) => {
      const count = Math.max(byId[safe(lead?.id).trim()] || 0, byEmail[safe(lead?.email).trim().toLowerCase()] || 0);
      return { ...lead, _backendAppointmentCount: count, _hasAnyAppointment: count > 0 || (lead.appointments || []).length > 0 };
    }));
    window.dispatchEvent(new Event("appointments:analytics-sync"));
  }

  const announce = () => window.dispatchEvent(new CustomEvent("appointments:changed", { detail: { from: "appointments" } }));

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
      if (event.detail?.from !== "appointments") fetchBackend();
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

  const zone = (feed.workspace === workspace && feed.timezone) || user?.timezone || getBrowserTimeZone();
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
    const shared = assigned.rows.map((row) => fromServer(row, zone, leadsById)).filter(Boolean);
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
  const started = (booking) => compareAppointmentToNow(booking.date, booking.time || "00:00", booking.timeZone, now) <= 0;
  const isUpcoming = (booking) => {
    const day = dayKeyNow(booking.timeZone, now);
    return booking.status === OPEN || (booking.date === day && booking.status !== "cancelled");
  };
  const upcoming = bookings.filter(isUpcoming);
  const history = bookings.filter((booking) => booking.status !== OPEN).reverse();
  const query = search.trim().toLowerCase();
  const matches = (booking) => !query || [
    booking.clientName, booking.email, booking.title, booking.notes, booking.date, appointmentStatusLabel(booking.status),
    formatDateKey(booking.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
  ].join(" ").toLowerCase().includes(query);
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
  async function request(booking, method, body) {
    const id = serverId(booking.server);
    if (!workspace || !id) throw new Error("This booking has no number on the server, so it can't be changed here.");
    const response = await fetch(`${API_BASE}/api/appointments/${encodeURIComponent(workspace)}/${encodeURIComponent(String(id))}`, {
      method,
      credentials: "include",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `The booking could not be ${method === "DELETE" ? "deleted" : "saved"} (HTTP ${response.status}).`);
    return payload?.appointment;
  }

  async function putBooking(booking, { status, appointmentTime, title, notes, duration }) {
    const stored = await request(booking, "PUT", {
      title,
      notes,
      duration,
      timezone: booking.timeZone || zone,
      ...(status ? { status, done: status !== OPEN, is_done: status !== OPEN, completed: status === "completed" } : {}),
      ...(appointmentTime ? { appointment_time: appointmentTime, date: appointmentTime.slice(0, 10), time: appointmentTime.slice(11, 16) } : {}),
    });
    // The list already agrees with the server while the next read is under way.
    if (stored) {
      setFeed((current) => (current.workspace !== workspace ? current : {
        ...current,
        rows: current.rows.map((row) => (String(serverId(row)) === String(serverId(booking.server)) ? { ...row, ...stored } : row)),
      }));
    }
  }

  // Appointments kept on a contact are saved as a change to those contacts
  // only, never as a blind whole-list replacement. Inside the dashboard its
  // shared save is used (confirmed list + revision, retry on conflict);
  // standalone, the latest list is loaded and saved with its revision.
  const tell = (text) => (onlyDialogs ? notify(text, { tone: "bad" }) : setMessage(text));
  async function updateLeads(change) {
    if (typeof setLeads !== "function" && typeof saveLeads !== "function") throw new Error("Client records are unavailable.");
    const current = Array.isArray(latestLeads.current) ? latestLeads.current : [];
    const next = change(current);
    const changes = diffLeads(current, next);
    if (!hasChanges(changes)) return;
    if (typeof saveLeads === "function") {
      const result = await saveLeads(next, current);
      if (result?.conflicts?.length) tell(conflictMessage(result.conflicts));
      return;
    }
    if (!workspace) throw new Error("Your workspace session is unavailable.");
    const result = await saveFreshLeadChanges(createLeadsApi(workspace), [changes]);
    if (result.conflicts.length) tell(conflictMessage(result.conflicts));
    setLeads(result.leads);
  }

  /** Change one appointment kept on a contact; return null from `change` to remove it. */
  const updateLocal = (booking, change) => updateLeads((current) => current.map((lead) => (String(lead.id) !== booking.leadId ? lead : {
    ...lead,
    appointments: (lead.appointments || [])
      .map((visit, index) => (localAppointmentKey(lead.id, visit, index) === booking.id ? change(visit) : visit))
      .filter(Boolean),
  })));

  // Each booking is busy on its own: the others stay usable meanwhile.
  const busy = useRef(new Set());
  const withBooking = async (booking, work) => {
    if (busy.current.has(booking.id)) return false;
    busy.current.add(booking.id);
    setMessage("");
    setProblems(({ [booking.id]: _gone, ...others }) => others);
    try {
      await work();
      return true;
    } finally {
      busy.current.delete(booking.id);
    }
  };

  /** Shows the new status at once, saves it, and lets go once the list has it too. */
  const saveStatus = (booking, status) => withBooking(booking, async () => {
    const held = { status };
    const letGo = () => setOutcomes((current) => {
      if (current[booking.id] !== held) return current;
      const { [booking.id]: _gone, ...others } = current;
      return others;
    });
    setOutcomes((current) => ({ ...current, [booking.id]: held }));
    try {
      if (booking.server) {
        await putBooking(booking, { status });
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
          : { ...visit, status, done: true, completed: false, is_done: true }));
        letGo();
      }
      announce();
    } catch (error) {
      letGo();
      throw error;
    }
  });

  const reportOn = (booking) => (error) => {
    const problem = `Not saved. ${error?.message || "Please try again."}`;
    if (onlyDialogs) notify(problem, { tone: "bad" });
    else setProblems((current) => ({ ...current, [booking.id]: problem }));
    return false;
  };
  const stillSaving = () => new Error("The last change to this booking is still being saved. Try again in a moment.");
  // Undo leaves with its button, so the keyboard goes to the booking it brought back.
  const backTo = (booking) => (onlyDialogs ? onGone?.() : focusRow(booking.id));
  const undoTo = (booking, status) => ({
    undo: async () => {
      backTo(booking);
      if (!await saveStatus(booking, status)) throw stillSaving();
    },
  });

  /* ---------- the dialogs ---------- */
  const [dialog, setDialog] = useState(CLOSED);
  const openDialog = useRef("");
  openDialog.current = dialog.kind;
  // The booking stays while its dialog leaves, so the words don't vanish first.
  const closeDialog = () => {
    openDialog.current = "";
    setDialog((current) => ({ ...current, kind: "", left: current.kind }));
  };
  const openBooking = (booking, focus = "") => setDialog({ kind: "booking", booking, focus });

  async function complete(booking) {
    const next = rowAfter(booking, "completed");
    setFresh(booking.id);
    if (!await saveStatus(booking, "completed").catch(reportOn(booking))) return;
    if (openDialog.current) {
      // Something else was opened meanwhile: it is not taken away for the note.
      notify(`${booking.clientName}'s visit is complete.`, undoTo(booking, OPEN));
      return;
    }
    setDialog({ kind: "note", booking, next, undo: undoTo(booking, OPEN) });
  }

  async function missed(booking) {
    focusRow(rowAfter(booking, "no_show"));
    if (!await saveStatus(booking, "no_show").catch(reportOn(booking))) return;
    notify(`${booking.clientName} marked as a no-show.`, undoTo(booking, OPEN));
  }

  async function reopen(booking) {
    focusRow(rowAfter(booking, OPEN));
    closeDialog();
    if (!await saveStatus(booking, OPEN).catch(reportOn(booking))) return;
    notify(`${booking.clientName}'s visit is no longer marked complete.`, undoTo(booking, "completed"));
  }

  async function cancel(booking) {
    focusRow(rowAfter(booking, "cancelled"));
    closeDialog();
    if (!await saveStatus(booking, "cancelled").catch(reportOn(booking))) return;
    notify(`${booking.clientName}'s booking is cancelled.`, undoTo(booking, OPEN));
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
      back();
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
      setMessage(bookingConfirmationWarning(result));
      closeDialog();
      const name = leads.find((lead) => String(lead.id) === String(form.leadId))?.name || "The client";
      notify(`${name} is booked for ${when}.${result?.confirmation_sent === true ? " A confirmation email was sent." : ""}`);
      return;
    }

    const saved = await withBooking(booking, async () => {
      if (booking.server) {
        await putBooking(booking, {
          // An unchanged time goes back as it came, so the hour that happens
          // twice in the fall stays the one it was.
          appointmentTime: moved ? appointmentTime : booking.server.appointment_time,
          title,
          notes,
          ...(form.duration !== (booking.duration || DEFAULT_LENGTH) ? { duration: form.duration } : {}),
        });
        await fetchBackend();
      } else {
        await updateLeads((current) => current.map((lead) => {
          const visits = lead.appointments || [];
          const kept = visits.filter((visit, index) => localAppointmentKey(lead.id, visit, index) !== booking.id);
          if (String(lead.id) !== String(form.leadId)) return kept.length === visits.length ? lead : { ...lead, appointments: kept };
          return {
            ...lead,
            appointments: [...kept, {
              _localKey: booking.keyed ? booking.id : newLocalAppointmentKey(form.leadId),
              title,
              date: form.date,
              time: form.time,
              notes,
              done: booking.status !== OPEN,
              ...(booking.duration || form.duration !== DEFAULT_LENGTH ? { duration: form.duration } : {}),
            }],
          };
        }));
      }
      announce();
    });
    if (!saved) throw stillSaving();
    closeDialog();
    notify(moved ? `${booking.clientName} is moved to ${when}.` : `${booking.clientName}'s booking is saved.`, booking.server ? {
      undo: async () => {
        backTo(booking);
        await putBooking(booking, {
          appointmentTime: booking.server.appointment_time,
          title: booking.title,
          notes: booking.notes,
          ...(booking.duration ? { duration: booking.duration } : {}),
        });
        await fetchBackend();
        announce();
      },
    } : {});
  }

  async function createBooking({ leadId, title, notes, duration }, appointmentTime) {
    const lead = leads.find((item) => String(item.id) === String(leadId));
    if (!lead) throw new Error("That client is no longer in your list. Choose another one.");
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
        timezone: zone,
        appointment_location: lead.location || user?.location || "",
        duration,
        notes,
        status: OPEN,
        title,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result?.error || "The booking could not be added. Please try again.");
    await fetchBackend();
    announce();
    return result;
  }

  async function saveVisitNote(note) {
    const booking = dialog.booking;
    const status = note.outcome === "No-show" ? "no_show" : "completed";
    const summary = [
      `Visit outcome: ${note.outcome}`,
      note.details && `Service notes: ${note.details.trim()}`,
      note.preferences && `Preferences: ${note.preferences.trim()}`,
      note.followUp && `Follow-up: ${note.followUp.trim()}`,
      note.rebook && `Suggested rebook: ${note.rebook}`,
    ].filter(Boolean).join("\n");
    const capturedAt = new Date().toISOString();
    const withNote = (notes) => [safe(notes).trim(), summary].filter(Boolean).join("\n\n");

    if (booking.server) await putBooking(booking, { status, notes: withNote(booking.notes) });
    await updateLeads((current) => current.map((lead) => (String(lead.id) !== booking.leadId ? lead : {
      ...lead,
      updates: [...(Array.isArray(lead.updates) ? lead.updates : []), { id: uuid(), type: "note", text: summary, date: capturedAt, author: "user" }],
      last_appointment_note: summary,
      last_appointment_note_at: capturedAt,
      rebook_recommended_for: note.rebook || lead.rebook_recommended_for || "",
      ...(booking.server ? {} : {
        appointments: (lead.appointments || []).map((visit, index) => (localAppointmentKey(lead.id, visit, index) === booking.id
          ? { ...visit, done: true, status, notes: withNote(visit.notes) }
          : visit)),
      }),
    })));
    await fetchBackend();
    announce();
    closeDialog();
    focusRow(dialog.next);
    notify(`Saved to ${booking.clientName}.`);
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
            <button type="button" className="product-button" onClick={() => complete(booking)}>Complete</button>
            <button type="button" className="product-button quiet" onClick={() => missed(booking)}>No-show</button>
          </>
        ) : (
          <>
            <button type="button" className="product-button quiet" onClick={() => openBooking(booking, "day")}>Reschedule</button>
            {canCancel ? <button type="button" className="product-button quiet bk-wide bk-lesser" onClick={() => setDialog({ kind: "cancel", booking })}>Cancel booking</button> : null}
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
    : { leadId: "", title: "", ...soonest(zone), duration: DEFAULT_LENGTH, notes: "" };
  const takenOn = (date) => (dialog.kind === "booking" ? bookings : [])
    .filter((booking) => booking.date === date && booking.status === OPEN && booking.time && booking.id !== editing?.id)
    .map((booking) => clockTime(booking.time));

  const nothing = !loading && !loadError && !bookings.length;
  const zoneWords = appointmentTimezoneLabel(zone);

  const dialogs = (
    <>
      <BookingDialog
        open={dialog.kind === "booking"}
        booking={editing}
        start={start}
        focus={dialog.focus}
        leads={leads}
        timeZone={editing?.timeZone || zone}
        services={services}
        takenOn={takenOn}
        fixedClient={Boolean(editing?.server)}
        started={Boolean(editing && started(editing))}
        canCancel={Boolean(editing && !KEPT_ELSEWHERE.includes(editing.source))}
        onSave={saveBooking}
        onClose={closeDialog}
        onComplete={(booking) => {
          closeDialog();
          complete(booking);
        }}
        onMissed={(booking) => {
          closeDialog();
          missed(booking);
        }}
        onReopen={reopen}
        onCancelBooking={(booking) => setDialog({ kind: "cancel", booking })}
        onDelete={(booking) => setDialog({ kind: "delete", booking })}
      />
      <ConfirmDialog
        open={dialog.kind === "cancel" || dialog.kind === "delete"}
        booking={editing}
        action={dialog.kind || dialog.left}
        onConfirm={() => (dialog.kind === "cancel" ? cancel(editing) : remove(editing))}
        onClose={closeDialog}
      />
      <VisitNoteDialog
        open={dialog.kind === "note"}
        booking={editing}
        timeZone={zone}
        weeks={usualWeeks(user)}
        onSave={saveVisitNote}
        onClose={skipVisitNote}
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
        <button type="button" className="product-button primary" onClick={() => setDialog({ kind: "booking", booking: null })}>
          <LuPlus aria-hidden="true" /> Add booking
        </button>
      </div>

      {loadError ? (
        <div className="ui-notice bad" role="alert">
          <span>{!bookings.length ? "Appointments could not be loaded."
            : feed.workspace === workspace ? "Appointments could not be refreshed. This is the list from the last time they loaded."
              : "Appointments could not be loaded. Only visits kept with a client are shown."}</span>
          <button type="button" className="product-button" onClick={fetchBackend} disabled={loading}>{loading ? "Trying" : "Try again"}</button>
        </div>
      ) : null}
      {message ? <div className="ui-notice" role="status"><span>{message}</span></div> : null}

      <div ref={list}>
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
                  <button type="button" className="product-button" onClick={() => changeView(view === "upcoming" ? "history" : "upcoming")}>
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

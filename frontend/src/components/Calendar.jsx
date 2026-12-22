// src/components/Calendar.jsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuCake, LuChevronDown, LuChevronLeft, LuChevronRight, LuPencil, LuPlus, LuStickyNote, LuTrash2, LuX } from "react-icons/lu";
import { FcGoogle } from "react-icons/fc";
import { DialogTitle } from "@headlessui/react";
import AppDialog from "./AppDialog";
import Appointments, { localAppointmentKey } from "./Appointments";
import useAppointmentFeed from "./useAppointmentFeed";
import useNow from "./useNow";
import FlipScope from "./FlipScope";
import { useNotify } from "./Notices";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { clientsByEmail } from "../rebooking";
import { plural } from "../visitState";
import { appointmentStatus, appointmentTimezoneLabel } from "./appointmentStatus";
import { BookingRow, BookingState, NowRule, clockTime, lengthWords, sentence } from "./BookingParts";
import {
  addDaysToDateKey,
  appointmentDateTimeParts,
  dateKeyFromParts,
  dayKeyNow,
  formatDateKey,
  localDateFromKey,
  localDateKey,
  parseAppointmentDateTime,
  timeKeyFromParts,
  timeKeyNow,
} from "./appointmentDateTime";
import "./product-system.css";
import "./Calendar.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PHONE = "(max-width: 620px)";

/* ---------- days ---------- */
const monthOf = (dateKey) => String(dateKey).slice(0, 7);
const weekdayOf = (dateKey) => new Date(`${dateKey}T12:00:00Z`).getUTCDay();
const startOfWeek = (dateKey) => addDaysToDateKey(dateKey, -weekdayOf(dateKey));

function shiftMonth(monthKey, step) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 7);
}

/** The same day of the month in `monthKey`, or that month's last day. */
function sameDayIn(monthKey, dateKey) {
  const last = new Date(Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5)), 0)).getUTCDate();
  return `${monthKey}-${String(Math.min(last, Number(dateKey.slice(8)))).padStart(2, "0")}`;
}

/** The weeks a month's page shows, each as seven YYYY-MM-DD days. */
function weeksOf(monthKey) {
  const first = startOfWeek(`${monthKey}-01`);
  const days = new Date(Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5)), 0)).getUTCDate();
  const rows = Math.ceil((weekdayOf(`${monthKey}-01`) + days) / 7);
  return Array.from({ length: rows }, (_, row) => (
    Array.from({ length: 7 }, (__, index) => addDaysToDateKey(first, row * 7 + index))
  ));
}

/* ---------- day notes, kept in this browser ---------- */
const noteStorageKey = (email) => `retainai_calendar_notes_${String(email || "").trim().toLowerCase() || "anon"}`;

function loadNotes(email) {
  try {
    const stored = JSON.parse(localStorage.getItem(noteStorageKey(email)) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

const NOTES_CHANGED = "retainai:day-notes";

function storeNotes(email, notes) {
  try {
    localStorage.setItem(noteStorageKey(email), JSON.stringify(notes));
  } catch {}
  window.dispatchEvent(new Event(NOTES_CHANGED));
}

/** Enough of a note to tell it from the others. */
const firstWords = (text) => String(text).trim().split(/\s+/).slice(0, 8).join(" ");

/* ---------- everything a day can hold, in one shape ---------- */
function fromServer(raw, fallbackTimezone, leadsById, byEmail) {
  const at = parseAppointmentDateTime(raw?.appointment_time);
  const timeZone = raw?.timezone || fallbackTimezone;
  const parts = appointmentDateTimeParts(raw?.appointment_time, timeZone);
  if (!at || !parts) return null;
  const number = raw?.id || raw?._id || raw?.appointment_id || raw?.appointmentId;
  // Older and imported bookings can carry only an address.
  const lead = raw?.lead_id ? leadsById.get(String(raw.lead_id)) : byEmail.get(String(raw?.lead_email || "").trim().toLowerCase());
  return {
    kind: "booking",
    id: String(number || `server-${raw?.lead_email || raw?.lead_id || at.toISOString()}`),
    opens: Boolean(number),
    title: raw?.title || "Appointment",
    client: lead?.name
      || raw?.lead_full_name
      || [raw?.lead_first_name, raw?.lead_last_name].filter(Boolean).join(" ")
      || raw?.lead_email
      || "",
    who: raw?.lead_id || lead?.id || raw?.lead_email || "",
    note: raw?.notes || "",
    at,
    dayKey: dateKeyFromParts(parts),
    timeKey: timeKeyFromParts(parts),
    timeZone,
    length: raw?.duration,
    status: appointmentStatus(raw),
  };
}

// Bookings kept on the client's own record, from before the shared calendar.
function fromClients(leads, timeZone) {
  return leads.flatMap((lead) => (Array.isArray(lead.appointments) ? lead.appointments : []).flatMap((visit, index) => {
    const at = parseAppointmentDateTime(`${visit.date}T${visit.time || "00:00"}`);
    if (!at) return [];
    return [{
      kind: "booking",
      id: localAppointmentKey(lead.id, visit, index),
      opens: true,
      title: visit.title || "Appointment",
      client: lead?.name || lead?.email || "Client",
      who: lead?.id || lead?.email || "",
      note: visit?.notes || "",
      at,
      dayKey: visit.date,
      timeKey: visit.time || "",
      timeZone,
      length: visit.duration,
      status: appointmentStatus(visit),
    }];
  }));
}

function fromGoogle(events, fallbackTimezone) {
  return (events || []).flatMap((event, index) => {
    const allDay = Boolean(event?.start?.date && !event?.start?.dateTime);
    const start = event?.start?.dateTime || (event?.start?.date ? `${event.start.date}T00:00:00` : null);
    const at = parseAppointmentDateTime(start);
    const timeZone = event?.start?.timeZone || event?.timeZone || fallbackTimezone;
    const parts = appointmentDateTimeParts(start, timeZone);
    if (!at || !parts) return [];
    return [{
      kind: "google",
      id: event?.id || `google-${index}-${at.toISOString()}`,
      title: event?.summary || "Google event",
      note: event?.location || event?.description || "",
      at,
      dayKey: dateKeyFromParts(parts),
      timeKey: allDay ? "" : timeKeyFromParts(parts),
      timeZone,
    }];
  });
}

function birthdays(leads, monthKey) {
  const shown = Number(monthKey.slice(0, 4));
  // A December or January page also shows days that belong to the year next to it.
  return leads.flatMap((lead, index) => {
    const [, month, day] = String(lead?.birthday || "").split("-").map(Number);
    if (!month || !day) return [];
    return [shown - 1, shown, shown + 1].map((year) => {
      const at = new Date(year, month - 1, day, 12);
      return {
        kind: "birthday",
        id: `birthday-${lead.id || index}-${year}`,
        title: `${lead?.name || lead?.email || "Client"}'s birthday`,
        at,
        dayKey: localDateKey(at),
        timeKey: "",
      };
    });
  });
}

const signature = (item) => [item.who, `${item.dayKey}T${item.timeKey || "00:00"}`, item.title]
  .map((part) => String(part || "").trim().toLowerCase()).join("|");

// All-day things first, then the day in order, then what was written on it.
const RANK = { birthday: 0, google: 1, booking: 1, note: 3 };
const inDayOrder = (a, b) => (a.timeKey || a.kind === "note" || a.kind === "booking" ? RANK[a.kind] : 0) - (b.timeKey || b.kind === "note" || b.kind === "booking" ? RANK[b.kind] : 0)
  || a.at.getTime() - b.at.getTime();

function useMedia(query) {
  const [matches, setMatches] = useState(() => Boolean(window.matchMedia?.(query)?.matches));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const update = () => setMatches(Boolean(media.matches));
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}

export default function Calendar(props) {
  return props.appointmentFeed ? <CalendarView {...props} /> : <StandaloneCalendar {...props} />;
}

function StandaloneCalendar(props) {
  const appointmentFeed = useAppointmentFeed(getWorkspaceEmail(props.user), true);
  return <CalendarView {...props} appointmentFeed={appointmentFeed} />;
}

const NO_LEADS = [];

function CalendarView({
  onClients, clientFeed,
  appointmentFeed,
  user,
  leads = NO_LEADS,
  setLeads,
  saveLeads,
  googleEvents,
  selectedDate,
  setSelectedDate,
  onDayClick,
}) {
  const { appointments, timezone, error, loading, reload } = appointmentFeed;
  const notify = useNotify();
  const now = useNow();
  const phone = useMedia(PHONE);
  const today = dayKeyNow(timezone, now);
  // Until a day is chosen, today is the one that is open.
  const selected = selectedDate ? localDateKey(selectedDate) : today;
  const [month, setMonth] = useState(() => monthOf(selected));
  const [wholeMonth, setWholeMonth] = useState(false);
  const weekOnly = phone && !wholeMonth;
  const [reached, setReached] = useState("");
  const grid = useRef(null);
  const moveFocus = useRef("");

  useEffect(() => { setMonth(monthOf(selected)); }, [selected]);

  /* ---------- notes ---------- */
  const email = getWorkspaceEmail(user);
  const [notes, setNotes] = useState(() => loadNotes(email));
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteEdited, setNoteEdited] = useState(null);
  // The day it was opened for: without a chosen day, the open one moves on at midnight.
  const [noteDay, setNoteDay] = useState("");
  useEffect(() => {
    const read = () => setNotes(loadNotes(email));
    read();
    window.addEventListener(NOTES_CHANGED, read);
    return () => window.removeEventListener(NOTES_CHANGED, read);
  }, [email]);
  // By way of the browser's store: Undo can be pressed after this page was left.
  const changeDayNotes = useCallback((dayKey, change) => {
    const current = loadNotes(email);
    storeNotes(email, { ...current, [dayKey]: change(Array.isArray(current[dayKey]) ? current[dayKey] : []) });
  }, [email]);

  const openNote = (note) => {
    setNoteEdited(note);
    setNoteDay(selected);
    setNoteOpen(true);
  };
  const saveNote = (text) => {
    const stamp = new Date().toISOString();
    changeDayNotes(noteDay, (list) => (noteEdited
      ? list.map((note) => (note.id === noteEdited.id ? { ...note, text, updatedAt: stamp } : note))
      : [...list, { id: `note_${Date.now()}_${Math.random().toString(16).slice(2)}`, title: "Day note", text, leadName: "", leadEmail: "", createdAt: stamp }]));
    setNoteOpen(false);
  };
  const deleteNote = (id) => {
    const day = selected;
    const list = Array.isArray(notes[day]) ? notes[day] : [];
    const place = list.findIndex((note) => note.id === id);
    landOn.current = { note: (list[place + 1] || list[place - 1])?.id };
    changeDayNotes(day, (current) => current.filter((note) => note.id !== id));
    notify("Note deleted.", {
      undo: async () => {
        if (!document.activeElement?.closest(".cal")) landOn.current = { note: id };
        changeDayNotes(day, (current) => [...current.slice(0, place), list[place], ...current.slice(place)]);
        return "Note restored.";
      },
    });
  };

  /* ---------- what is on each day ---------- */
  const bookings = useMemo(() => {
    const leadsById = new Map(leads.map((lead) => [String(lead.id || ""), lead]));
    const byEmail = clientsByEmail(leads);
    const shared = (appointments || []).map((raw) => fromServer(raw, timezone, leadsById, byEmail)).filter(Boolean);
    const known = new Set(shared.map(signature));
    return [...shared, ...fromClients(leads, timezone).filter((visit) => !known.has(signature(visit)))];
  }, [appointments, leads, timezone]);

  const days = useMemo(() => {
    const map = new Map();
    const add = (item) => {
      if (!map.has(item.dayKey)) map.set(item.dayKey, []);
      map.get(item.dayKey).push(item);
    };
    [...bookings, ...fromGoogle(googleEvents, timezone), ...birthdays(leads, month)].forEach(add);
    Object.entries(notes).forEach(([dayKey, list]) => (Array.isArray(list) ? list : []).forEach((note) => add({
      kind: "note", id: note.id, title: note.text || "", at: parseAppointmentDateTime(note.createdAt) || new Date(0), dayKey, timeKey: "",
    })));
    map.forEach((list) => list.sort(inDayOrder));
    return map;
  }, [bookings, googleEvents, leads, month, notes, timezone]);

  const dayItems = days.get(selected) || [];
  const isBooked = (item) => item.kind === "booking" && item.status !== "cancelled";
  const bookedToday = dayItems.filter(isBooked).length;
  const monthTotal = bookings.filter((item) => isBooked(item) && monthOf(item.dayKey) === month).length;
  const next = bookings
    .filter((item) => item.status === "scheduled" && item.dayKey > selected && item.dayKey >= today)
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  // The time zone is said once, unless the day's bookings do not share one.
  const zones = [...new Set(dayItems.filter((item) => item.timeKey && item.timeZone).map((item) => item.timeZone))];

  /* ---------- moving about ---------- */
  const select = (dayKey) => {
    setReached("");
    setMonth(monthOf(dayKey));
    setSelectedDate?.(localDateFromKey(dayKey));
  };
  const page = (step) => {
    if (weekOnly) select(addDaysToDateKey(selected, step * 7));
    else setMonth((current) => shiftMonth(current, step));
  };
  const weeks = useMemo(() => weeksOf(month), [month]);
  const shownWeeks = weekOnly ? [Array.from({ length: 7 }, (_, index) => addDaysToDateKey(startOfWeek(selected), index))] : weeks;
  const inView = (dayKey) => shownWeeks.some((week) => week.includes(dayKey));
  // One day at a time is in the tab order; the arrow keys reach the others.
  const tabStop = [reached, selected, today, `${month}-01`].find((dayKey) => dayKey && inView(dayKey));

  useEffect(() => {
    if (!moveFocus.current) return;
    const target = grid.current?.querySelector(`[data-day="${moveFocus.current}"]`);
    if (!target) return;
    moveFocus.current = "";
    target.focus();
  });

  const onDayKey = (event, dayKey) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekdayOf(dayKey), End: 6 - weekdayOf(dayKey) }[event.key];
    const pages = { PageUp: -1, PageDown: 1 }[event.key];
    if (step === undefined && !pages) return;
    event.preventDefault();
    if (step === 0) return;
    const to = pages ? sameDayIn(shiftMonth(monthOf(dayKey), pages), dayKey) : addDaysToDateKey(dayKey, step);
    moveFocus.current = to;
    if (!inView(to)) {
      if (weekOnly) {
        select(to);
        return;
      }
      setMonth(monthOf(to));
    }
    setReached(to);
  };

  const dayButton = (dayKey) => {
    const items = days.get(dayKey) || [];
    const count = (kind) => items.filter((item) => item.kind === kind).length;
    const booked = items.filter(isBooked).length;
    const others = [
      [count("birthday"), "birthday", LuCake],
      [count("google"), "Google event", FcGoogle, "Google"],
      [count("note"), "note", LuStickyNote],
    ].filter(([total]) => total > 0);
    const isToday = dayKey === today;
    return (
      <button
        key={dayKey}
        type="button"
        data-day={dayKey}
        className={`cal-date${dayKey < today ? " is-past" : ""}${isToday ? " is-today" : ""}${!weekOnly && monthOf(dayKey) !== month ? " is-other" : ""}`}
        tabIndex={dayKey === tabStop ? 0 : -1}
        aria-pressed={dayKey === selected}
        aria-current={isToday ? "date" : undefined}
        aria-label={[
          `Select ${formatDateKey(dayKey, { weekday: "long", month: "long", day: "numeric" })}`,
          booked ? plural(booked, "booking") : "",
          ...others.map(([total, word]) => plural(total, word)),
        ].filter(Boolean).join(", ")}
        onClick={() => select(dayKey)}
        onDoubleClick={() => onDayClick?.(localDateFromKey(dayKey))}
        onKeyDown={(event) => onDayKey(event, dayKey)}
      >
        <span className="cal-number"><b>{Number(dayKey.slice(8))}</b>{isToday ? <em>Today</em> : null}</span>
        <span className="cal-weekday" aria-hidden="true">{WEEKDAYS[weekdayOf(dayKey)]}</span>
        {booked ? <span className="cal-booked"><b>{booked}</b> <span>booked</span></span> : null}
        {others.length ? (
          <span className="cal-others">
            {others.map(([total, word, Icon, short]) => (
              <span key={word}><Icon aria-hidden="true" /><span>{short ? `${total} ${short}` : plural(total, word)}</span></span>
            ))}
          </span>
        ) : null}
      </button>
    );
  };

  /* ---------- the chosen day ---------- */
  // Pressing a booking opens it here. What it changes is saved with the clients
  // too, so without a way to save those the list is only for reading.
  const canOpen = Boolean(setLeads || saveLeads);
  const [opened, setOpened] = useState(null);
  const dayTitle = useRef(null);
  // Where the keyboard goes once the control that was pressed has gone: a note, or the day's title.
  const landOn = useRef(null);
  useEffect(() => {
    if (!landOn.current) return;
    const { note } = landOn.current;
    landOn.current = null;
    ((note && document.getElementById(`cal-note-${note}`)) || dayTitle.current)?.focus();
  });
  const row = (item) => {
    const when = item.timeKey ? clockTime(item.timeKey) : item.kind === "booking" ? "Any time" : item.kind === "note" ? "Note" : "All day";
    const zone = zones.length > 1 && item.timeKey ? item.timeZone : "";
    if (item.kind === "note") {
      return (
        <BookingRow
          key={item.id}
          label="Note"
          when={when}
          name={item.title}
          className="is-note"
          actions={(
            <>
              <button type="button" id={`cal-note-${item.id}`} className="cal-icon" aria-label={`Edit note: ${firstWords(item.title)}`} onClick={() => openNote(item)}><LuPencil aria-hidden="true" /></button>
              <button type="button" className="cal-icon" aria-label={`Delete note: ${firstWords(item.title)}`} onClick={() => deleteNote(item.id)}><LuTrash2 aria-hidden="true" /></button>
            </>
          )}
        />
      );
    }
    if (item.kind !== "booking") {
      return <BookingRow key={item.id} label={item.title} when={when} name={item.title} detail={item.kind === "google" ? "Google Calendar" : ""} note={item.note} zone={zone} />;
    }
    return (
      <BookingRow
        key={item.id}
        label={item.title}
        when={when}
        under={lengthWords(item.length)}
        name={item.client || item.title}
        detail={item.client ? item.title : ""}
        note={item.note}
        zone={zone}
        onOpen={canOpen && item.opens ? () => setOpened({ id: item.id }) : undefined}
        state={item.status === "scheduled" ? null : <BookingState status={item.status} />}
      />
    );
  };
  const clock = timeKeyNow(timezone, now);
  const nowAt = selected === today && bookedToday
    ? dayItems.findIndex((item) => item.kind === "note" || (item.timeKey && item.timeKey > clock))
    : -2;
  const rows = dayItems.map(row);
  if (nowAt > -2) rows.splice(nowAt === -1 ? rows.length : nowAt, 0, <NowRule key="now" time={clock} />);

  const noClients = !leads.length && onClients && !clientFeed?.loading && !clientFeed?.error && !(appointments || []).length && !loading && !error;
  const unit = weekOnly ? "week" : "month";
  const monthName = formatDateKey(`${month}-01`, { month: phone ? "short" : "long", year: "numeric" });

  return (
    <div className="cal">
      {error ? (
        <div role="alert" className="ui-notice bad">
          <span>Bookings could not be loaded. Notes, birthdays and Google events are still shown.</span>
          <button type="button" className="product-button" onClick={reload} disabled={loading}>{loading ? "Trying" : "Try again"}</button>
        </div>
      ) : null}

      <FlipScope dep={String(weekOnly)} className="cal-layout">
        <section className="cal-month" aria-label="Month">
          <div className="cal-toolbar">
            <h2 aria-live="polite" aria-atomic="true">
              {phone ? (
                <button type="button" className="cal-expand" aria-expanded={wholeMonth} onClick={() => setWholeMonth((open) => !open)}>
                  {monthName}<span className="ui-sr">, whole month</span><LuChevronDown aria-hidden="true" />
                </button>
              ) : monthName}
            </h2>
            {!phone && !error && monthTotal ? <span className="cal-total">{monthTotal} booked</span> : null}
            <div className="cal-pager">
              <button type="button" className="product-button" onClick={() => select(today)}>Today</button>
              <button type="button" className="cal-icon" aria-label={`Previous ${unit}`} onClick={() => page(-1)}><LuChevronLeft aria-hidden="true" /></button>
              <button type="button" className="cal-icon" aria-label={`Next ${unit}`} onClick={() => page(1)}><LuChevronRight aria-hidden="true" /></button>
            </div>
          </div>
          <div className="cal-weekdays" aria-hidden="true">{WEEKDAYS.map((name) => <span key={name}>{name[0]}<i>{name.slice(1)}</i></span>)}</div>
          <div className="cal-grid" ref={grid} role="group" aria-label="Days. Use the arrow keys to move between them.">
            {shownWeeks.map((week) => <div key={week[0]} className="cal-week" data-flip={`week-${week[0]}`}>{week.map(dayButton)}</div>)}
          </div>
        </section>

        <section className="cal-day" data-flip="day" aria-labelledby="cal-day-title">
          <header className="cal-day-head">
            <div>
              <h3 id="cal-day-title" ref={dayTitle} tabIndex={-1}>{formatDateKey(selected, { weekday: "long", month: "long", day: "numeric" })}</h3>
              <p>
                {selected === today ? <span className="cal-is-today">Today</span> : null}
                {!error || bookedToday ? <span>{bookedToday ? `${bookedToday} booked` : loading && !bookings.length ? "Loading bookings" : "Nothing booked"}</span> : null}
                {zones.length === 1 ? <span title={zones[0]}>{appointmentTimezoneLabel(zones[0])}</span> : null}
              </p>
            </div>
            <div className="cal-day-actions">
              <button type="button" className="product-button primary" onClick={() => onDayClick?.(selectedDate || timezone ? localDateFromKey(selected) : null)} disabled={!onDayClick}>
                <LuPlus aria-hidden="true" /> Add booking
              </button>
              <button type="button" className="product-button quiet" onClick={() => openNote(null)}>Add note</button>
            </div>
          </header>

          {rows.length ? <div className="bk"><ul className="bk-list">{rows}</ul></div> : null}
          {noClients ? (
            <p className="cal-hint">
              <span>Add a client to book your first visit.</span>
              <button type="button" className="product-button" onClick={onClients}>Open clients</button>
            </p>
          ) : !bookedToday && next && !error ? (
            <p className="cal-hint">
              <span>{sentence(`Next is ${next.client || next.title}${next.timeKey ? ` at ${clockTime(next.timeKey)}` : ""}`)}</span>
              <button type="button" className="ui-link" onClick={() => { landOn.current = {}; select(next.dayKey); }}>
                Go to {formatDateKey(next.dayKey, { weekday: "long", month: "long", day: "numeric" })}
              </button>
            </p>
          ) : null}
        </section>
      </FlipScope>

      {opened ? (
        <Appointments
          user={user}
          leads={leads}
          setLeads={setLeads}
          saveLeads={saveLeads}
          appointmentFeed={appointmentFeed}
          opened={opened}
          onGone={() => dayTitle.current?.focus()}
        />
      ) : null}
      <NoteDialog open={noteOpen} note={noteEdited} day={noteDay} onSave={saveNote} onClose={() => setNoteOpen(false)} />
    </div>
  );
}

function NoteDialog({ open, note, day, onSave, onClose }) {
  return (
    <AppDialog open={open} onClose={onClose} className="bk-panel">
      <div className="ui-dialog-head">
        <div>
          <DialogTitle as="h2">{note ? "Edit note" : "Add note"}</DialogTitle>
          <p>{formatDateKey(day, { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
        <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
      </div>
      <NoteForm note={note} onSave={onSave} onClose={onClose} />
    </AppDialog>
  );
}

function NoteForm({ note, onSave, onClose }) {
  const [text, setText] = useState(note?.title || "");
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (text.trim()) onSave(text); }}>
      <div className="bk-body">
        <div className="ui-field">
          <label htmlFor="calendar-note">Note for the day</label>
          <textarea id="calendar-note" className="product-input" rows={5} data-autofocus value={text} onChange={(event) => setText(event.target.value)} aria-describedby="calendar-note-hint" />
          <p id="calendar-note-hint" className="ui-hint">Notes stay in this browser. Your team and your other devices don't see them.</p>
        </div>
      </div>
      <div className="ui-actions">
        <button type="submit" className="product-button primary bk-save" disabled={!text.trim()}>Save</button>
        <button type="button" className="product-button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

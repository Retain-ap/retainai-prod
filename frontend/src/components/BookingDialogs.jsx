import React, { useRef, useState } from "react";
import { DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import AppDialog from "./AppDialog";
import { addDaysToDateKey, dayKeyNow, formatDateKey } from "./appointmentDateTime";
import {
  BookingFields, BookingState, ConfirmationHint, clockTime, firstNameOf, focusFirstMissing, isAhead, lengthWords, missingFields, noEmailTo, sentence,
} from "./BookingParts";

// Every dialog here stays mounted and is told `open`, so it can leave the way it came.

function Shell({ open, saving, onClose, title, line, children }) {
  return (
    <AppDialog open={open} saving={saving} onClose={onClose} className="bk-panel">
      <div className="ui-dialog-head">
        <div>
          <DialogTitle as="h2">{title}</DialogTitle>
          {line ? <p>{line}</p> : null}
        </div>
        <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
      </div>
      {children}
    </AppDialog>
  );
}

/** Numbers a dialog's openings: as the key of its form, each one starts fresh, even one that came while the last was leaving. */
export function useOpening(open) {
  const [last, setLast] = useState({ open, count: 0 });
  if (last.open !== open) setLast({ open, count: last.count + (open ? 1 : 0) });
  return last.count;
}

/**
 * Runs a form's save and keeps what went wrong. `busy` stays on once it is
 * saved: the dialog is leaving, and pressing its button again must not save twice.
 * That button is never `disabled`, which would take the keyboard away from it.
 */
function useSave(saving, setSaving, onSave, fallback) {
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const save = async (values) => {
    setSaving(true);
    setProblem("");
    try {
      await onSave(values);
      setSaved(true);
    } catch (error) {
      setProblem(error?.message || fallback);
    } finally {
      setSaving(false);
    }
  };
  return { busy: saving || saved, problem, setProblem, save };
}

// The form may have been scrolled away from its top, where this is written.
const intoView = (problem) => problem?.scrollIntoView?.({ block: "nearest" });

const longDay = (dateKey) => formatDateKey(dateKey, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/**
 * Add a booking, or change one. `booking` is null for a new one. A booking that
 * was missed or cancelled is only shown.
 */
export function BookingDialog({ open, booking, start, focus, leads, user, timeZone, services, takenOn, fixedClient, started, canCancel, onSave, onClose, onComplete, onMissed, onReopen, onCancelBooking, onDelete }) {
  const [saving, setSaving] = useState(false);
  const opening = useOpening(open);
  const close = () => { if (!saving) onClose(); };
  const closed = Boolean(booking && ["cancelled", "no_show"].includes(booking.status));
  const done = booking?.status === "completed";
  return (
    <Shell
      open={open}
      saving={saving}
      onClose={close}
      title={booking ? booking.clientName : "Add booking"}
      line={booking && booking.status !== "scheduled" ? <BookingState status={booking.status} /> : null}
    >
      {closed ? (
        <>
          <div className="bk-body">
            <dl className="bk-facts">
              <dt>Service</dt><dd>{booking.title}</dd>
              <dt>Day</dt><dd>{longDay(booking.date)}</dd>
              {booking.time ? <><dt>Time</dt><dd>{clockTime(booking.time)}</dd></> : null}
              {booking.duration ? <><dt>Length</dt><dd>{lengthWords(booking.duration)}</dd></> : null}
              {booking.notes ? <><dt>Notes</dt><dd>{booking.notes}</dd></> : null}
            </dl>
          </div>
          <div className="ui-actions">
            <button type="button" className="product-button" onClick={close}>Close</button>
            <button type="button" className="product-button danger" onClick={() => onDelete(booking)}>Delete</button>
          </div>
        </>
      ) : (
        <BookingForm
          key={opening}
          start={start}
          leads={leads}
          user={user}
          saving={saving}
          setSaving={setSaving}
          onSave={onSave}
          saveWords={booking ? ["Save", "Saving"] : ["Add booking", "Adding"]}
          onClose={close}
          closeWord={booking ? "Close" : "Cancel"}
          fields={{ timeZone, services, focus: focus || (booking ? "" : start.leadId ? "service" : "client"), client: !fixedClient, moves: Boolean(booking) && !done }}
          takenOn={takenOn}
          sendsConfirmation={!booking}
        >
          {booking ? (
            <div className="bk-other">
              {done ? <button type="button" className="product-button quiet" disabled={saving} onClick={() => onReopen(booking)}>Mark as not complete</button>
                : started ? <button type="button" className="product-button quiet" disabled={saving} onClick={() => onComplete(booking)}>Mark as complete</button> : null}
              {started && !done ? <button type="button" className="product-button quiet" disabled={saving} onClick={() => onMissed(booking)}>Mark as no-show</button> : null}
              {canCancel && !done ? <button type="button" className="product-button quiet danger" disabled={saving} onClick={() => onCancelBooking(booking)}>Cancel booking</button> : null}
              <button type="button" className="product-button quiet danger" disabled={saving} onClick={() => onDelete(booking)}>Delete</button>
            </div>
          ) : null}
        </BookingForm>
      )}
    </Shell>
  );
}

// Where a clock time comes first and last on earth.
const FIRST_ZONE = "Pacific/Kiritimati";
const LAST_ZONE = "Etc/GMT+12";

/** The fields and their buttons. `onSave(form)` may throw: its message is shown here. */
export function BookingForm({ start, leads, user, saving, setSaving, onSave, saveWords, onClose, closeWord, fields = {}, takenOn, sendsConfirmation = false, children }) {
  const [form, setForm] = useState(start);
  const [first, setFirst] = useState(form);
  const [errors, setErrors] = useState({});
  const { busy, problem, setProblem, save } = useSave(saving, setSaving, onSave, "The booking could not be saved. Please try again.");
  const element = useRef(null);
  const lead = leads.find(({ id }) => form.leadId && String(id) === String(form.leadId));
  const ahead = isAhead(form.date, form.time, fields.timeZone);
  // Without the workspace's time zone, only what is so in every zone is said.
  const timed = Boolean(form.date && form.time);
  const past = timed && !(fields.timeZone ? ahead : isAhead(form.date, form.time, LAST_ZONE));
  const unsure = timed && !fields.timeZone && !past && !isAhead(form.date, form.time, FIRST_ZONE);
  const moved = Boolean(fields.moves) && (form.date !== first.date || form.time !== first.time);

  const change = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))));
  };
  // It opened before the workspace's time zone was known: suggested once it is.
  if (!first.time && start.time) {
    setFirst(start);
    if (form.date === first.date && !form.time) change({ date: start.date, time: start.time });
  }
  const submit = (event) => {
    event.preventDefault();
    if (busy) return;
    const missing = missingFields(form, fields.client);
    setErrors(missing);
    setProblem("");
    if (Object.keys(missing).length) {
      focusFirstMissing(element.current);
      return;
    }
    save(form);
  };

  return (
    <form ref={element} onSubmit={submit} noValidate>
      <div className="bk-body">
        {problem ? <p className="bk-error" role="alert" ref={intoView}>{problem}</p> : null}
        <BookingFields form={form} onChange={change} leads={leads} errors={errors} taken={takenOn?.(form.date) || []} {...fields} untold={moved && ahead ? noEmailTo(lead?.name) : ""} />
        {sendsConfirmation ? (
          <ConfirmationHint
            lead={lead}
            past={past}
            unsure={unsure}
            user={user}
          />
        ) : null}
        {children}
      </div>
      <div className="ui-actions">
        <button type="submit" className="product-button primary bk-save" aria-disabled={busy || undefined}>{saveWords[busy ? 1 : 0]}</button>
        <button type="button" className="product-button" onClick={onClose} disabled={saving}>{closeWord}</button>
      </div>
    </form>
  );
}

/** One question before a booking is cancelled or deleted. */
export function ConfirmDialog({ open, booking, action, onConfirm, onClose }) {
  const cancelling = action === "cancel";
  return (
    <Shell open={open} onClose={onClose} title={cancelling ? "Cancel this booking?" : "Delete this booking?"}>
      <div className="bk-body">
        <p className="bk-ask">
          <strong>{booking?.clientName}</strong>, {booking ? sentence(`${booking.title}, ${longDay(booking.date)}${booking.time ? ` at ${clockTime(booking.time)}` : ""}`) : ""}
        </p>
        <p className="bk-ask">
          {cancelling
            ? `It stays in History. ${noEmailTo(booking?.clientName)}`
            : "It disappears from the calendar and from History, and this can't be undone."}
        </p>
      </div>
      <div className="ui-actions">
        <button type="button" className="product-button danger" onClick={onConfirm}>{cancelling ? "Cancel booking" : "Delete booking"}</button>
        <button type="button" className="product-button" data-autofocus onClick={onClose}>Keep booking</button>
      </div>
    </Shell>
  );
}

const OUTCOMES = ["Completed", "Needs follow-up", "No-show"];

/** Straight after a visit: what to remember, saved to the booking and, with `toClient`, to the client. */
export function VisitNoteDialog({ open, booking, toClient, timeZone, weeks, onSave, onClose }) {
  const [saving, setSaving] = useState(false);
  const opening = useOpening(open);
  const close = () => { if (!saving) onClose(); };
  return (
    <Shell
      open={open}
      saving={saving}
      onClose={close}
      title={`How did it go with ${firstNameOf(booking?.clientName) || booking?.clientName || "your client"}?`}
      line={`What you write is saved ${toClient ? "to the client and " : ""}to this booking. Nothing is sent.`}
    >
      <VisitNoteForm key={opening} saveWord={toClient ? "Save to client" : "Save note"} visited={booking?.date} saving={saving} setSaving={setSaving} timeZone={timeZone} weeks={weeks} onSave={onSave} onClose={close} />
    </Shell>
  );
}

function VisitNoteForm({ saveWord, visited, saving, setSaving, timeZone, weeks, onSave, onClose }) {
  const [note, setNote] = useState({ outcome: "Completed", details: "", preferences: "", followUp: "", rebook: "" });
  const { busy, problem, save } = useSave(saving, setSaving, onSave, "The visit note could not be saved. Please try again.");
  const text = (key) => (event) => setNote((current) => ({ ...current, [key]: event.target.value }));
  const today = dayKeyNow(timeZone);
  const usual = addDaysToDateKey(visited, weeks * 7);
  // Counted from the visit, unless that day has already gone by.
  const suggested = usual > today ? usual : addDaysToDateKey(today, weeks * 7);
  const came = note.outcome !== "No-show";

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) save(note);
      }}
    >
      <div className="bk-body">
        {problem ? <p className="bk-error" role="alert" ref={intoView}>{problem}</p> : null}
        <div className="ui-field" role="group" aria-label="How the visit ended">
          <div className="bk-choices">
            {OUTCOMES.map((outcome) => (
              <button
                key={outcome}
                type="button"
                className="product-button"
                aria-pressed={note.outcome === outcome}
                onClick={() => setNote((current) => ({ ...current, outcome }))}
              >
                {outcome}
              </button>
            ))}
          </div>
        </div>
        <div className="ui-field">
          <label htmlFor="visit-details">{came ? "What was done" : "What happened"}</label>
          <textarea id="visit-details" className="product-input" rows={3} value={note.details} onChange={text("details")} />
        </div>
        <div className="ui-field">
          <label htmlFor="visit-preferences">Preferences to remember</label>
          <input id="visit-preferences" className="product-input" autoComplete="off" value={note.preferences} onChange={text("preferences")} />
        </div>
        <div className="ui-field">
          <label htmlFor="visit-follow-up">Follow-up</label>
          <input id="visit-follow-up" className="product-input" autoComplete="off" value={note.followUp} onChange={text("followUp")} placeholder="Call tomorrow, send care tips" />
        </div>
        <div className="ui-field">
          <label htmlFor="visit-rebook">Suggest their next visit around</label>
          <div className="bk-rebook">
            <input id="visit-rebook" className="product-input" type="date" value={note.rebook} onChange={text("rebook")} />
            <button type="button" className="product-button quiet" onClick={() => setNote((current) => ({ ...current, rebook: suggested }))}>
              {suggested === usual && visited !== today ? "After" : "In"} {weeks} weeks, {formatDateKey(suggested, { month: "short", day: "numeric" })}
            </button>
          </div>
        </div>
      </div>
      <div className="ui-actions">
        <button type="submit" className="product-button primary bk-save" aria-disabled={busy || undefined}>{busy ? "Saving" : saveWord}</button>
        <button type="button" className="product-button" onClick={onClose} disabled={saving}>Skip for now</button>
      </div>
    </form>
  );
}

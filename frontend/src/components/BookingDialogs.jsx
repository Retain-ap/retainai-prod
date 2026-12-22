import React, { useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { addDaysToDateKey, dayKeyNow, formatDateKey } from "./appointmentDateTime";
import {
  BookingFields, BookingState, ConfirmationHint, clockTime, firstNameOf, focusFirstMissing, lengthWords, missingFields,
} from "./BookingParts";

// Every dialog here stays mounted and is told `open`, so it can leave the way it
// came. Its contents are keyed by the caller, so each opening starts fresh.

function Shell({ open, onClose, title, line, children }) {
  return (
    <Dialog open={open} className="ui-dialog" onClose={onClose}>
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel bk-panel">
          <div className="ui-dialog-head">
            <div>
              <DialogTitle as="h2">{title}</DialogTitle>
              {line ? <p>{line}</p> : null}
            </div>
            <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
          </div>
          {children}
        </DialogPanel>
      </div>
    </Dialog>
  );
}

const longDay = (dateKey) => formatDateKey(dateKey, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/**
 * Add a booking, or change one. `booking` is null for a new one. A booking that
 * was missed or cancelled is only shown.
 */
export function BookingDialog({ open, booking, start, focus, leads, timeZone, services, takenOn, fixedClient, started, canCancel, onSave, onClose, onComplete, onMissed, onReopen, onCancelBooking, onDelete }) {
  const [saving, setSaving] = useState(false);
  const close = () => { if (!saving) onClose(); };
  const closed = Boolean(booking && ["cancelled", "no_show"].includes(booking.status));
  const done = booking?.status === "completed";
  return (
    <Shell
      open={open}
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
          start={start}
          leads={leads}
          saving={saving}
          setSaving={setSaving}
          onSave={onSave}
          saveWords={booking ? ["Save", "Saving"] : ["Add booking", "Adding"]}
          onClose={close}
          closeWord={booking ? "Close" : "Cancel"}
          fields={{ timeZone, services, focus: focus || (booking ? "" : "client"), client: !fixedClient, moves: Boolean(booking) && !done }}
          takenOn={takenOn}
          sendsConfirmation={!booking}
        >
          {booking ? (
            <div className="bk-other">
              {done ? <button type="button" className="product-button quiet" disabled={saving} onClick={() => onReopen(booking)}>Mark as not complete</button>
                : <button type="button" className="product-button quiet" disabled={saving} onClick={() => onComplete(booking)}>Mark as complete</button>}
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

/** The fields and their buttons. `onSave(form)` may throw: its message is shown here. */
export function BookingForm({ start, leads, saving, setSaving, onSave, saveWords, onClose, closeWord, fields = {}, takenOn, sendsConfirmation = false, children }) {
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState("");
  const element = useRef(null);

  const change = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))));
  };
  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const missing = missingFields(form);
    setErrors(missing);
    setProblem("");
    if (Object.keys(missing).length) {
      focusFirstMissing(element.current);
      return;
    }
    setSaving(true);
    try {
      await onSave(form);
    } catch (error) {
      setProblem(error?.message || "The booking could not be saved. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form ref={element} onSubmit={submit} noValidate>
      <div className="bk-body">
        {problem ? <p className="bk-error" role="alert">{problem}</p> : null}
        <BookingFields form={form} onChange={change} leads={leads} errors={errors} taken={takenOn?.(form.date) || []} {...fields} />
        {sendsConfirmation ? <ConfirmationHint lead={leads.find((lead) => form.leadId && String(lead.id) === String(form.leadId))} /> : null}
        {children}
      </div>
      <div className="ui-actions">
        <button type="submit" className="product-button primary bk-save" disabled={saving}>{saveWords[saving ? 1 : 0]}</button>
        <button type="button" className="product-button" onClick={onClose} disabled={saving}>{closeWord}</button>
      </div>
    </form>
  );
}

/** One question before a booking is cancelled or deleted. */
export function ConfirmDialog({ open, booking, action, onConfirm, onClose }) {
  const cancelling = action === "cancel";
  const name = firstNameOf(booking?.clientName) || "The client";
  return (
    <Shell open={open} onClose={onClose} title={cancelling ? "Cancel this booking?" : "Delete this booking?"}>
      <div className="bk-body">
        <p className="bk-ask">
          <strong>{booking?.clientName}</strong>, {booking?.title}, {booking ? longDay(booking.date) : ""}{booking?.time ? ` at ${clockTime(booking.time)}` : ""}.
        </p>
        <p className="bk-ask">
          {cancelling
            ? `It stays in History. ${name} won't get an email, so let them know yourself.`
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

/** Straight after a visit: what to remember, saved to the client and the booking. */
export function VisitNoteDialog({ open, booking, timeZone, weeks, onSave, onClose }) {
  const [saving, setSaving] = useState(false);
  const close = () => { if (!saving) onClose(); };
  return (
    <Shell
      open={open}
      onClose={close}
      title={`How did it go with ${firstNameOf(booking?.clientName) || booking?.clientName || "your client"}?`}
      line="What you write is saved to the client and to this booking. Nothing is sent."
    >
      <VisitNoteForm saving={saving} setSaving={setSaving} timeZone={timeZone} weeks={weeks} onSave={onSave} onClose={close} />
    </Shell>
  );
}

function VisitNoteForm({ saving, setSaving, timeZone, weeks, onSave, onClose }) {
  const [note, setNote] = useState({ outcome: "Completed", details: "", preferences: "", followUp: "", rebook: "" });
  const [problem, setProblem] = useState("");
  const text = (key) => (event) => setNote((current) => ({ ...current, [key]: event.target.value }));
  const suggested = addDaysToDateKey(dayKeyNow(timeZone), weeks * 7);
  const came = note.outcome !== "No-show";

  return (
    <form
      noValidate
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setProblem("");
        try {
          await onSave(note);
        } catch (error) {
          setProblem(error?.message || "The visit note could not be saved. Please try again.");
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="bk-body">
        {problem ? <p className="bk-error" role="alert">{problem}</p> : null}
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
              In {weeks} weeks, {formatDateKey(suggested, { month: "short", day: "numeric" })}
            </button>
          </div>
        </div>
      </div>
      <div className="ui-actions">
        <button type="submit" className="product-button primary bk-save" disabled={saving}>{saving ? "Saving" : "Save to client"}</button>
        <button type="button" className="product-button" onClick={onClose} disabled={saving}>Skip for now</button>
      </div>
    </form>
  );
}

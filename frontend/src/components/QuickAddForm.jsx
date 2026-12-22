import React, { useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { appointmentDateTimeParts, formatDateKey, localDateKey, timeKeyFromParts } from "./appointmentDateTime";
import { BookingForm, useOpening } from "./BookingDialogs";
import { DEFAULT_LENGTH } from "./BookingParts";
import { keepOnEscape } from "./FlipScope";
import "./product-system.css";

/**
 * Add a booking from a day on the calendar. Always mounted, so that it can
 * leave the way it came; `day` stays set until the next one opens.
 *
 * onSave gets { leadId, title, time }, and with `full` also { date, duration }
 * from the Day and Length fields. Only pass `full` when onSave stores both.
 */
export default function QuickAddForm({ open, day, leads, onSave, onCancel, timeZone, user, full = false }) {
  const [saving, setSaving] = useState(false);
  const opening = useOpening(open);
  const cancel = () => { if (!saving) onCancel(); };
  const date = day ? localDateKey(day) : "";

  return (
    <Dialog open={open} className="ui-dialog" onClose={cancel} onKeyDown={keepOnEscape(saving)}>
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel bk-panel">
          <div className="ui-dialog-head">
            <div>
              <DialogTitle as="h2">Add booking</DialogTitle>
              {full ? null : <p>{formatDateKey(date, { weekday: "long", month: "long", day: "numeric" })}</p>}
            </div>
            <button type="button" className="ui-close" onClick={cancel} aria-label="Close"><LuX aria-hidden="true" /></button>
          </div>
          <BookingForm
            key={opening}
            start={() => ({ leadId: "", title: "", date, time: soon(timeZone), duration: DEFAULT_LENGTH, notes: "" })}
            leads={leads}
            saving={saving}
            setSaving={setSaving}
            onSave={({ leadId, title, time, date: chosen, duration }) => onSave({ leadId, title, time, ...(full ? { date: chosen, duration } : {}) })}
            saveWords={["Add booking", "Adding"]}
            onClose={cancel}
            closeWord="Cancel"
            fields={{ timeZone, focus: "client", day: full, length: full, notes: false }}
            sendsConfirmation
            user={user}
          />
        </DialogPanel>
      </div>
    </Dialog>
  );
}

/** Half an hour from now, on the quarter: the soonest time someone is likely to book. */
export function soon(timeZone) {
  const next = new Date(Date.now() + 30 * 60 * 1000);
  next.setMinutes(Math.ceil(next.getMinutes() / 15) * 15, 0, 0);
  return timeKeyFromParts(appointmentDateTimeParts(next, timeZone)) || "09:00";
}

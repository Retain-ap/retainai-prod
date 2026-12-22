import React, { useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { appointmentDateTimeParts, timeKeyFromParts } from "./appointmentDateTime";
import "./product-system.css";

/**
 * Add an appointment from a day on the calendar. Always mounted, so that it can
 * leave the way it came; `day` stays set until the next one opens.
 */
export default function QuickAddForm({ open, day, leads, onSave, onCancel, timeZone }) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open={open} className="ui-dialog" onClose={() => { if (!saving) onCancel(); }}>
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel">
          <div className="ui-dialog-head">
            <DialogTitle as="h2">Add Appointment ({day?.toLocaleDateString()})</DialogTitle>
          </div>
          <Fields leads={leads} timeZone={timeZone} saving={saving} setSaving={setSaving} onSave={onSave} onCancel={onCancel} />
        </DialogPanel>
      </div>
    </Dialog>
  );
}

// Mounted with each opening, so every appointment starts from a blank form.
function Fields({ leads, timeZone, saving, setSaving, onSave, onCancel }) {
  const [leadId, setLeadId] = useState("");
  const [title, setTitle] = useState("");
  const [time, setTime] = useState(() => {
    const next = new Date(Date.now() + 30 * 60 * 1000);
    next.setMinutes(Math.ceil(next.getMinutes() / 15) * 15, 0, 0);
    return timeKeyFromParts(appointmentDateTimeParts(next, timeZone)) || "09:00";
  });

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
          await onSave({ leadId, title, time });
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="ui-field">
        <label htmlFor="quick-appointment-lead">Client</label>
        <select
          id="quick-appointment-lead"
          className="product-input"
          data-autofocus
          value={leadId}
          onChange={(event) => setLeadId(event.target.value)}
          required
        >
          <option value="">Select client</option>
          {leads.map((lead) => (
            <option value={lead.id} key={lead.id}>
              {lead.name}
            </option>
          ))}
        </select>
      </div>

      <div className="ui-field">
        <label htmlFor="quick-appointment-title">Title</label>
        <input
          id="quick-appointment-title"
          className="product-input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Appointment title"
          required
        />
      </div>

      <div className="ui-field">
        <label htmlFor="quick-appointment-time">Time</label>
        <input
          id="quick-appointment-time"
          className="product-input"
          type="time"
          value={time}
          onChange={(event) => setTime(event.target.value)}
          aria-describedby="quick-appointment-zone"
          required
        />
        <p id="quick-appointment-zone" className="ui-hint">Saved in {String(timeZone || "UTC").replace(/_/g, " ")}.</p>
      </div>

      <div className="ui-actions">
        <button type="submit" className="product-button primary" disabled={saving}>
          {saving ? "Adding…" : "Add"}
        </button>
        <button type="button" className="product-button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { isPlaceholder, withoutPlaceholder } from "./contactEmail";
import { contactUpdates } from "./contactUpdates";
import Tags from "./Tags";
import "./product-system.css";
import "./LeadModal.css";

/**
 * Add a client, or edit one. Can stay mounted and be given `open`, so that it
 * leaves the way it came; it keeps the client it was showing while it does.
 */
export default function LeadModal({ open = true, lead, tags, onClose, onSave }) {
  const [shown, setShown] = useState({ lead, visit: 0, open });
  if (open !== shown.open || (open && lead !== shown.lead)) {
    // Each opening starts a new form.
    setShown({ lead: open ? lead : shown.lead, visit: shown.visit + (open && !shown.open ? 1 : 0), open });
  }
  const changed = useRef(false);

  // Neither a stray press outside nor the cross may throw away what was typed.
  const dismiss = () => {
    if (changed.current && !window.confirm("Close without saving your changes?")) return;
    onClose?.();
  };

  return (
    <Dialog open={open} className="ui-dialog" onClose={dismiss}>
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel client-form-panel">
          <ClientForm
            key={`${shown.visit}-${shown.lead?.id || shown.lead?.email || ""}`}
            contact={shown.lead}
            tags={tags}
            onDismiss={dismiss}
            onCancel={onClose}
            // Enter pressed twice reaches the form again while it leaves.
            onSave={(next) => { if (open) onSave(next); }}
            changed={changed}
          />
        </DialogPanel>
      </div>
    </Dialog>
  );
}

function ClientForm({ contact, tags, onDismiss, onCancel, onSave, changed }) {
  const lead = withoutPlaceholder(contact);
  const [name, setName] = useState(lead?.name || "");
  const [email, setEmail] = useState(lead?.email || "");
  const [phone, setPhone] = useState(lead?.phone || "");
  const [birthday, setBirthday] = useState(lead?.birthday ? lead.birthday.slice(0, 10) : "");
  const [leadTags, setLeadTags] = useState(lead?.tags || []);
  const [note, setNote] = useState("");
  const savedUpdates = Array.isArray(lead?.updates) ? lead.updates : [];
  const notes = contactUpdates({ ...lead, updates: savedUpdates });

  const edited = name !== (lead?.name || "") || email !== (lead?.email || "") || phone !== (lead?.phone || "")
    || birthday !== (lead?.birthday ? lead.birthday.slice(0, 10) : "") || leadTags.join() !== (lead?.tags || []).join() || Boolean(note.trim());
  useEffect(() => { changed.current = edited; }, [changed, edited]);

  function handleSave(event) {
    event.preventDefault();
    const text = note.trim();
    onSave({
      ...(lead || {}),
      name,
      email,
      phone,
      birthday: birthday || undefined,
      tags: leadTags,
      ...(!lead && { createdAt: new Date().toISOString() }),
      updates: text
        ? [...savedUpdates, {
          id: window.crypto?.randomUUID?.() || `note_${Date.now()}_${Math.random()}`,
          type: "note",
          text,
          date: new Date().toISOString(),
          author: "user",
        }]
        : savedUpdates,
    });
  }

  return (
    <form className="client-form" onSubmit={handleSave}>
      <div className="ui-dialog-head">
        <DialogTitle as="h2">{lead ? "Edit client" : "Add client"}</DialogTitle>
        <button type="button" className="ui-close" onClick={onDismiss} aria-label="Close"><LuX aria-hidden="true" /></button>
      </div>

      <div className="client-form-fields">
        <div className="ui-field">
          <label htmlFor="client-name">Name</label>
          <input
            id="client-name"
            className="product-input"
            required={!lead || Boolean(lead.name)}
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
            autoCapitalize="words"
            data-autofocus
          />
        </div>
        <div className="client-form-pair" role="group" aria-describedby="client-reach-hint">
          <div className="ui-field">
            <label htmlFor="client-email">Email</label>
            <input
              id="client-email"
              className="product-input"
              type="email"
              required={!phone.trim()}
              value={email}
              autoComplete="off"
              onChange={(event) => {
                event.target.setCustomValidity(isPlaceholder(event.target.value) ? "Enter a real email address or use a phone number." : "");
                setEmail(event.target.value);
              }}
            />
          </div>
          <div className="ui-field">
            <label htmlFor="client-phone">Phone number</label>
            <input
              id="client-phone"
              className="product-input"
              type="tel"
              required={!email.trim()}
              pattern={email.trim() ? undefined : "(?:[^0-9]*[0-9]){7,}[^0-9]*"}
              title="Enter a phone number with at least 7 digits."
              value={phone}
              autoComplete="off"
              onChange={(event) => setPhone(event.target.value)}
            />
          </div>
        </div>
        <p id="client-reach-hint" className="ui-hint client-form-hint">Add an email, a phone number or both.</p>
        <div className="ui-field client-form-birthday">
          <label htmlFor="client-birthday">Birthday (optional)</label>
          <input id="client-birthday" className="product-input" type="date" value={birthday} onChange={(event) => setBirthday(event.target.value)} />
        </div>
        <div className="ui-field">
          <label htmlFor="client-new-note">Add a note (optional)</label>
          <textarea id="client-new-note" className="product-input" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
        {notes.length ? (
          <details className="client-form-notes">
            <summary>Earlier notes <span className="client-form-count">{notes.length}</span></summary>
            <ul>
              {notes.map((item, index) => (
                <li key={item.id || index}>
                  <p>{item.text}</p>
                  <span>{[item.type === "ai" ? "AI draft" : "", item.date ? new Date(item.date).toLocaleDateString(undefined, { dateStyle: "medium" }) : ""].filter(Boolean).join(", ")}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <Tags tags={tags} selected={leadTags} onChange={setLeadTags} />
      </div>

      <div className="ui-actions client-form-actions">
        <button type="submit" className="product-button primary">{lead ? "Save changes" : "Add client"}</button>
        <button type="button" className="product-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

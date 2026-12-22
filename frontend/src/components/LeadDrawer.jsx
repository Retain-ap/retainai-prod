import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle, Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { LuTrash2, LuX } from "react-icons/lu";
import { QRCodeSVG } from "qrcode.react";
import { apiUrl } from "../apiBase";
import { readLocal } from "../browserStorage";
import { createLeadsApi, leadKey, leadPatchChanges, saveFreshLeadChanges } from "../leadSync";
import { daysFromToday, plural, shortDay, visitState } from "../visitState";
import { getWorkspaceCapabilities } from "../workspaceIdentity";
import { withoutPlaceholder } from "./contactEmail";
import { contactUpdates } from "./contactUpdates";
import { followUpContext } from "./followUpContext";
import VisitLine from "./VisitLine";
import "./product-system.css";
import "./LeadDrawer.css";

const NOTES_SHOWN = 3;

function formatDateTime(value) {
  if (!value) return "";
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? String(value) : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function formatDay(value) {
  if (!value) return "";
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? String(value) : at.toLocaleDateString(undefined, { dateStyle: "medium" });
}

// A birthday is a day on the calendar, not an instant: read as one it moves
// back a day for everyone west of Greenwich.
function formatBirthday(value) {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || "")) || [];
  if (!year) return formatDay(value);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" });
}

// A number saved as one run of digits, written the way it is read here. One
// that was typed with its own spaces, or is from elsewhere, is left alone.
function formatPhone(value) {
  const [, area, exchange, line] = /^(?:\+?1)?([2-9]\d{2})(\d{3})(\d{4})$/.exec(String(value || "").trim()) || [];
  return area ? `(${area}) ${exchange}-${line}` : value;
}

const newId = (kind) => `${kind}_${Date.now()}_${Math.random().toString(16).slice(2)}`;

function normalizeReminder(r) {
  if (typeof r === "string") {
    return { id: newId("rem"), text: r, date: new Date().toISOString(), done: false };
  }
  return { id: r?.id || newId("rem"), text: r?.text || "", date: r?.date || new Date().toISOString(), done: !!r?.done };
}

const remindersOf = (lead) => (Array.isArray(lead?.reminders) ? lead.reminders.map(normalizeReminder) : []);
const updatesOf = (lead) => (Array.isArray(lead?.updates) ? lead.updates : []);

function getUserEmailFromStorage() {
  const storedUE = readLocal("userEmail");
  if (storedUE) return storedUE;

  try {
    const u = JSON.parse(readLocal("user") || "null");
    if (u?.org_id) return String(u.org_id).trim().toLowerCase();
    if (u?.email) return String(u.email).trim().toLowerCase();
  } catch {}

  return "";
}

const MOUSE = "(hover: hover) and (pointer: fine)";
/** True where a mouse is the main pointer: that computer usually can't place a call. */
function useMouse() {
  const [mouse, setMouse] = useState(() => Boolean(window.matchMedia?.(MOUSE)?.matches));
  useEffect(() => {
    const media = window.matchMedia?.(MOUSE);
    const sync = () => setMouse(media.matches);
    media?.addEventListener?.("change", sync);
    return () => media?.removeEventListener?.("change", sync);
  }, []);
  return mouse;
}

/** Call or text: a real link on a phone, a code to scan with one on a computer. */
function Reach({ label, href, phone, primary = false }) {
  const mouse = useMouse();
  const look = `product-button${primary ? " primary" : ""}`;
  if (!mouse) return <a className={look} href={href}>{label}</a>;
  return (
    <Popover className="client-reach">
      <PopoverButton className={look}>{label}</PopoverButton>
      <PopoverPanel transition className="client-code">
        <QRCodeSVG value={href} size={168} bgColor="transparent" fgColor="currentColor" title={`Code to ${label.toLowerCase()} ${formatPhone(phone)}`} />
        <p>Scan to {label.toLowerCase()} <b>{formatPhone(phone)}</b> from your phone.</p>
        <a className="ui-link" href={href}>{label} from this computer</a>
      </PopoverPanel>
    </Popover>
  );
}

/** Saves one field group of this client, and says so where it happened. */
function useSaved() {
  const [state, setState] = useState({ text: "", bad: false });
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = useCallback((text, bad = false) => {
    clearTimeout(timer.current);
    setState({ text, bad });
    if (text && !bad && !text.endsWith("…")) timer.current = setTimeout(() => setState({ text: "", bad: false }), 2400);
  }, []);
  return [state, say];
}

function Section({ title, note, children }) {
  const id = useId();
  return (
    <section className="client-section" aria-labelledby={id}>
      <div className="client-section-head">
        <h3 id={id}>{title}</h3>
        {note ? <span role={note.bad ? "alert" : "status"} className={note.bad ? "is-bad" : ""}>{note.text}</span> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The visits on their own scale, dates written under them. The scale fits the
 * last few visits, so the dates stay apart; an old last visit stretches it.
 */
function ClientLine({ item, today }) {
  const days = item.visitDates.map((day) => -daysFromToday(day, today));
  const last = days[days.length - 1] || 0;
  const recent = days[Math.max(0, days.length - 4)] || 0;
  const span = Math.max(last + 12, Math.min(136, Math.max(60, recent + 8)));
  return (
    <div className="client-line va-scale">
      <div className={`va${span > 136 ? " is-long" : ""}`} style={{ "--span": span }}>
        <span className="client-today" aria-hidden="true">Today</span>
        <VisitLine item={item} today={today} dates="always" />
      </div>
    </div>
  );
}

// The record of what was agreed. These words are the record: don't reword them.
const PERMISSION = {
  unknown: "Permission not recorded",
  confirmed: "Customer gave permission for marketing emails",
  withdrawn: "Do not send follow-up emails",
};

const GAP_FROM = {
  personal: (item) => `Measured over ${plural(item.completedVisits, "completed visit")}.`,
  personal_single: () => "From the one gap between 2 completed visits. More visits make it more reliable.",
  override: () => "You set this gap for this client.",
  workspace: () => "Only 1 completed visit so far, so this is the gap that's typical for your clients.",
  default: () => "Only 1 completed visit so far, so this gap is assumed until there are more.",
};

function Facts({ item, today, known }) {
  if (!known) return <p className="client-line-note">This client's visits are shown once your bookings have loaded.</p>;
  // No visits and none booked: that is one fact, not three empty ones.
  if (!item) {
    return (
      <p className="client-first">
        <strong>No completed visits yet.</strong> Mark this client's bookings complete and RetainAI learns how often they come in.
      </p>
    );
  }
  const visited = Boolean(item.completedVisits);
  const booked = item.bookedFor;
  return (
    <>
      <ClientLine item={item} today={today} />
      <dl className="client-facts">
        <div><dt>Last visit</dt><dd>{visited ? shortDay(item.lastVisit, today) : "None yet"}</dd></div>
        <div><dt>Usual gap</dt><dd>{visited ? plural(item.intervalDays, "day") : "Not known"}</dd></div>
        <div>
          <dt>{booked ? "Booked" : visited && item.daysUntilDue < 0 ? "Was expected" : "Next expected"}</dt>
          <dd>{booked ? (booked === today ? "Today" : shortDay(booked, today)) : visited ? shortDay(item.dueDate, today) : "Not known"}</dd>
        </div>
      </dl>
      <p className="client-line-note">
        {visited ? GAP_FROM[item.basis]?.(item) : "No completed visits yet. Mark this client's bookings complete and RetainAI learns how often they come in."}
      </p>
    </>
  );
}

/**
 * One client, from the right of any page. Stays mounted while it leaves: the
 * parent keeps passing the last client with open={false}.
 */
export default function LeadDrawer({ lead, open = true, onClose, ...rest }) {
  // A note or reminder still being written: a stray press must not lose it.
  const unsaved = useRef(false);
  const mayLeave = () => !unsaved.current || window.confirm("Close without saving what you wrote?");
  if (!lead) return null;
  return (
    <Dialog open={open} className="ui-dialog" onClose={() => { if (mayLeave()) onClose?.(); }}>
      <DialogBackdrop transition className="ui-dialog-scrim client-scrim" />
      <DialogPanel transition className="client-drawer">
        <Client key={lead.id || lead.email} lead={lead} onClose={onClose} unsaved={unsaved} mayLeave={mayLeave} {...rest} />
      </DialogPanel>
    </Dialog>
  );
}

function Client({
  lead: contact, visits = null, visitsKnown = true, today,
  onClose, onEdit, onDelete, onContacted, onDraftFollowUp, onOpenAppointments,
  onUpdateLead, onEmailPermissionChange, user, unsaved, mayLeave,
}) {
  const lead = useMemo(() => withoutPlaceholder(contact), [contact]);
  const [savedUpdates, setSavedUpdates] = useState(() => updatesOf(lead));
  const [reminders, setReminders] = useState(() => remindersOf(lead));
  const [permission, setPermission] = useState(lead);
  const [savingConsent, setSavingConsent] = useState(false);
  const [reminderNote, sayReminder] = useSaved();
  const [noteNote, sayNote] = useSaved();
  const [emailNote, sayEmail] = useSaved();
  const emailConsentStatus = permission?.email_opt_out ? "withdrawn" : (permission?.email_consent_status || "unknown");

  useEffect(() => {
    setSavedUpdates(updatesOf(lead));
    setReminders(remindersOf(lead));
    setPermission(lead);
  }, [lead]);

  const userEmail = useMemo(() => getUserEmailFromStorage() || lead?.owner || "", [lead?.owner]);

  const persistLeadPatch = useCallback(
    async (patch) => {
      const mergedLead = { ...lead, ...patch };

      if (typeof onUpdateLead === "function") {
        const result = await onUpdateLead(mergedLead, patch);
        if (result === false) throw new Error("Failed to save customer changes");
        return mergedLead;
      }

      if (!userEmail) throw new Error("Missing user email");

      // Without the dashboard: load the latest list, write only these fields
      // and save with its revision, so nothing changed elsewhere is lost.
      const result = await saveFreshLeadChanges(createLeadsApi(userEmail), [leadPatchChanges(lead, patch)]);
      if (result.conflicts.some(item => item.reason === "field_changed")) {
        throw new Error("Someone else changed this client. Review their changes and try again.");
      }
      if (result.conflicts.some((item) => item.reason === "missing")) {
        throw new Error("This customer was deleted elsewhere. Reload to see the current list.");
      }
      return result.leads.find((item) => leadKey(item) === leadKey(lead)) || mergedLead;
    },
    [lead, onUpdateLead, userEmail]
  );

  // ---------- notes ----------
  const notes = useMemo(
    () => contactUpdates({ ...lead, updates: savedUpdates })
      .map((note, index) => ({ note, index, at: Date.parse(note.date || note.created_at || "") || 0 }))
      .sort((a, b) => b.at - a.at || b.index - a.index)
      .map(({ note }) => note),
    [lead, savedUpdates]
  );
  const [allNotes, setAllNotes] = useState(false);
  const [writing, setWriting] = useState(false);
  const [noteText, setNoteText] = useState("");
  const noteButton = useRef(null);

  const stopWriting = () => {
    setWriting(false);
    setNoteText("");
    requestAnimationFrame(() => noteButton.current?.focus({ preventScroll: true }));
  };

  const saveNote = async (event) => {
    event.preventDefault();
    const text = noteText.trim();
    if (!text) return;
    const before = savedUpdates;
    const next = [...before, { id: newId("note"), type: "note", text, date: new Date().toISOString(), author: "user" }];
    setSavedUpdates(next);
    stopWriting();
    sayNote("Saving…");
    try {
      await persistLeadPatch({ updates: next, updated_at: new Date().toISOString() });
      sayNote("Note saved");
    } catch (error) {
      console.warn("Failed to save the note:", error);
      setSavedUpdates(before);
      setNoteText(text);
      setWriting(true);
      sayNote("Could not save the note", true);
    }
  };

  // ---------- reminders ----------
  const [newReminder, setNewReminder] = useState("");
  const [removed, setRemoved] = useState(null);
  const undoButton = useRef(null);
  const reminderList = useRef(null);
  useEffect(() => { if (removed) undoButton.current?.focus({ preventScroll: true }); }, [removed]);

  const persistReminders = async (next) => {
    const before = reminders;
    setReminders(next);
    sayReminder("Saving…");
    try {
      await persistLeadPatch({ reminders: next, updated_at: new Date().toISOString() });
      sayReminder("Reminders saved");
      return true;
    } catch (error) {
      console.warn("Failed to persist reminders:", error);
      setReminders(before);
      sayReminder("Could not save reminders", true);
      return false;
    }
  };

  const addReminder = async (event) => {
    event.preventDefault();
    const text = newReminder.trim();
    if (!text) return;
    setNewReminder("");
    setRemoved(null);
    const saved = await persistReminders([...reminders, { id: newId("rem"), text, date: new Date().toISOString(), done: false }]);
    if (!saved) setNewReminder((typed) => typed || text);
  };

  const removeReminder = async (reminder) => {
    const at = reminders.indexOf(reminder);
    setRemoved({ reminder, at });
    if (!(await persistReminders(reminders.filter((item) => item !== reminder)))) setRemoved(null);
  };

  const restoreReminder = () => {
    const { reminder, at } = removed;
    const next = [...reminders];
    next.splice(at, 0, reminder);
    setRemoved(null);
    persistReminders(next);
    requestAnimationFrame(() => reminderList.current?.querySelectorAll("input")[at]?.focus({ preventScroll: true }));
  };

  const toggleReminder = (reminder) =>
    persistReminders(reminders.map((item) => (item === reminder ? { ...item, done: !item.done } : item)));

  const isWriting = Boolean(noteText.trim() || newReminder.trim());
  useEffect(() => {
    unsaved.current = isWriting;
    return () => { unsaved.current = false; };
  }, [unsaved, isWriting]);

  // ---------- email permission ----------
  const customerUnsubscribed =
    !!permission?.email_opt_out && permission?.email_consent_source === "customer_unsubscribe_link";

  const updateEmailPermission = useCallback(
    async (nextStatus) => {
      if (
        customerUnsubscribed &&
        nextStatus !== "withdrawn" &&
        !window.confirm(
          "This customer unsubscribed using the link in your email. Only continue if they have given you new permission to email them."
        )
      ) {
        return;
      }
      setSavingConsent(true);
      sayEmail("Saving…");
      try {
        const response = await fetch(apiUrl("leads/email-permission"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            lead_id: lead.id || "", email: lead.email, status: nextStatus,
            previous: [emailConsentStatus, permission?.email_consent_updated_at || ""],
          }),
        });
        const result = await response.json();
        if ((response.ok || response.status === 409) && result.permission) {
          // Keep the confirmed address decision in the open contact while the
          // background reload fetches a new revision for ordinary contact saves.
          const current = {
            email_opt_out: false, email_consent_status: "unknown",
            email_consent_updated_at: "", email_consent_source: "",
            ...result.permission,
          };
          setPermission(current);
          onEmailPermissionChange?.(lead, current);
          window.dispatchEvent(new Event("leads:changed"));
        }
        if (!response.ok || !result.permission) {
          throw new Error(result.error || "Could not save email permission");
        }
        sayEmail("Email permission saved");
      } catch (error) {
        console.warn("Failed to save email permission:", error);
        sayEmail(error.message || "Could not save email permission", true);
      } finally {
        setSavingConsent(false);
      }
    },
    [customerUnsubscribed, emailConsentStatus, permission, lead, onEmailPermissionChange, sayEmail]
  );

  // ---------- history ----------
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useMemo(() => {
    const rows = [];
    const add = (title, date, detail = "") => date && rows.push({ title, date, detail });
    add("Client added", lead.createdAt || lead.created_at, lead.source ? `Source: ${lead.source}` : "");
    add("Last message sent", lead.last_outbound_at || lead.last_contacted);
    add("Client replied", lead.last_inbound_at || lead.last_reply_at);
    (lead.appointments || []).forEach((item) => add(`Appointment ${item.status || "scheduled"}`, item.start || item.date || item.created_at, item.service || item.notes || ""));
    (lead.invoice_events || lead.invoices || []).forEach((item) => add(`Invoice ${item.status || "updated"}`, item.created_at || item.date, item.amount ? `$${item.amount}` : ""));
    contactUpdates({ ...lead, updates: savedUpdates }).forEach((item) => add(item.type === "ai" ? "AI draft" : "Note added", item.date || item.created_at, item.text || ""));
    reminders.forEach((item) => add(item.done ? "Reminder completed" : "Reminder added", item.date, item.text));
    add("Details updated", lead.updated_at);
    return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [lead, reminders, savedUpdates]);

  // ---------- what can be done ----------
  const phone = lead.phone || lead.whatsapp || "";
  const canEmail = !!lead.email && !lead.email_delivery && emailConsentStatus === "confirmed";
  const canDraft = Boolean(onDraftFollowUp && lead.email && !lead.email_delivery && emailConsentStatus !== "withdrawn");
  const state = visitState(visits);
  const due = state === "late" || state === "soon";
  const mainAction = due ? (canDraft ? "draft" : phone ? "call" : "book") : state === "booked" ? "" : "book";
  const leave = (then) => {
    if (!mayLeave()) return;
    onClose?.();
    then?.();
  };

  const edit = () => { if (mayLeave()) onEdit?.(); };

  return (
    <>
      <header className="client-head">
        <DialogTitle as="h2">{lead.name || lead.email || "Unnamed client"}</DialogTitle>
        {onEdit ? <button type="button" className="product-button quiet" onClick={edit}>Edit</button> : null}
        <button type="button" className="ui-close" onClick={() => leave()} aria-label="Close" data-autofocus><LuX aria-hidden="true" /></button>
      </header>

      <div className="client-body">
        <Facts item={visits} today={today} known={visitsKnown} />

        {lead.email && emailConsentStatus === "withdrawn" ? (
          <p className="client-off">
            {customerUnsubscribed ? "This client unsubscribed from your emails." : "Follow-up emails are off for this client."}
            {phone ? " Call or text instead." : ""}
          </p>
        ) : null}

        <div className="client-actions">
          {canDraft ? (
            <button
              type="button"
              className={`product-button is-wide${mainAction === "draft" ? " primary" : ""}`}
              onClick={() => leave(() => onDraftFollowUp(lead, visits?.completedVisits ? followUpContext(visits) : ""))}
            >
              Draft follow-up
            </button>
          ) : null}
          {phone ? <Reach label="Call" href={`tel:${phone}`} phone={phone} primary={mainAction === "call"} /> : null}
          {phone ? <Reach label="Text" href={`sms:${phone.replace(/[^\d+]/g, "")}`} phone={phone} /> : null}
          {canEmail ? <a className="product-button" href={`mailto:${lead.email}`}>Email</a> : null}
          {onOpenAppointments ? (
            <button type="button" className={`product-button${mainAction === "book" ? " primary" : ""}`} onClick={() => leave(onOpenAppointments)}>Book</button>
          ) : null}
        </div>
        {onContacted && state !== "booked" && state !== "waiting" ? (
          <button type="button" className="product-button quiet client-contacted" onClick={() => leave(onContacted)}>Mark as contacted</button>
        ) : null}

        {lead.email && lead.email_delivery ? (
          <div role="status" className="ui-notice bad client-bounce">
            <span>
              <strong>Email isn't reaching this client</strong>
              <span>{lead.email_delivery.reason}</span>
              {lead.email_delivery.date ? <span>{formatDateTime(lead.email_delivery.date)}</span> : null}
            </span>
            {getWorkspaceCapabilities(user).isWorkspaceOwner ? (
              <button type="button" className="product-button" onClick={edit}>Correct email address</button>
            ) : null}
          </div>
        ) : null}

        <Section title="Notes" note={noteNote}>
          {writing ? (
            <form
              className="client-write"
              onSubmit={saveNote}
              onKeyDown={(event) => {
                // Escape leaves the note, not the client; and never loses what was typed.
                if (event.key !== "Escape") return;
                event.preventDefault();
                if (!noteText.trim()) stopWriting();
              }}
            >
              <label className="ui-sr" htmlFor="client-note">Note</label>
              <textarea
                id="client-note"
                className="product-input"
                rows={3}
                autoFocus
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                placeholder="What should you remember about this client?"
              />
              <div>
                <button type="submit" className="product-button" disabled={!noteText.trim()}>Save note</button>
                <button
                  type="button"
                  className="product-button quiet"
                  onClick={stopWriting}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              {notes.length ? null : <p className="client-none">No notes yet.</p>}
              <button type="button" ref={noteButton} className="ui-link" onClick={() => setWriting(true)}>Write a note</button>
            </>
          )}
          {notes.length ? (
            <ul className="client-notes">
              {(allNotes ? notes : notes.slice(0, NOTES_SHOWN)).map((note, index) => (
                <li key={note.id || `${note.date}-${index}`}>
                  <p>{note.text || "Empty note"}</p>
                  <span>{[note.type === "ai" ? "AI draft" : "", formatDay(note.date || note.created_at)].filter(Boolean).join(", ")}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {!allNotes && notes.length > NOTES_SHOWN ? (
            <button type="button" className="ui-link" onClick={() => setAllNotes(true)}>Show all {notes.length} notes</button>
          ) : null}
        </Section>

        <Section title="Reminders" note={reminderNote}>
          {reminders.length || removed ? (
            <ul className="client-reminders" ref={reminderList}>
              {reminders.length === 0 && removed ? <Removed removed={removed} button={undoButton} onUndo={restoreReminder} /> : null}
              {reminders.map((reminder, index) => (
                <React.Fragment key={reminder.id}>
                  {removed?.at === index ? <Removed removed={removed} button={undoButton} onUndo={restoreReminder} /> : null}
                  <li className={reminder.done ? "is-done" : ""}>
                    <label>
                      <input type="checkbox" checked={reminder.done} onChange={() => toggleReminder(reminder)} />
                      <span>
                        <span className="client-reminder-text">{reminder.text}</span>
                        <span className="client-when">Added {formatDay(reminder.date)}</span>
                      </span>
                    </label>
                    <button type="button" className="ui-close" onClick={() => removeReminder(reminder)} aria-label={`Delete reminder: ${reminder.text}`}>
                      <LuTrash2 aria-hidden="true" />
                    </button>
                  </li>
                  {removed && removed.at >= reminders.length && index === reminders.length - 1
                    ? <Removed removed={removed} button={undoButton} onUndo={restoreReminder} /> : null}
                </React.Fragment>
              ))}
            </ul>
          ) : <p className="client-none">No reminders yet. Add one so a follow-up isn't forgotten.</p>}
          <form className="client-add" onSubmit={addReminder}>
            <label className="ui-sr" htmlFor="client-reminder">New reminder</label>
            <input
              id="client-reminder"
              className="product-input"
              value={newReminder}
              onChange={(event) => setNewReminder(event.target.value)}
              placeholder="Add a reminder for this client"
              autoComplete="off"
            />
            <button type="submit" className="product-button">Add</button>
          </form>
        </Section>

        {lead.email ? (
          <Section title="Email permission" note={emailNote}>
            <div className="ui-field client-permission" data-status={emailConsentStatus} data-chosen={PERMISSION[emailConsentStatus]}>
              <label htmlFor="client-permission">Follow-up email status</label>
              <select
                id="client-permission"
                className="product-input"
                value={emailConsentStatus}
                disabled={savingConsent}
                onChange={(event) => updateEmailPermission(event.target.value)}
                aria-describedby="client-permission-note"
              >
                <option value="unknown" disabled={emailConsentStatus === "withdrawn"}>{PERMISSION.unknown}</option>
                <option value="confirmed">{PERMISSION.confirmed}</option>
                <option value="withdrawn">{PERMISSION.withdrawn}</option>
              </select>
            </div>
            {customerUnsubscribed ? (
              <p role="status" className="client-unsubscribed">
                This customer unsubscribed using the email link
                {permission.email_consent_updated_at ? ` on ${formatDateTime(permission.email_consent_updated_at)}` : ""}.
                Get new permission before emailing them again.
              </p>
            ) : null}
            <p id="client-permission-note" className="ui-hint">
              Permission applies to marketing emails from this business to this address, including birthday greetings and automated follow-ups.
            </p>
          </Section>
        ) : null}

        <Section title="Tags">
          {lead.tags?.length
            ? <ul className="client-tags">{lead.tags.map((tag) => <li key={tag}>{tag}</li>)}</ul>
            : <p className="client-none">No tags. Edit this client to add some.</p>}
        </Section>

        <Section title="Details">
          <dl className="client-details">
            <Detail label="Phone" value={formatPhone(phone)} />
            <Detail label="Email" value={lead.email} />
            <Detail label="Birthday" value={formatBirthday(lead.birthday)} />
            <Detail label="Owner" value={lead.owner || userEmail} />
            <Detail label="Last contacted" value={formatDateTime(lead.last_contacted)} none="Not recorded" />
            <Detail label="Added" value={formatDateTime(lead.createdAt || lead.created_at)} none="Not recorded" />
            <Detail label="Last updated" value={formatDateTime(lead.updated_at)} none="Not recorded" />
          </dl>
        </Section>

        <details className="client-history" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
          <summary>History <span className="client-count">{history.length}</span></summary>
          {!historyOpen ? null : history.length ? (
            <ol>
              {history.map((item, index) => (
                <li key={`${item.title}-${item.date}-${index}`}>
                  <strong>{item.title}</strong> <span className="client-when">{formatDateTime(item.date)}</span>
                  {item.detail ? <p>{item.detail}</p> : null}
                </li>
              ))}
            </ol>
          ) : <p className="client-none">Messages, appointments, invoices, notes and reminders will be listed here.</p>}
        </details>

        {onDelete ? (
          <div className="client-delete">
            <button type="button" className="product-button danger" onClick={onDelete}>Delete client</button>
          </div>
        ) : null}
      </div>
    </>
  );
}

function Detail({ label, value, none = "Not added" }) {
  return <div><dt>{label}</dt><dd className={value ? "" : "is-none"}>{value || none}</dd></div>;
}

/** Where a deleted reminder was, with the way back. */
function Removed({ removed, button, onUndo }) {
  return (
    <li className="is-removed">
      <span>Deleted “{removed.reminder.text}”.</span>
      <button type="button" ref={button} className="product-button quiet" onClick={onUndo}>Undo</button>
    </li>
  );
}

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle, Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { LuTrash2, LuX } from "react-icons/lu";
import { QRCodeSVG } from "qrcode.react";
import { apiUrl } from "../apiBase";
import { readLocal } from "../browserStorage";
import { createLeadsApi, leadKey, leadPatchChanges, sameValue, saveFreshLeadChanges } from "../leadSync";
import { daysFromToday, plural, shortDay, visitState } from "../visitState";
import { getWorkspaceCapabilities } from "../workspaceIdentity";
import { withoutPlaceholder } from "./contactEmail";
import { formatPhone } from "./clientText";
import { contactUpdates } from "./contactUpdates";
import { emailPermission, mayDraft, mayEmail } from "./emailPermission";
import { followUpContext } from "./followUpContext";
import { useNotify } from "./Notices";
import useDialog from "./useDialog";
import VisitLine from "./VisitLine";
import "./product-system.css";
import "./LeadDrawer.css";

const NOTES_SHOWN = 3;

function formatDateTime(value) {
  if (!value) return "";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return String(value);
  // A day without a time is that day, wherever it is read.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return at.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });
  return at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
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

// What could not be saved once its client was closed: it is back in the box the
// next time they are opened.
const kept = new Map();
const keep = (key, text) => kept.set(key, joined(kept.get(key), text));
const takeKept = (key) => {
  const text = kept.get(key) || "";
  kept.delete(key);
  return text;
};
const joined = (first, second, between = "\n") => [first, second].filter((text) => text?.trim()).join(between);

// The last note and reminder of a client that got no answer. They can be stored
// all the same, so the same words sent again soon are the same one, not a second one.
const unanswered = new Map();
const sentBefore = (key, text) => {
  const item = unanswered.get(key);
  unanswered.delete(key);
  return item?.text === text && Date.now() - Date.parse(item.date) < 15 * 60 * 1000 ? item : null;
};
const MAYBE_SAVED = "RetainAI could not be reached. This may already be saved, so check before trying again.";

const newId = (kind) => `${kind}_${Date.now()}_${Math.random().toString(16).slice(2)}`;

// Older reminders are stored without an id. Theirs has to be the same each time the client is read.
function normalizeReminder(r, index) {
  const id = r?.id || `rem-${index}`;
  if (typeof r === "string") {
    return { id, text: r, date: new Date().toISOString(), done: false };
  }
  return { id, text: r?.text || "", date: r?.date || new Date().toISOString(), done: !!r?.done };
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
 * Someone late is drawn the way Today draws the first person to write to.
 */
function ClientLine({ item, today }) {
  const days = item.visitDates.map((day) => -daysFromToday(day, today));
  const last = days[days.length - 1] || 0;
  const recent = days[Math.max(0, days.length - 4)] || 0;
  const span = Math.max(last + 12, Math.min(136, Math.max(60, recent + 8)));
  return (
    <div className="client-line va-scale">
      <div className={`va${span > 136 ? " is-long" : ""}${visitState(item) === "late" ? " is-lead" : ""}`} style={{ "--span": span }}>
        <span className="client-today" aria-hidden="true">Today</span>
        <VisitLine item={item} today={today} dates="always" />
      </div>
    </div>
  );
}

// The record of what was agreed. These words are the record: don't reword them.
const PERMISSION = {
  unknown: "Permission not recorded",
  confirmed: "Client gave permission for marketing emails",
  withdrawn: "Do not send follow-up emails",
};

const noGapYet = (item) => (item.completedVisits === 1 ? "Only 1 completed visit so far" : "Their completed visits show no usual gap yet");
const GAP_FROM = {
  personal: (item) => `Measured over ${plural(item.completedVisits, "completed visit")}.`,
  personal_single: (item) => `From the one gap between 2 ${item.completedVisits > 2 ? `of ${item.completedVisits} ` : ""}completed visits. More visits make it more reliable.`,
  override: () => "You set this gap for this client.",
  workspace: (item) => `${noGapYet(item)}, so this is the gap that's typical for your clients.`,
  default: (item) => `${noGapYet(item)}, so this gap is assumed until there are more.`,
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
  // The question to ask first while something here is not saved: a stray press must not lose it.
  const unsaved = useRef("");
  const mayLeave = () => !unsaved.current || window.confirm(unsaved.current);
  const dismiss = () => { if (mayLeave()) onClose?.(); };
  const shown = open && Boolean(lead);
  return (
    <Dialog {...useDialog(shown, dismiss)} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim client-scrim" />
      <DialogPanel transition className="client-drawer">
        {lead ? <Client key={lead.id || lead.email} lead={lead} open={open} onClose={onClose} unsaved={unsaved} mayLeave={mayLeave} {...rest} /> : null}
      </DialogPanel>
    </Dialog>
  );
}

function Client({
  lead: contact, open, visits = null, visitsKnown = true, today,
  onClose, onEdit, onDelete, onContacted, onDraftFollowUp, onAddBooking, onOpenAppointments,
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
  const emailConsentStatus = emailPermission(permission);
  const notify = useNotify();
  const name = lead.name || lead.email || "this client";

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
        if (result === false) throw new Error("Your changes could not be saved");
        return result?.id || result?.email ? result : mergedLead;
      }

      if (!userEmail) throw new Error("Missing user email");

      // Without the dashboard: load the latest list, write only these fields
      // and save with its revision, so nothing changed elsewhere is lost.
      const result = await saveFreshLeadChanges(createLeadsApi(userEmail), [leadPatchChanges(lead, patch)]);
      if (result.conflicts.some(item => item.reason === "field_changed")) {
        throw new Error("Someone else changed this client. Review their changes and try again.");
      }
      if (result.conflicts.some((item) => item.reason === "missing")) {
        throw new Error("This client was deleted elsewhere. Reload to see the current list.");
      }
      return result.leads.find((item) => leadKey(item) === leadKey(lead)) || mergedLead;
    },
    [lead, onUpdateLead, userEmail]
  );

  // On screen, a save that fails is said in its own section. Closed since, it is
  // said over the page.
  const here = useRef(false);
  const noteKey = `note ${userEmail} ${leadKey(lead)}`;
  const reminderKey = `reminder ${userEmail} ${leadKey(lead)}`;
  const failed = useCallback((error, say, text, later) => {
    if (error?.lost) window.dispatchEvent(new Event("leads:changed"));
    if (here.current) say(error?.lost ? MAYBE_SAVED : text, true);
    else notify(error?.lost ? `RetainAI could not be reached. Your last change for ${name} may already be saved, so check before trying again.` : later, { tone: "bad" });
  }, [notify, name]);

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
    const note = sentBefore(noteKey, text) || { id: newId("note"), type: "note", text, date: new Date().toISOString(), author: "user" };
    if (savedUpdates.some((item) => item.id === note.id)) {
      stopWriting();
      sayNote("Note saved");
      return;
    }
    const next = [...savedUpdates, note];
    setSavedUpdates(next);
    stopWriting();
    sayNote("Saving…");
    try {
      await persistLeadPatch({ updates: next, updated_at: new Date().toISOString() });
      sayNote("Note saved");
    } catch (error) {
      console.warn("Failed to save the note:", error);
      if (error?.kept) { sayNote(""); return; }
      setSavedUpdates((now) => now.filter((item) => item.id !== note.id));
      if (error?.lost) unanswered.set(noteKey, note);
      if (here.current) {
        setNoteText((typed) => joined(text, typed));
        setWriting(true);
      } else keep(noteKey, text);
      failed(error, sayNote, "Could not save the note", `The note for ${name} was not saved. Open their details again to save it.`);
    }
  };

  // ---------- reminders ----------
  const [newReminder, setNewReminder] = useState("");
  const [removed, setRemoved] = useState(null);
  const undoButton = useRef(null);
  const reminderList = useRef(null);
  const lastGone = useRef(null);
  const restoring = useRef(false);
  // Either the reminder is in the list or its Undo is, also when a save fails and puts the list back.
  const gone = removed && !reminders.some((item) => item.id === removed.reminder.id) ? removed : null;
  useEffect(() => {
    const pressed = gone && gone !== lastGone.current;
    if (gone) lastGone.current = gone;
    // In the list again without Undo: the delete was refused.
    else if (!restoring.current) setRemoved(null);
    // Otherwise only where the keyboard's place went with the one that left.
    if (!pressed && !document.activeElement?.matches("body, [role=dialog]")) return;
    const rows = [...(reminderList.current?.children || [])];
    const target = gone ? undoButton.current
      : rows.find((row) => row.dataset.reminder === lastGone.current?.reminder.id)?.querySelector("input");
    target?.focus({ preventScroll: true });
  }, [gone]);

  const persistReminders = async (next, later = `The change to the reminders for ${name} was not saved.`, added = null) => {
    const before = reminders;
    setReminders(next);
    sayReminder("Saving…");
    try {
      const stored = await persistLeadPatch({ reminders: next, updated_at: new Date().toISOString() });
      // Someone else changed them first and theirs were kept: the dashboard says so.
      if (!sameValue(remindersOf(stored), next)) {
        setReminders((now) => (now === next ? remindersOf(stored) : now));
        sayReminder("");
        return false;
      }
      sayReminder("Reminders saved");
      return true;
    } catch (error) {
      console.warn("Failed to persist reminders:", error);
      // The dashboard kept the change and offers to save it again: one owner, one notice.
      if (error?.kept) { sayReminder(""); return true; }
      setReminders((now) => (now === next ? before : now));
      failed(error, sayReminder, "Could not save reminders", later);
      if (error?.lost && added) unanswered.set(reminderKey, added);
      return false;
    }
  };

  const addReminder = async (event) => {
    event.preventDefault();
    const text = newReminder.trim();
    if (!text) return;
    setNewReminder("");
    setRemoved(null);
    const reminder = sentBefore(reminderKey, text) || { id: newId("rem"), text, date: new Date().toISOString(), done: false };
    if (reminders.some((item) => item.id === reminder.id)) {
      sayReminder("Reminders saved");
      return;
    }
    const saved = await persistReminders(
      [...reminders, reminder],
      `The reminder for ${name} was not saved. Open their details again to save it.`,
      reminder
    );
    if (saved) return;
    if (here.current) setNewReminder((typed) => joined(text, typed, " "));
    else keep(reminderKey, text);
  };

  const removeReminder = (reminder) => {
    setRemoved({ reminder, at: reminders.indexOf(reminder) });
    persistReminders(reminders.filter((item) => item !== reminder));
  };

  const restoreReminder = async () => {
    const next = [...reminders];
    next.splice(removed.at, 0, removed.reminder);
    restoring.current = true;
    if (await persistReminders(next)) setRemoved((now) => (now === removed ? null : now));
    restoring.current = false;
  };

  const toggleReminder = (reminder) =>
    persistReminders(reminders.map((item) => (item === reminder ? { ...item, done: !item.done } : item)));

  useEffect(() => {
    here.current = open;
    if (!open) return undefined;
    const note = takeKept(noteKey);
    const reminder = takeKept(reminderKey);
    if (note) {
      setNoteText((typed) => joined(note, typed));
      setWriting(true);
      sayNote("This note was not saved", true);
    }
    if (reminder) {
      setNewReminder((typed) => joined(reminder, typed, " "));
      sayReminder("This reminder was not saved", true);
    }
    return () => { here.current = false; };
  }, [open, noteKey, reminderKey, sayNote, sayReminder]);

  // ---------- email permission ----------
  const customerUnsubscribed =
    !!permission?.email_opt_out && permission?.email_consent_source === "customer_unsubscribe_link";

  // Chosen in the list, and saved with its own button: arrow keys walk through
  // the options, and none of them may be stored on the way.
  // It is about this address and the permission it has now: when either changes
  // on another device, the choice must not be saved for the new one.
  const [choice, setChoice] = useState("");
  const choiceFor = [lead.email, emailConsentStatus, permission?.email_consent_updated_at].join(" ");
  const [choiceMadeFor, setChoiceMadeFor] = useState(choiceFor);
  if (choiceMadeFor !== choiceFor) {
    setChoiceMadeFor(choiceFor);
    setChoice("");
  }
  const chosen = choice || emailConsentStatus;
  const permissionSelect = useRef(null);
  const question = noteText.trim() || newReminder.trim() ? "Close without saving what you wrote?"
    : chosen !== emailConsentStatus && !savingConsent ? "Close without saving the email permission?" : "";
  useEffect(() => {
    unsaved.current = question;
    return () => { unsaved.current = ""; };
  }, [unsaved, question]);

  const updateEmailPermission = useCallback(
    async (nextStatus) => {
      if (
        customerUnsubscribed &&
        nextStatus !== "withdrawn" &&
        !window.confirm(
          "This client unsubscribed using the link in your email. Only continue if they have given you new permission to email them."
        )
      ) {
        setChoice("");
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
        }).catch(() => { throw Object.assign(new Error(MAYBE_SAVED), { lost: true }); });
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
          setChoice("");
          onEmailPermissionChange?.(lead, current);
          window.dispatchEvent(new Event("leads:changed"));
        }
        if (!response.ok || !result.permission) {
          throw new Error(result.error || "Could not save email permission");
        }
        sayEmail("Email permission saved");
      } catch (error) {
        console.warn("Failed to save email permission:", error);
        failed(error, sayEmail, error.message || "Could not save email permission", `The email permission for ${name} was not saved.`);
      } finally {
        setSavingConsent(false);
      }
    },
    [customerUnsubscribed, emailConsentStatus, permission, lead, name, failed, onEmailPermissionChange, sayEmail]
  );

  // ---------- history ----------
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useMemo(() => {
    const rows = [];
    const add = (title, date, detail = "") => date && rows.push({ title, date, detail });
    add("Client added", lead.createdAt || lead.created_at, lead.source ? `Source: ${lead.source}` : "");
    add("Last message sent", lead.last_outbound_at || lead.last_contacted);
    add("Client replied", lead.last_inbound_at || lead.last_reply_at);
    (lead.appointments || []).forEach((item) => add(`Booking ${item.status || "scheduled"}`, item.start || item.date || item.created_at, item.service || item.notes || ""));
    (lead.invoice_events || lead.invoices || []).forEach((item) => add(`Invoice ${item.status || "updated"}`, item.created_at || item.date, item.amount ? `$${item.amount}` : ""));
    contactUpdates({ ...lead, updates: savedUpdates }).forEach((item) => add(item.type === "ai" ? "AI draft" : "Note added", item.date || item.created_at, item.text || ""));
    reminders.forEach((item) => add(item.done ? "Reminder completed" : "Reminder added", item.date, item.text));
    add("Details updated", lead.updated_at);
    return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  }, [lead, reminders, savedUpdates]);

  // ---------- what can be done ----------
  const phone = String(lead.phone || lead.whatsapp || "");
  const canEmail = mayEmail({ ...lead, ...permission });
  const canDraft = Boolean(onDraftFollowUp) && mayDraft({ ...lead, ...permission });
  const state = visitState(visits);
  const due = state === "late" || state === "soon";
  const mainAction = due ? (canDraft ? "draft" : phone ? "call" : "book") : state === "booked" ? "" : "book";
  const leave = (then) => {
    if (!mayLeave()) return;
    onClose?.();
    then?.();
  };

  const edit = () => { if (mayLeave()) onEdit?.(); };
  const book = () => leave(() => (onAddBooking ? onAddBooking(lead.id) : onOpenAppointments()));

  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
    }
  };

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
          {onAddBooking || onOpenAppointments ? (
            <button type="button" className={`product-button${mainAction === "book" ? " primary" : ""}`} onClick={book}>Book</button>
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
          {reminders.length || gone ? (
            <ul className="client-reminders" ref={reminderList}>
              {reminders.length === 0 && gone ? <Removed removed={gone} button={undoButton} onUndo={restoreReminder} /> : null}
              {reminders.map((reminder, index) => (
                <React.Fragment key={reminder.id}>
                  {gone?.at === index ? <Removed removed={gone} button={undoButton} onUndo={restoreReminder} /> : null}
                  <li className={reminder.done ? "is-done" : ""} data-reminder={reminder.id}>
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
                  {gone && gone.at >= reminders.length && index === reminders.length - 1
                    ? <Removed removed={gone} button={undoButton} onUndo={restoreReminder} /> : null}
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
            <div className="ui-field client-permission" data-status={chosen} data-chosen={PERMISSION[chosen]}>
              <label htmlFor="client-permission">Follow-up email status</label>
              <select
                id="client-permission"
                ref={permissionSelect}
                className="product-input"
                value={chosen}
                aria-disabled={savingConsent || undefined}
                onChange={(event) => { if (!savingConsent) setChoice(event.target.value); }}
                aria-describedby="client-permission-note"
              >
                <option value="unknown" disabled={emailConsentStatus === "withdrawn"}>{PERMISSION.unknown}</option>
                <option value="confirmed">{PERMISSION.confirmed}</option>
                <option value="withdrawn">{PERMISSION.withdrawn}</option>
              </select>
            </div>
            {chosen !== emailConsentStatus ? (
              <button
                type="button"
                className="product-button client-permission-save"
                aria-disabled={savingConsent || undefined}
                onClick={() => {
                  if (savingConsent) return;
                  // The button leaves once this is saved, so the keyboard goes back first.
                  permissionSelect.current?.focus({ preventScroll: true });
                  updateEmailPermission(chosen);
                }}
              >
                Save permission
              </button>
            ) : null}
            {customerUnsubscribed ? (
              <p role="status" className="client-unsubscribed">
                This client unsubscribed using the email link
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
          ) : <p className="client-none">Messages, bookings, invoices, notes and reminders will be listed here.</p>}
        </details>

        {onDelete ? (
          <div className="client-delete">
            <button type="button" className="product-button danger" aria-disabled={deleting || undefined} onClick={remove}>{deleting ? "Deleting" : "Delete client"}</button>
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

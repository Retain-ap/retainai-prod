import React, { Fragment, useEffect, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { inWords } from "../insights";
import { plural } from "../visitState";
import AppDialog from "./AppDialog";
import useDialog from "./useDialog";

// One RetainAI customer account, for the platform owner: the facts, a private
// note and everything that can be done to it. The console owns the requests.

/** "Dec 19, 3:41 PM", with the year when it isn't this one. */
export function when(value, time = true) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    ...(time ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

/** An address that breaks after its @ and dots, not in the middle of a name. */
export const Address = ({ children }) => (String(children).match(/[^@.]+[@.]?|[@.]/g) || []).map((part, index) => <Fragment key={index}>{index ? <wbr /> : null}{part}</Fragment>);

/**
 * A button that says what it is doing while it works, in the width of the
 * longer words. While something runs it ignores presses but keeps the keyboard's
 * place, which `disabled` would drop. `disabled` is for what can't be done yet.
 */
export function WorkButton({ now = false, waiting = false, label, during, icon = null, kind = "", type = "button", onPress, ...rest }) {
  const still = now || waiting;
  return (
    <button type={type} className={`product-button${kind ? ` ${kind}` : ""}`} aria-disabled={still || undefined} onClick={still ? (event) => event.preventDefault() : onPress} {...rest}>
      {icon}
      <span className="owner-doing">
        <span aria-hidden={now || undefined}>{label}</span>
        <span aria-hidden={!now || undefined}>{during}</span>
      </span>
    </button>
  );
}

const words = (value) => String(value || "unknown").replaceAll("_", " ");
const sentence = (value) => words(value).replace(/^./, (letter) => letter.toUpperCase());
// A few old accounts have a number for a name.
export const accountName = (account) => String(account.business || account.name || account.email);

const STATUS = {
  active: "Active",
  trial: "Trial",
  pending_payment: "Waiting for payment",
  past_due: "Payment past due",
  canceled: "Cancelled",
  suspended: "Suspended",
  archived: "Archived",
  deletion_pending: "Deletion scheduled",
};
const BILLING = { complimentary: "Nothing to pay", complimentary_revoked: "Nothing to pay", canceled: "Cancelled" };
// A trial date means nothing once the account is closed.
const CLOSED = new Set(["canceled", "suspended", "archived", "deletion_pending"]);
const TROUBLE = new Set(["past_due", "suspended", "deletion_pending", "inactive"]);

// An account stays active while Stripe retries its card. Only its billing says so.
const standing = (account) => (account.status === "active" && account.billing_status === "past_due" ? "past_due" : account.status);

export function AccountStatus({ account }) {
  const status = standing(account);
  return <strong className={`owner-status${TROUBLE.has(status) ? " bad" : ""}`}>{STATUS[status] || sentence(status)}</strong>;
}

/** The line under the status: what the account pays, or when that changes. */
export function accountTerms(account) {
  if (account.deletion_scheduled_for) return `On ${when(account.deletion_scheduled_for, false)}`;
  if (account.complimentary) return account.complimentary_expires_at ? `Free until ${when(account.complimentary_expires_at, false)}` : "Free, no end date";
  if (account.billing_status === "complimentary_revoked") return "Free access ended";
  if (account.trial_days_remaining > 0 && !CLOSED.has(account.status)) return `${plural(account.trial_days_remaining, "day")} of trial left`;
  if (account.status === "trial") return "Trial ended";
  return account.plan;
}

// The server's reasons, in the words the rest of the app uses.
const REASONS = {
  "Account access or billing needs attention": "Access or billing needs attention",
  "Account needs billing or access attention": "Access or billing needs attention",
  "No successful login recorded": "Nobody has logged in",
  "Signed up but has not logged in": "Nobody has logged in",
  "No contacts imported": "No clients yet",
  "No integrations connected": "Nothing connected",
};
export const reasonWords = (reason) => REASONS[reason] || reason;

const SERVICES = [["google", "Google"], ["stripe", "Stripe"], ["whatsapp", "WhatsApp"]];
export const connectedTo = (integrations = {}) => SERVICES.filter(([key]) => integrations?.[key]).map(([, name]) => name).join(", ") || "Nothing";

const SETUP = { profile: "business name", contacts: "clients", integration: "a connection", team: "a teammate" };
function setupWords(account) {
  const missing = Object.entries(account.onboarding_checks || {}).filter(([, done]) => !done).map(([key]) => SETUP[key] || words(key));
  return `${account.onboarding_score ?? 0}%${missing.length ? `, still missing ${inWords(missing)}` : ""}`;
}

/** Something that can be done, with what it does beside its button. */
function Action({ name, what, children }) {
  return (
    <li>
      <div><strong>{name}</strong><p>{what}</p></div>
      {children}
    </li>
  );
}

/** A button that asks for a typed confirmation before it does anything. */
function TypedAction({ label, phrase, confirm, disabled, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const trigger = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const id = `owner-confirm-${label.replace(/\W+/g, "-").toLowerCase()}`;
  if (!open) return <button type="button" ref={trigger} className="product-button danger" disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  const close = () => { setOpen(false); setTyped(""); };
  // Escape takes back the question, not the whole panel.
  const leave = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
  return (
    <form className="owner-confirm" onKeyDown={leave} onSubmit={(event) => { event.preventDefault(); if (typed.trim() === phrase) onConfirm(phrase); }}>
      <label htmlFor={id}>Type <b><Address>{phrase}</Address></b> to confirm</label>
      <input id={id} className="product-input" autoFocus autoComplete="off" autoCapitalize="none" spellCheck="false" value={typed} onChange={(event) => setTyped(event.target.value)} />
      <div className="ui-actions">
        <button type="submit" className="product-button danger" disabled={disabled || typed.trim() !== phrase}>{confirm}</button>
        <button type="button" className="product-button quiet" onClick={close}>Keep the account</button>
      </div>
    </form>
  );
}

function Account({ account, busy, error, done, onAction, onExport, onClose }) {
  const { email } = account;
  const [note, setNote] = useState(account.support_note || "");
  const outcome = useRef(null);
  // Archive, for one, takes its own button away. The keyboard goes to what happened.
  useEffect(() => {
    if (done && document.activeElement === document.body) outcome.current?.focus();
  }, [done]);
  const working = Boolean(busy);
  const doing = (action) => busy === `${email}:${action}`;
  const button = (action, label, during, { extra, danger } = {}) => (
    <WorkButton now={doing(action)} waiting={working} label={label} during={during} kind={danger ? "danger" : ""} onPress={() => onAction(email, action, extra)} />
  );
  const facts = [
    ["Status", <AccountStatus account={account} />],
    ["Plan", accountTerms(account)],
    ...(account.billing_status === standing(account) ? [] : [["Billing", BILLING[account.billing_status] || sentence(account.billing_status)]]),
    ["Recorded monthly revenue", account.subscription_mrr ? `${account.subscription_currency} $${account.subscription_mrr}` : "None recorded"],
    ["Last login", when(account.last_login)],
    ["Clients", account.lead_count],
    ["Teammates", account.team_count],
    ["Set up", setupWords(account)],
    ["Connected", connectedTo(account.integrations)],
    ["Email address", account.email_verified ? "Verified" : "Not verified"],
    ["Joined", when(account.created_at, false)],
  ];
  return (
    <>
      <div className="owner-panel-head">
        <div>
          <DialogTitle as="h2"><Address>{accountName(account)}</Address></DialogTitle>
          <p><Address>{email}</Address></p>
        </div>
        <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
      </div>
      <div className="owner-panel-body">
        {account.risk_reasons?.length ? (
          <div className="owner-reasons"><h3>Why it needs follow-up</h3><p>{account.risk_reasons.map(reasonWords).join(". ")}.</p></div>
        ) : null}
        <dl className="owner-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>

        {account.platform_owner ? (
          <p className="owner-locked">This is the platform owner's account. It can't be suspended, archived or deleted.</p>
        ) : (
          <form className="owner-note" onSubmit={(event) => { event.preventDefault(); onAction(email, "support_note", { note }); }}>
            <label htmlFor="owner-note">Private note</label>
            <p id="owner-note-hint" className="ui-hint">Only you see this. The customer does not.</p>
            <textarea id="owner-note" className="product-input" rows="3" maxLength="1000" aria-describedby="owner-note-hint" value={note} onChange={(event) => setNote(event.target.value)} />
            <WorkButton type="submit" now={doing("support_note")} waiting={working || note === (account.support_note || "")} label="Save note" during="Saving" />
          </form>
        )}

        <section aria-labelledby="owner-access">
          <h3 id="owner-access">{account.platform_owner ? "Data" : "Access"}</h3>
          <ul className="owner-actions">
            {account.platform_owner ? null : <>
              {account.status === "suspended" || account.status === "archived"
                ? account.billing_status === "complimentary_revoked" ? null : <Action name="Reactivate" what="Gives this account access again. Everyone has to log in again.">{button("reactivate", "Reactivate", "Reactivating")}</Action>
                : <Action name="Suspend" what="Signs everyone out and blocks access. You can reactivate it.">{button("suspend", "Suspend", "Suspending", { danger: true })}</Action>}
              {account.complimentary ? null : <Action name="Give 7 days of trial" what="Puts the account on a trial that ends 7 days from now, whatever its plan or status is today. Everyone has to log in again.">{button("extend_trial", "Give 7 days", "Saving", { extra: { days: 7 } })}</Action>}
              {account.complimentary ? <Action name="End free access" what="Suspends the account. You can restore free access.">{button("revoke_complimentary", "End free access", "Ending", { danger: true })}</Action> : null}
              {account.billing_status === "complimentary_revoked" ? <Action name="Restore free access" what="Gives the account free access again.">{button("restore_complimentary", "Restore", "Restoring")}</Action> : null}
              <Action name="Sign out all devices" what="Everyone on this account has to log in again.">{button("force_logout", "Sign out", "Signing out")}</Action>
            </>}
            <Action name="Download the account's data" what="A JSON file without passwords, access tokens or your private note.">
              <WorkButton now={doing("export")} waiting={working} label="Download" during="Preparing" onPress={() => onExport(email)} />
            </Action>
          </ul>
        </section>

        {account.platform_owner ? null : (
          <section aria-labelledby="owner-closing">
            <h3 id="owner-closing">Closing the account</h3>
            <ul className="owner-actions">
              {account.status === "deletion_pending" ? (
                <Action name="Deletion is scheduled" what={`Everything is deleted on ${when(account.deletion_scheduled_for, false)}.`}>{button("cancel_delete", "Cancel deletion", "Cancelling")}</Action>
              ) : <>
                {account.status === "archived" ? null : <Action name="Archive" what="Blocks access and keeps the data. You can reactivate it.">{button("archive", "Archive", "Archiving")}</Action>}
                <Action name="Delete in 14 days" what="You can cancel until then.">
                  <TypedAction label="Schedule deletion" phrase={email} confirm="Schedule deletion" disabled={working} onConfirm={() => onAction(email, "schedule_delete")} />
                </Action>
              </>}
              <Action name="Delete now" what="Cancels the subscription and removes the data for good. Download it first.">
                <TypedAction label="Delete now" phrase={`DELETE ${email}`} confirm="Delete for good" disabled={working} onConfirm={(confirmation) => onAction(email, "delete_now", { confirmation })} />
              </Action>
            </ul>
          </section>
        )}
      </div>
      <div className="owner-panel-foot">
        <p role="status" ref={outcome} tabIndex={-1}>{error ? "" : done}</p>
        {error ? <p role="alert" className="bad">{error}</p> : null}
      </div>
    </>
  );
}

/** Keep it mounted with `open`, so it leaves the way it came. */
export function AccountPanel({ open, account, ...rest }) {
  return (
    <Dialog {...useDialog(open, rest.onClose)} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <DialogPanel transition className="owner-panel">
        {account ? <Account key={account.email} account={account} {...rest} /> : null}
      </DialogPanel>
    </Dialog>
  );
}

// The server refuses an end date that is not in the future.
const tomorrow = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const BLANK = { email: "", password: "", name: "", business: "", business_type: "", expires_on: "" };

function NewAccount({ busy, error, onCreate, onClose }) {
  const [form, setForm] = useState(BLANK);
  const field = (key, label, props = {}, hint = "") => (
    <div className="ui-field">
      <label htmlFor={`owner-new-${key}`}>{label}</label>
      <input id={`owner-new-${key}`} className="product-input" value={form[key]} aria-describedby={hint ? `owner-new-${key}-hint` : undefined}
        onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} {...props} />
      {hint ? <p id={`owner-new-${key}-hint`} className="ui-hint">{hint}</p> : null}
    </div>
  );
  return (
    <form onSubmit={(event) => { event.preventDefault(); onCreate(form); }}>
      <div className="ui-dialog-head">
        <DialogTitle as="h2">Add a free account</DialogTitle>
        <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
      </div>
      <p className="ui-hint owner-new-about">For a tester you trust. No card, no trial and no payment. Give them the password yourself: it is never shown again.</p>
      {field("email", "Email address", { type: "email", required: true, autoComplete: "off" })}
      {field("password", "Temporary password", {
        type: "password",
        required: true,
        minLength: 12,
        maxLength: 256,
        pattern: "(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{12,256}",
        title: "Use 12 or more characters with uppercase and lowercase letters, a number, and a symbol.",
        autoComplete: "new-password",
      }, "12 or more characters, with upper and lower case letters, a number and a symbol.")}
      <div className="owner-new-pair">
        {field("name", "Name (optional)")}
        {field("business", "Business (optional)")}
        {field("business_type", "Business type (optional)", {}, "For example salon or coaching.")}
        {field("expires_on", "Access ends (optional)", { type: "date", min: tomorrow() }, "Leave empty for no end date.")}
      </div>
      <div className="ui-actions owner-new-actions">
        {error ? <div role="alert" className="ui-notice bad"><span>{error}</span></div> : null}
        <WorkButton type="submit" kind="primary" now={busy} label="Create free account" during="Creating" />
        <button type="button" className="product-button quiet" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export function NewAccountDialog({ open, onClose, ...rest }) {
  return (
    <AppDialog open={open} onClose={onClose}>
      <NewAccount onClose={onClose} {...rest} />
    </AppDialog>
  );
}

import React, { useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { inWords } from "../insights";
import { plural } from "../visitState";
import "./product-system.css";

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

const words = (value) => String(value || "unknown").replaceAll("_", " ");
const sentence = (value) => words(value).replace(/^./, (letter) => letter.toUpperCase());
export const accountName = (account) => account.business || account.name || account.email;

const STATUS = {
  active: "Active",
  trial: "Trial",
  pending_payment: "Waiting for payment",
  past_due: "Payment past due",
  suspended: "Suspended",
  archived: "Archived",
  deletion_pending: "Deletion scheduled",
};
const BILLING = { complimentary: "Nothing to pay", complimentary_revoked: "Nothing to pay", canceled: "Cancelled" };
const TROUBLE = new Set(["past_due", "suspended", "deletion_pending", "inactive"]);

export function AccountStatus({ account }) {
  return <strong className={`owner-status${TROUBLE.has(account.status) ? " bad" : ""}`}>{STATUS[account.status] || sentence(account.status)}</strong>;
}

/** The line under the status: what the account pays, or when that changes. */
export function accountTerms(account) {
  if (account.deletion_scheduled_for) return `On ${when(account.deletion_scheduled_for, false)}`;
  if (account.complimentary) return account.complimentary_expires_at ? `Free until ${when(account.complimentary_expires_at, false)}` : "Free, no end date";
  if (account.billing_status === "complimentary_revoked") return "Free access ended";
  if (account.trial_days_remaining > 0) return `${plural(account.trial_days_remaining, "day")} of trial left`;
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
  const id = `owner-confirm-${label.replace(/\W+/g, "-").toLowerCase()}`;
  if (!open) return <button type="button" className="product-button danger" disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  const close = () => { setOpen(false); setTyped(""); };
  return (
    <form className="owner-confirm" onSubmit={(event) => { event.preventDefault(); if (typed.trim() === phrase) onConfirm(phrase); }}>
      <label htmlFor={id}>Type <b>{phrase}</b> to confirm</label>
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
  const working = Boolean(busy);
  const doing = (action) => busy === `${email}:${action}`;
  const button = (action, label, during, { extra, danger } = {}) => (
    <button type="button" className={`product-button${danger ? " danger" : ""}`} disabled={working} onClick={() => onAction(email, action, extra)}>
      {doing(action) ? during : label}
    </button>
  );
  const facts = [
    ["Status", <AccountStatus account={account} />],
    ["Plan", accountTerms(account)],
    ...(account.billing_status === account.status ? [] : [["Billing", BILLING[account.billing_status] || sentence(account.billing_status)]]),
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
          <DialogTitle as="h2">{accountName(account)}</DialogTitle>
          <p>{email}</p>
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
            <button type="submit" className="product-button" disabled={working || note === (account.support_note || "")}>{doing("support_note") ? "Saving" : "Save note"}</button>
          </form>
        )}

        <section aria-labelledby="owner-access">
          <h3 id="owner-access">{account.platform_owner ? "Data" : "Access"}</h3>
          <ul className="owner-actions">
            {account.platform_owner ? null : <>
              {account.status === "suspended" || account.status === "archived"
                ? account.billing_status === "complimentary_revoked" ? null : <Action name="Reactivate" what="Gives everyone on this account access again.">{button("reactivate", "Reactivate", "Reactivating")}</Action>
                : <Action name="Suspend" what="Signs everyone out and blocks access. You can reactivate it.">{button("suspend", "Suspend", "Suspending", { danger: true })}</Action>}
              <Action name="Give 7 days of trial" what="The trial ends 7 days from now, whatever was left.">{button("extend_trial", "Give 7 days", "Saving", { extra: { days: 7 } })}</Action>
              {account.complimentary ? <Action name="End free access" what="Suspends the account. You can restore free access.">{button("revoke_complimentary", "End free access", "Ending", { danger: true })}</Action> : null}
              {account.billing_status === "complimentary_revoked" ? <Action name="Restore free access" what="Gives the account free access again.">{button("restore_complimentary", "Restore", "Restoring")}</Action> : null}
              <Action name="Sign out all devices" what="Everyone on this account has to log in again.">{button("force_logout", "Sign out", "Signing out")}</Action>
            </>}
            <Action name="Download the account's data" what="A JSON file without passwords or access tokens.">
              <button type="button" className="product-button" disabled={working} onClick={() => onExport(email)}>{doing("export") ? "Preparing" : "Download"}</button>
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
        <p role="status">{error ? "" : done}</p>
        {error ? <p role="alert" className="bad">{error}</p> : null}
      </div>
    </>
  );
}

/** Keep it mounted with `open`, so it leaves the way it came. */
export function AccountPanel({ open, account, ...rest }) {
  return (
    <Dialog open={open} onClose={rest.onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <DialogPanel transition className="owner-panel">
        {account ? <Account key={account.email} account={account} {...rest} /> : null}
      </DialogPanel>
    </Dialog>
  );
}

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
      {field("name", "Name")}
      {field("business", "Business")}
      {field("business_type", "Business type", {}, "For example salon, home services or coaching.")}
      {field("expires_on", "Access ends (optional)", { type: "date" })}
      <div className="ui-actions owner-new-actions">
        {error ? <div role="alert" className="ui-notice bad"><span>{error}</span></div> : null}
        <button type="submit" className="product-button primary" disabled={busy}>{busy ? "Creating" : "Create free account"}</button>
        <button type="button" className="product-button quiet" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

export function NewAccountDialog({ open, onClose, ...rest }) {
  return (
    <Dialog open={open} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel"><NewAccount onClose={onClose} {...rest} /></DialogPanel>
      </div>
    </Dialog>
  );
}

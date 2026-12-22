import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuChevronDown, LuChevronUp, LuDownload, LuPlus, LuRefreshCw, LuSearch } from "react-icons/lu";
import { apiUrl } from "../apiBase";
import { plural } from "../visitState";
import { AccountPanel, AccountStatus, Address, NewAccountDialog, WorkButton, accountName, accountTerms, connectedTo, reasonWords, when } from "./OwnerAccount";
import { useNotify } from "./Notices";
import TabMarker from "./TabMarker";
import PartnerLedger from "./PartnerLedger";
import "./product-system.css";

/** The server sends a sentence or a code such as "account_not_found". */
function plainError(data, fallback) {
  const text = data?.message || data?.error || "";
  if (!text) return fallback;
  return /\s/.test(text) ? text : `${text.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())}.`;
}

function failure(data, fallback) {
  const error = new Error(plainError(data, fallback));
  error.code = data?.error;
  return error;
}

async function ownerRequest(path, options = {}) {
  const response = await fetch(apiUrl(`owner/${path}`), {
    credentials: "include",
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw failure(data, `Request failed (${response.status}).`);
  return data;
}

async function saveFile(path, name, failed) {
  const response = await fetch(apiUrl(`owner/${path}`), { credentials: "include" });
  if (!response.ok) throw failure(await response.json().catch(() => ({})), failed);
  const href = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(href);
}

const TABS = [
  ["overview", "Overview"],
  ["accounts", "Accounts"],
  ["partners", "Partners"],
  ["health", "System health"],
  ["backups", "Backups"],
  ["audit", "Audit log"],
];

const STATUSES = [
  ["all", "Any status"],
  ["at_risk", "Needs follow-up"],
  ["active", "Active"],
  ["trial", "On trial"],
  ["pending_payment", "Waiting for payment"],
  ["past_due", "Payment past due"],
  ["canceled", "Cancelled"],
  ["suspended", "Suspended"],
  ["archived", "Archived"],
  ["deletion_pending", "Deletion scheduled"],
];
const hasStatus = (account, wanted) => {
  if (wanted === "all") return true;
  if (wanted === "at_risk") return Boolean(account.risk_reasons?.length);
  // The trial count includes everyone with trial days left, whatever their status.
  if (wanted === "trial") return account.status === "trial" || account.trial_days_remaining > 0;
  if (wanted === "past_due") return account.status === wanted || account.billing_status === wanted;
  // While Stripe retries a card the account is active, but it is labelled and counted as past due.
  if (wanted === "active") return account.status === wanted && account.billing_status !== "past_due";
  return account.status === wanted;
};

const SORTS = {
  name: (a, b) => accountName(a).localeCompare(accountName(b)),
  login: (a, b) => String(b.last_login || "").localeCompare(String(a.last_login || "")),
  clients: (a, b) => Number(b.lead_count || 0) - Number(a.lead_count || 0),
  setup: (a, b) => Number(b.onboarding_score || 0) - Number(a.onboarding_score || 0),
};

// Said at the foot of the account's panel. What takes it back is in the same place as the button that was pressed.
const DONE = {
  suspend: "Suspended. Everyone on this account is signed out.",
  reactivate: "Reactivated.",
  extend_trial: "The trial now ends in 7 days.",
  revoke_complimentary: "Free access ended. The account is suspended.",
  restore_complimentary: "Free access restored.",
  force_logout: "Everyone on this account is signed out.",
  support_note: "Note saved.",
  archive: "Archived. The data is kept.",
  schedule_delete: "Deletion scheduled. You can cancel it for 14 days.",
  cancel_delete: "Deletion cancelled.",
};

function daysAgo(value) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return "";
  const days = Math.floor((Date.now() - at) / 86400000);
  return days <= 0 ? "In the last day" : `${plural(days, "day")} ago`;
}

function Figure({ label, value, hint, onOpen }) {
  const inside = <><span>{label}</span><strong>{value ?? 0}</strong>{hint ? <small>{hint}</small> : null}</>;
  return onOpen
    ? <button type="button" className="metric-card" onClick={onOpen}>{inside}</button>
    : <div className="metric-card">{inside}</div>;
}

const NotLoaded = ({ what }) => <p className="owner-quiet">{what} could not be loaded. Refresh to try again.</p>;

const QUEUE_SHOWN = 8;

/** One line for the state of the service, the same on Overview and System health. */
function healthWords(health) {
  const checks = health?.diagnostics || [];
  const failing = checks.filter((item) => !item.ok).length;
  if (failing) return `${plural(failing, "check")} to fix`;
  // Checks without an entry of their own, such as whether a backup exists.
  const others = health?.ok === false ? Object.entries(health.checks || {}).filter(([, ok]) => !ok).map(([key]) => key.replaceAll("_", " ")) : [];
  if (others.length) return `Not ready: ${others.join(", ")}`;
  return checks.length ? "Everything is working" : "No checks reported";
}

function Overview({ overview, queue, accounts, health, backups, missing, loading, onShow, onOpenAccount, onTab }) {
  const revenue = Object.entries(overview.recorded_mrr || {}).map(([currency, amount]) => `${currency} $${amount}`).join(", ");
  const connected = overview.integrations || {};
  return (
    <>
      <div className="metric-grid owner-figures">
        <Figure label="Accounts" value={overview.accounts_total} hint={overview.recent_signups ? `${overview.recent_signups} joined in the last 7 days` : "None joined in the last 7 days"} onOpen={() => onShow("all")} />
        <Figure label="Active" value={overview.active_accounts} onOpen={() => onShow("active")} />
        <Figure label="On trial" value={overview.trials} onOpen={() => onShow("trial")} />
        <Figure label="Payment past due" value={overview.past_due} hint={overview.suspended ? `${overview.suspended} suspended` : ""} onOpen={() => onShow("past_due")} />
      </div>
      <div className="owner-overview">
        <section aria-labelledby="owner-queue">
          <h2 id="owner-queue">{missing.includes("follow-up list") ? "Accounts to follow up" : queue.length ? `${plural(queue.length, "account")} to follow up` : "No accounts to follow up"}</h2>
          {queue.length ? (
            <ul className="owner-queue">
              {queue.slice(0, QUEUE_SHOWN).map((item) => (
                <li key={item.email}>
                  {/* The panel needs the account itself, which can fail to load on its own. */}
                  {accounts.some((account) => account.email === item.email)
                    ? <button type="button" className="owner-account-link" aria-haspopup="dialog" onClick={() => onOpenAccount(item.email)}><Address>{accountName(item)}</Address></button>
                    : <strong className="owner-account-name"><Address>{accountName(item)}</Address></strong>}
                  <AccountStatus account={item} />
                  <p>{(item.reasons || []).map(reasonWords).join(". ")}.</p>
                </li>
              ))}
            </ul>
          ) : null}
          {queue.length > QUEUE_SHOWN ? <button type="button" className="ui-link" onClick={() => onShow("at_risk")}>See all {queue.length} accounts</button> : null}
          {queue.length || loading ? null : missing.includes("follow-up list") ? <NotLoaded what="The list" /> : <p className="owner-quiet">An account appears here when its payment fails, or when it has no login, no clients or nothing connected.</p>}
        </section>
        <section aria-labelledby="owner-platform">
          <h2 id="owner-platform">Platform</h2>
          <dl className="owner-facts">
            {health ? <div><dt>System health</dt><dd><button type="button" className="ui-link" onClick={() => onTab("health")}>{healthWords(health)}</button></dd></div> : null}
            <div><dt>Latest backup</dt><dd><button type="button" className="ui-link" onClick={() => onTab("backups")}>{backups[0] ? when(backups[0].created_at) : missing.includes("backups") ? "Could not be loaded" : "None yet"}</button></dd></div>
            <div><dt>Recorded monthly revenue</dt><dd>{revenue || "None recorded from Stripe yet"}</dd></div>
            <div><dt>Clients in all accounts</dt><dd>{overview.contacts_total ?? 0}</dd></div>
            <div><dt>Mostly set up</dt><dd>{overview.onboarded_accounts ?? 0} of {overview.accounts_total ?? 0}. The average is {overview.average_onboarding ?? 0}%.</dd></div>
            <div><dt>Connected</dt><dd>Google {connected.google || 0}, Stripe {connected.stripe || 0}, WhatsApp {connected.whatsapp || 0}</dd></div>
          </dl>
        </section>
      </div>
    </>
  );
}

function SortHeader({ id, sort, onSort, className = "", children }) {
  const on = sort.by === id;
  const Icon = on && sort.reverse ? LuChevronUp : LuChevronDown;
  return (
    <th scope="col" className={className} aria-sort={on ? (sort.reverse === (id === "name") ? "descending" : "ascending") : undefined}>
      <button type="button" className={on ? "is-on" : ""} onClick={() => onSort({ by: id, reverse: on ? !sort.reverse : false })}>{children}<Icon aria-hidden="true" /></button>
    </th>
  );
}

function Accounts({ accounts, status, onStatus, missing, loading, onOpenAccount, onAdd }) {
  const [query, setQuery] = useState("");
  const [service, setService] = useState("all");
  const [sort, setSort] = useState({ by: "", reverse: false });
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = accounts.filter((item) =>
      (!needle || `${item.business} ${item.name} ${item.email} ${item.status}`.toLowerCase().includes(needle))
      && hasStatus(item, status)
      && (service === "all" || Boolean(item.integrations?.[service])));
    if (!sort.by) return list;
    list.sort(SORTS[sort.by]);
    return sort.reverse ? list.reverse() : list;
  }, [accounts, query, status, service, sort]);
  const clients = shown.reduce((sum, item) => sum + Number(item.lead_count || 0), 0);
  const follow = shown.filter((item) => item.risk_reasons?.length).length;
  const search = useRef(null);
  const filtered = Boolean(query.trim()) || status !== "all" || service !== "all";
  return (
    <>
      <div className="owner-filter-bar">
        <div className="owner-search">
          <LuSearch aria-hidden="true" />
          <input ref={search} type="search" className="product-input" aria-label="Search accounts" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search accounts" />
        </div>
        <select className="product-input" value={status} onChange={(event) => onStatus(event.target.value)} aria-label="Status">
          {STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className="product-input" value={service} onChange={(event) => setService(event.target.value)} aria-label="Connected to">
          <option value="all">Any connection</option>
          <option value="google">Google</option>
          <option value="stripe">Stripe</option>
          <option value="whatsapp">WhatsApp</option>
        </select>
        <button type="button" className="product-button primary" aria-haspopup="dialog" onClick={onAdd}><LuPlus aria-hidden="true" /> Add free account</button>
      </div>
      <p className="owner-account-summary" role="status">{shown.length ? `${plural(shown.length, "account")} with ${plural(clients, "client")}. ${follow === 0 ? "None need" : follow === 1 ? "1 needs" : `${follow} need`} follow-up.` : loading || !filtered || missing.includes("accounts") ? "" : <span className="ui-sr">No accounts match.</span>}</p>
      {shown.length ? (
        <table className="owner-table owner-accounts">
          <thead>
            <tr>
              <SortHeader id="name" sort={sort} onSort={setSort}>Account</SortHeader>
              <th scope="col">Status</th>
              <SortHeader id="login" sort={sort} onSort={setSort} className="is-wide">Last login</SortHeader>
              <SortHeader id="clients" sort={sort} onSort={setSort} className="is-number is-wide">Clients</SortHeader>
              <SortHeader id="setup" sort={sort} onSort={setSort} className="is-number is-wide">Set up</SortHeader>
              <th scope="col" className="is-widest">Connected</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((account) => (
              <tr key={account.email}>
                <td>
                  <button type="button" className="owner-account-link" aria-haspopup="dialog" onClick={() => onOpenAccount(account.email)}><Address>{accountName(account)}</Address></button>
                  <small>{accountName(account) === account.email ? "No business name yet" : <Address>{account.email}</Address>}</small>
                </td>
                <td><AccountStatus account={account} /><small>{account.platform_owner ? "Platform owner" : accountTerms(account)}</small></td>
                <td className="is-wide">{when(account.last_login, false)}<small>{daysAgo(account.last_login)}</small></td>
                <td className="is-number is-wide">{account.lead_count}</td>
                <td className="is-number is-wide">{account.onboarding_score ?? 0}%</td>
                <td className="is-widest">{connectedTo(account.integrations)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : missing.includes("accounts") ? <NotLoaded what="The accounts" /> : (
        <div className="owner-empty-state">
          <strong>{loading ? "Loading accounts" : filtered ? "No accounts match" : "No accounts yet"}</strong>
          {!loading && filtered ? <button type="button" className="product-button" onClick={() => { setQuery(""); setService("all"); onStatus("all"); search.current?.focus(); }}>Show every account</button> : null}
          {!loading && !filtered ? <p>Accounts appear here when someone signs up, or when you add a free one.</p> : null}
        </div>
      )}
    </>
  );
}

/** The server's detail, with a bare timestamp or a number of seconds written as a date. */
function checkDetail(text = "") {
  const seconds = /^Online for (\d+) seconds$/.exec(text);
  if (seconds) return `Online since ${when(Date.now() - seconds[1] * 1000)}`;
  if (/^\d{4}-\d\d-\d\dT/.test(text)) return when(text);
  return text.replaceAll(" \u00b7 ", ", ").replace(/(\d+) saved connection\(s\)/, (_, count) => plural(Number(count), "saved connection"));
}

const TEMPLATE = { ok: "Ready", fixed: "Updated", missing: "Needs the address footer", failed: "Update failed", unreadable: "Couldn't be read" };

function Health({ health, templates, busy, error, missing, onTemplates }) {
  const checks = [...(health?.diagnostics || [])].sort((a, b) => Number(a.ok) - Number(b.ok));
  const activity = health?.activity || {};
  const updated = templates?.templates?.every((row) => row.status === "ok" || row.status === "fixed");
  return (
    <>
      {health ? (
        <section aria-labelledby="owner-checks">
          <h2 id="owner-checks">{healthWords(health)}</h2>
          <ul className="system-checks">
            {checks.map((item) => (
              <li className={`system-check ${item.ok ? "ok" : "missing"}`} key={item.key}>
                <strong>{item.label}</strong>
                <b>{item.ok ? "Ready" : "Needs attention"}</b>
                <span>{checkDetail(item.detail)}{!item.ok && item.action ? <em>{item.action}</em> : null}</span>
              </li>
            ))}
          </ul>
          <h3>Recent activity</h3>
          <dl className="owner-facts is-across">
            <div><dt>Last WhatsApp message sent</dt><dd>{when(activity.last_outgoing_whatsapp)}</dd></div>
            <div><dt>Last WhatsApp event received</dt><dd>{when(activity.last_incoming_webhook)}</dd></div>
            <div><dt>Last reply matched to a client</dt><dd>{when(activity.last_matched_reply)}</dd></div>
            <div><dt>Replies without a client</dt><dd>{activity.unmatched_reply_count || 0}</dd></div>
            <div><dt>Automations running</dt><dd>{activity.automation_active_runs || 0}</dd></div>
            <div><dt>Automations that failed</dt><dd>{activity.automation_failed_runs || 0}</dd></div>
          </dl>
          {health.deployment ? <p className="owner-quiet">Running version <code>{health.deployment}</code></p> : null}
        </section>
      ) : missing.includes("system health") ? <NotLoaded what="The checks" /> : null}
      <section className="owner-next" aria-labelledby="owner-email-templates">
        <h2 id="owner-email-templates">Customer email templates</h2>
        <p className="product-card-copy">Canada&apos;s anti-spam law requires each customer email to show the business&apos;s mailing address and contact. Check the customer templates, including appointment confirmations, then update any that miss the sender details or the unsubscribe link. The previous version stays in SendGrid so you can go back.</p>
        <div className="ui-actions">
          <WorkButton now={busy === "templates:check"} waiting={Boolean(busy)} label="Check templates" during="Checking" onPress={() => onTemplates(false)} />
          <WorkButton now={busy === "templates:update"} waiting={Boolean(busy)} disabled={!templates || updated} label="Update templates" during="Updating" onPress={() => onTemplates(true)} />
        </div>
        {error ? <p role="alert" className="ui-notice bad">{error}</p> : null}
        {templates ? (
          <ul className="system-checks" aria-live="polite">
            {(templates.templates || []).map((row) => (
              <li key={row.template_id} className={`system-check ${row.status === "ok" || row.status === "fixed" ? "ok" : "missing"}`}>
                <strong>{row.label}</strong><b>{TEMPLATE[row.status] || row.status}</b><span>{row.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </>
  );
}

function Backups({ backups, checks, busy, error, missing, onCreate, onVerify, onDownload }) {
  return (
    <section aria-labelledby="owner-backups">
      <div className="product-card-header">
        <div>
          <h2 id="owner-backups">{backups[0] ? `Last backup ${when(backups[0].created_at)}` : missing.includes("backups") ? "Backups" : "No backup yet"}</h2>
          <p className="product-card-copy">One a day, kept on the same Render disk as the data. Only you can download them. Archives are not encrypted on the disk. To be safe if the disk is lost, follow docs/BACKUP_AND_RESTORE.md: verify, download, seal with a passphrase and keep copies off Render.</p>
        </div>
        <WorkButton kind="primary" now={busy === "backup:create"} waiting={Boolean(busy)} label="Create backup now" during="Creating" onPress={onCreate} />
      </div>
      {error ? <p role="alert" className="ui-notice bad">{error}</p> : null}
      {backups.length ? (
        <ul className="owner-backups">
          {backups.map((backup) => {
            const check = checks[backup.name];
            return (
              <li key={backup.name}>
                <div>
                  <strong>{when(backup.created_at)}</strong>
                  <small>{(backup.bytes / 1024 / 1024).toFixed(2)} MB, {backup.name}</small>
                  <small>SHA-256 starts {backup.sha256.slice(0, 12)}</small>
                  {check ? <small className={`backup-check ${check.ok ? "ok" : "failed"}`} role="status">{check.text}</small> : null}
                </div>
                <WorkButton now={busy === `verify:${backup.name}`} waiting={Boolean(busy)} label="Verify" during="Verifying" onPress={() => onVerify(backup.name)} />
                <WorkButton now={busy === `backup:${backup.name}`} waiting={Boolean(busy)} icon={<LuDownload aria-hidden="true" />} label="Download" during="Preparing" onPress={() => onDownload(backup.name)} />
              </li>
            );
          })}
        </ul>
      ) : missing.includes("backups") ? <NotLoaded what="The backups" /> : <p className="owner-quiet">Create the first one now. Daily backups need RUN_SCHEDULER=1 on the server.</p>}
    </section>
  );
}

// The server's names for what was done, as someone would say them.
const DEEDS = {
  suspend: "Account suspended",
  reactivate: "Account reactivated",
  archive: "Account archived",
  extend_trial: "Trial given",
  revoke_complimentary: "Free access ended",
  restore_complimentary: "Free access restored",
  complimentary_account_created: "Free account added",
  force_logout: "All devices signed out",
  support_note: "Private note saved",
  schedule_delete: "Deletion scheduled",
  cancel_delete: "Deletion cancelled",
  delete_now: "Account deleted",
  account_export: "Account data downloaded",
  backup_created: "Backup created",
  backup_failed: "Backup failed",
  backup_downloaded: "Backup downloaded",
  backup_verified: "Backup verified",
  backup_verify_failed: "Backup did not verify",
  email_templates_upgrade: "Email templates updated",
};
const spaced = (value) => String(value || "").replaceAll("_", " ");
const deed = (action) => DEEDS[action] || spaced(action).replace(/^./, (letter) => letter.toUpperCase());
function detail(value) {
  if (value === true) return "yes";
  if (value === false) return "no";
  if (Array.isArray(value)) return value.map(detail).join("; ");
  if (value && typeof value === "object") return Object.entries(value).map(([key, item]) => `${spaced(key)} ${detail(item)}`).join(", ");
  return /^\d{4}-\d\d-\d\dT/.test(value) ? when(value) : String(value);
}
// Left out where the action already says it.
const SAID = new Set(["access_restored", "access_revoked", "note_length"]);
const DETAIL = { expires_at: "access ends", file_count: "files", name: "file" };
const details = (row) => Object.entries(row.details || {}).filter(([key]) => !SAID.has(key)).map(([key, value]) => `${DETAIL[key] || spaced(key)}: ${detail(value)}`).join(", ").replace(/^./, (letter) => letter.toUpperCase());

function Audit({ audit, missing, loading }) {
  if (!audit.length && missing.includes("audit log")) return <NotLoaded what="The audit log" />;
  if (!audit.length) return <p className="owner-quiet">{loading ? "Loading the audit log." : "Nothing recorded yet. Every change made in this console is kept here."}</p>;
  const several = new Set(audit.map((row) => row.actor)).size > 1;
  return (
    <>
      {several ? null : <p className="owner-account-summary">All done by <Address>{audit[0].actor}</Address>.</p>}
      <table className="owner-table owner-audit">
        <thead><tr><th scope="col">Time</th><th scope="col">What</th><th scope="col" className="is-wide">Account</th><th scope="col" className="is-wide">Details</th></tr></thead>
        <tbody>
          {audit.map((row) => (
            <tr key={row.id}>
              <td><time dateTime={row.timestamp}>{when(row.timestamp)}</time>{several ? <small><Address>{row.actor}</Address></small> : null}</td>
              <td>
                {deed(row.action)}
                {/* A phone has two columns, so the rest goes under what was done. */}
                <small className="is-narrow"><Address>{row.target || "Platform"}</Address></small>
                {details(row) ? <small className="is-narrow"><Address>{details(row)}</Address></small> : null}
              </td>
              <td className="is-wide"><Address>{row.target || "Platform"}</Address></td>
              <td className="is-wide">{details(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function OwnerConsole() {
  const notify = useNotify();
  const [tab, setTab] = useState("overview");
  const [overview, setOverview] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [queue, setQueue] = useState([]);
  const [health, setHealth] = useState(null);
  const [audit, setAudit] = useState([]);
  const [backups, setBackups] = useState([]);
  const [backupChecks, setBackupChecks] = useState({});
  const [emailTemplates, setEmailTemplates] = useState(null);
  const [status, setStatus] = useState("all");
  const [selectedEmail, setSelectedEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // What went wrong with an action, by the part of the page its button is in or the address of its account.
  const [troubles, setTroubles] = useState({});
  const troubleIn = (part) => (text) => setTroubles((current) => ({ ...current, [part]: text }));
  const [missing, setMissing] = useState([]);
  // What was done to an account, by its address. Another account can be open by the time it is.
  const [done, setDone] = useState({});
  const doneTo = (email, text) => setDone((current) => ({ ...current, [email]: text }));
  const [mfaRequired, setMfaRequired] = useState(false);
  const [busy, setBusy] = useState("");
  const tabs = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const sections = [
        { name: "overview", request: ownerRequest("overview"), apply: setOverview },
        { name: "accounts", request: ownerRequest("accounts"), apply: (data) => setAccounts(data.accounts || []) },
        { name: "follow-up list", request: ownerRequest("support-queue"), apply: (data) => setQueue(data.queue || []) },
        { name: "system health", request: ownerRequest("health"), apply: setHealth },
        { name: "audit log", request: ownerRequest("audit"), apply: (data) => setAudit(data.audit || []) },
        { name: "backups", request: ownerRequest("backups"), apply: (data) => setBackups(data.backups || []) },
      ];
      const results = await Promise.allSettled(sections.map((section) => section.request));
      if (results.some((result) => result.status === "rejected" && result.reason?.code === "owner_mfa_required")) {
        setMfaRequired(true);
        setOverview(null);
        setAccounts([]);
        setQueue([]);
        setHealth(null);
        setAudit([]);
        setBackups([]);
        return;
      }
      setMfaRequired(false);
      const failed = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") sections[index].apply(result.value);
        else failed.push(sections[index].name);
      });
      setMissing(failed);
      if (failed.length) setError(`Some owner data is temporarily unavailable: ${failed.join(", ")}.`);
    } catch (requestError) {
      setError(requestError.message || "Could not load the owner console.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selected = accounts.find((item) => item.email === selectedEmail) || null;
  // The panel keeps its words while it slides away.
  const lastSelected = useRef(null);
  if (selected) lastSelected.current = selected;
  const shown = lastSelected.current;
  const openNow = useRef("");
  openNow.current = selectedEmail;

  const notifyOf = (email, text, options) => {
    const account = accounts.find((item) => item.email === email);
    notify(`${account ? accountName(account) : email}: ${text}`, options);
  };
  // Said in the account's panel, and right away when that panel is not the one on screen.
  const noticed = useRef("");
  const troubleWith = (email) => (text) => {
    troubleIn(email)(text);
    if (!text || openNow.current === email) return;
    noticed.current = email;
    notifyOf(email, text, { tone: "bad" });
  };
  // That notice can still be up when a later try works, so the good news takes its place.
  const worked = (email, text) => {
    if (!text || noticed.current !== email) return;
    noticed.current = "";
    notifyOf(email, text);
  };

  const run = async (name, fallback, work, report) => {
    setBusy(name);
    report("");
    try {
      await work();
    } catch (requestError) {
      // The two-factor check can run out while the console is open.
      if (requestError.code === "owner_mfa_required") {
        setSelectedEmail("");
        setAdding(false);
        await load();
      } else report(requestError.message || fallback);
    } finally {
      setBusy("");
    }
  };

  const accountAction = (email, action, extra) => run(`${email}:${action}`, "That could not be done.", async () => {
    doneTo(email, "");
    await ownerRequest(`accounts/${encodeURIComponent(email)}/action`, { method: "POST", body: JSON.stringify({ action, ...extra }) });
    if (action === "delete_now") {
      setSelectedEmail((current) => (current === email ? "" : current));
      notify(`${email} was deleted.`);
    }
    await load();
    doneTo(email, DONE[action]);
    worked(email, DONE[action]);
  }, troubleWith(email));

  const createAccount = (form) => run("account:create", "Could not create the account.", async () => {
    await ownerRequest("accounts", { method: "POST", body: JSON.stringify(form) });
    setAdding(false);
    notify(`${form.business || form.email} has a free account.`);
    await load();
  }, troubleIn("adding"));

  const exportAccount = (email) => run(`${email}:export`, "Account export failed.", async () => {
    await saveFile(`accounts/${encodeURIComponent(email)}/export`, `retainai-${email}-export.json`, "Account export failed.");
    worked(email, "The data was downloaded.");
  }, troubleWith(email));

  // Checks or upgrades the customer SendGrid templates with the server's own key (CASL sender identity).
  const emailTemplateRequest = (apply) => run(apply ? "templates:update" : "templates:check", "The templates could not be checked.",
    async () => setEmailTemplates(await ownerRequest("email-templates", apply ? { method: "POST" } : {})), troubleIn("templates"));

  const createBackup = () => run("backup:create", "Backup creation failed.", async () => {
    const data = await ownerRequest("backups", { method: "POST", body: JSON.stringify({}) });
    setBackups(data.backups || []);
  }, troubleIn("backups"));

  const checkedBackup = (name, ok, text) => setBackupChecks((current) => ({ ...current, [name]: { ok, text } }));
  const verifyBackup = (name) => run(`verify:${name}`, "", async () => {
    try {
      const data = await ownerRequest(`backups/${encodeURIComponent(name)}/verify`, { method: "POST", body: JSON.stringify({}) });
      checkedBackup(name, true, `Verified: ${data.files} files match the manifest${data.checksum_file_matched ? " and stored checksum" : ""}; database ${data.sqlite_integrity}.`);
    } catch (requestError) {
      if (requestError.code === "owner_mfa_required") throw requestError;
      checkedBackup(name, false, requestError.message || "Verification failed.");
    }
  }, troubleIn("backups"));

  const downloadBackup = (name) => run(`backup:${name}`, "Backup download failed.",
    () => saveFile(`backups/${encodeURIComponent(name)}`, name, "Backup download failed."), (text) => text && checkedBackup(name, false, text));

  // The account whose outcome was on screen when its panel closed. One still under way has not been read.
  const read = useRef("");
  const closeAccount = () => {
    if (!selectedEmail) return; // pressed again while it slides away
    read.current = busy.startsWith(`${selectedEmail}:`) ? "" : selectedEmail;
    setSelectedEmail("");
  };
  const openAccount = (email) => {
    if (read.current) {
      troubleIn(read.current)("");
      doneTo(read.current, "");
    }
    setSelectedEmail(email);
  };
  // What was pressed goes with its tab, so the keyboard moves to the tab that opened.
  const goTo = (key) => {
    setTab(key);
    tabs.current?.querySelector(`#owner-tab-${key}`)?.focus();
  };
  const showAccounts = (wanted) => {
    setStatus(wanted);
    goTo("accounts");
  };
  const moveTab = (event) => {
    const at = TABS.findIndex(([key]) => key === tab);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    goTo(TABS[(next + TABS.length) % TABS.length][0]);
  };

  return (
    <div className="product-page owner-console">
      <header className="product-hero">
        <div>
          <h1>Owner console</h1>
          <p>Every RetainAI account, its access, and whether the service is healthy.</p>
        </div>
        <WorkButton now={loading} icon={<LuRefreshCw aria-hidden="true" />} label="Refresh data" during="Refreshing" onPress={load} />
      </header>

      {mfaRequired ? (
        <section className="owner-locked" role="alert">
          <h2>Two-factor authentication required</h2>
          <p>
            Turn on and verify an authenticator in Security settings before using this console.
            If you already set one up, sign in again and complete the authenticator check.
          </p>
          <a className="product-button primary" href="/app?tab=security">Open Security settings</a>
        </section>
      ) : <>
        <div className="product-tabs" role="tablist" aria-label="Owner console" ref={tabs} onKeyDown={moveTab}>
          <TabMarker active={tab} />
          {TABS.map(([key, label]) => (
            <button key={key} type="button" id={`owner-tab-${key}`} className={`product-tab ${tab === key ? "active" : ""}`} role="tab"
              aria-selected={tab === key} aria-controls="owner-panel" tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        {error ? <div role="alert" className="ui-notice bad"><span>{error}</span></div> : null}
        <div role="tabpanel" id="owner-panel" aria-labelledby={`owner-tab-${tab}`} className="owner-tabpanel">
          {tab === "overview" ? (overview
            ? <Overview overview={overview} queue={queue} accounts={accounts} health={health} backups={backups} missing={missing} loading={loading} onShow={showAccounts} onOpenAccount={openAccount} onTab={goTo} />
            : loading ? <p className="owner-quiet">Loading accounts and system health.</p> : <NotLoaded what="The overview" />) : null}
          {tab === "accounts" ? <Accounts accounts={accounts} status={status} onStatus={setStatus} missing={missing} loading={loading} onOpenAccount={openAccount} onAdd={() => { troubleIn("adding")(""); setAdding(true); }} /> : null}
          {tab === "partners" ? <PartnerLedger endpoint={apiUrl("owner/partners")} linkBase="https://www.retainai.ca/r/" /> : null}
          {tab === "health" ? <Health health={health} templates={emailTemplates} busy={busy} error={troubles.templates} missing={missing} onTemplates={emailTemplateRequest} /> : null}
          {tab === "backups" ? <Backups backups={backups} checks={backupChecks} busy={busy} error={troubles.backups} missing={missing} onCreate={createBackup} onVerify={verifyBackup} onDownload={downloadBackup} /> : null}
          {tab === "audit" ? <Audit audit={audit} missing={missing} loading={loading} /> : null}
        </div>
      </>}

      <AccountPanel open={Boolean(selected)} account={shown} busy={busy} error={troubles[shown?.email]} done={done[shown?.email]}
        onAction={accountAction} onExport={exportAccount} onClose={closeAccount} />
      <NewAccountDialog open={adding} busy={busy === "account:create"} error={troubles.adding} onCreate={createAccount} onClose={() => setAdding(false)} />
    </div>
  );
}

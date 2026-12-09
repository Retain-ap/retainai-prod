import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FaChartPie,
  FaClipboardList,
  FaCog,
  FaDatabase,
  FaHeartbeat,
  FaSearch,
  FaShieldAlt,
  FaUserPlus,
  FaUsers,
} from "react-icons/fa";
import { apiUrl } from "../apiBase";
import "./product-system.css";
import PartnerLedger from "./PartnerLedger";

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
  if (!response.ok) {
    const error = new Error(data.message || data.error || `Request failed (${response.status})`);
    error.code = data.error;
    throw error;
  }
  return data;
}

function when(value) {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function IntegrationDots({ integrations = {} }) {
  return (
    <div style={{ display: "flex", gap: 5 }}>
      {Object.entries(integrations).map(([key, connected]) => (
        <span
          key={key}
          title={`${key}: ${connected ? "connected" : "not connected"}`}
          style={{
            width: 9,
            height: 9,
            borderRadius: "50%",
            background: connected ? "var(--ra-green)" : "rgba(255,255,255,.16)",
          }}
        />
      ))}
    </div>
  );
}

export default function OwnerConsole() {
  const [tab, setTab] = useState("overview");
  const [overview, setOverview] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [queue, setQueue] = useState([]);
  const [health, setHealth] = useState(null);
  const [audit, setAudit] = useState([]);
  const [features, setFeatures] = useState({});
  const [backups, setBackups] = useState([]);
  const [backupChecks, setBackupChecks] = useState({});
  const [emailTemplates, setEmailTemplates] = useState(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [integrationFilter, setIntegrationFilter] = useState("all");
  const [selectedEmail, setSelectedEmail] = useState("");
  const [supportNote, setSupportNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [busy, setBusy] = useState("");
  const [showAccountCreator, setShowAccountCreator] = useState(false);
  const [newAccount, setNewAccount] = useState({ email: "", password: "", name: "", business: "", business_type: "", expires_on: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const sections = [
        { name: "overview", request: ownerRequest("overview"), apply: setOverview },
        { name: "customer accounts", request: ownerRequest("accounts"), apply: (data) => setAccounts(data.accounts || []) },
        { name: "success queue", request: ownerRequest("support-queue"), apply: (data) => setQueue(data.queue || []) },
        { name: "system health", request: ownerRequest("health"), apply: setHealth },
        { name: "audit log", request: ownerRequest("audit"), apply: (data) => setAudit(data.audit || []) },
        { name: "feature controls", request: ownerRequest("features"), apply: (data) => setFeatures(data.features || {}) },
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
        setFeatures({});
        setBackups([]);
        return;
      }
      setMfaRequired(false);
      const failed = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          sections[index].apply(result.value);
        } else {
          failed.push(sections[index].name);
        }
      });
      if (failed.length) {
        setError(`Some owner data is temporarily unavailable: ${failed.join(", ")}.`);
      }
    } catch (requestError) {
      setError(requestError.message || "Could not load the owner console.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredAccounts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return accounts.filter((item) => {
      const matchesQuery =
        !needle ||
        `${item.business} ${item.name} ${item.email} ${item.status}`
          .toLowerCase()
          .includes(needle);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "at_risk"
          ? Boolean(item.risk_reasons?.length)
          : item.status === statusFilter);
      const matchesIntegration =
        integrationFilter === "all" ||
        Boolean(item.integrations?.[integrationFilter]);
      return matchesQuery && matchesStatus && matchesIntegration;
    });
  }, [accounts, query, statusFilter, integrationFilter]);

  const selectedAccount = useMemo(
    () => accounts.find((item) => item.email === selectedEmail) || null,
    [accounts, selectedEmail]
  );

  useEffect(() => {
    setSupportNote(selectedAccount?.support_note || "");
  }, [selectedAccount]);

  async function accountAction(email, action, extra = {}) {
    setBusy(`${email}:${action}`);
    setError("");
    try {
      await ownerRequest(`accounts/${encodeURIComponent(email)}/action`, {
        method: "POST",
        body: JSON.stringify({ action, ...extra }),
      });
      await load();
    } catch (requestError) {
      setError(requestError.message || "The account action failed.");
    } finally {
      setBusy("");
    }
  }

  async function createComplimentaryAccount(event) {
    event.preventDefault();
    setBusy("account:create");
    setError("");
    try {
      await ownerRequest("accounts", { method: "POST", body: JSON.stringify(newAccount) });
      setNewAccount({ email: "", password: "", name: "", business: "", business_type: "", expires_on: "" });
      setShowAccountCreator(false);
      await load();
    } catch (requestError) {
      setError(requestError.message || "Could not create the complimentary account.");
    } finally {
      setBusy("");
    }
  }

  async function permanentlyDeleteAccount(email) {
    const confirmation = window.prompt(
      `This permanently removes the account after you have exported its data. Type DELETE ${email} to confirm.`
    );
    if (confirmation !== `DELETE ${email}`) return;
    await accountAction(email, "delete_now", { confirmation });
  }

  async function scheduleDeletion(email) {
    const confirmation = window.prompt(
      `Schedule this workspace for deletion in 14 days? Type ${email} to confirm. You can cancel during the recovery window.`
    );
    if (confirmation !== email) return;
    await accountAction(email, "schedule_delete");
  }

  async function exportAccount(email) {
    setBusy(`${email}:export`);
    setError("");
    try {
      const response = await fetch(apiUrl(`owner/accounts/${encodeURIComponent(email)}/export`), {
        credentials: "include",
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Account export failed.");
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `retainai-${email}-export.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
    } catch (requestError) {
      setError(requestError.message || "Account export failed.");
    } finally {
      setBusy("");
    }
  }

  async function toggleFeature(key, enabled) {
    setBusy(`feature:${key}`);
    try {
      const data = await ownerRequest("features", {
        method: "POST",
        body: JSON.stringify({ key, enabled }),
      });
      setFeatures(data.features || {});
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  }

  // Checks or upgrades the customer SendGrid templates with the server's own key (CASL sender identity).
  async function emailTemplateRequest(apply) {
    setBusy(apply ? "templates:update" : "templates:check");
    try {
      setEmailTemplates(await ownerRequest("email-templates", apply ? { method: "POST" } : {}));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  }

  async function saveSupportNote() {
    if (!selectedAccount) return;
    await accountAction(selectedAccount.email, "support_note", { note: supportNote });
  }

  async function createBackup() {
    setBusy("backup:create");
    setError("");
    try {
      const data = await ownerRequest("backups", { method: "POST", body: JSON.stringify({}) });
      setBackups(data.backups || []);
    } catch (requestError) {
      setError(requestError.message || "Backup creation failed.");
    } finally {
      setBusy("");
    }
  }

  async function verifyBackup(name) {
    setBusy(`verify:${name}`);
    setError("");
    try {
      const data = await ownerRequest(`backups/${encodeURIComponent(name)}/verify`, { method: "POST", body: JSON.stringify({}) });
      setBackupChecks((current) => ({ ...current, [name]: { ok: true, text: `Verified: ${data.files} files match the manifest${data.checksum_file_matched ? " and stored checksum" : ""}; database ${data.sqlite_integrity}.` } }));
    } catch (requestError) {
      setBackupChecks((current) => ({ ...current, [name]: { ok: false, text: requestError.message || "Verification failed." } }));
    } finally {
      setBusy("");
    }
  }

  async function downloadBackup(name) {
    setBusy(`backup:${name}`);
    try {
      const response = await fetch(apiUrl(`owner/backups/${encodeURIComponent(name)}`), {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Backup download failed.");
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(href);
    } catch (requestError) {
      setError(requestError.message || "Backup download failed.");
    } finally {
      setBusy("");
    }
  }

  const tabs = [
    ["overview", "Overview", <FaChartPie />],
    ["accounts", "Customer Accounts", <FaUsers />],
    ["partners", "Partners", <FaUsers />],
    ["success", "Success Queue", <FaClipboardList />],
    ["health", "System Health", <FaHeartbeat />],
    ["backups", "Backups", <FaDatabase />],
    ["audit", "Audit Log", <FaShieldAlt />],
    ["features", "Feature Controls", <FaCog />],
  ];

  return (
    <div className="product-page">
      <header className="product-hero">
        <div>
          <div className="product-eyebrow">Platform owner</div>
          <h1>RetainAI Command Centre</h1>
          <p>Customer growth, account health, platform readiness and sensitive owner actions in one secured workspace.</p>
        </div>
        <button className="product-button" onClick={load} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh data"}
        </button>
      </header>

      {mfaRequired ? (
        <section className="product-card" role="alert" style={{ marginTop: 18 }}>
          <h2>Two-factor authentication required</h2>
          <p className="product-card-copy">
            Enable and verify an authenticator in Security settings before using the Owner Console.
            If you already set one up, sign in again and complete the authenticator check.
          </p>
          <a className="product-button primary" href="/app?tab=security">Open Security settings</a>
        </section>
      ) : <>
      <div className="product-tabs" role="tablist" aria-label="Owner console">
        {tabs.map(([key, label, icon]) => (
          <button
            key={key}
            className={`product-tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
            role="tab"
            aria-selected={tab === key}
            aria-label={label}
            title={label}
          >
            <span className="product-tab-icon" aria-hidden="true">{icon}</span>
            <span className="product-tab-label">{label}</span>
          </button>
        ))}
      </div>

      {error && <div className="product-card" style={{ marginTop: 18, color: "var(--ra-red)" }}>{error}</div>}

      {tab === "partners" && <PartnerLedger endpoint={apiUrl("owner/partners")} linkBase="https://www.retainai.ca/r/" />}
      {tab === "overview" && overview && (
        <>
          <div className="metric-grid">
            <div className="metric-card"><span>Total accounts</span><strong>{overview.accounts_total}</strong><small>+{overview.recent_signups} this week</small></div>
            <div className="metric-card"><span>Active customers</span><strong>{overview.active_accounts}</strong><small>{overview.trials} trials in progress</small></div>
            <div className="metric-card"><span>Trials in progress</span><strong>{overview.trials}</strong><small>Potential customers in evaluation</small></div>
            <div className="metric-card"><span>Contacts managed</span><strong>{overview.contacts_total}</strong><small>Across all customer workspaces</small></div>
            <div className="metric-card"><span>Onboarded</span><strong>{overview.onboarded_accounts}</strong><small>{overview.average_onboarding}% average completion</small></div>
            <div className="metric-card"><span>At-risk accounts</span><strong>{overview.at_risk_accounts}</strong><small>Need proactive attention</small></div>
            <div className="metric-card"><span>Recorded MRR</span><strong>{Object.keys(overview.recorded_mrr || {}).length ? Object.entries(overview.recorded_mrr).map(([currency, amount]) => `${currency} $${amount}`).join(" · ") : "Waiting for Stripe"}</strong><small>Captured from subscription events</small></div>
          </div>
          <div className="product-grid">
            <section className="product-card">
              <div className="product-card-header"><div><h2>Platform attention</h2><p className="product-card-copy">Accounts requiring an owner decision.</p></div></div>
              <div className="insight-list">
                <div className="insight-row"><span>Past due</span><strong>{overview.past_due}</strong></div>
                <div className="insight-row"><span>Suspended</span><strong>{overview.suspended}</strong></div>
                <div className="insight-row"><span>Success queue</span><strong>{queue.length}</strong></div>
              </div>
            </section>
            <section className="product-card">
              <div className="product-card-header"><div><h2>Connected ecosystem</h2><p className="product-card-copy">Customer integration adoption.</p></div></div>
              <div className="insight-list">
                {["whatsapp", "google", "stripe"].map((key) => (
                  <div className="insight-row" key={key}><span style={{ textTransform: "capitalize" }}>{key}</span><strong>{overview.integrations?.[key] || 0}</strong></div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {tab === "accounts" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header">
            <div><h2>Customer Accounts</h2><p className="product-card-copy">Search, diagnose and safely manage RetainAI customers.</p></div>
            <button className="product-button primary" onClick={() => setShowAccountCreator((open) => !open)}>
              <FaUserPlus /> {showAccountCreator ? "Close creator" : "Add complimentary account"}
            </button>
          </div>
          {showAccountCreator && (
            <form className="owner-account-creator" onSubmit={createComplimentaryAccount}>
              <div className="owner-account-creator-heading">
                <div><div className="product-eyebrow">Launch access</div><h3>Create a trusted tester account</h3><p>This skips Stripe and the trial. The password is securely hashed and never shown again.</p></div>
                <span className="status-pill active">No payment required</span>
              </div>
              <div className="owner-account-creator-grid">
                <label>Email address<input className="product-input" type="email" required autoComplete="off" value={newAccount.email} onChange={(event) => setNewAccount((current) => ({ ...current, email: event.target.value }))} placeholder="tester@example.com" /></label>
                <label>Temporary password<input className="product-input" type="password" required minLength="12" maxLength="256" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{12,256}" title="Use 12 or more characters with uppercase and lowercase letters, a number, and a symbol." autoComplete="new-password" value={newAccount.password} onChange={(event) => setNewAccount((current) => ({ ...current, password: event.target.value }))} placeholder="12+ mixed characters" /></label>
                <label>Name<input className="product-input" value={newAccount.name} onChange={(event) => setNewAccount((current) => ({ ...current, name: event.target.value }))} placeholder="Tester name" /></label>
                <label>Business<input className="product-input" value={newAccount.business} onChange={(event) => setNewAccount((current) => ({ ...current, business: event.target.value }))} placeholder="Business name" /></label>
                <label>Business type<input className="product-input" value={newAccount.business_type} onChange={(event) => setNewAccount((current) => ({ ...current, business_type: event.target.value }))} placeholder="Salon, home services, coaching…" /></label>
                <label>Access ends (optional)<input className="product-input" type="date" value={newAccount.expires_on} onChange={(event) => setNewAccount((current) => ({ ...current, expires_on: event.target.value }))} /></label>
              </div>
              <div className="owner-account-creator-actions">
                <button type="button" className="product-button" onClick={() => setShowAccountCreator(false)}>Cancel</button>
                <button type="submit" className="product-button primary" disabled={Boolean(busy)}>{busy === "account:create" ? "Creating…" : "Create free-access account"}</button>
              </div>
            </form>
          )}
          <div className="product-card-header owner-account-tools">
            <div className="owner-filter-bar">
              <div style={{ minWidth: 240, position: "relative" }}>
                <FaSearch style={{ position: "absolute", left: 12, top: 13, color: "var(--ra-muted)" }} />
                <input className="product-input" style={{ paddingLeft: 36 }} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search accounts…" />
              </div>
              <select className="product-input" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter by account status">
                <option value="all">All statuses</option>
                <option value="at_risk">At risk</option>
                <option value="active">Active</option>
                <option value="trial">Trial</option>
                <option value="pending_payment">Pending payment</option>
                <option value="past_due">Past due</option>
                <option value="suspended">Suspended</option>
                <option value="deletion_pending">Deletion pending</option>
              </select>
              <select className="product-input" value={integrationFilter} onChange={(event) => setIntegrationFilter(event.target.value)} aria-label="Filter by integration">
                <option value="all">All integrations</option>
                <option value="whatsapp">WhatsApp connected</option>
                <option value="google">Google connected</option>
                <option value="stripe">Stripe connected</option>
              </select>
            </div>
          </div>
          <div className="owner-account-summary">
            <span><strong>{filteredAccounts.length}</strong> accounts shown</span>
            <span><strong>{filteredAccounts.reduce((sum, item) => sum + Number(item.lead_count || 0), 0)}</strong> contacts</span>
            <span><strong>{filteredAccounts.filter((item) => item.risk_reasons?.length).length}</strong> need attention</span>
          </div>
          {selectedAccount && (
            <div className="owner-account-detail">
              <div className="product-card-header">
                <div>
                  <div className="product-eyebrow">Account details</div>
                  <h2>{selectedAccount.business || selectedAccount.name || selectedAccount.email}</h2>
                  <p className="product-card-copy">{selectedAccount.email} · Created {when(selectedAccount.created_at)}</p>
                </div>
                <button className="product-button" onClick={() => setSelectedEmail("")}>Close</button>
              </div>
              <div className="owner-detail-grid">
                <div><span>Status</span><strong>{selectedAccount.status.replaceAll("_", " ")}</strong></div>
                <div><span>Billing</span><strong>{String(selectedAccount.billing_status || "unknown").replaceAll("_", " ")}</strong></div>
                <div><span>Onboarding</span><strong>{selectedAccount.onboarding_score}%</strong></div>
                <div><span>Trial remaining</span><strong>{selectedAccount.trial_days_remaining || 0} days</strong></div>
                <div><span>Contacts</span><strong>{selectedAccount.lead_count}</strong></div>
                <div><span>Team</span><strong>{selectedAccount.team_count}</strong></div>
                <div><span>Email</span><strong>{selectedAccount.email_verified ? "Verified" : "Unverified"}</strong></div>
                <div><span>Recorded MRR</span><strong>{selectedAccount.subscription_mrr ? `${selectedAccount.subscription_currency} $${selectedAccount.subscription_mrr}` : "Not recorded"}</strong></div>
              </div>
              <div className="owner-risk-list">
                {selectedAccount.risk_reasons?.length
                  ? selectedAccount.risk_reasons.map((reason) => <span key={reason}>{reason}</span>)
                  : <span className="healthy">No current risk signals</span>}
              </div>
              <label className="owner-note-field">
                <span>Private owner support note</span>
                <textarea className="product-input" rows="3" maxLength="1000" value={supportNote} onChange={(event) => setSupportNote(event.target.value)} placeholder="Record follow-up context, customer needs, or an internal note…" />
              </label>
              <button className="product-button primary" disabled={Boolean(busy)} onClick={saveSupportNote}>Save private note</button>
              <button className="product-button danger" style={{ marginLeft: 8 }} disabled={Boolean(busy)} onClick={() => accountAction(selectedAccount.email, "force_logout")}>Sign out all devices</button>
            </div>
          )}
          <div className="owner-table-wrap">
            <table className="owner-table">
              <thead><tr><th>Customer</th><th>Status</th><th>Activity</th><th>Workspace</th><th>Integrations</th><th>Owner actions</th></tr></thead>
              <tbody>
                {filteredAccounts.map((account) => (
                  <tr key={account.email}>
                    <td><button className="owner-account-link" onClick={() => setSelectedEmail(account.email)}><strong>{account.business || account.name || "Unnamed business"}</strong><small>{account.email}</small></button></td>
                    <td><span className={`status-pill ${account.status}`}>{account.status.replaceAll("_", " ")}</span><small>{account.complimentary ? `Complimentary${account.complimentary_expires_at ? ` · until ${new Date(account.complimentary_expires_at).toLocaleDateString()}` : " · no expiry"}` : account.plan}</small></td>
                    <td><strong>{when(account.last_login)}</strong><small>Last login</small></td>
                    <td><strong>{account.lead_count} contacts</strong><small>{account.team_count} teammates · {account.onboarding_score}% onboarded</small></td>
                    <td><IntegrationDots integrations={account.integrations} /></td>
                    <td>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        <button className="product-button" disabled={Boolean(busy)} onClick={() => exportAccount(account.email)}>Export</button>
                        {account.platform_owner ? (
                          <span className="status-pill active" title="The permanent platform owner cannot be suspended, archived, trialed, or deleted.">
                            Protected owner
                          </span>
                        ) : (
                          <>
                            {account.status === "suspended" ? (
                              <button className="product-button" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "reactivate")}>Reactivate</button>
                            ) : (
                              <button className="product-button danger" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "suspend")}>Suspend</button>
                            )}
                            <button className="product-button" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "extend_trial", { days: 7 })}>+7 trial days</button>
                            {account.complimentary && <button className="product-button danger" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "revoke_complimentary")}>Revoke free access</button>}
                            {account.billing_status === "complimentary_revoked" && <button className="product-button" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "restore_complimentary")}>Restore free access</button>}
                            {account.status === "deletion_pending" ? (
                              <>
                                <button className="product-button" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "cancel_delete")}>Cancel deletion</button>
                                <button className="product-button danger" disabled={Boolean(busy)} onClick={() => permanentlyDeleteAccount(account.email)}>Delete now</button>
                              </>
                            ) : (
                              <>
                                <button className="product-button" disabled={Boolean(busy)} onClick={() => accountAction(account.email, "archive")}>Archive</button>
                                <button className="product-button danger" disabled={Boolean(busy)} onClick={() => scheduleDeletion(account.email)}>Schedule deletion</button>
                                <button className="product-button danger" disabled={Boolean(busy)} onClick={() => permanentlyDeleteAccount(account.email)}>Delete now</button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!filteredAccounts.length && <tr><td colSpan="6"><div className="owner-empty-state"><strong>No matching accounts</strong><small>Adjust the search or filters to see more customers.</small></div></td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "success" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Customer Success Queue</h2><p className="product-card-copy">Proactively help customers before they need to contact support.</p></div></div>
          <div className="insight-list">
            {queue.map((item) => (
              <div className="insight-row" key={item.email}>
                <div className="insight-row-main"><strong>{item.business || item.email}</strong><small>{item.reasons.join(" · ")}</small></div>
                <span className={`status-pill ${item.status}`}>{item.status.replaceAll("_", " ")}</span>
              </div>
            ))}
            {!queue.length && !loading && <div className="insight-row"><div className="insight-row-main"><strong>No proactive support items</strong><small>Every account meets the current success checks.</small></div></div>}
          </div>
        </section>
      )}

      {tab === "health" && health && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Live System Status</h2><p className="product-card-copy">Operational checks and plain-language recovery instructions without exposing secret values.</p></div><span className={`status-pill ${health.ok ? "active" : "past_due"}`}>{health.ok ? "All ready" : "Needs attention"}</span></div>
          <div className="system-check-grid">{(health.diagnostics || []).map((item) => <div className={`system-check ${item.ok ? "ok" : "missing"}`} key={item.key}><div><strong>{item.label}</strong><span>{item.detail || (item.ok ? "Ready" : "Needs attention")}</span></div>{!item.ok && <small>{item.action}</small>}</div>)}</div>
          <div className="owner-detail-grid" style={{ marginTop: 18 }}>
            <div><span>Last outgoing WhatsApp</span><strong>{when(health.activity?.last_outgoing_whatsapp)}</strong></div>
            <div><span>Last incoming webhook</span><strong>{when(health.activity?.last_incoming_webhook)}</strong></div>
            <div><span>Last matched reply</span><strong>{when(health.activity?.last_matched_reply)}</strong></div>
            <div><span>Unmatched replies</span><strong>{health.activity?.unmatched_reply_count || 0}</strong></div>
            <div><span>Active automation runs</span><strong>{health.activity?.automation_active_runs || 0}</strong></div>
            <div><span>Failed automation runs</span><strong>{health.activity?.automation_failed_runs || 0}</strong></div>
          </div>
          {health.deployment && <p className="product-card-copy">Deployment revision: <code>{health.deployment}</code></p>}
        </section>
      )}

      {tab === "backups" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header">
            <div><h2>Platform backups</h2><p className="product-card-copy">Daily archives with SHA-256 manifests, kept on the same Render disk as the data and downloadable only by the owner over HTTPS. Archives are not encrypted on the disk. For disaster recovery, follow docs/BACKUP_AND_RESTORE.md: verify, download, seal with a passphrase and keep copies off Render.</p></div>
            <button className="product-button primary" onClick={createBackup} disabled={Boolean(busy)}>{busy === "backup:create" ? "Creating…" : "Create backup now"}</button>
          </div>
          <div className="insight-list">
            {backups.map((backup) => (
              <div className="insight-row" key={backup.name}>
                <div className="insight-row-main"><strong>{when(backup.created_at)}</strong><small>{backup.name} · {(backup.bytes / 1024 / 1024).toFixed(2)} MB · SHA-256 {backup.sha256.slice(0, 12)}…</small></div>
                {backupChecks[backup.name] && <small className={backupChecks[backup.name].ok ? "backup-check ok" : "backup-check failed"} role="status">{backupChecks[backup.name].text}</small>}
                <button className="product-button" disabled={Boolean(busy)} onClick={() => verifyBackup(backup.name)}>{busy === `verify:${backup.name}` ? "Verifying…" : "Verify"}</button>
                <button className="product-button" disabled={Boolean(busy)} onClick={() => downloadBackup(backup.name)}>Download</button>
              </div>
            ))}
            {!backups.length && <div className="owner-empty-state"><strong>No verified backup yet</strong><small>Create the first snapshot now. Automatic daily backups require RUN_SCHEDULER=1.</small></div>}
          </div>
        </section>
      )}

      {tab === "audit" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Owner Audit Log</h2><p className="product-card-copy">A permanent record of sensitive platform actions.</p></div></div>
          <div className="owner-table-wrap">
            <table className="owner-table">
              <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
              <tbody>{audit.map((row) => <tr key={row.id}><td>{when(row.timestamp)}</td><td>{row.actor}</td><td>{row.action.replaceAll("_", " ")}</td><td>{row.target || "Platform"}</td><td><code>{JSON.stringify(row.details || {})}</code></td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "health" && (
        <section className="product-card" style={{ marginTop: 18 }} aria-labelledby="owner-email-templates">
          <div className="product-card-header"><div><h2 id="owner-email-templates">Customer email templates</h2><p className="product-card-copy">Canada&apos;s anti-spam law requires each customer email to show the business&apos;s mailing address and contact. Check the customer templates, including appointment confirmations, then update any missing the sender details or unsubscribe link. The previous version stays in SendGrid for rollback.</p></div></div>
          <div className="owner-actions">
            <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => emailTemplateRequest(false)}>{busy === "templates:check" ? "Checking…" : "Check templates"}</button>
            <button type="button" className="primary" disabled={Boolean(busy) || !emailTemplates || emailTemplates.templates?.every((row) => row.status === "ok" || row.status === "fixed")} onClick={() => emailTemplateRequest(true)}>{busy === "templates:update" ? "Updating…" : "Update templates"}</button>
          </div>
          {emailTemplates && (
            <ul className="owner-template-list" aria-live="polite">
              {(emailTemplates.templates || []).map((row) => <li key={row.template_id}><strong>{row.label}</strong>: {{ ok: "Ready", fixed: "Updated", missing: "Needs the address footer", failed: "Update failed", unreadable: "Couldn't be read" }[row.status] || row.status}. <small>{row.detail}</small></li>)}
            </ul>
          )}
        </section>
      )}

      {tab === "features" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Feature Controls</h2><p className="product-card-copy">Release capabilities gradually without redeploying the app.</p></div></div>
          <div className="insight-list">
            {[
              ["retention_briefing", "Retention intelligence"],
              ["revenue_opportunities", "Revenue opportunities"],
              ["smart_playbooks", "Smart playbooks"],
              ["weekly_reports", "Weekly business reports"],
            ].map(([key, label]) => (
              <div className="insight-row" key={key}>
                <div className="insight-row-main"><strong>{label}</strong><small>{key}</small></div>
                <button className={`product-button ${features[key] ? "primary" : ""}`} disabled={busy === `feature:${key}`} onClick={() => toggleFeature(key, !features[key])}>{features[key] ? "Enabled" : "Disabled"}</button>
              </div>
            ))}
          </div>
        </section>
      )}
      </>}
    </div>
  );
}

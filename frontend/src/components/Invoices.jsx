import StripeSetupLink from "./StripeSetupLink";
import React, { useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { EyeIcon, BellIcon, ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { API_BASE } from "../config";
import { getWorkspaceCapabilities, getWorkspaceEmail } from "../workspaceIdentity";
import "./Invoices.css";

function newSubmissionKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const CURRENCIES = ["usd", "cad", "eur", "gbp", "aud"];

export default function Invoices({ user, leads }) {
  const [cursor, setCursor] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [account, setAccount] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [sending, setSending] = useState(false);
  const [reminding, setReminding] = useState("");
  const reminderKeys = useRef(new Map());
  const [message, setMessage] = useState("");
  const [dashboardUrl, setDashboardUrl] = useState("");

  const [form, setForm] = useState({
    customer_name: "",
    customer_email: "",
    item_name: "",
    price: "",
    quantity: 1,
    currency: "usd",
  });

  const API = useMemo(() => (API_BASE || "").replace(/\/$/, ""), []);
  const workspaceEmail = getWorkspaceEmail(user);
  const { canManageBilling } = getWorkspaceCapabilities(user);
  const accountRequestRef = useRef(0);
  const submissionRef = useRef({ signature: "", key: "" });
  const invoicesRequestRef = useRef(0);

  const fetchJson = useCallback(async (url, options = {}) => {
    const res = await fetch(url, {
      credentials: "include",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.headers || {}),
      },
    });

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const raw = await res.text();

    if (!contentType.includes("application/json")) {
      throw new Error(`Unexpected response type: ${contentType || "unknown"}`);
    }

    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error("Response was not valid JSON");
    }

    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }

    return data;
  }, []);

  const loadAccount = useCallback(async () => {
    const requestId = ++accountRequestRef.current;
    if (!canManageBilling || !workspaceEmail || !user?.stripe_connected) {
      setAccount(null);
      setDashboardUrl("");
      setForm((f) => ({ ...f, currency: "usd" }));
      return;
    }

    try {
      const data = await fetchJson(
        `${API}/api/stripe/account?user_email=${encodeURIComponent(workspaceEmail)}`
      );
      if (requestId !== accountRequestRef.current) return;

      const acct = data?.account || null;
      setAccount(acct);

      const dc = (acct?.default_currency || "usd").toLowerCase();
      setForm((f) => ({ ...f, currency: dc }));

      try {
        const dash = await fetchJson(
          `${API}/api/stripe/dashboard-link?user_email=${encodeURIComponent(workspaceEmail)}`
        );
        if (requestId === accountRequestRef.current) setDashboardUrl(dash?.url || "");
      } catch {
        if (requestId === accountRequestRef.current) setDashboardUrl("");
      }
    } catch (err) {
      if (requestId !== accountRequestRef.current) return;
      console.error("Failed to load Stripe account", err);
      setAccount(null);
      setDashboardUrl("");
    }
  }, [API, canManageBilling, fetchJson, user?.stripe_connected, workspaceEmail]);

  const loadInvoices = useCallback(async (after = "") => {
    const requestId = ++invoicesRequestRef.current;
    if (!canManageBilling || !workspaceEmail || !user?.stripe_connected) {
      setInvoices([]);
      setCursor(null);
      setLoadingPage(false);
      return;
    }

    setLoadingPage(true);
    const params = new URLSearchParams({ user_email: workspaceEmail });
    if (after) params.set("starting_after", after);
    try {
      const js = await fetchJson(`${API}/api/stripe/invoices?${params}`);
      if (requestId !== invoicesRequestRef.current) return;
      const rows = Array.isArray(js?.invoices) ? js.invoices : [];
      setInvoices(previous => after ? [...previous, ...rows] : rows);
      setCursor(js.next_cursor || null);
    } catch {
      if (requestId === invoicesRequestRef.current) setMessage("Could not load invoices. Please try again.");
    } finally {
      if (requestId === invoicesRequestRef.current) setLoadingPage(false);
    }
  }, [API, canManageBilling, fetchJson, user?.stripe_connected, workspaceEmail]);

  useLayoutEffect(() => {
    accountRequestRef.current += 1;
    invoicesRequestRef.current += 1;
    setAccount(null);
    setCursor(null);
    setInvoices([]);
    setDashboardUrl("");
    setMessage("");
  }, [workspaceEmail]);

  useEffect(() => {
    loadAccount();
  }, [loadAccount]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  if (!canManageBilling) {
    return (
      <div style={styles.notConnected}>
        <p>Only the workspace owner can manage invoices and Stripe billing.</p>
      </div>
    );
  }

  if (!user?.stripe_connected) {
    return (
      <div style={styles.notConnected}>
        <p>{user?.stripe_status === "unknown" ? "We could not check Stripe. Try again in Settings." : "Set up Stripe to view and create invoices."}</p>
        <StripeSetupLink status={user?.stripe_status} />
      </div>
    );
  }

  const autofill = (lead) => {
    setForm((f) => ({
      ...f,
      customer_name: lead.name || "",
      customer_email: lead.email || "",
    }));
    setShowModal(true);
  };

  const fmt = (amount, currency) => {
    const code = String(currency || account?.default_currency || "usd").toUpperCase();
    const safeNum = typeof amount === "number" ? amount : Number(amount || 0);

    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: code,
        currencyDisplay: "narrowSymbol",
        maximumFractionDigits: 2,
      }).format(safeNum);
    } catch {
      return `${code} ${Number.isFinite(safeNum) ? safeNum.toFixed(2) : safeNum}`;
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setMessage("");

    const quantity = parseInt(form.quantity || 1, 10);
    const price = parseFloat(form.price || 0);
    const calculatedAmount = price * quantity;

    if (
      !form.customer_name ||
      !form.customer_email ||
      !form.item_name ||
      !form.price ||
      isNaN(calculatedAmount) ||
      calculatedAmount <= 0
    ) {
      setMessage("❌ Please fill all fields with valid data.");
      setSending(false);
      return;
    }

    // The same unchanged form reuses its key, so retrying after an error or a
    // lost response finishes the same invoice instead of sending a second one.
    const signature = JSON.stringify([form.customer_name, form.customer_email, form.item_name, price, quantity, form.currency]);
    if (submissionRef.current.signature !== signature) {
      submissionRef.current = { signature, key: newSubmissionKey() };
    }

    try {
      const data = await fetchJson(`${API}/api/stripe/invoice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_email: workspaceEmail,
          customer_name: form.customer_name,
          customer_email: form.customer_email,
          amount: calculatedAmount,
          description: form.item_name,
          currency: form.currency,
          quantity,
          unit_amount: price,
          idempotency_key: submissionRef.current.key,
        }),
      });

      if (data.success) {
        if (Array.isArray(data.invoices)) {
          invoicesRequestRef.current += 1;
          setLoadingPage(false);
          setCursor(data.next_cursor || null);
          setInvoices(data.invoices);
        } else if (data.invoice) {
          setInvoices((prev) => [data.invoice, ...prev]);
        } else {
          await loadInvoices();
        }

        const shownAmt = data.amount_total ?? data.amount_due;
        setMessage(`✅ Invoice sent${shownAmt ? ` for ${fmt(shownAmt, data.currency)}.` : "."}${
          data.email_warning ? " Earlier email to this client was returned, so check the address or share the invoice link." : ""}`);

        submissionRef.current = { signature: "", key: "" };
        setShowModal(false);
        setForm({
          customer_name: "",
          customer_email: "",
          item_name: "",
          price: "",
          quantity: 1,
          currency: (account?.default_currency || "usd").toLowerCase(),
        });
      } else {
        setMessage(`❌ ${data.error || "Could not create invoice."}`);
      }
    } catch (e2) {
      console.error(e2);
      setMessage(`❌ ${e2.message || "Server error"}`);
    } finally {
      setSending(false);
    }
  };

  const handleView = (url) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleResend = async (inv) => {
    if (reminding) return;
    setReminding(inv.id);
    const scope = JSON.stringify([workspaceEmail, inv.id]);
    if (!reminderKeys.current.has(scope)) reminderKeys.current.set(scope, newSubmissionKey());
    setMessage("");
    try {
      const data = await fetchJson(`${API}/api/stripe/invoice/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoice_id: inv.id, idempotency_key: reminderKeys.current.get(scope) }),
      });

      if (data.success) {
        reminderKeys.current.delete(scope);
        setMessage("✅ Reminder sent.");
      } else {
        setMessage(`❌ ${data.error || "Could not resend."}`);
      }
    } catch (e3) {
      setMessage(e3.message || "Could not send the reminder.");
      await loadInvoices();
    } finally {
      setReminding("");
    }
  };

  const openDashboard = () => {
    if (dashboardUrl) {
      window.open(dashboardUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <div className="invoices-page" style={styles.container}>
      <div className="invoices-header" style={styles.header}>
        <div>
          <h2 style={styles.title}>Invoice workspace</h2>
          <p style={styles.subtitle}>Send invoices and remind clients about unpaid balances.</p>
          {account?.id && (
            <div style={styles.accountBadge}>
              <span>Connected account:</span>
              <code style={styles.code}>{account.id}</code>
              <span>• Currency:</span>
              <code style={styles.code}>
                {(account.default_currency || "usd").toUpperCase()}
              </code>
            </div>
          )}
        </div>

        <div className="invoices-header-actions" style={{ display: "flex", gap: 8 }}>
          <button style={styles.secondaryBtn} onClick={() => loadInvoices()} disabled={loadingPage}>
            Refresh
          </button>

          <button style={styles.secondaryBtn} onClick={openDashboard} disabled={!dashboardUrl}>
            <ArrowTopRightOnSquareIcon style={{ width: 18, height: 18, marginRight: 6 }} />
            Open in Stripe
          </button>

          <button style={styles.newInvoiceBtn} onClick={() => { setMessage(""); setShowModal(true); }}>
            + New Invoice
          </button>
        </div>
      </div>

      {leads?.length > 0 && (
        <div className="invoices-autofill" style={styles.autofillRow}>
          <span style={styles.autofillLabel}>Autofill:</span>
          {leads.slice(0, 6).map((l) => (
            <button key={l.id} onClick={() => autofill(l)} style={styles.leadBtn}>
              {l.name || l.email}
            </button>
          ))}
        </div>
      )}

      {!showModal && message && (
        <div role="status" style={message.startsWith("✅") ? styles.successMsg : styles.errorMsg}>
          {message}
        </div>
      )}

      <div style={styles.tableWrapper}>
        <table style={styles.table}>
          <thead style={styles.thead}>
            <tr>
              {["Client", "Amount", "Due", "Status", "Actions"].map((h) => (
                <th key={h} style={styles.th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody style={styles.tbody}>
            {invoices.map((inv) => (
              <tr key={inv.id} style={styles.tr}>
                <td style={styles.td}>{inv.customer_name || "-"}</td>
                <td style={styles.td}>
                  {fmt(
                    typeof inv.amount_display === "number"
                      ? inv.amount_display
                      : typeof inv.amount_due === "number"
                      ? inv.amount_due
                      : inv.amount_total,
                    inv.currency || account?.default_currency || "usd"
                  )}
                </td>
                <td style={styles.td}>
                  {inv.due_date ? new Date(inv.due_date * 1000).toLocaleDateString() : "—"}
                </td>
                <td
                  style={{
                    ...styles.td,
                    color: (inv.status || "").toLowerCase() === "paid" ? "#38ff98" : "#f7cb53",
                    textTransform: "capitalize",
                  }}
                >
                  {inv.status}
                </td>
                <td style={{ ...styles.td, display: "flex", gap: 12 }}>
                  <button type="button" style={styles.iconButton} aria-label={`View invoice ${inv.number || inv.id}`}
                    disabled={!inv.invoice_url} onClick={() => handleView(inv.invoice_url)}>
                    <EyeIcon aria-hidden="true" style={styles.icon} />
                  </button>
                  {inv.status === "open" && inv.amount_remaining > 0 && (
                    <button type="button" style={styles.iconButton}
                      aria-label={`Send reminder for invoice ${inv.number || inv.id}`}
                      disabled={Boolean(reminding)} onClick={() => handleResend(inv)}>
                      <BellIcon aria-hidden="true" style={styles.icon} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cursor && (
        <button type="button" style={{ ...styles.secondaryBtn, minHeight: 44 }} disabled={loadingPage}
          onClick={() => { setMessage(""); loadInvoices(cursor); }}>
          {loadingPage ? "Loading…" : "Show older"}
        </button>
      )}

      {showModal && (
        <div className="invoices-modal-backdrop" style={styles.modalBg} onClick={() => setShowModal(false)}>
          <div className="invoices-modal" role="dialog" aria-modal="true" aria-label="New Invoice" style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={styles.modalTitle}>New Invoice</h3>

            {message && <p role="alert" style={styles.errorMsg}>{message}</p>}
            <form onSubmit={handleSubmit}>
              {[
                { label: "Client name", name: "customer_name", type: "text" },
                { label: "Client email", name: "customer_email", type: "email" },
                { label: "Item / Service", name: "item_name", type: "text" },
              ].map((fld) => (
                <div key={fld.name}>
                  <label style={styles.label} htmlFor={fld.name}>{fld.label}</label>
                  <input id={fld.name}
                    style={styles.input}
                    required
                    type={fld.type}
                    value={form[fld.name]}
                    onChange={(e) =>
                      setForm((frm) => ({ ...frm, [fld.name]: e.target.value }))
                    }
                  />
                </div>
              ))}

              <div style={{ display: "flex", gap: 16 }}>
                <div style={{ flex: 1 }}>
                  <label style={styles.label} htmlFor="invoice-Price">
                    Price ({(form.currency || "usd").toUpperCase()})
                  </label>
                  <input id="invoice-Price"
                    style={styles.input}
                    required
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.price}
                    onChange={(e) =>
                      setForm((frm) => ({ ...frm, price: e.target.value }))
                    }
                  />
                </div>

                <div style={{ flex: 1 }}>
                  <label style={styles.label} htmlFor="invoice-Quantity">Quantity</label>
                  <input id="invoice-Quantity"
                    style={styles.input}
                    required
                    type="number"
                    min="1"
                    value={form.quantity}
                    onChange={(e) =>
                      setForm((frm) => ({ ...frm, quantity: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div>
                <label style={styles.label} htmlFor="invoice-Currency">Currency</label>
                <select id="invoice-Currency"
                  style={{ ...styles.input, appearance: "none", cursor: "pointer" }}
                  value={form.currency}
                  onChange={(e) =>
                    setForm((frm) => ({ ...frm, currency: e.target.value.toLowerCase() }))
                  }
                >
                  {(() => {
                    const dc = (account?.default_currency || "").toLowerCase();
                    return dc && !CURRENCIES.includes(dc) ? (
                      <option key={dc} value={dc}>{dc.toUpperCase()}</option>
                    ) : null;
                  })()}
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c.toUpperCase()}
                    </option>
                  ))}
                </select>

                <div style={{ color: "#9aa3ab", fontSize: 12, marginTop: 6 }}>
                  Tip: Set this to your Stripe account currency (
                  {(account?.default_currency || "usd").toUpperCase()}) to avoid mixed-currency
                  errors.
                </div>
              </div>

              <div style={styles.modalActions}>
                <button type="button" style={styles.cancelBtn} onClick={() => setShowModal(false)}>
                  Cancel
                </button>

                <button type="submit" disabled={sending} style={styles.submitBtn}>
                  {sending ? "Sending…" : "Send Invoice"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  notConnected: {
    padding: 24,
    background: "#232325",
    borderRadius: 8,
    color: "#eee",
    textAlign: "center",
  },
  container: { width: "100%", minHeight: "100vh", padding: 24 },
  header: {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    alignItems: "center",
    gap: 32,
    borderBottom: "1px solid #232323",
    paddingBottom: 24,
    marginBottom: 16,
  },
  title: { margin: 0, fontSize: 24, fontWeight: 700, color: "#eee" },
  subtitle: { margin: "4px 0 0", color: "#bbb" },
  accountBadge: {
    marginTop: 8,
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
    color: "#9aa3ab",
    fontSize: 13,
  },
  code: {
    background: "#111",
    border: "1px solid #333",
    color: "#ddd",
    padding: "2px 6px",
    borderRadius: 6,
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
  newInvoiceBtn: {
    background: "#635bff",
    color: "#fff",
    padding: "10px 18px",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    fontWeight: 700,
  },
  secondaryBtn: {
    background: "#222",
    color: "#fff",
    padding: "10px 14px",
    border: "1px solid #444",
    borderRadius: 8,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontWeight: 700,
  },
  autofillRow: { marginBottom: 16, display: "flex", alignItems: "center", gap: 8 },
  autofillLabel: { color: "#888" },
  leadBtn: {
    background: "#222",
    color: "#fff",
    padding: "6px 12px",
    border: "none",
    borderRadius: 6,
    cursor: "pointer",
  },
  successMsg: { color: "#38c174", marginBottom: 16 },
  errorMsg: { color: "#e66565", marginBottom: 16 },
  tableWrapper: { overflowX: "auto" },
  table: { width: "100%", borderCollapse: "collapse", background: "#18181b", borderRadius: 8 },
  thead: { background: "#232325" },
  th: { textAlign: "left", padding: "12px 8px", color: "#aaa", fontSize: 14 },
  tbody: { color: "#ddd" },
  tr: { borderBottom: "1px solid #252525" },
  td: { padding: "10px 8px", fontSize: 14 },
  iconButton: { minHeight: 44, minWidth: 44, background: "transparent", border: 0 },
  icon: { width: 20, height: 20, cursor: "pointer", color: "#635bff" },
  modalBg: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.7)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1100,
  },
  modal: {
    background: "#232325",
    borderRadius: 8,
    padding: 24,
    width: "100%",
    maxWidth: 420,
    boxSizing: "border-box",
  },
  modalTitle: { margin: "0 0 16px", fontSize: 20, color: "#f7cb53" },
  label: { display: "block", marginBottom: 4, color: "#ccc", fontSize: 14 },
  input: {
    width: "100%",
    padding: "8px 12px",
    marginBottom: 12,
    background: "#18181b",
    border: "1px solid #444",
    borderRadius: 6,
    color: "#fff",
    fontSize: 14,
  },
  modalActions: { display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 12 },
  cancelBtn: {
    background: "#444",
    color: "#fff",
    padding: "8px 16px",
    border: "none",
    borderRadius: 6,
    cursor: "pointer",
  },
  submitBtn: {
    background: "#635bff",
    color: "#fff",
    padding: "8px 16px",
    border: "none",
    borderRadius: 6,
    cursor: "pointer",
  },
};

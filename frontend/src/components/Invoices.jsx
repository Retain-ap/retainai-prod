import React, { useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { LuExternalLink, LuPlus, LuRefreshCw, LuX } from "react-icons/lu";
import { consumeHeldDraft, heldDraftPart, heldDraftScope, heldDraftsUnder, holdDraft } from "../businessProfile";
import { API_BASE } from "../config";
import { plural } from "../visitState";
import { getWorkspaceCapabilities, getWorkspaceEmail } from "../workspaceIdentity";
import { getBrowserTimeZone } from "./appointmentDateTime";
import FlipScope from "./FlipScope";
import InvoiceDialog from "./InvoiceDialog";
import { groupInvoices, hasNoCents, invoiceAmount, invoiceDay, invoiceStatus, invoiceWords, isOverdue, owedTotals, priceProblem } from "./invoiceWords";
import { useNotify } from "./Notices";
import plainFailure from "./plainFailure";
import StripeSetupLink from "./StripeSetupLink";
import "./product-system.css";
import "./Invoices.css";

function newSubmissionKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const CURRENCIES = ["usd", "cad", "eur", "gbp", "aud"];
const REMINDED_FOR = 5000; // how long a row says its reminder went out

export default function Invoices({ user, leads, timeZone = user?.timezone || getBrowserTimeZone() }) {
  const [cursor, setCursor] = useState(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [account, setAccount] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [sending, setSending] = useState(false);
  const [reminding, setReminding] = useState("");
  const reminderKeys = useRef(new Map());
  const [reminded, setReminded] = useState("");
  const [rowError, setRowError] = useState(null);
  const [notice, setNotice] = useState("");
  const [dashboardUrl, setDashboardUrl] = useState("");

  const [form, setForm] = useState({
    customer_name: "",
    customer_email: "",
    item_name: "",
    price: "",
    quantity: 1,
    currency: "usd",
  });

  const notify = useNotify();
  const API = useMemo(() => (API_BASE || "").replace(/\/$/, ""), []);
  const workspaceEmail = getWorkspaceEmail(user);
  const { canManageBilling } = getWorkspaceCapabilities(user);
  const accountRequestRef = useRef(0);
  const submissionKeys = useRef(new Map());
  const pageRef = useRef(null);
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
    setLoadError("");
    const params = new URLSearchParams({ user_email: workspaceEmail });
    if (after) params.set("starting_after", after);
    try {
      const js = await fetchJson(`${API}/api/stripe/invoices?${params}`);
      if (requestId !== invoicesRequestRef.current) return;
      const rows = Array.isArray(js?.invoices) ? js.invoices : [];
      setInvoices(previous => after ? [...previous, ...rows] : rows);
      setCursor(js.next_cursor || null);
      setLoaded(true);
    } catch {
      if (requestId === invoicesRequestRef.current) setLoadError("Could not load invoices. Please try again.");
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
    setLoaded(false);
    setLoadError("");
    setFormError("");
    setRowError(null);
    setNotice("");
  }, [workspaceEmail]);

  useEffect(() => {
    loadAccount();
  }, [loadAccount]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices]);

  useEffect(() => {
    if (!reminded) return undefined;
    const timer = setTimeout(() => setReminded(""), REMINDED_FOR);
    return () => clearTimeout(timer);
  }, [reminded]);

  if (!canManageBilling) {
    return <p className="inv-note">Only the workspace owner can manage invoices and Stripe billing.</p>;
  }

  if (!user?.stripe_connected) {
    const unknown = user?.stripe_status === "unknown";
    return (
      <div className="inv-connect">
        <h2>{unknown ? "We could not check Stripe" : user?.stripe_status === "pending" ? "Finish setting up Stripe" : "Connect Stripe to send invoices"}</h2>
        {unknown ? (
          <p>Try again in Settings. Your invoices stay in Stripe either way.</p>
        ) : (
          <>
            <p>With your Stripe account connected you can:</p>
            <ul>
              <li>email a client an invoice with a link to pay it</li>
              <li>see here what is paid, what is due and what is late</li>
              <li>send a reminder for an invoice that hasn’t been paid</li>
            </ul>
            <p>The money goes to your own Stripe account.</p>
          </>
        )}
        <StripeSetupLink status={user?.stripe_status} />
      </div>
    );
  }

  const accountCurrency = (account?.default_currency || "usd").toLowerCase();
  const currencies = CURRENCIES.includes(accountCurrency) ? CURRENCIES : [accountCurrency, ...CURRENCIES];

  const fmt = (amount, currency, named = true) => {
    const code = String(currency || accountCurrency).toUpperCase();
    const safeNum = typeof amount === "number" ? amount : Number(amount || 0);

    try {
      const text = new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: code,
        currencyDisplay: "narrowSymbol",
        ...(hasNoCents(code) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : { maximumFractionDigits: 2 }),
      }).format(safeNum);
      // "$" alone means the account's own currency; any other is named.
      return named && account?.default_currency && code !== accountCurrency.toUpperCase() ? `${text} ${code}` : text;
    } catch {
      return `${code} ${Number.isFinite(safeNum) ? safeNum.toFixed(2) : safeNum}`;
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setFormError("");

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
      setFormError("Fill in every field, with a price above zero.");
      return;
    }
    if (priceProblem(price, form.currency)) {
      setFormError(priceProblem(price, form.currency));
      return;
    }

    setSending(true);
    // The same details reuse their key until that invoice has gone out, whatever
    // is sent or opened in between, so retrying after an error or a lost response
    // finishes the same invoice instead of sending a second one.
    const signature = JSON.stringify([form.customer_name, form.customer_email, form.item_name, price, quantity, form.currency]);
    const unsettled = heldDraftScope("invoice-send", user);
    const key = heldDraftsUnder(unsettled).find((send) => send.signature === signature)?.key
      || submissionKeys.current.get(signature) || newSubmissionKey();
    submissionKeys.current.set(signature, key);
    holdDraft(heldDraftPart(unsettled, key), { signature, key });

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
          idempotency_key: key,
        }),
      });

      if (data.success) {
        submissionKeys.current.delete(signature);
        heldDraftsUnder(heldDraftPart(unsettled, key)).forEach((send) => consumeHeldDraft(send.scope, send));
        if (Array.isArray(data.invoices)) {
          invoicesRequestRef.current += 1;
          setLoadingPage(false);
          setCursor(data.next_cursor || null);
          setInvoices(data.invoices);
          setLoaded(true);
        } else if (data.invoice) {
          setInvoices((prev) => [data.invoice, ...prev]);
        } else {
          await loadInvoices();
        }

        const shownAmt = data.amount_total ?? data.amount_due;
        const sent = `Invoice sent${shownAmt ? ` for ${fmt(shownAmt, data.currency)}.` : "."}`;
        // A warning stays on the page until it is read; good news passes by.
        if (data.email_warning) setNotice(`${sent} Earlier email to this client was returned, so check the address or share the invoice link.`);
        else {
          setNotice("");
          notify(sent);
        }

        setFormOpen(false);
        setForm({
          customer_name: "",
          customer_email: "",
          item_name: "",
          price: "",
          quantity: 1,
          currency: accountCurrency,
        });
      } else {
        setFormError(plainFailure(data, "The invoice could not be created. Please try again."));
      }
    } catch (e2) {
      console.error(e2);
      setFormError(plainFailure(e2, "We could not confirm that the invoice was sent. Trying again with the same details will not send a second one."));
    } finally {
      setSending(false);
    }
  };

  const handleView = (url) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleResend = async (inv) => {
    if (reminding || reminded === inv.id) return;
    setReminding(inv.id);
    setReminded("");
    setRowError(null);
    const scope = JSON.stringify([workspaceEmail, inv.id]);
    if (!reminderKeys.current.has(scope)) reminderKeys.current.set(scope, newSubmissionKey());
    try {
      const data = await fetchJson(`${API}/api/stripe/invoice/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoice_id: inv.id, idempotency_key: reminderKeys.current.get(scope) }),
      });

      if (data.success) {
        reminderKeys.current.delete(scope);
        setReminded(inv.id);
        notify(`Reminder sent${inv.customer_name ? ` to ${inv.customer_name}` : ""}.`);
      } else {
        setRowError({ id: inv.id, text: plainFailure(data, "Could not send the reminder. Please try again.") });
      }
    } catch (e3) {
      setRowError({ id: inv.id, text: plainFailure(e3, "Could not send the reminder. Please try again.") });
      await loadInvoices();
    } finally {
      setReminding("");
    }
  };

  const showOlder = async () => {
    if (loadingPage) return;
    const known = new Set(invoices.map((inv) => String(inv.id)));
    await loadInvoices(cursor);
    // The button goes with the last page: carry on from the first invoice it added.
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const added = [...(pageRef.current?.querySelectorAll(".inv-row") || [])].find((item) => !known.has(item.dataset.flip));
      added?.querySelector("button")?.focus();
    });
  };

  const openDashboard = () => {
    if (dashboardUrl) {
      window.open(dashboardUrl, "_blank", "noopener,noreferrer");
    }
  };

  const now = new Date();
  const groups = groupInvoices(invoices);
  const unpaid = groups.find((group) => group.key === "unpaid")?.rows || [];
  const overdue = unpaid.filter((inv) => isOverdue(inv, now)).length;
  const owed = owedTotals(invoices).map((total) => fmt(total.amount, total.currency)).join(" and ");
  const order = groups.map((group) => `${group.key}:${group.rows.map((inv) => inv.id)}`).join("|");

  const row = (inv) => {
    const status = invoiceStatus(inv);
    const late = isOverdue(inv, now);
    const partly = status === "open" && inv.amount_paid > 0 && inv.amount_remaining > 0;
    const due = invoiceDay(inv.due_date, timeZone, now);
    const label = inv.number || inv.id;
    const remind = status === "open" && inv.amount_remaining > 0;
    // Under "Unpaid" the date speaks for itself; elsewhere it says what it is.
    const dueWord = status === "open" ? <span className="ui-sr">Due </span> : status === "paid" || status === "draft" ? "Due " : "Was due ";
    return (
      <li key={inv.id} className="inv-row" data-flip={inv.id} data-status={status}>
        <div className="inv-who">
          <strong>{inv.customer_name || inv.customer_email || "No client name"}</strong>
          {inv.number ? <span>{inv.number}</span> : null}
        </div>
        <span className={`inv-state${late ? " is-late" : ""}`}>{invoiceWords(inv, timeZone, now)}</span>
        <span className="inv-due">{due ? <>{dueWord}<span className="ui-num">{due}</span></> : null}</span>
        <span className="inv-amount">
          <strong className="ui-num">{fmt(invoiceAmount(inv), inv.currency)}</strong>
          {partly ? <small className="ui-num">left of {fmt(inv.amount_due, inv.currency)}</small> : null}
        </span>
        <div className="inv-actions">
          {remind ? (
            <button
              type="button"
              className={`product-button inv-remind${[reminding, reminded].includes(inv.id) ? " is-told" : ""}`}
              aria-label={`Send reminder for invoice ${label}`}
              aria-disabled={Boolean(reminding) || reminded === inv.id}
              onClick={() => handleResend(inv)}
            >
              {reminding === inv.id ? "Sending" : reminded === inv.id ? "Reminder sent" : "Send reminder"}
            </button>
          ) : null}
          {status === "draft" && !inv.invoice_url ? null : (
            <button type="button" className="product-button quiet" aria-label={`View invoice ${label}`} disabled={!inv.invoice_url} onClick={() => handleView(inv.invoice_url)}>
              View
            </button>
          )}
        </div>
        {rowError?.id === inv.id ? <p role="alert" className="inv-error">{rowError.text}</p> : null}
      </li>
    );
  };

  return (
    <div className="inv" ref={pageRef}>
      <div className="inv-top">
        <div className="inv-lead">
          {!loaded && !loadError ? <p className="ui-loading" role="status">Loading invoices</p> : null}
          {loaded && !invoices.length ? (
            <>
              <h2>No invoices yet</h2>
              <p>Send one and it is listed here, with what has been paid and what is still owed.</p>
            </>
          ) : null}
          {unpaid.length && owed ? (
            <p className="inv-owed">
              <strong>{owed}</strong>{" "}
              <span>to collect from {plural(unpaid.length, "invoice")}{overdue ? <>, <b>{overdue} overdue</b></> : null}</span>
            </p>
          ) : invoices.length ? (
            <p className="inv-owed">{cursor ? "None of the invoices listed here is waiting to be paid." : "Nothing is waiting to be paid."}</p>
          ) : null}
        </div>
        <div className="inv-tools">
          <button type="button" className="product-button primary" onClick={() => { setFormError(""); setFormOpen(true); }}>
            <LuPlus aria-hidden="true" />New invoice
          </button>
          <button type="button" className="product-button inv-stripe" onClick={openDashboard} disabled={!dashboardUrl}>
            Open in Stripe<LuExternalLink aria-hidden="true" />
          </button>
          <button type="button" className="product-button inv-refresh" aria-label="Refresh" title="Refresh" onClick={() => { if (!loadingPage) loadInvoices(); }} aria-disabled={loadingPage}>
            <LuRefreshCw aria-hidden="true" />
          </button>
        </div>
      </div>

      {notice ? (
        <div className="ui-notice" role="status">
          <span>{notice}</span>
          <button type="button" className="ui-close" aria-label="Close this message" onClick={() => setNotice("")}><LuX aria-hidden="true" /></button>
        </div>
      ) : null}
      {!formOpen && formError ? (
        <div className="ui-notice bad">
          <span role="alert">Invoice for {form.customer_name}: {formError}</span>
          <button type="button" className="product-button" onClick={() => setFormOpen(true)}>Open the invoice</button>
        </div>
      ) : null}
      {loadError ? (
        <div className="ui-notice bad">
          <span role="alert">{loadError}</span>
          <button type="button" className="product-button" onClick={() => loadInvoices()}>Try again</button>
        </div>
      ) : null}

      <FlipScope dep={order}>
        {groups.map((group) => (
          <section key={group.key} className="inv-group" aria-labelledby={`inv-${group.key}`}>
            <h2 id={`inv-${group.key}`}>{group.title} <span className="ui-num">{group.rows.length}</span></h2>
            <ul>{group.rows.map(row)}</ul>
          </section>
        ))}
      </FlipScope>

      {cursor ? (
        <div className="inv-more">
          <button type="button" className="product-button" aria-disabled={loadingPage} onClick={showOlder}>
            {loadingPage ? "Loading" : "Show older"}
          </button>
          {unpaid.length && owed ? <p className="ui-hint">The total above covers the invoices listed here.</p> : null}
        </div>
      ) : null}
      {account?.id ? (
        <p className="ui-hint inv-account">Connected Stripe account <span>{account.id}</span>, using {accountCurrency.toUpperCase()}.</p>
      ) : null}

      <InvoiceDialog
        open={formOpen}
        onClose={() => { setFormOpen(false); setFormError(""); }}
        leads={leads}
        form={form}
        setForm={setForm}
        onSubmit={handleSubmit}
        sending={sending}
        error={formError}
        currencies={currencies}
        accountCurrency={account?.default_currency ? accountCurrency.toUpperCase() : ""}
        money={fmt}
      />
    </div>
  );
}

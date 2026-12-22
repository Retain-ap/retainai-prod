import StripeSetupLink from "./StripeSetupLink";
import { workspaceRequest } from "../workspaceRequest";
import FeedNotice, { unavailable } from "./FeedNotice";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaCalendarPlus, FaCopy, FaFileInvoiceDollar, FaGlobe, FaUserPlus } from "react-icons/fa";
import { API_BASE } from "../config";
import { getWorkspaceCapabilities } from "../workspaceIdentity";
import { formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import {
  appointmentName,
  bookingSummary,
  clientSummary,
  formatMoney,
  greeting,
  moneySummary,
  withoutNewRequestTag,
} from "./myDay";
import "./MyDay.css";

async function getJson(url, options = {}) {
  const res = await workspaceRequest(url, {
    credentials: "include",
    ...options,
    headers: { Accept: "application/json", ...(options.headers || {}) },
  });
  const data = res.data;
  if (!res.ok) {
    const error = new Error(data?.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}

function Stat({ label, value, hint, tone }) {
  return (
    <div className={`myday-stat${tone ? ` myday-stat--${tone}` : ""}`}>
      <span className="myday-stat-label">{label}</span>
      <strong className="myday-stat-value">{value}</strong>
      {hint ? <span className="myday-stat-hint">{hint}</span> : null}
    </div>
  );
}

export default function MyDay({ clientFeed, appointmentFeed,
  user,
  leads,
  appointments,
  timeZone,
  onUpdateLead,
  onOpenSection,
  onOpenAppointments,
}) {
  const api = useMemo(() => String(API_BASE || "").replace(/\/$/, ""), []);
  const zone = timeZone || getBrowserTimeZone();
  const { canManageBilling } = getWorkspaceCapabilities(user);
  const [invoices, setInvoices] = useState(null);
  const [invoiceState, setInvoiceState] = useState("loading");
  const [form, setForm] = useState(null);
  const [copied, setCopied] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [formError, setFormError] = useState("");
  const [formRetry, setFormRetry] = useState(0);

  // Refreshed every minute and when the installed app comes back to the
  // foreground, so an app left open overnight shows the new day.
  const [now, setNow] = useState(() => new Date());
  // Website requests and bookings from other devices arrive on the server
  // while the app is open, so reload contacts and appointments when My day opens, when the app returns to the foreground and
  // every few minutes. The dashboard's reload keeps unsaved edits on top.
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    let first = true;
    const reloadContacts = () => {
      window.dispatchEvent(new Event("leads:changed"));
      // The dashboard may already be loading this workspace on direct entry.
      window.dispatchEvent(new CustomEvent("appointments:changed", { detail: { reusePending: first } }));
      // Invoices load on mount by themselves; later refreshes reload them too.
      if (!first) setRefreshTick((n) => n + 1);
      first = false;
    };
    reloadContacts();
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") reloadContacts();
    }, 3 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") reloadContacts();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const bookings = useMemo(() => bookingSummary(appointments, zone, now), [appointments, zone, now]);
  const clients = useMemo(() => clientSummary(leads, now, zone), [leads, now, zone]);
  const money = useMemo(() => moneySummary(invoices || [], now, zone), [invoices, now, zone]);
  const business = user?.business || user?.businessName || user?.business_name || "";
  const firstName = String(user?.name || user?.first_name || "").split(" ")[0];

  useEffect(() => {
    if (!canManageBilling) {
      setInvoiceState("hidden");
      return undefined;
    }
    if (!user?.stripe_connected) {
      setInvoiceState("not_connected");
      return undefined;
    }
    let live = true;
    getJson(`${api}/api/stripe/invoices`)
      .then((data) => {
        if (!live) return;
        setInvoices(Array.isArray(data?.invoices) ? data.invoices : []);
        setInvoiceState("ready");
      })
      .catch((err) => {
        if (!live) return;
        setInvoiceState(err.status === 400 ? "not_connected" : "error");
      });
    return () => {
      live = false;
    };
  }, [api, canManageBilling, user?.stripe_connected, refreshTick]);

  useEffect(() => {
    if (!canManageBilling) return undefined;
    let live = true;
    setFormError("");
    getJson(`${api}/api/intake/settings`)
      .then((data) => live && setForm(data))
      .catch(() => {
        if (live) setFormError("Couldn't check whether the form is on.");
      });
    return () => {
      live = false;
    };
  }, [api, canManageBilling, formRetry]);

  const turnOnForm = useCallback(async () => {
    setFormBusy(true);
    setFormError("");
    try {
      const data = await getJson(`${api}/api/intake/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable" }),
      });
      setForm(data);
    } catch {
      setFormError("Couldn't turn on the form. Please try again.");
    } finally {
      setFormBusy(false);
    }
  }, [api]);

  const copyLink = useCallback(async () => {
    if (!form?.endpoint) return;
    setFormError("");
    try {
      await navigator.clipboard.writeText(form.endpoint);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setFormError("Copy failed. Select the link and copy it manually.");
    }
  }, [form]);

  const markHandled = useCallback(
    async (lead) => {
      setRequestError("");
      const patch = withoutNewRequestTag(lead);
      try {
        await onUpdateLead({ ...lead, ...patch }, patch);
      } catch {
        setRequestError("Couldn't mark the request as done. Please try again.");
      }
    },
    [onUpdateLead]
  );

  return (
    <div className="myday">
      <header className="myday-hero">
        <p className="myday-date">
          {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: zone }).format(now)}
        </p>
        <h1>
          {greeting(now, zone)}
          {firstName ? `, ${firstName}` : ""}
        </h1>
        {business ? <p className="myday-business">{business}</p> : null}
      </header>

      <div className="myday-actions">
        <button type="button" onClick={onOpenAppointments}>
          <FaCalendarPlus aria-hidden="true" /> Add booking
        </button>
        <button type="button" onClick={() => onOpenSection?.("dashboard")}>
          <FaUserPlus aria-hidden="true" /> Clients
        </button>
        {canManageBilling ? (
          <button type="button" onClick={() => onOpenSection?.("invoices")}>
            <FaFileInvoiceDollar aria-hidden="true" /> New invoice
          </button>
        ) : null}
      </div>

      <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />
      <section className="myday-card" aria-labelledby="myday-today">
        <div className="myday-card-head">
          <h2 id="myday-today">Today's bookings</h2>
          {!unavailable(appointmentFeed) && <span className="myday-pill">{bookings.today.length} today</span>}
        </div>
        {unavailable(appointmentFeed) ? null : bookings.today.length === 0 ? (
          <p className="myday-empty">
            Nothing booked today.
            {bookings.next
              ? ` Next: ${appointmentName(bookings.next)} on ${formatDateKey(bookings.next.date, { weekday: "short", month: "short", day: "numeric" })}${bookings.next.time ? ` at ${formatTimeKey(bookings.next.time, { hour: "numeric", minute: "2-digit" })}` : ""}.`
              : ""}
          </p>
        ) : (
          <ul className="myday-list">
            {bookings.today.map((a, i) => (
              <li key={a.id || `${a.date}-${a.time}-${i}`} className={a.done ? "is-done" : ""}>
                <span className="myday-time">
                  {a.time ? formatTimeKey(a.time, { hour: "numeric", minute: "2-digit" }) : "Any time"}
                </span>
                <span className="myday-who">
                  <strong>{appointmentName(a)}</strong>
                  {a.title ? <span>{a.title}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {requestError && <p role="alert">{requestError}</p>}
      {!unavailable(clientFeed) && clients.requests.length > 0 ? (
        <section className="myday-card myday-card--alert" aria-labelledby="myday-requests">
          <div className="myday-card-head">
            <h2 id="myday-requests">New requests from your website</h2>
            <span className="myday-pill">{clients.requests.length}</span>
          </div>
          <ul className="myday-list">
            {(showAll ? clients.requests : clients.requests.slice(0, 5)).map((lead) => {
              const request = lead.website_requests?.[0];
              const phone = request?.phone || lead.phone;
              const email = request?.email || lead.email;
              return (
                <li key={lead.id || lead.email}>
                  <span className="myday-who">
                    <strong>{request?.name || lead.name || email || phone}</strong>
                    <span>{String(request?.note || String(lead.notes || "").split("\n")[0]).replace(/^Website request \S+ \| ?/, "")}</span>
                    <span className="myday-contact">
                      {phone ? <a href={`tel:${phone}`}>Call</a> : null}
                      {email && !(email === lead.email && lead.email_delivery) ? <a href={`mailto:${email}`}>Email</a> : null}
                    </span>
                  </span>
                  <button type="button" className="myday-small" onClick={() => markHandled(lead)}>
                    Done
                  </button>
                </li>
              );
            })}
          </ul>
          {!showAll && clients.requests.length > 5 && (
            <button type="button" className="myday-small" onClick={() => setShowAll(true)}>
              Show all {clients.requests.length} requests
            </button>
          )}
        </section>
      ) : null}

      <div className="myday-stats ra-keep-grid">
        {!unavailable(clientFeed) && <Stat label="Clients" value={clients.total} hint={`${clients.newThisMonth} new this month`} />}
        {invoiceState === "ready" ? (
          <>
            <Stat label="Paid this month" value={formatMoney(money.paidThisMonth, money.currency)} tone="good" />
            <Stat
              label="Waiting to be paid"
              value={formatMoney(money.waiting, money.currency)}
              hint={
                money.overdue.length
                  ? `${money.overdue.length} overdue`
                  : `${money.waitingCount} invoice${money.waitingCount === 1 ? "" : "s"}`
              }
              tone={money.overdue.length ? "warn" : ""}
            />
          </>
        ) : null}
      </div>
      {invoiceState === "ready" && (money.otherCurrencies.length || money.missingPaidAt || money.partial) ? (
        <p className="myday-empty myday-note">
          {money.otherCurrencies.length
            ? `Totals are in ${money.currency}. Invoices in ${money.otherCurrencies.join(", ")} are in Invoices. `
            : ""}
          {money.missingPaidAt ? "Paid invoices without a payment date are excluded. " : ""}
          {money.partial ? "Based on your latest 100 invoices." : ""}
        </p>
      ) : null}

      {invoiceState === "not_connected" ? (
        <section className="myday-card">
          <h2>Get paid by invoice</h2>
          <p className="myday-empty">{user?.stripe_status === "unknown" ? "We could not check Stripe." : "Set up Stripe to send invoices and see what's been paid here."}</p>
          <StripeSetupLink status={user?.stripe_status} />
        </section>
      ) : null}
      {invoiceState === "error" ? (
        <p className="myday-empty" role="status">Invoices couldn't load right now. They're still in Invoices.</p>
      ) : null}

      {canManageBilling ? (
        <section className="myday-card" aria-labelledby="myday-form">
          <h2 id="myday-form">
            <FaGlobe aria-hidden="true" /> Website booking form
          </h2>
          {formError && <p role="alert">{formError}</p>}
          {!form ? (
            formError ? (
              <button type="button" className="myday-small" onClick={() => setFormRetry((n) => n + 1)}>
                Try again
              </button>
            ) : <p role="status">Checking form settings…</p>
          ) : form.enabled ? (
            <>
              <p className="myday-empty">
                Give this link to whoever manages your website. Once connected, requests appear here and in Clients.
              </p>
              <div className="myday-link">
                <code>{form.endpoint}</code>
                <button type="button" className="myday-small" onClick={copyLink} aria-label="Copy form link">
                  <FaCopy aria-hidden="true" /> {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="myday-empty">Let clients send booking requests from your website straight into RetainAI.</p>
              <button type="button" className="myday-primary" disabled={formBusy} onClick={turnOnForm}>
                {formBusy ? "Turning on…" : "Turn on"}
              </button>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}

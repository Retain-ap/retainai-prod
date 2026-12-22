import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../apiBase";
import { addDaysToDateKey, dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import { formatPhone } from "./clientText";
import StripeSetupLink from "./StripeSetupLink";
import TabMarker from "./TabMarker";
import { namesakes } from "./clientVisits";
import "./product-system.css";
import "./ValueReceipt.css";

const PERIODS = [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"]];
const ZERO_DECIMAL = new Set(["jpy", "krw"]);
const OWNER_ONLY = "Only the workspace owner can see revenue.";
const CURRENCY_CHOICES = ["cad", "usd", "eur", "gbp", "aud", "nzd"];

export function formatMinor(minor, currency) {
  const code = String(currency || "cad").toUpperCase();
  const exponent = ZERO_DECIMAL.has(String(currency).toLowerCase()) ? 0 : 2;
  try {
    return new Intl.NumberFormat("en-CA", { style: "currency", currency: code }).format((minor || 0) / 10 ** exponent);
  } catch {
    return `${((minor || 0) / 10 ** exponent).toFixed(exponent)} ${code}`;
  }
}

/** A day (YYYY-MM-DD) is that day everywhere; a moment is on the workspace's day. */
function shortDate(value, timeZone) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "an unknown date";
  // A date never breaks across two lines.
  return formatDateKey(day ? value : dayKeyNow(timeZone, date), { year: "numeric", month: "short", day: "numeric" }).replace(/ /g, "\u00a0");
}

/** "on Dec 12, 2026", in one piece. */
const onDate = (iso, timeZone) => `on\u00a0${shortDate(iso, timeZone)}`;

/** The day as it was typed. Without it, a payment with only a day is that day's midnight, and noon is on the same day in the zones nearby too. */
const paidOn = (item) => item.paid_on || (item.paid_precision === "day" ? new Date(Date.parse(item.paid_at) + 12 * 3600000) : item.paid_at);

function newKey() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function Proof({ item }) {
  if (item.verification === "provider_verified") return <span className="status-pill active">Verified by Stripe</span>;
  if (item.verification === "unconfirmed") return <span className="status-pill">Payment not confirmed</span>;
  if (item.paid_outside_stripe) return <span className="status-pill">Marked paid outside Stripe</span>;
  return <span className="status-pill">Owner-recorded</span>;
}

async function call(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    credentials: "include",
    ...options,
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error === "owner_required" ? OWNER_ONLY : (data.error || `Request failed (${response.status})`));
    error.status = response.status;
    throw error;
  }
  return data;
}

/** Bookings RetainAI's server knows about, for the owner to tie a payment to. */
function bookingsFor(appointments, leadId, leads) {
  const normalize = value => String(value || "").trim().toLowerCase();
  const address = normalize(leads.find(lead => String(lead.id) === String(leadId))?.email);
  const unique = address && leads.filter(lead => normalize(lead.email) === address).length === 1;
  return (appointments || [])
    .filter(({ _backend: booking, lead }) => {
      if (!booking?.id) return false;
      if (booking.lead_id) return String(booking.lead_id) === String(leadId);
      if (booking.lead_email) return unique && normalize(booking.lead_email) === address;
      return String(lead?.id || "") === String(leadId);
    })
    .filter((appt) => ["scheduled", "completed"].includes(String(appt?._backend?.status || "scheduled").toLowerCase()))
    .map((appt) => ({
      id: String(appt._backend.id),
      label: [
        formatDateKey(appt.date, { year: "numeric", month: "short", day: "numeric" }) || appt.date,
        formatTimeKey(appt.time, { hour: "numeric", minute: "2-digit" }) || appt.time,
        `${appt.title || "Booking"} (${appt._backend.status || "scheduled"})`,
      ].filter(Boolean).join(", "),
    }));
}

const CHANNELS = { whatsapp: "WhatsApp", sms: "text message" };

const plain = (minor, currency) => {
  const exponent = ZERO_DECIMAL.has(String(currency).toLowerCase()) ? 0 : 2;
  return ((minor || 0) / 10 ** exponent).toFixed(exponent);
};

/** How the money came in, oldest first: the follow-up, what the client did, the payment. */
function Evidence({ item, timeZone }) {
  const { confirmation } = item;
  // The invoice is named once: by the step that confirmed it, or by the payment.
  const named = item.invoice_number && confirmation?.label?.includes(item.invoice_number);
  const more = [
    item.refunded_minor ? `Refunded ${formatMinor(item.refunded_minor, item.currency)}` : "",
    item.invoice_number && !named ? `Invoice ${item.invoice_number}` : "",
    item.reference || "",
    item.paid_precision === "day" ? "Time not recorded" : "",
  ].filter(Boolean);
  return (
    <ol className="value-chain">
      {item.followup && <li>Follow-up by {CHANNELS[item.followup.channel] || item.followup.channel} {onDate(item.followup.sent_at, timeZone)} <small>{item.followup.evidence}</small></li>}
      {confirmation && <li><span className="value-whole">{confirmation.label}</span> {onDate(confirmation.at, timeZone)}</li>}
      <li className={`is-paid${item.verification === "unconfirmed" ? " is-open" : ""}`}>
        Paid {formatMinor(item.amount_minor, item.currency)} {onDate(paidOn(item), timeZone)}
        {more.map((text) => <React.Fragment key={text}> <small>{text}</small></React.Fragment>)}
      </li>
    </ol>
  );
}

function Payment({ item, timeZone, busy, onRefund, onRemove }) {
  const [asking, setAsking] = useState(""); // "refund" or "remove"
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const row = useRef(null);
  const opener = useRef("");
  const alive = useRef(true);
  const name = item.customer_name || "Client";
  const field = `value-refund-${item.id}`;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    const target = asking ? "[data-first]" : opener.current ? `[data-ask="${opener.current}"]` : "";
    if (!target) return;
    const element = row.current?.querySelector(target);
    element?.focus();
    element?.select?.();
    if (!asking) opener.current = "";
  }, [asking]);

  const ask = (what) => {
    opener.current = what;
    setError("");
    setAmount(plain(item.refunded_minor, item.currency));
    setAsking(what);
  };
  const run = async (event) => {
    event.preventDefault();
    if (working) return;
    if (asking === "refund" && !(amount.trim() && Number(amount) >= 0)) {
      setError("Enter an amount such as 20.00, or 0 for none.");
      row.current?.querySelector("input")?.focus();
      return;
    }
    setError("");
    setWorking(true);
    try {
      await (asking === "refund" ? onRefund(item, amount.trim()) : onRemove(item));
      if (alive.current) setAsking("");
    } catch (failure) {
      if (alive.current) setError(failure.message);
    } finally {
      if (alive.current) setWorking(false);
    }
  };
  const onKeyDown = (event) => {
    if (event.key !== "Escape" || working) return;
    event.stopPropagation();
    setAsking("");
  };

  return (
    <li ref={row} className="value-item">
      <div className="value-who"><h3>{name}</h3><Proof item={item} /></div>
      <strong className="value-net">{formatMinor(item.net_minor, item.currency)}</strong>
      <Evidence item={item} timeZone={timeZone} />
      {item.settlement_text && item.source === "stripe" ? <p className="value-reason">{item.settlement_text}{item.refunds_stale ? `. Refunds last checked ${shortDate(item.refunds_checked_at, timeZone)}.` : ""}</p> : null}
      {item.reason ? <p className="value-reason">Not counted: {item.reason}</p> : null}
      {item.source === "manual" && !asking ? (
        <div className="value-actions">
          <button type="button" className="product-button quiet" data-ask="refund" onClick={() => ask("refund")} disabled={busy}>Record refund</button>
          <button type="button" className="product-button quiet" data-ask="remove" onClick={() => ask("remove")} disabled={busy}>Remove</button>
        </div>
      ) : null}
      {asking === "refund" ? (
        <form className="value-ask" noValidate onSubmit={run} onKeyDown={onKeyDown} aria-label={`Record a refund for ${name}`}>
          <label htmlFor={field}>Total refunded, in {String(item.currency).toUpperCase()}</label>
          <div className="value-ask-row">
            <input data-first id={field} className="product-input" inputMode="decimal" autoComplete="off" value={amount} aria-invalid={Boolean(error)} aria-describedby={`${field}-help`} onChange={(event) => setAmount(event.target.value)} />
            <button type="submit" className="product-button primary" aria-disabled={working || undefined}>{working ? "Saving" : "Save"}</button>
            <button type="button" className="product-button quiet" disabled={working} onClick={() => setAsking("")}>Cancel</button>
          </div>
          <p id={`${field}-help`} className={error ? "value-error" : "ui-hint"} role={error ? "alert" : undefined}>{error || "Enter 0 if nothing was refunded."}</p>
        </form>
      ) : null}
      {asking === "remove" ? (
        <form className="value-ask" onSubmit={run} onKeyDown={onKeyDown} aria-label={`Remove the payment from ${name}`}>
          <p>Remove this owner-recorded payment? This can't be undone.</p>
          <div className="value-ask-row">
            <button type="submit" className="product-button danger" aria-disabled={working || undefined}>{working ? "Removing" : "Remove payment"}</button>
            <button data-first type="button" className="product-button" disabled={working} onClick={() => setAsking("")}>Keep it</button>
          </div>
          {error ? <p className="value-error" role="alert">{error}</p> : null}
        </form>
      ) : null}
    </li>
  );
}

export default function ValueReceipt({ leads = [], appointments = [], timeZone = getBrowserTimeZone() }) {
  const [period, setPeriod] = useState("90");
  const [loaded, setLoaded] = useState(null); // { query, receipt }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [show, setShow] = useState("linked");
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const newest = useRef(0);
  const client = useRef(null);
  const recordButton = useRef(null);
  const formWasOpen = useRef(false);

  const today = dayKeyNow(timeZone);
  const since = addDaysToDateKey(today, 1 - Number(period));
  const query = `since=${since}&until=${today}`;

  // Only the newest answer counts: an earlier period can come back later. What
  // is asked for is the period on screen now, which can change during a save.
  const wanted = useRef(query);
  const load = useCallback(async () => {
    const turn = ++newest.current;
    const asked = wanted.current;
    setError("");
    try {
      const receipt = await call(`value-receipt?${asked}`);
      if (turn !== newest.current) return null;
      setLoaded({ query: asked, receipt });
      return receipt;
    } catch (err) {
      if (turn !== newest.current) return null;
      setLoaded(null);
      setError(err.message);
      return null;
    }
  }, []);

  useEffect(() => {
    wanted.current = query;
    load();
  }, [load, query]);

  const formOpen = Boolean(form);
  useEffect(() => {
    if (formOpen) {
      client.current?.focus();
      formWasOpen.current = true;
    }
  }, [formOpen]);
  // Back to the button that opened the form, once it can take the keyboard again.
  useEffect(() => {
    if (formOpen || busy || !formWasOpen.current) return;
    formWasOpen.current = false;
    recordButton.current?.focus();
  }, [formOpen, busy]);

  async function sync() {
    if (busy) return;
    setBusy("sync"); setNotice(""); setError("");
    try {
      const result = await call("value-receipt/sync", { method: "POST" });
      const partial = result.truncated ? " Only the newest 1,000 invoices were read." : "";
      const stale = result.not_refreshed ? ` ${result.not_refreshed} earlier Stripe payment${result.not_refreshed === 1 ? " was" : "s were"} not re-checked, so their refunds may be out of date.` : "";
      setNotice(`Read ${result.read} paid Stripe invoice${result.read === 1 ? "" : "s"}: ${result.added} new, ${result.updated} updated.${partial}${stale}`);
      await load();
    } catch (err) { setError(err.message === "stripe_read_failed" ? "Stripe could not be reached. Nothing was changed; try again." : err.message); }
    finally { setBusy(""); }
  }

  async function savePayment(event) {
    event.preventDefault();
    if (busy) return;
    setBusy("save"); setFormError("");
    try {
      const { record } = await call("value-receipt/payments", { method: "POST", body: JSON.stringify(form) });
      setForm(null);
      setNotice("Payment recorded. It is shown as owner-recorded, not verified.");
      const now = await load();
      if (!record || !now) return;
      // The list that holds it is the one to show.
      const saved = (now.items || []).find((item) => item.id === record.id);
      if (saved) setShow(saved.linked ? "linked" : "unlinked");
      else setNotice("Payment recorded. Its date is outside the period shown here.");
    } catch (err) { setFormError(err.message); }
    finally { setBusy(""); }
  }

  async function removePayment(item) {
    await call(`value-receipt/payments/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    setNotice(`Removed the payment from ${item.customer_name || "this client"}.`);
    recordButton.current?.focus();
    await load();
  }

  async function recordRefund(item, value) {
    await call(`value-receipt/payments/${encodeURIComponent(item.id)}/refund`, { method: "POST", body: JSON.stringify({ refunded_amount: value }) });
    setNotice("Refund saved. The totals are updated.");
    await load();
  }

  async function exportCsv() {
    if (busy) return;
    setBusy("export"); setError("");
    try {
      const response = await fetch(apiUrl(`value-receipt/export.csv?${query}`), { credentials: "include" });
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `retainai-value-receipt-${since}-to-${today}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) { setError(err.message); }
    finally { setBusy(""); }
  }

  const receipt = loaded?.receipt;
  const ownerOnly = error === OWNER_ONLY;
  const head = (
    <div className="value-head">
      <h2 id="value-title">Verified revenue</h2>
      {ownerOnly ? null : (
        <div className="value-period">
          <label htmlFor="value-period">Period</label>
          <select id="value-period" className="product-input" value={period} onChange={(event) => setPeriod(event.target.value)}>
            {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      )}
    </div>
  );

  if (!receipt) {
    return (
      <section className="value-receipt" aria-labelledby="value-title">
        {head}
        {error ? (
          <div className="value-stopped">
            <p role="alert">{error}</p>
            {ownerOnly ? null : <button type="button" className="product-button" onClick={load}>Try again</button>}
          </div>
        ) : <p className="ui-loading">Loading verified revenue</p>}
      </section>
    );
  }

  const currencies = Object.entries(receipt.totals || {});
  const all = receipt.items || [];
  const items = all.filter((item) => (show === "linked" ? item.linked : !item.linked));
  const linkedAny = currencies.some(([, total]) => total.linked_verified_minor || total.linked_owner_recorded_minor);
  const clients = leads.filter((lead) => lead.id);
  const which = namesakes(clients);
  const lastRead = receipt.stripe_connected ? `Stripe last read ${receipt.sync?.last_synced_at ? shortDate(receipt.sync.last_synced_at, timeZone) : "never"}.` : "";
  const change = (patch) => setForm({ ...form, ...patch });

  return (
    <section className="value-receipt" aria-labelledby="value-title" aria-busy={loaded.query !== query}>
      {head}
      {error ? <div className="ui-notice bad" role="alert"><span>{error}</span></div> : null}

      {currencies.map(([currency, total]) => (
        <div className="value-total" key={currency} data-testid={`value-total-${currency}`}>
          <div><span>Linked, verified by Stripe</span><strong>{formatMinor(total.linked_verified_minor, currency)}</strong></div>
          <div><span>Linked, owner-recorded</span><strong>{formatMinor(total.linked_owner_recorded_minor, currency)}</strong></div>
          <p>
            {total.linked_count} of {total.payment_count} {currency.toUpperCase()} payments linked. All paid: {formatMinor(total.paid_verified_minor, currency)} verified, {formatMinor(total.paid_owner_recorded_minor, currency)} owner-recorded.
            {total.paid_unconfirmed_minor ? ` ${formatMinor(total.paid_unconfirmed_minor, currency)} shown as paid by Stripe without a confirmed charge (not counted).` : ""}
          </p>
        </div>
      ))}
      {currencies.length === 0 ? (
        <p className="value-none">
          No payments are recorded for this period yet. {receipt.stripe_connected
            ? "Update from Stripe to read your paid invoices, or record a payment you took in person."
            : "Connect Stripe to read your paid invoices, or record a payment you took in person."}
        </p>
      ) : null}
      {!linkedAny && currencies.length > 0 ? <p className="value-none">No payment in this period followed a recorded RetainAI follow-up and booking or invoice.</p> : null}
      <p className="ov-copy"><b>What linked means.</b> {receipt.rules.linked_means} {receipt.rules.not_causal}</p>
      {receipt.sync?.last_synced_at && (!receipt.sync.complete || receipt.sync.stale_items > 0) ? (
        <div className="ui-notice" role="note">
          <span>The last Stripe update was partial{receipt.sync.stale_items ? `: refunds for ${receipt.sync.stale_items} payment${receipt.sync.stale_items === 1 ? "" : "s"} shown here were not re-checked` : ""}. Totals may not reflect recent refunds.</span>
        </div>
      ) : null}

      <div className="value-actions">
        <button ref={recordButton} type="button" className={`product-button${formOpen ? "" : " primary"}`} aria-expanded={formOpen} onClick={() => { setNotice(""); setFormError(""); setForm({ lead_id: "", amount: "", currency: "cad", paid_at: today, paid_time: "", appointment_id: "", reference: "", idempotency_key: newKey() }); }} disabled={Boolean(busy) || formOpen || !clients.length}>Record a payment</button>
        {receipt.stripe_connected
          ? <button type="button" className="product-button" onClick={sync} aria-disabled={Boolean(busy) || undefined}>{busy === "sync" ? "Reading Stripe" : "Update from Stripe"}</button>
          : <StripeSetupLink status={receipt.stripe_status} />}
        <button type="button" className="product-button quiet value-export" onClick={exportCsv} aria-disabled={Boolean(busy) || undefined}>{busy === "export" ? "Exporting" : "Export CSV"}</button>
        <p className="value-status" role="status">{notice || lastRead || (clients.length ? "" : "Add a client before you record a payment.")}</p>
      </div>

      {form ? (
        <form className="value-form" onSubmit={savePayment} aria-label="Record a payment">
          <p className="ov-copy">For payments taken outside Stripe, such as cash, a card terminal or an <span className="value-whole">e-transfer.</span> They are shown as owner-recorded, never as verified.</p>
          <div className="ui-field">
            <label htmlFor="value-client">Client</label>
            <select ref={client} id="value-client" className="product-input" required value={form.lead_id} onChange={(e) => change({ lead_id: e.target.value, appointment_id: "" })}>
              <option value="">Choose a client</option>
              {clients.map((lead) => {
                const name = lead.name || lead.email || formatPhone(lead.phone) || "Unnamed client";
                return <option key={lead.id} value={lead.id}>{lead.name && which(lead) ? `${name}, ${which(lead)}` : name}</option>;
              })}
            </select>
          </div>
          <div className="ui-field">
            <label htmlFor="value-amount">Amount</label>
            <input id="value-amount" className="product-input" inputMode="decimal" autoComplete="off" required value={form.amount} onChange={(e) => change({ amount: e.target.value })} />
          </div>
          <div className="ui-field">
            <label htmlFor="value-currency">Currency</label>
            <select id="value-currency" className="product-input" value={form.currency} onChange={(e) => change({ currency: e.target.value })}>{CURRENCY_CHOICES.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}</select>
          </div>
          <div className="ui-field">
            <label htmlFor="value-date">Date received</label>
            <input id="value-date" className="product-input" type="date" required max={today} value={form.paid_at} onChange={(e) => change({ paid_at: e.target.value })} />
          </div>
          <div className="ui-field">
            <label htmlFor="value-time">Time received (optional)</label>
            <input id="value-time" className="product-input" type="time" aria-describedby="value-time-help" value={form.paid_time} onChange={(e) => change({ paid_time: e.target.value })} />
          </div>
          <div className="ui-field">
            <label htmlFor="value-reference">Reference (optional)</label>
            <input id="value-reference" className="product-input" maxLength={120} autoComplete="off" value={form.reference} onChange={(e) => change({ reference: e.target.value })} />
          </div>
          <div className="ui-field is-wide">
            <label htmlFor="value-booking">Booking this payment is for (optional)</label>
            <select id="value-booking" className="product-input" value={form.appointment_id} onChange={(e) => change({ appointment_id: e.target.value })}>
              <option value="">No booking (won't be linked)</option>
              {(form.lead_id ? bookingsFor(appointments, form.lead_id, leads) : []).map((booking) => <option key={booking.id} value={booking.id}>{booking.label}</option>)}
            </select>
            <p id="value-time-help" className="ui-hint">A payment is linked only through the booking you choose here. Without a time, a booking made the same day can't be linked, because their order is unknown.</p>
          </div>
          {formError ? <p className="value-error" role="alert">{formError}</p> : null}
          <div className="value-actions">
            <button type="submit" className="product-button primary" aria-disabled={busy === "save" || undefined}>{busy === "save" ? "Saving" : "Save payment"}</button>
            <button type="button" className="product-button" disabled={busy === "save"} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      ) : null}

      {all.length ? (
        <>
          <div className="product-tabs value-filter" role="group" aria-label="Show payments">
            <TabMarker active={show} />
            {[["linked", "Linked"], ["unlinked", "Not linked"]].map(([key, label]) => (
              <button key={key} type="button" className={`product-tab ${show === key ? "active" : ""}`} aria-pressed={show === key} onClick={() => setShow(key)}>{label}</button>
            ))}
          </div>
          {items.length ? (
            <ul className="value-items">
              {items.map((item) => <Payment key={item.id} item={item} timeZone={timeZone} busy={Boolean(busy)} onRefund={recordRefund} onRemove={removePayment} />)}
            </ul>
          ) : <p className="value-none">{show === "linked" ? "No linked payments in this period." : "Every payment in this period is linked."}</p>}
        </>
      ) : null}
      <p className="ui-hint value-excluded">{receipt.rules.excluded}</p>
    </section>
  );
}

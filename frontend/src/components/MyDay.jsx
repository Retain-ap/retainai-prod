import StripeSetupLink from "./StripeSetupLink";
import { workspaceRequest } from "../workspaceRequest";
import FeedNotice, { unavailable } from "./FeedNotice";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuCalendarPlus, LuCheck, LuCopy, LuFileText } from "react-icons/lu";
import { API_BASE } from "../config";
import { getWorkspaceCapabilities } from "../workspaceIdentity";
import { sentence } from "./BookingParts";
import { compareAppointmentToNow, dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import {
  appointmentName,
  bookingSummary,
  clientSummary,
  formatMoney,
  greeting,
  moneySummary,
  withoutNewRequestTag,
} from "./myDay";
import { rebookingSuggestions } from "../rebooking";
import { formatPhone } from "./clientText";
import { namesakes } from "./clientVisits";
import { mayDraft } from "./emailPermission";
import { followUpContext } from "./followUpContext";
import { longGone, rhythmWords, visitState } from "../visitState";
import { VisitAxis, VisitRow, firstVisit } from "./VisitLine";
import FlipScope, { focusInPlace } from "./FlipScope";
import { useNotify } from "./Notices";
import ServiceSetupPanel from "./ServiceSetupPanel";
import usePressOnce from "./usePressOnce";
import "./product-system.css";
import "./MyDay.css";

const PAST_DUE_SHOWN = 6;
const OTHERS_SHOWN = 5;
// The lines are drawn once per visit to the app, not every time Today opens.
let drawnOnce = false;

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

const nameOf = (lead) => lead.name || lead.email || formatPhone(lead.phone) || "Client";

const requestRow = (lead) => [...document.querySelectorAll("[data-request]")]
  .find((row) => row.dataset.request === String(lead.id || lead.email))?.querySelector(".product-button");

function Figure({ label, value, hint, tone }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint ? <dd className={`myday-hint${tone ? ` ${tone}` : ""}`}>{hint}</dd> : null}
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
  onAddBooking,
  onOpenAppointments,
  onOpenClient,
  onOpenClients,
  onOpenImports,
  onSettings,
  onDraftFollowUp,
  onMarkContacted,
  onBookingOutcome,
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

  // A press shows its result at once and is taken back if the server refuses.
  // Each entry lives only until the dashboard's own data says the same.
  const [contacted, setContacted] = useState({});
  const [fresh, setFresh] = useState("");
  const [outcomes, setOutcomes] = useState({});
  // Said at the bottom of the screen: the row it is about may be far down the list.
  const notify = useNotify();
  const list = useRef(null);
  const once = usePressOnce();
  // Finds what the keyboard moves to once the row it was on has gone.
  const nextFocus = useRef(null);
  const shownLeads = useMemo(
    () => leads.map((lead) => (contacted[lead.id] ? { ...lead, last_outreach_at: contacted[lead.id] } : lead)),
    [leads, contacted]
  );
  const shownAppointments = useMemo(
    () => (appointments || []).map((visit) => (outcomes[visit.id]
      ? { ...visit, status: outcomes[visit.id], done: true, completed: outcomes[visit.id] === "completed" }
      : visit)),
    [appointments, outcomes]
  );
  const today = dayKeyNow(zone, now);
  const bookings = useMemo(() => bookingSummary(shownAppointments, zone, now), [shownAppointments, zone, now]);
  const rhythm = useMemo(
    () => rebookingSuggestions({ leads: shownLeads, appointments: shownAppointments, user, today, timeZone: zone }),
    [shownLeads, shownAppointments, user, today, zone]
  );
  const which = useMemo(() => namesakes(leads), [leads]);
  const clients = useMemo(() => clientSummary(leads, now, zone), [leads, now, zone]);
  const money = useMemo(() => moneySummary(invoices || [], now, zone), [invoices, now, zone]);
  // Someone who is in today is in the bookings above, not also in the lists of
  // people to bring back: a weekly client is due again the moment they leave.
  const here = new Set(bookings.today.map((visit) => String(visit.lead?.id || visit.lead_id || "")));
  const away = rhythm.filter((item) => !here.has(String(item.lead.id || "-")));
  const lateAll = away.filter((item) => visitState(item) === "late");
  const late = lateAll.filter((item) => !longGone(item));
  const gone = lateAll.length - late.length;
  const soon = away.filter((item) => visitState(item) === "soon");
  const waiting = away
    .filter((item) => visitState(item) === "waiting")
    .sort((a, b) => b.contactedOn.localeCompare(a.contactedOn) || a.daysUntilDue - b.daysUntilDue);
  const rhythmByLead = new Map(rhythm.map((item) => [String(item.lead.id || ""), item]));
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
    async (lead, after) => {
      setRequestError("");
      const patch = withoutNewRequestTag(lead);
      nextFocus.current = () => (after && requestRow(after)) || document.getElementById("myday-requests") || document.getElementById("myday-title");
      try {
        await onUpdateLead({ ...lead, ...patch }, patch);
        notify(`${lead.name || lead.email || formatPhone(lead.phone) || "The request"} is done. They stay in Clients.`);
      } catch (error) {
        if (!error?.kept) setRequestError("Couldn't mark the request as done. Please try again.");
      }
    },
    [notify, onUpdateLead]
  );

  const showVisits = !unavailable(clientFeed) && !unavailable(appointmentFeed);
  const hasRows = showVisits && (bookings.today.length > 0 || rhythm.length > 0);

  // The first list of the day draws its late bars; later ones are simply there.
  const [drawing, setDrawing] = useState(() => !drawnOnce);
  useEffect(() => {
    if (!hasRows || !drawing) return undefined;
    drawnOnce = true;
    const timer = setTimeout(() => setDrawing(false), 900);
    return () => clearTimeout(timer);
  }, [hasRows, drawing]);

  // A row that leaves takes the keyboard's place with it: hand it to the next.
  useEffect(() => {
    const find = nextFocus.current;
    if (!find) return;
    nextFocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    focusInPlace(find());
  });
  const rowControl = (id) => [...(list.current?.querySelectorAll("[data-flip]") || [])]
    .find((item) => item.dataset.flip === id)?.querySelector("button, a");

  const settle = (setter, id) => setter((current) => {
    const next = { ...current };
    delete next[id];
    return next;
  });

  const markContacted = async (item) => {
    const id = item.lead.id;
    const after = late[late.indexOf(item) + 1] || late[late.indexOf(item) - 1];
    nextFocus.current = () => (after && rowControl(`c-${after.lead.id}`)) || document.getElementById("myday-late");
    setNow(new Date()); // the minute may have turned the day since the last tick
    setContacted((current) => ({ ...current, [id]: new Date().toISOString() }));
    try {
      await onMarkContacted(item.lead);
    } catch (error) {
      notify(error?.message || "The contact could not be recorded.", { tone: "bad" });
    } finally {
      settle(setContacted, id);
    }
  };

  const recordOutcome = async (visit, status) => {
    const at = bookings.today.findIndex((item) => item.id === visit.id);
    const beside = bookings.today[at + 1] || bookings.today[at - 1];
    nextFocus.current = () => rowControl(`b-${visit.id}`)
      || (beside && rowControl(`b-${beside.id}`)) || document.getElementById("myday-today");
    setNow(new Date());
    if (status === "completed") setFresh(visit.id);
    setOutcomes((current) => ({ ...current, [visit.id]: status }));
    try {
      await onBookingOutcome(visit, status);
    } catch (error) {
      notify(error?.message || "The booking could not be updated.", { tone: "bad" });
    } finally {
      settle(setOutcomes, visit.id);
    }
  };

  const bookingRow = (visit, index) => {
    const id = visit.id || `${visit.date}-${visit.time}-${index}`;
    const name = appointmentName(visit);
    const client = leads.find((lead) => lead.id && String(lead.id) === String(visit.lead?.id || visit.lead_id || ""));
    const item = rhythmByLead.get(String(client?.id || "")) || null;
    const done = visit.done || String(visit.status || "").toLowerCase() === "completed";
    const started = !visit.time || compareAppointmentToNow(visit.date, visit.time, zone, now, visit.appointment_time) <= 0;
    return (
      <VisitRow
        key={id}
        id={`b-${id}`}
        className={`is-booking${fresh === visit.id ? " is-fresh" : ""}`}
        state={done && item ? "done" : ""}
        name={name}
        detail={<><b>{visit.time ? formatTimeKey(visit.time, { hour: "numeric", minute: "2-digit" }) : "Any time"}</b>{visit.title ? ` ${visit.title}` : ""}</>}
        item={done ? item : item?.bookedFor === today ? item : { ...(item || firstVisit(today)), bookedFor: today }}
        today={today}
        label={done && Boolean(item)}
        onOpen={client && onOpenClient ? () => onOpenClient(client) : undefined}
        actions={done ? (
          <span className="myday-done"><LuCheck aria-hidden="true" /> Complete</span>
        ) : onBookingOutcome && visit._backend?.id && started ? (
          <>
            <button type="button" className="product-button" aria-label={`Complete ${name}`} onClick={() => recordOutcome(visit, "completed")}>Complete</button>
            <button type="button" className="product-button quiet" aria-label={`No-show ${name}`} onClick={() => recordOutcome(visit, "no_show")}>No-show</button>
          </>
        ) : null}
      />
    );
  };

  const clientRow = (item, actions, lead = false) => (
    <VisitRow
      lead={lead}
      key={item.lead.id || item.lead.email}
      id={`c-${item.lead.id || item.lead.email}`}
      name={nameOf(item.lead)}
      which={which(item.lead)}
      detail={rhythmWords(item)}
      item={item}
      today={today}
      onOpen={onOpenClient ? () => onOpenClient(item.lead) : undefined}
      actions={actions}
    />
  );

  // One filled button in the list: the person to start with.
  const lateActions = (item, first) => {
    const { lead } = item;
    const button = `product-button${first ? " primary" : ""}`;
    return (
      <>
        {onDraftFollowUp && mayDraft(lead) ? (
          <button type="button" className={button} aria-label={`Draft follow-up ${nameOf(lead)}`} onClick={() => onDraftFollowUp(lead, followUpContext(item))}>Draft follow-up</button>
        ) : lead.phone ? (
          <a className={button} aria-label={`Call ${nameOf(lead)}`} href={`tel:${lead.phone}`}>Call</a>
        ) : null}
        {onMarkContacted && lead.id ? (
          <button type="button" className="product-button quiet" aria-label={`Mark as contacted ${nameOf(lead)}`} onClick={() => markContacted(item)}>Mark as contacted</button>
        ) : null}
      </>
    );
  };

  const more = (count, filter, text) => (count > 0 && onOpenClients ? (
    <p className="va-note"><button type="button" className="ui-link" onClick={() => onOpenClients(filter)}>{text}</button></p>
  ) : null);

  const order = [
    ...bookings.today.map((visit) => `b${visit.id}${visit.done}`),
    ...late.map((item) => `l${item.lead.id}`),
    ...soon.map((item) => `s${item.lead.id}`),
    ...waiting.map((item) => `w${item.lead.id}`),
  ].join();

  return (
    <div className="myday">
      <header className="myday-hero">
        <div>
          <h1 id="myday-title" tabIndex={-1}>
            {greeting(now, zone)}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p>
            <time dateTime={today}>
              {new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: zone }).format(now)}
            </time>
            {business ? <span>{business}</span> : null}
          </p>
        </div>
        <div className="myday-actions">
          <button type="button" className="product-button" onClick={() => (onAddBooking ? onAddBooking() : onOpenAppointments?.())}>
            <LuCalendarPlus aria-hidden="true" /> Add booking
          </button>
          {canManageBilling ? (
            <button type="button" className="product-button" onClick={() => onOpenSection?.("invoices")}>
              <LuFileText aria-hidden="true" /> New invoice
            </button>
          ) : null}
        </div>
      </header>

      <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />

      {onSettings && showVisits ? (
        <ServiceSetupPanel
          key={user?.email}
          user={user}
          onSettings={onSettings}
          preset={user?.setup_preset === "salon_barber" ? "salon_barber" : "general"}
          leads={leads}
          appointments={appointments}
          rebooking={rhythm}
          today={today}
          onOpenPlaybooks={() => onOpenSection?.("automations")}
          onOpenImports={onOpenImports}
          onAddBooking={onAddBooking}
          onOpenAppointments={onOpenAppointments}
        />
      ) : null}

      {requestError && <div className="ui-notice bad" role="alert"><span>{requestError}</span></div>}
      {!unavailable(clientFeed) && clients.requests.length > 0 ? (
        <section className="myday-requests" aria-labelledby="myday-requests">
          <div className="myday-head">
            <h2 id="myday-requests" tabIndex={-1}>New requests from your website</h2>
            <span className="va-count">{clients.requests.length}</span>
          </div>
          <ul onClickCapture={once}>
            {(showAll ? clients.requests : clients.requests.slice(0, 5)).map((lead, index) => {
              const request = lead.website_requests?.[0];
              const phone = request?.phone || lead.phone;
              const email = request?.email || lead.email;
              const name = request?.name || lead.name || email || formatPhone(phone);
              return (
                <li key={lead.id || lead.email} data-request={lead.id || lead.email}>
                  <span className="myday-who">
                    <strong>{name}</strong>
                    <span>{String(request?.note || String(lead.notes || "").split("\n")[0]).replace(/^Website request \S+ \| ?/, "")}</span>
                  </span>
                  <span className="myday-reach">
                    {phone ? <a className="product-button" aria-label={`Call ${name}`} href={`tel:${phone}`}>Call</a> : null}
                    {email && !(email === lead.email && lead.email_delivery) ? <a className="product-button" aria-label={`Email ${name}`} href={`mailto:${email}`}>Email</a> : null}
                    <button type="button" className="product-button quiet" aria-label={`Done ${name}`} onClick={() => markHandled(lead, clients.requests[index + 1] || clients.requests[index - 1])}>
                      Done
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          {!showAll && clients.requests.length > 5 && (
            <button type="button" className="ui-link" onClick={() => setShowAll(true)}>
              Show all {clients.requests.length} requests
            </button>
          )}
        </section>
      ) : null}

      <div ref={list}>
        {/* The first rows are simply there; only what changes later moves. */}
        <FlipScope key={hasRows ? "rows" : "none"} dep={order} onClickCapture={once}>
          <VisitAxis today={today} ruler={hasRows} className={`is-list is-day${hasRows ? "" : " is-empty"}${drawing ? " is-drawing" : ""}`}>
            <section className="va-section" aria-labelledby="myday-today">
              <div className="va-head" data-flip="head-today">
                <h2 id="myday-today" tabIndex={-1}>Today's bookings</h2>
                {!unavailable(appointmentFeed) && bookings.today.length ? <span className="va-count">{bookings.today.length}</span> : null}
              </div>
              {unavailable(appointmentFeed) ? null : bookings.today.length === 0 ? (
                <p className="va-note">
                  <span>
                    Nothing booked today.
                    {bookings.next
                      ? sentence(` Next: ${appointmentName(bookings.next)} on ${formatDateKey(bookings.next.date, { weekday: "short", month: "short", day: "numeric" })}${bookings.next.time ? ` at ${formatTimeKey(bookings.next.time, { hour: "numeric", minute: "2-digit" })}` : ""}`)
                      : ""}
                  </span>
                </p>
              ) : <ul>{bookings.today.map(bookingRow)}</ul>}
            </section>

            {showVisits ? (
              <section className="va-section" aria-labelledby="myday-late">
                <div className="va-head" data-flip="head-late">
                  <h2 id="myday-late" tabIndex={-1}>Past due</h2>
                  {late.length ? <span className="va-count">{late.length}</span> : null}
                </div>
                {late.length ? <ul>{late.slice(0, PAST_DUE_SHOWN).map((item, index) => clientRow(item, lateActions(item, index === 0), index === 0))}</ul> : (
                  <p className="va-note">
                    <span>
                      {rhythm.length
                        ? "No one is past due."
                        : "Mark bookings complete and RetainAI learns how often each client comes in. Anyone who has gone past their usual time is listed here."}
                    </span>
                  </p>
                )}
                {more(late.length - PAST_DUE_SHOWN, "due", `Show all ${late.length} past due`)}
                {more(gone, "quiet", gone === 1 ? "1 client has been away much longer" : `${gone} clients have been away much longer`)}
              </section>
            ) : null}

            {showVisits && soon.length ? (
              <section className="va-section" aria-labelledby="myday-soon">
                <div className="va-head" data-flip="head-soon">
                  <h2 id="myday-soon">Due this week</h2>
                  <span className="va-count">{soon.length}</span>
                </div>
                <ul>{soon.slice(0, OTHERS_SHOWN).map((item) => clientRow(item))}</ul>
                {more(soon.length - OTHERS_SHOWN, "soon", `Show all ${soon.length} due this week`)}
              </section>
            ) : null}

            {showVisits && waiting.length ? (
              <section className="va-section" aria-labelledby="myday-waiting">
                <div className="va-head" data-flip="head-waiting">
                  <h2 id="myday-waiting">Contacted, waiting to book</h2>
                  <span className="va-count">{waiting.length}</span>
                </div>
                <ul>{waiting.slice(0, OTHERS_SHOWN).map((item) => clientRow(item))}</ul>
                {more(waiting.length - OTHERS_SHOWN, "waiting", `Show all ${waiting.length} waiting to book`)}
              </section>
            ) : null}
          </VisitAxis>
        </FlipScope>
      </div>

      <dl className="myday-figures">
        {!unavailable(clientFeed) && <Figure label="Clients" value={clients.total} hint={`${clients.newThisMonth} new this month`} />}
        {invoiceState === "ready" ? (
          <>
            <Figure label="Paid this month" value={formatMoney(money.paidThisMonth, money.currency)} />
            <Figure
              label="Waiting to be paid"
              value={formatMoney(money.waiting, money.currency)}
              hint={
                money.overdue.length
                  ? `${money.overdue.length} overdue`
                  : `${money.waitingCount} invoice${money.waitingCount === 1 ? "" : "s"}`
              }
              tone={money.overdue.length ? "bad" : ""}
            />
          </>
        ) : null}
      </dl>
      {invoiceState === "ready" && (money.otherCurrencies.length || money.missingPaidAt || money.partial) ? (
        <p className="myday-note">
          {money.otherCurrencies.length
            ? `Totals are in ${money.currency}. Invoices in ${money.otherCurrencies.join(", ")} are in Invoices. `
            : ""}
          {money.missingPaidAt ? "Paid invoices without a payment date are excluded. " : ""}
          {money.partial ? "Based on your latest 100 invoices." : ""}
        </p>
      ) : null}
      {invoiceState === "error" ? (
        <p className="myday-note" role="status">Invoices couldn't load right now. They're still in Invoices.</p>
      ) : null}

      {canManageBilling ? (
        <div className="myday-setup">
          {invoiceState === "not_connected" ? (
            <section aria-labelledby="myday-paid">
              <h2 id="myday-paid">Get paid by invoice</h2>
              <p>{user?.stripe_status === "unknown" ? "We could not check Stripe." : "Set up Stripe to send invoices and see what's been paid here."}</p>
              <StripeSetupLink status={user?.stripe_status} />
            </section>
          ) : null}
          <section aria-labelledby="myday-form">
            <h2 id="myday-form">Website booking form</h2>
            {formError && <p role="alert" className="myday-error">{formError}</p>}
            {!form ? (
              formError ? (
                <button type="button" className="product-button" onClick={() => setFormRetry((n) => n + 1)}>
                  Try again
                </button>
              ) : <p role="status">Checking form settings…</p>
            ) : form.enabled ? (
              <>
                <p>Give this link to whoever manages your website. Once connected, requests appear here and in Clients.</p>
                <div className="myday-link">
                  <code>{form.endpoint}</code>
                  <button type="button" className="product-button" onClick={copyLink} aria-label="Copy form link">
                    {copied ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />} {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>Let clients send booking requests from your website straight into RetainAI.</p>
                <button type="button" className="product-button" disabled={formBusy} onClick={turnOnForm}>
                  {formBusy ? "Turning on…" : "Turn on"}
                </button>
              </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}

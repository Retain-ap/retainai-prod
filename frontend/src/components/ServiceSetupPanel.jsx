import OnboardingGuide from "./OnboardingGuide";
import { readLocal, writeLocal } from "../browserStorage";
import { getWorkspaceCapabilities } from "../workspaceIdentity";
import React, { useMemo, useState } from "react";
import { LuChevronDown, LuCircle, LuCircleCheck } from "react-icons/lu";
import { dayStart, visitsByLead } from "../rebooking";
import { useNotify } from "./Notices";
import "./product-system.css";
import "./Overview.css";

const DAY = 24 * 60 * 60 * 1000;
const REVIEWED_KEYS = { general: "retainai:service-playbooks-reviewed", salon_barber: "retainai:salon-playbooks-reviewed" };

// Ready-made salon/barber playbooks. Each opens an existing automation template
// for the owner to review; nothing is switched on from here. `starts` is that
// template's trigger, as builtin_templates() in backend/app.py has it.
export const SALON_PLAYBOOKS = [
  { key: "reminder", template: "appointment-reminder", starts: { type: "appointment_reminder" }, name: "Reminder the day before", copy: "Email clients the day before their booking." },
  { key: "reviews", template: "salon-review", starts: { type: "appointment_completed", within_days: 2 }, name: "Thank-you and review request", copy: "Ask clients how their visit went." },
  { key: "winback", template: "salon-lapsed", starts: { type: "no_reply", days: 60 }, name: "Win back lapsed clients", copy: "Check in after 60 days without activity." },
  { key: "birthday", name: "Birthday note", copy: "Sent only to clients whose email consent is confirmed." },
];

/** Aggregate counts only: no names, notes or messages. */
export function setupMetrics({ leads = [], appointments = [], rebooking = [], today }) {
  const todayMs = dayStart(today);
  if (todayMs === null) {
    return { completed30: 0, noShowRate30: null, withRhythm: 0, dueNow: 0, withNextBooking: 0, awaitingConsent: 0 };
  }
  const since = todayMs - 30 * DAY;
  let completed30 = 0;
  let noShow30 = 0;
  let booked30 = 0;
  appointments.forEach((appt) => {
    const day = dayStart(appt?.date || appt?.appointment_time);
    if (day === null || day < since || day > todayMs) return;
    const status = String(appt?.status || "").toLowerCase().replace(/_/g, "-");
    const fromBackend = Boolean(appt?._backend || status);
    if (status === "no-show") noShow30 += 1;
    else if (fromBackend ? status === "completed" : appt?.done) completed30 += 1;
    if (status !== "cancelled" && status !== "canceled") booked30 += 1;
  });
  const visits = visitsByLead(appointments, todayMs, leads);
  let withNextBooking = 0;
  leads.forEach((lead) => { if (visits.get(String(lead?.id || lead?.email || "").toLowerCase())?.upcoming.some((day) => day >= todayMs)) withNextBooking += 1; });
  return {
    completed30,
    noShowRate30: booked30 ? Math.round((noShow30 / booked30) * 100) : null,
    withRhythm: rebooking.filter((item) => item.basis === "personal" || item.basis === "personal_single").length,
    dueNow: rebooking.filter((item) => !item.bookedFor && item.daysUntilDue <= 7).length,
    withNextBooking,
    awaitingConsent: leads.filter((lead) => lead?.email && !lead.email_opt_out && !["confirmed", "withdrawn"].includes(lead.email_consent_status)).length,
    fromCalendly: appointments.filter((appt) => appt?.source === "calendly").length,
  };
}

export const salonMetrics = setupMetrics;

const COPY = {
  general: { title: "Set up RetainAI", playbooks: "Review the reminder and follow-up playbooks" },
  salon_barber: { title: "Salon and barber setup", playbooks: "Review the salon playbooks" },
};

export default function ServiceSetupPanel({ otherwise = null, user, onSettings, preset = "general", leads, appointments, rebooking, today, onOpenPlaybooks, onOpenImports, onAddBooking, onOpenAppointments }) {
  const copy = COPY[preset] || COPY.general;
  const reviewedKey = REVIEWED_KEYS[preset] || REVIEWED_KEYS.general;
  const [reviewed, setReviewed] = useState(() => {
    try { return localStorage.getItem(reviewedKey) === "1"; } catch { return false; }
  });
  const metrics = useMemo(() => setupMetrics({ leads, appointments, rebooking, today }), [leads, appointments, rebooking, today]);
  const storageKey = "retainai:onboarding-dismissed:" + user?.email;
  const [hidden, setHidden] = useState(() => readLocal(storageKey) === "1");
  const notify = useNotify();
  const hide = () => {
    writeLocal(storageKey, "1");
    setHidden(true);
    notify("Setup is hidden.", {
      undo: () => {
        writeLocal(storageKey, "");
        setHidden(false);
      },
    });
  };
  const details = Boolean((user?.business || user?.businessName)?.trim() && user?.businessType?.trim());
  if (hidden || (user?.email && !getWorkspaceCapabilities(user).isWorkspaceOwner) ||
      (details && leads.length && appointments.length)) return otherwise;

  const steps = [
    { label: "Business details", done: details, action: () => onSettings?.("profile"), actionLabel: "Save business details" },
    { label: "Import your client list", done: leads.length > 0, action: onOpenImports, actionLabel: "Import" },
    {
      // Calendly is optional and may not be available on this server yet, so
      // bookings added in RetainAI complete this step too.
      id: "bookings",
      label: "Bring in your bookings",
      done: appointments.length > 0,
      action: onAddBooking ? () => onAddBooking() : onOpenAppointments && (() => onOpenAppointments()),
      actionLabel: "Add booking",
      hint: "Add bookings in RetainAI, or sync them from Calendly if it is available on the Import page. You can add past visits too, then mark them complete.",
    },
  ];
  const tips = [
    { label: metrics.withRhythm ? "A client has a personal rebooking rhythm" : "Track repeat visits", hint: "Needs 2 completed visits for the same client." },
    {
      label: metrics.awaitingConsent
        ? `Review marketing email permission for ${metrics.awaitingConsent} client${metrics.awaitingConsent === 1 ? "" : "s"}`
        : leads.length ? "Marketing email permissions reviewed" : "Record marketing email permission",
      done: metrics.awaitingConsent === 0,
      hint: "Importing or syncing never records consent. Record permission in the Email Permission section of the client's contact details before sending marketing emails.",
    },
    {
      label: copy.playbooks,
      done: reviewed,
      action: () => {
        try { localStorage.setItem(reviewedKey, "1"); } catch {}
        setReviewed(true);
        onOpenPlaybooks?.();
      },
      actionLabel: "Review",
      hint: "Nothing is switched on until you activate a playbook yourself.",
    },
  ];

  const next = steps.find((step) => !step.done);
  const counts = [
    ["completed30", metrics.completed30, "Completed visits, last 30 days"],
    ["withRhythm", metrics.withRhythm, "Clients with a rebooking rhythm"],
    ["dueNow", metrics.dueNow, "Due to rebook this week"],
    ["withNextBooking", metrics.withNextBooking, "Clients with a next booking"],
    ["noShowRate30", metrics.noShowRate30 === null ? "None yet" : `${metrics.noShowRate30}%`, "No-show rate, last 30 days"],
  ];

  return (
    <section className="salon-setup" aria-label={copy.title}>
      <div className="setup-head">
        <div>
          <h2>{copy.title}</h2>
          <span>{steps.filter((step) => step.done).length} of {steps.length} done</span>
        </div>
        <button type="button" className="product-button quiet" onClick={hide}>Hide setup</button>
      </div>
      <ul className="setup-steps">
        {steps.map((step) => (
          <li key={step.label} className={step.done ? "done" : ""} data-testid={step.id ? `setup-step-${step.id}` : undefined}>
            {step.done ? <LuCircleCheck aria-hidden="true" /> : <LuCircle aria-hidden="true" />}
            <span><strong>{step.label}</strong>{step.done ? <span className="ui-sr"> done</span> : step.hint ? <small>{step.hint}</small> : null}</span>
            {!step.done && step.action && <button type="button" className={`product-button${step === next ? " primary" : ""}`} onClick={step.action}>{step.actionLabel}</button>}
          </li>
        ))}
      </ul>
      {user?.email && <OnboardingGuide user={user} onSettings={onSettings} />}
      <details>
        <summary>Rebooking and email tips <LuChevronDown aria-hidden="true" /></summary>
        <ul className="setup-tips">
          {tips.map((tip) => (
            <li key={tip.label}>
              <span><strong>{tip.label}</strong><small>{tip.hint}</small></span>
              {tip.action && !tip.done && <button type="button" className="product-button" onClick={tip.action}>{tip.actionLabel}</button>}
            </li>
          ))}
        </ul>
        <div className="setup-counts" data-testid="salon-metrics">
          {counts.map(([key, value, label]) => (
            <div key={key} data-testid={`salon-metric-${key}`}><strong>{value}</strong><span>{label}</span></div>
          ))}
        </div>
        <p>
          Counts only: no names, notes or messages appear here.{" "}
          {metrics.fromCalendly
            ? `${metrics.fromCalendly} booking${metrics.fromCalendly === 1 ? "" : "s"} imported from Calendly, plus the ones added in RetainAI.`
            : "No bookings imported from a booking platform yet; the ones you add in RetainAI are used."}
        </p>
      </details>
    </section>
  );
}

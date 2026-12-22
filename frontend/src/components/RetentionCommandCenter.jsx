import { upcomingWeek, appointmentName, greeting } from "./myDay";
import FeedNotice, { unavailable } from "./FeedNotice";
import { clientActivity } from "./clientActivity";
import { contactUpdates } from "./contactUpdates";
import React, { useMemo, useState } from "react";
import {
  FaBolt,
  FaBullseye,
  FaChartLine,
  FaHeartbeat,
  FaInbox,
  FaMagic,
  FaRegClock,
  FaUsers,
} from "react-icons/fa";
import {
  dayKeyNow,
  getBrowserTimeZone,
  parseAppointmentDateTime,
} from "./appointmentDateTime";
import ValueReceipt from "./ValueReceipt";
import ServiceSetupPanel, { SALON_PLAYBOOKS } from "./ServiceSetupPanel";
import { dueForRebooking, rebookingSuggestions, waitingToBook } from "../rebooking";
import "./product-system.css";


const PLAYBOOKS = [
  { key: "winback", template: "cold-recovery-7d", name: "Win back inactive clients", copy: "Check in after seven days without activity.", icon: <FaHeartbeat /> },
  { key: "reminder", template: "appointment-reminder", name: "Day-before appointment reminder", copy: "Email clients the day before their appointment.", icon: <FaBolt /> },
  { key: "reviews", template: "home-review", name: "Request client reviews", copy: "Ask clients how their visit went.", icon: <FaMagic /> },
  { key: "birthday", name: "Birthday outreach", copy: "Send birthday greetings to clients who agreed to email.", icon: <FaBullseye /> },
];

function healthFor(lead, activity) {
  const {last, status} = activity;
  const days = activity.days ?? 120;
  const spend = Number(lead.total_spend || lead.lifetime_value || lead.value || 0);
  let score = Math.max(10, 100 - Math.min(days, 100));
  if (lead.email) score += 4;
  if (lead.phone || lead.phone_number) score += 4;
  if (String(lead.status || "").toLowerCase().includes("vip")) score += 12;
  score = Math.min(100, score);
  let label = "Healthy";
  let kind = "healthy";
  if (days > 90) { label = "Inactive"; kind = "inactive"; }
  else if (status === "cold") { label = "At risk"; kind = "risk"; }
  else if (status === "warning") { label = "Needs attention"; kind = "attention"; }
  if (spend >= 1000 && status === "active") { label = "VIP"; kind = "vip"; }
  const reasons = [];
  reasons.push(last ? `${days} days since the last recorded activity` : "No recent activity is recorded");
  if (!lead.email && !(lead.phone || lead.phone_number)) reasons.push("Contact information is incomplete");
  if (String(lead.status || "").toLowerCase().includes("vip")) reasons.push("Marked as a high-value relationship");
  if (spend > 0) reasons.push(`${money(spend)} in recorded relationship value`);
  return { score, label, kind, days, last, spend, reasons };
}

function leadName(lead) {
  return lead.name || [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.email || "Unnamed client";
}

function money(value) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
}

function HealthPill({ health }) {
  return <span className={`health-pill ${health.kind}`}>{health.label} · {health.score}</span>;
}

function shortDay(dateKey) {
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : dateKey;
}

/** The value the owner recorded for this client, or null. Never a made-up default. */
function recordedValue(lead) {
  for (const field of ["next_value", "average_sale", "value"]) {
    const amount = Number(lead?.[field]);
    if (Number.isFinite(amount) && amount > 0) return amount;
  }
  return null;
}

/**
 * Factual context for a drafted follow-up. It says where the interval comes
 * from: only a measured visit pattern may be described as the client's habit.
 */
function followUpContext(rebook) {
  const days = rebook.intervalDays;
  const basis = {
    personal: `they usually return about every ${days} days (measured from their completed visits)`,
    personal_single: `one gap of ${days} days between their two completed visits so far`,
    override: `the owner set a ${days}-day rebooking interval for this client`,
    workspace: `only one completed visit recorded; planning uses this business's typical ${days}-day interval, not a habit of this client`,
    default: `only one completed visit recorded; planning uses a standard ${days}-day interval, not a habit of this client`,
  }[rebook.basis] || `planning uses a ${days}-day interval`;
  return `Due to rebook: last completed visit ${shortDay(rebook.lastVisit)}; ${basis}.`;
}

export default function RetentionCommandCenter({ clientFeed, appointmentFeed, onSettings, onAttention, leads = [], appointments = [], user, onOpenAutomations, onOpenMessages, onUpdateLead, onOpenImports, onOpenAppointments, onDraftFollowUp, onMarkContacted }) {
  const [marking, setMarking] = useState("");
  const [actionError, setActionError] = useState("");
  const [tab, setTab] = useState("briefing");
  const [timelineLead, setTimelineLead] = useState(null);

  const workspaceTimeZone = appointmentFeed?.timezone || user?.timezone || getBrowserTimeZone();
  const enriched = useMemo(() => {
    const activity = clientActivity(leads, appointments, workspaceTimeZone);
    return leads.map(lead => ({ lead, health: healthFor(lead, activity.get(lead)) }))
      .sort((a, b) => a.health.score - b.health.score);
  }, [leads, appointments, workspaceTimeZone]);
  const atRisk = enriched.filter((item) => ["risk", "inactive"].includes(item.health.kind));
  const needsAttention = enriched.filter((item) => item.health.kind === "attention");
  const attentionCount = atRisk.length + needsAttention.length;
  const healthy = enriched.filter((item) => ["healthy", "vip"].includes(item.health.kind));
  const rebooking = useMemo(
    () => rebookingSuggestions({ leads, appointments, user, today: dayKeyNow(workspaceTimeZone), timeZone: workspaceTimeZone }),
    [leads, appointments, user, workspaceTimeZone]
  );
  const salonPreset = user?.setup_preset === "salon_barber";
  const owner = user?.role ? user.role === "owner" : !user?.org_id || user.org_id === user.email;
  const playbooks = (salonPreset
    ? SALON_PLAYBOOKS.map((playbook) => ({ ...playbook, icon: PLAYBOOKS.find((item) => item.key === playbook.key)?.icon }))
    : PLAYBOOKS).filter((item) => item.key !== "birthday" || owner);
  const healthByLead = new Map(enriched.map((item) => [item.lead, item.health]));
  const withVisits = new Set(rebooking.map((item) => item.lead));
  const opportunities = [
    // Due or overdue against each client's own completed-visit rhythm.
    ...dueForRebooking(rebooking).map((item) => ({
      lead: item.lead,
      health: healthByLead.get(item.lead),
      rebook: item,
      reason: item.daysUntilDue < 0 ? `Rebooking overdue by ${-item.daysUntilDue} days` : item.daysUntilDue === 0 ? "Rebooking due today" : `Rebooking due in ${item.daysUntilDue} days`,
      value: recordedValue(item.lead),
    })),
    // No completed visit on record: only long inactivity suggests a win-back.
    ...enriched
      .filter((item) => !withVisits.has(item.lead) && item.health.last && item.health.days > 90)
      .map((item) => ({ ...item, reason: "Win-back: no completed visit recorded and inactive for 90+ days", value: recordedValue(item.lead) })),
  ];
  const waiting = waitingToBook(rebooking);
  // Only values the owner recorded are added up; clients without one are counted, not guessed.
  const valued = opportunities.filter((item) => item.value !== null);
  const opportunityValue = valued.reduce((sum, item) => sum + item.value, 0);
  const valueSummary = valued.length
    ? `${money(opportunityValue)} recorded for ${valued.length} of ${opportunities.length}`
    : "No client values recorded";
  const markContacted = async (lead) => {
    setActionError("");
    setMarking(String(lead.id));
    try {
      await onMarkContacted(lead);
    } catch (error) {
      setActionError(error?.message || "The contact could not be recorded.");
    } finally {
      setMarking("");
    }
  };
  const pulse = leads.length
    ? Math.round(enriched.reduce((sum, item) => sum + item.health.score, 0) / enriched.length)
    : 0;
  const firstName = String(user?.name || user?.firstName || "")
    .trim()
    .split(/\s+/)[0];

  const upcoming = upcomingWeek(appointments, workspaceTimeZone);
  const [showWeek, setShowWeek] = useState(false);

  const tabs = [
    ["briefing", "Daily Briefing", <FaBolt />],
    ["inbox", "Action Inbox", <FaInbox />],
    ["opportunities", "Revenue Opportunities", <FaBullseye />],
    ["customers", "Client Health", <FaUsers />],
    ["playbooks", "Playbooks", <FaMagic />],
    ["pulse", "Business Pulse", <FaChartLine />],
    ["value", "Value Receipt", <FaHeartbeat />],
  ];

  const notice = <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />;
  if (unavailable(clientFeed) || unavailable(appointmentFeed)) return notice;
  return (
    <div className="product-page retention-overview">
      {notice}
      <header className="product-hero">
        <div>
          <div className="product-eyebrow">Your daily command center</div>
          <h1>{greeting(new Date(), workspaceTimeZone)}{firstName ? `, ${firstName}` : ""}.</h1>
          <p>Here is the clearest path to stronger relationships and more repeat revenue today.</p>
        </div>
        <button className="product-button primary" onClick={() => onOpenMessages?.()}>
          <FaInbox /> Open messages
        </button>
      </header>

      {tab === "briefing" && (
        <ServiceSetupPanel key={user?.email} user={user} onSettings={onSettings}
          preset={salonPreset ? "salon_barber" : "general"}
          leads={leads}
          appointments={appointments}
          rebooking={rebooking}
          today={dayKeyNow(workspaceTimeZone)}
          onOpenPlaybooks={() => setTab("playbooks")}
          onOpenImports={onOpenImports}
          onOpenAppointments={onOpenAppointments}
        />
      )}
      <div className="product-tabs" role="tablist" aria-label="Retention intelligence">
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


      <div className="metric-grid">
        <div className="metric-card"><div className="metric-icon"><FaHeartbeat /></div><span>Business pulse</span><strong>{pulse || "—"}</strong><small>Average relationship health</small></div>
        <button className="metric-card" onClick={onAttention}><div className="metric-icon attention"><FaUsers /></div><span>Needs attention</span><strong>{attentionCount}</strong><small>No contact or visit in 7 days</small></button>
        <button className="metric-card" onClick={() => setTab("opportunities")}><div className="metric-icon opportunity"><FaChartLine /></div><span>Due to rebook</span><strong>{opportunities.length}</strong><small>{valueSummary}</small></button>
        <button className="metric-card" aria-expanded={showWeek} onClick={() => setShowWeek(!showWeek)}><div className="metric-icon schedule"><FaRegClock /></div><span>Next 7 days</span><strong>{upcoming.length}</strong><small>Upcoming appointments</small></button>
      </div>
      {showWeek && <section className="product-card">
        <h2>Next 7 days</h2>
        {upcoming.length ? <ul aria-label="Appointments in the next 7 days">
          {upcoming.map((row, index) => <li key={row.id || index}>
            {shortDay(row.date)} · {row.time} · {appointmentName(row)} · {row.title || "Appointment"}
          </li>)}
        </ul> : <p>No appointments in the next 7 days.</p>}
        <button className="product-button" onClick={onOpenAppointments}>Open appointments</button>
      </section>}

      {tab === "briefing" && (
        <div className="product-grid">

          <section className="product-card">
            <div className="product-card-header"><div><h2>Today’s priorities</h2><p className="product-card-copy">The highest-impact actions to take now.</p></div></div>
            <div className="insight-list">
              <div className="insight-row"><div className="insight-row-main"><strong>{attentionCount} {attentionCount === 1 ? "client needs" : "clients need"} attention</strong><small>Reach out before these relationships go cold.</small></div><button className="product-button" onClick={onAttention}>Review</button></div>
              <div className="insight-row"><div className="insight-row-main"><strong>{opportunities.length} rebooking opportunities</strong><small>{waiting.length ? `${waiting.length} contacted and waiting to book. ` : ""}{valueSummary}.</small></div><button className="product-button" onClick={() => setTab("opportunities")}>Open</button></div>
              <div className="insight-row"><div className="insight-row-main"><strong>{upcoming.length} {upcoming.length === 1 ? "appointment" : "appointments"} in the next 7 days</strong><small>Confirm important bookings and reduce no-shows.</small></div><button className="product-button" onClick={() => onOpenAutomations?.("appointment-reminder")}>Automate</button></div>
            </div>
          </section>
          <section className="product-card">
            <div className="product-card-header"><div><h2>AI recommendation</h2><p className="product-card-copy">Based on the current client mix.</p></div></div>
            <div className="pulse-score"><div><strong>{pulse || "—"}</strong><span>health score</span></div></div>
            <p style={{ color: "var(--ra-muted)", lineHeight: 1.65, textAlign: "center" }}>
              {!leads.length ? "Add your first client to see follow-up suggestions." : attentionCount
                ? `Start with the ${Math.min(attentionCount, 5)} most at-risk clients, then review your reminder playbook.`
                : "Your relationships look healthy. Review your appointment reminders and feedback requests."}
            </p>
          </section>
        </div>
      )}

      {tab === "inbox" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>AI Action Inbox</h2><p className="product-card-copy">One prioritized place for work that needs a human decision.</p></div></div>
          <div className="insight-list">
            {[...atRisk, ...needsAttention].slice(0, 20).map(({ lead, health }) => (
              <div className="insight-row" key={lead.id || lead.email}>
                <div className="insight-row-main"><strong>Follow up with {leadName(lead)}</strong><small>{health.days >= 120 ? "No recent activity is recorded." : `Last activity approximately ${health.days} days ago.`}</small></div>
                <HealthPill health={health} />
                <button className="product-button primary" onClick={() => onOpenMessages?.(lead)}>Draft reply</button>
              </div>
            ))}
            {!atRisk.length && !needsAttention.length && <div className="insight-row"><div className="insight-row-main"><strong>You’re caught up</strong><small>No relationships currently need urgent attention.</small></div></div>}
          </div>
        </section>
      )}

      {tab === "opportunities" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Due to rebook</h2><p className="product-card-copy">Rebooking dates come from each client's completed visits. Nothing is sent automatically: draft a follow-up to review, or mark a client contacted once you've reached them.</p></div><strong title="Values you recorded for these clients, not revenue">{valued.length ? money(opportunityValue) : "—"}</strong></div>
          {actionError && <div className="product-alert" role="alert">{actionError}</div>}
          <div className="insight-list">
            {opportunities.slice(0, 30).map(({ lead, health, reason, value, rebook }) => (
              <div className="insight-row rebook-row" key={lead.id || lead.email}>
                <div className="insight-row-main">
                  <strong>{leadName(lead)}</strong>
                  <small>{reason}{rebook ? ` · every ${rebook.intervalDays} days` : ` · ${health.days} days since activity`}</small>
                  {rebook && <ul className="rebook-reasons">{rebook.reasons.map((text) => <li key={text}>{text}</li>)}</ul>}
                </div>
                <strong title="Value you recorded for this client">{value !== null ? money(value) : <small>No value recorded</small>}</strong>
                <div className="rebook-actions">
                  {lead.email_opt_out && <small className="rebook-note">Unsubscribed from email</small>}
                  {!lead.email_opt_out && !lead.email && <small className="rebook-note">No email address</small>}
                  {rebook && onDraftFollowUp && lead.email && !lead.email_opt_out && (
                    <button className="product-button primary" onClick={() => onDraftFollowUp(lead, followUpContext(rebook))}>Draft follow-up</button>
                  )}
                  {onMarkContacted && lead.id && (
                    <button className="product-button" disabled={marking === String(lead.id)} onClick={() => markContacted(lead)}>
                      {marking === String(lead.id) ? "Recording…" : "Mark as contacted"}
                    </button>
                  )}
                  {rebook && onUpdateLead && (
                    <button
                      className="product-button"
                      onClick={() => {
                        const answer = window.prompt(`Rebook ${leadName(lead)} every how many days? (7 to 365)`, String(rebook.intervalDays));
                        const days = Number(answer);
                        if (answer === null) return;
                        if (!Number.isInteger(days) || days < 7 || days > 365) {
                          window.alert("Enter a whole number of days from 7 to 365.");
                          return;
                        }
                        Promise.resolve(onUpdateLead({ ...lead, rebook_interval_days: days })).catch((error) => window.alert(error?.message || "The interval could not be saved."));
                      }}
                    >
                      Set interval
                    </button>
                  )}
                  {rebook?.basis === "override" && onUpdateLead && (
                    <button className="product-button" onClick={() => Promise.resolve(onUpdateLead({ ...lead, rebook_interval_days: null })).catch((error) => window.alert(error?.message || "The change could not be saved."))}>Use visit history</button>
                  )}
                  <button className="product-button" onClick={() => setTimelineLead({ lead, health })}>View relationship</button>
                </div>
              </div>
            ))}
            {!opportunities.length && <div className="insight-row"><div className="insight-row-main"><strong>No one is due right now</strong><small>Clients appear here when their usual time between completed visits has nearly passed.</small></div></div>}
          </div>
          {waiting.length > 0 && (
            <div className="rebook-waiting">
              <h3>Contacted, waiting to book ({waiting.length})</h3>
              <div className="insight-list">
                {waiting.map((item) => (
                  <div className="insight-row" key={item.lead.id || item.lead.email}>
                    <div className="insight-row-main">
                      <strong>{leadName(item.lead)}</strong>
                      <small>Contacted {shortDay(item.contactedOn)}. Back on the list {shortDay(item.waitingUntil)} if they haven't booked.</small>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "customers" && (
        <section className="product-card" style={{ marginTop: 18 }}>
          <div className="product-card-header"><div><h2>Client Health</h2><p className="product-card-copy">Transparent scores based on relationship recency and client data quality.</p></div></div>
          <div className="insight-list">
            {enriched.map(({ lead, health }) => (
              <div className="insight-row" key={lead.id || lead.email}>
                <div className="insight-row-main"><strong>{leadName(lead)}</strong><small>{health.last ? `Last activity ${health.last.toLocaleDateString()}` : "No activity recorded"}</small></div>
                <HealthPill health={health} />
                <button className="product-button" onClick={() => setTimelineLead({ lead, health })}>Timeline</button>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === "playbooks" && (
        <div className="product-grid">
          {playbooks.map((playbook) => (
            <section className="product-card" key={playbook.key}>
              <div className="product-eyebrow">{playbook.icon} Ready-made playbook</div>
              <h3 style={{ marginTop: 12 }}>{playbook.name}</h3>
              <p style={{ color: "var(--ra-muted)", lineHeight: 1.6 }}>{playbook.copy}</p>
              {playbook.key === "birthday" ? (
                <a className="product-button primary" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}
                  href="/app?tab=notifications#description-birthday_greeting_emails">Open birthday settings</a>
              ) : (
                <>
                  <button className="product-button primary" style={{ minHeight: 44 }} aria-label={`Review ${playbook.name}`}
                    onClick={() => onOpenAutomations?.(playbook.template)}>Review this playbook</button>
                  <small className="product-card-copy" style={{ display: "block", marginTop: 8 }}>Opens it for review. Nothing is sent until you activate it.</small>
                </>
              )}
            </section>
          ))}
        </div>
      )}

      {tab === "pulse" && (
        <div className="product-grid">
          <section className="product-card">
            <div className="pulse-score"><div><strong>{pulse || "—"}</strong><span>business pulse</span></div></div>
            <p style={{ color: "var(--ra-muted)", textAlign: "center", lineHeight: 1.65 }}>
              {pulse >= 80 ? "Client relationships are strong. Keep your follow-up rhythm consistent." : pulse >= 60 ? "Your business is stable, with a few relationships that need attention." : "There is meaningful retention opportunity. Start with your action inbox today."}
            </p>
          </section>
          <section className="product-card">
            <div className="product-card-header"><h2>Relationship mix</h2></div>
            <div className="insight-list">
              <div className="insight-row"><span>Healthy and VIP</span><strong>{healthy.length}</strong></div>
              <div className="insight-row"><span>Follow up</span><strong>{needsAttention.length}</strong></div>
              <div className="insight-row"><span>At risk or inactive</span><strong>{atRisk.length}</strong></div>
              <div className="insight-row"><span>Total clients</span><strong>{leads.length}</strong></div>
            </div>
          </section>
        </div>
      )}

      {tab === "value" && (
        <div className="product-grid">
          <ValueReceipt leads={leads} appointments={appointments} />
          <section className="product-card">
            <div className="product-eyebrow">Estimates · not revenue</div>
            <h3 style={{ marginTop: 10 }}>Open rebooking opportunities</h3>
            <p className="product-card-copy">
              Adds up only the values you recorded on these clients; clients without a value are counted, not guessed.
              This is not money received and is never included in verified revenue.
            </p>
            <div className="insight-list">
              <div className="insight-row"><span>Recorded value of open opportunities</span><strong>{valued.length ? money(opportunityValue) : "—"}</strong></div>
              <div className="insight-row"><span>Opportunities with a recorded value</span><strong>{valued.length}</strong></div>
              <div className="insight-row"><span>Clients with an opportunity</span><strong>{opportunities.length}</strong></div>
              <div className="insight-row"><span>Relationships monitored</span><strong>{leads.length}</strong></div>
            </div>
          </section>
          <section className="product-card">
            <h3>Recommended next step</h3>
            <p className="product-card-copy">
              {opportunities.length
                ? `Review your top ${Math.min(3, opportunities.length)} rebooking opportunities and decide who to contact.`
                : `Your ${user?.businessType || "business"} relationships look current.`}
            </p>
            <button className="product-button primary" onClick={() => setTab("opportunities")}>Open opportunities</button>
          </section>
        </div>
      )}

      {timelineLead && (
        <div className="command-overlay" onMouseDown={() => setTimelineLead(null)}>
          <section className="command-panel" style={{ maxHeight: "74vh", overflow: "auto" }} onMouseDown={(event) => event.stopPropagation()}>
            <div className="product-card-header">
              <div><div className="product-eyebrow">Relationship timeline</div><h2 style={{ marginTop: 8 }}>{leadName(timelineLead.lead)}</h2></div>
              <button className="product-button" onClick={() => setTimelineLead(null)}>Close</button>
            </div>
            <HealthPill health={timelineLead.health} />
            <p style={{ color: "var(--ra-muted)", lineHeight: 1.65 }}>
              {leadName(timelineLead.lead)} has {timelineLead.health.days >= 120 ? "no recent recorded activity" : `not had recorded activity for approximately ${timelineLead.health.days} days`}. Their preferred contact information is {timelineLead.lead.phone || timelineLead.lead.email || "not complete"}.
            </p>
            <div className="account-detail-box" style={{ marginTop: 14 }}>
              <strong>Why this score</strong>
              <ul>
                {timelineLead.health.reasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            </div>
            <div className="account-detail-box" style={{ marginTop: 14 }}>
              <strong>Relationship memory</strong>
              <p>
                {contactUpdates(timelineLead.lead).at(-1)?.text ||
                  timelineLead.lead.summary ||
                  `${leadName(timelineLead.lead)} is best reached through ${timelineLead.lead.phone ? "phone or WhatsApp" : "email"}. RetainAI will expand this memory as conversations, appointments, preferences, and outcomes are recorded.`}
              </p>
            </div>
            <div className="timeline">
              {[
                ["Client added", timelineLead.lead.createdAt || timelineLead.lead.created_at],
                ["Last outbound message", timelineLead.lead.last_outbound_at || timelineLead.lead.last_contacted],
                ["Last client reply", timelineLead.lead.last_inbound_at || timelineLead.lead.last_reply_at],
                ["Record updated", timelineLead.lead.updated_at],
              ].filter(([, date]) => date).sort((a, b) => (parseAppointmentDateTime(b[1])?.getTime() || 0) - (parseAppointmentDateTime(a[1])?.getTime() || 0)).map(([label, date]) => (
                <div className="timeline-item" key={`${label}-${date}`}><strong>{label}</strong><small>{parseAppointmentDateTime(date)?.toLocaleString() || "Date unavailable"}</small></div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

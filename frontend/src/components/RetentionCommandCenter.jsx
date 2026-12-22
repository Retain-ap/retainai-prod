import React, { useEffect, useMemo, useRef, useState } from "react";
import { startsTogether, useAutomationsOn } from "./automationsOn";
import FeedNotice, { unavailable } from "./FeedNotice";
import { clientActivity } from "./clientActivity";
import { upcomingWeek, appointmentName } from "./myDay";
import { dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import { dueForRebooking, waitingToBook } from "../rebooking";
import { plural, visitState, visitWords } from "../visitState";
import { clientVisits, namesakes } from "./clientVisits";
import { HEALTH_LABELS, HEALTH_RULES, clientHealth, leadName, money, recordedValue } from "./clientHealth";
import { useNotify } from "./Notices";
import ServiceSetupPanel, { SALON_PLAYBOOKS } from "./ServiceSetupPanel";
import ValueReceipt from "./ValueReceipt";
import RegularsLine from "./RegularsLine";
import DueToRebook from "./DueToRebook";
import RelationshipDialog from "./RelationshipDialog";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./Overview.css";

const PLAYBOOKS = [
  { key: "winback", template: "cold-recovery-7d", starts: { type: "no_reply", days: 7 }, name: "Win back inactive clients", copy: "Check in after seven days without activity." },
  { key: "reminder", template: "appointment-reminder", starts: { type: "appointment_reminder" }, name: "Reminder the day before", copy: "Email clients the day before their booking." },
  { key: "reviews", template: "home-review", starts: { type: "appointment_completed", within_days: 2 }, name: "Request client reviews", copy: "Ask clients how their visit went." },
  { key: "birthday", name: "Birthday outreach", copy: "Send birthday greetings to clients who agreed to email." },
];

const TABS = [
  ["summary", "Summary"],
  ["due", "Due to rebook"],
  ["health", "Client health"],
  ["playbooks", "Playbooks"],
  ["value", "Value receipt"],
];

const PEOPLE_SHOWN = 20;
const waitsForPermission = (lead) => lead?.email && !lead.email_opt_out && !["confirmed", "withdrawn"].includes(lead.email_consent_status);

// Two that look back over a different number of days are different playbooks:
// a thank-you right after a visit is not a note two weeks later.
const plays = (flow, { starts }) => startsTogether(flow.trigger, starts) && (flow.trigger.within_days || 2) === (starts.within_days || 2);
const named = (flows) => flows.map((flow) => `“${flow.name}”`).join(" and ");

function People({ title, id, rows, today, action, onOpenClient, onRelationship }) {
  const [all, setAll] = useState(false);
  const list = useRef(null);
  // "Show all" leaves with its press; the keyboard goes on to the first new row.
  useEffect(() => {
    if (all) list.current?.children[PEOPLE_SHOWN]?.querySelector("button")?.focus();
  }, [all]);
  if (!rows.length) return null;
  const visible = all ? rows : rows.slice(0, PEOPLE_SHOWN);
  return (
    <section className="ov-people" aria-labelledby={id}>
      <div className="ov-head"><h2 id={id}>{title}</h2><span className="va-count">{rows.length}</span></div>
      <ul ref={list}>
        {visible.map(({ lead, health, item, which }) => (
          <li key={lead.id || lead.email}>
            <div className="ov-who">
              {onOpenClient
                ? <button type="button" className="va-name" aria-haspopup="dialog" onClick={() => onOpenClient(lead)}>{leadName(lead)}</button>
                : <strong className="va-name">{leadName(lead)}</strong>}
              {which ? <span>{which}</span> : null}
              <span>
                {!health.last ? "No contact or visit recorded"
                  : `Last contact or visit ${health.days ? `${plural(health.days, "day")} ago` : "today"}`}
              </span>
            </div>
            <span className={`ov-next is-${visitState(item)}`}>{visitWords(item, today)}</span>
            <span className="ov-health"><b>Score {health.score}</b>{health.steady ? null : <> <span>{health.label}</span></>}</span>
            <span className="ov-do">
              {action && onOpenClient ? <button type="button" className="product-button" aria-label={`Open client ${leadName(lead)}`} onClick={() => onOpenClient(lead)}>Open client</button> : null}
              <button type="button" className="product-button quiet" aria-label={`Relationship with ${leadName(lead)}`} aria-haspopup="dialog" onClick={() => onRelationship(lead)}>Relationship</button>
            </span>
          </li>
        ))}
      </ul>
      {rows.length > visible.length ? <button type="button" className="ui-link" onClick={() => setAll(true)}>Show all {rows.length}</button> : null}
    </section>
  );
}

export default function RetentionCommandCenter({ clientFeed, appointmentFeed, onSettings, onAttention, leads = [], appointments = [], user, onOpenAutomations, onUpdateLead, clientNow, onOpenClient, onOpenImports, onAddBooking, onOpenAppointments, onDraftFollowUp, onMarkContacted }) {
  const [tab, setTab] = useState("summary");
  const [showWeek, setShowWeek] = useState(false);
  const [person, setPerson] = useState(null);
  const [personOpen, setPersonOpen] = useState(false);
  // Marking someone shows at once and is taken back if the server refuses. An
  // entry lives only until the workspace's own data says the same.
  const [contacted, setContacted] = useState({});
  const tabs = useRef(null);
  const goTo = useRef(false);
  const notify = useNotify();
  const automations = useAutomationsOn((user?.org_id || user?.email || "").toLowerCase());

  const zone = appointmentFeed?.timezone || user?.timezone || getBrowserTimeZone();
  const today = dayKeyNow(zone);
  const shownLeads = useMemo(
    () => leads.map((lead) => (contacted[lead.id] ? { ...lead, last_outreach_at: contacted[lead.id] } : lead)),
    [leads, contacted]
  );
  const visits = useMemo(
    () => clientVisits({ leads: shownLeads, appointments, user, today, timeZone: zone }),
    [shownLeads, appointments, user, today, zone]
  );
  // Everyone with a completed visit. A first visit that is still ahead says no rhythm yet.
  const rhythm = useMemo(() => [...visits.values()].filter((item) => item.completedVisits), [visits]);
  const which = useMemo(() => namesakes(shownLeads), [shownLeads]);
  const people = useMemo(() => {
    const activity = clientActivity(shownLeads, appointments, zone);
    return shownLeads.map((lead) => {
      const item = visits.get(lead) || null;
      return { lead, item, health: clientHealth(lead, activity.get(lead), item), which: which(lead) };
    })
      // Someone who is already booked needs the owner least.
      .sort((a, b) => Boolean(a.item?.bookedFor) - Boolean(b.item?.bookedFor) || a.health.score - b.health.score);
  }, [shownLeads, appointments, visits, which, zone]);

  const attention = people.filter(({ health }) => ["risk", "inactive", "attention"].includes(health.kind));
  const steady = people.filter(({ health }) => health.kind === "steady");
  const inTouch = people.filter(({ health }) => ["healthy", "vip"].includes(health.kind));
  const score = people.length ? Math.round(people.reduce((sum, { health }) => sum + health.score, 0) / people.length) : null;
  const due = dueForRebooking(rhythm);
  const waiting = waitingToBook(rhythm);
  // No completed visit on record: only long inactivity suggests a win-back.
  const quiet = people.filter(({ item, health }) => !item && health.last && health.days > 90);
  const dueLeads = [...due.map((item) => item.lead), ...quiet.map((item) => item.lead)];
  // Only values the owner recorded are added up; clients without one are counted, not guessed.
  const valued = dueLeads.map(recordedValue).filter((value) => value !== null);
  const total = money(valued.reduce((sum, value) => sum + value, 0));
  const upcoming = upcomingWeek(appointments, zone);
  const permission = people.map(({ lead }) => lead).filter(waitsForPermission);

  const salonPreset = user?.setup_preset === "salon_barber";
  const owner = user?.role ? user.role === "owner" : !user?.org_id || user.org_id === user.email;
  const playbooks = (salonPreset ? SALON_PLAYBOOKS : PLAYBOOKS).filter((item) => item.key !== "birthday" || owner)
    .map((item) => ({ ...item, on: item.starts ? automations.on.filter((flow) => plays(flow, item)) : [] }));
  const remindersOn = playbooks.some((item) => item.key === "reminder" && item.on.length);
  const suggestReminder = !remindersOn && automations.known !== null;

  // Opened from inside a panel, a tab also takes the keyboard and comes into view.
  const openTab = (key) => {
    goTo.current = true;
    setTab(key);
  };
  useEffect(() => {
    if (!goTo.current) return;
    goTo.current = false;
    tabs.current?.querySelector('[aria-selected="true"]')?.focus();
  }, [tab]);
  const onTabKey = (event) => {
    const at = TABS.findIndex(([key]) => key === tab);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    openTab(TABS[(next + TABS.length) % TABS.length][0]);
  };

  const markContacted = async (lead) => {
    const original = leads.find((item) => item.id === lead.id) || lead;
    setContacted((current) => ({ ...current, [lead.id]: new Date().toISOString() }));
    try {
      await onMarkContacted(original);
    } catch (error) {
      notify(error?.message || "The contact could not be recorded.", { tone: "bad" });
    } finally {
      setContacted(({ [lead.id]: _settled, ...rest }) => rest);
    }
  };

  const showRelationship = (lead) => {
    setPerson(people.find((item) => item.lead === lead) || null);
    setPersonOpen(true);
  };
  const openClient = onOpenClient ? (lead) => {
    setPersonOpen(false);
    onOpenClient(lead);
  } : undefined;

  const header = (
    <header className="ov-hero">
      <h1>Overview</h1>
      <p>How your regulars are doing, and what is worth setting up.</p>
    </header>
  );
  const notice = <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />;
  if (unavailable(clientFeed) || unavailable(appointmentFeed)) return <div className="product-page retention-overview">{header}{notice}</div>;

  const hasData = leads.length > 0 || appointments.length > 0;
  return (
    <div className="product-page retention-overview">
      {header}
      {notice}
      <div ref={tabs} className="product-tabs" role="tablist" aria-label="Overview" onKeyDown={onTabKey}>
        <TabMarker active={tab} />
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            id={`overview-tab-${key}`}
            className={`product-tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
            role="tab"
            aria-selected={tab === key}
            aria-controls={tab === key ? "overview-panel" : undefined}
            aria-label={label}
            tabIndex={tab === key ? 0 : -1}
          >
            <span className="product-tab-label">{label}</span>
          </button>
        ))}
      </div>

      <div key={tab} id="overview-panel" className="ov-panel" role="tabpanel" aria-labelledby={`overview-tab-${tab}`}>
        {tab === "summary" && (
          <>
            {hasData ? null : <p className="ov-empty">This page fills in once you have clients and bookings.</p>}
            <ServiceSetupPanel key={user?.email} user={user} onSettings={onSettings}
              otherwise={hasData ? null : (
                <div className="ov-empty">
                  {onOpenImports ? <button type="button" className="product-button primary" onClick={() => onOpenImports()}>Import clients</button> : null}
                  {onAddBooking || onOpenAppointments ? <button type="button" className="product-button" onClick={() => (onAddBooking ? onAddBooking() : onOpenAppointments())}>Add booking</button> : null}
                </div>
              )}
              preset={salonPreset ? "salon_barber" : "general"}
              leads={leads}
              appointments={appointments}
              rebooking={rhythm}
              today={today}
              onOpenPlaybooks={() => openTab("playbooks")}
              onOpenImports={onOpenImports}
              onAddBooking={onAddBooking}
              onOpenAppointments={onOpenAppointments}
            />
            {hasData ? (
              <>
                <div className="metric-grid ov-metrics">
                  <button type="button" className="metric-card" onClick={() => openTab("due")}><span>Due to rebook</span><strong>{dueLeads.length}</strong><small>{valued.length ? `${total} recorded for ${valued.length} of ${dueLeads.length}` : "No client values recorded"}</small></button>
                  <button type="button" className="metric-card" onClick={onAttention}><span>Needs attention</span><strong>{attention.length}</strong><small>No contact in 7 days, and not on schedule</small></button>
                  <button type="button" className="metric-card" aria-expanded={showWeek} aria-controls={showWeek ? "overview-week-list" : undefined} onClick={() => setShowWeek(!showWeek)}><span>Next 7 days</span><strong>{upcoming.length}</strong><small>{upcoming.length === 1 ? "Booking ahead" : "Bookings ahead"}</small></button>
                  <div className="metric-card"><span>Health score</span><strong>{score ?? "None yet"}</strong><small>{score === null ? "It appears with your first client" : "Average, out of 100"}</small></div>
                </div>
                {showWeek ? (
                  <section id="overview-week-list" className="ov-week" aria-labelledby="overview-week">
                    <div className="ov-head"><h2 id="overview-week">Next 7 days</h2></div>
                    {upcoming.length ? (
                      <ul aria-label="Bookings in the next 7 days">
                        {upcoming.map((row, index) => (
                          <li key={row.id || index}>
                            <time dateTime={`${row.date}T${row.time}`}>{formatDateKey(row.date, { weekday: "short", month: "short", day: "numeric" })}, {formatTimeKey(row.time, { hour: "numeric", minute: "2-digit" })}</time>
                            <b>{appointmentName(row)}</b>
                            <span>{row.title || "Booking"}</span>
                          </li>
                        ))}
                      </ul>
                    ) : <p>No bookings in the next 7 days.</p>}
                    <button type="button" className="product-button" onClick={() => onOpenAppointments?.()}>Open bookings</button>
                  </section>
                ) : null}

                <section className="ov-section" aria-labelledby="overview-regulars">
                  <h2 id="overview-regulars">When your regulars are due</h2>
                  {rhythm.length ? (
                    <>
                      <p className="ov-copy">
                        One mark for each client with a completed visit, in the week they are next expected or booked.
                        {people.length > rhythm.length ? ` ${plural(people.length - rhythm.length, "client")} with no completed visit ${people.length - rhythm.length === 1 ? "is" : "are"} left out.` : ""}
                      </p>
                      <RegularsLine rhythm={rhythm} today={today} />
                    </>
                  ) : <p className="ov-copy">Mark bookings complete and RetainAI learns how often each client comes in. They are shown here, in the week they are next expected.</p>}
                </section>

                <div className="ov-columns">
                  <section className="ov-section" aria-labelledby="overview-setup">
                    <h2 id="overview-setup">Worth setting up</h2>
                    {remindersOn && !permission.length ? <p className="ov-copy">Day-before reminders are on, and no one's email permission is waiting to be recorded.</p> : null}
                    <ul className="ov-list">
                      {permission.length && onOpenClient ? (
                        <li>
                          <div>
                            <strong>Email permission</strong>
                            <p>{plural(permission.length, "client")} with an email address {permission.length === 1 ? "has" : "have"} no permission recorded{permission.length === 1 ? ": " : ", starting with "}{leadName(permission[0])}. Record it in their details before you send marketing emails.</p>
                          </div>
                          <button type="button" className="product-button" aria-haspopup="dialog" aria-label={`Open client ${leadName(permission[0])}`} onClick={() => onOpenClient(permission[0])}>Open client</button>
                        </li>
                      ) : null}
                      {/* Last, because it arrives once the automations are read and must not push a button away. */}
                      {suggestReminder ? (
                        <li>
                          <div>
                            <strong>Reminders the day before</strong>
                            <p>{upcoming.length ? `${plural(upcoming.length, "booking")} in the next 7 days.` : "For every booking you add."} You review the email first. Nothing is sent until you activate it.</p>
                          </div>
                          <button type="button" className="product-button" onClick={() => onOpenAutomations?.("appointment-reminder")}>Review reminder</button>
                        </li>
                      ) : null}
                    </ul>
                    <button type="button" className="ui-link" onClick={() => openTab("playbooks")}>See all playbooks</button>
                  </section>
                  <section className="ov-section" aria-labelledby="overview-score">
                    <h2 id="overview-score">What the health score is made of</h2>
                    <p className="ov-copy">
                      Each client starts at 100 and loses a point for every day since the last contact or visit, down to 10.
                      An email address and a phone number add 4 each, and VIP status 12, up to 100.
                    </p>
                    <dl className="ov-mix">
                      {["healthy", "steady", "attention", "risk", "inactive"].map((kind) => (
                        <div key={kind}>
                          <dt><b>{HEALTH_LABELS[kind]}</b> <span>{HEALTH_RULES[kind]}</span></dt>
                          <dd>{kind === "healthy" ? inTouch.length : people.filter(({ health }) => health.kind === kind).length}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                </div>
              </>
            ) : null}
          </>
        )}

        {tab === "due" && (
          <>
            <p className="ov-copy">
              Dates come from completed visits. Nothing is sent automatically.
              {valued.length ? <span className="ov-total"><b>{total}</b> recorded for {valued.length} of {dueLeads.length} clients due. An estimate, not revenue.</span> : null}
            </p>
            <DueToRebook
              today={today}
              due={due}
              quiet={quiet}
              waiting={waiting}
              onContacted={onMarkContacted ? markContacted : undefined}
              onDraftFollowUp={onDraftFollowUp}
              onUpdateLead={onUpdateLead}
              clientNow={clientNow}
              onOpenClient={openClient}
              onRelationship={showRelationship}
              which={which}
            />
          </>
        )}

        {tab === "health" && (
          <>
            <p className="ov-copy">Scores go by how recent the last contact or visit was, and whether you can reach the client. Anyone who is booked or not due yet is listed last, and so is anyone newly added who is not past due.</p>
            {people.length ? (
              <>
                {!attention.length ? <p className="ov-empty">No one needs attention. Everyone has been in touch in the last 7 days, is booked, or is not due yet.</p> : null}
                <People id="overview-attention" title="Needs attention" rows={attention} today={today} action onOpenClient={openClient} onRelationship={showRelationship} />
                <People id="overview-in-touch" title="In touch" rows={inTouch} today={today} onOpenClient={openClient} onRelationship={showRelationship} />
                <People id="overview-steady" title={HEALTH_LABELS.steady} rows={steady} today={today} onOpenClient={openClient} onRelationship={showRelationship} />
              </>
            ) : (
              <div className="ov-empty">
                <p>No clients yet. Import your list or add a client, and the people who need attention are listed here.</p>
                {onOpenImports ? <button type="button" className="product-button primary" onClick={() => onOpenImports()}>Import clients</button> : null}
              </div>
            )}
          </>
        )}

        {tab === "playbooks" && (
          <>
            <p className="ov-copy">Ready-made follow-ups. Each one opens for review. Nothing is sent until you activate it.</p>
            <ul className="ov-list is-wide">
              {playbooks.map((playbook) => (
                <li key={playbook.key}>
                  <div>
                    <h2>{playbook.name}</h2>
                    <p>{playbook.copy}</p>
                    {playbook.on.length ? <p><b className="ov-on">On</b> as {named(playbook.on)}.{playbook.on.length > 1 ? " The same client can get a message from each." : ""}</p> : null}
                  </div>
                  {playbook.key === "birthday" ? (
                    <a className="product-button" href="/app?tab=notifications#description-birthday_greeting_emails">Open birthday settings</a>
                  ) : playbook.on.length ? (
                    // With more than one on, the list is where to choose between them.
                    <button type="button" className="product-button" aria-label={playbook.on.length > 1 ? "Open automations" : `Open ${playbook.on[0].name}`} onClick={() => onOpenAutomations?.(playbook.on.length > 1 ? "" : playbook.on[0].id)}>Open</button>
                  ) : (
                    <button type="button" className="product-button" aria-label={`Review ${playbook.name}`} onClick={() => onOpenAutomations?.(playbook.template)}>Review</button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === "value" && (
          <>
            <ValueReceipt leads={leads} appointments={appointments} timeZone={zone} />
            <section className="ov-section" aria-labelledby="overview-estimates">
              <h2 id="overview-estimates">Estimates, not revenue</h2>
              <p className="ov-copy">
                Adds up only the values you recorded on the clients who are due; clients without a value are counted, not guessed.
                This is not money received and is never included in verified revenue.
              </p>
              <dl className="ov-mix is-narrow">
                <div><dt>Recorded value of clients due to rebook</dt><dd>{valued.length ? total : "None recorded"}</dd></div>
                <div><dt>Clients due with a recorded value</dt><dd>{valued.length}</dd></div>
                <div><dt>Clients due to rebook</dt><dd>{dueLeads.length}</dd></div>
                <div><dt>All clients</dt><dd>{leads.length}</dd></div>
              </dl>
              <button type="button" className="product-button" onClick={() => openTab("due")}>See who is due</button>
            </section>
          </>
        )}
      </div>

      <RelationshipDialog open={personOpen} person={person} today={today} onClose={() => setPersonOpen(false)} onOpenClient={openClient} />
    </div>
  );
}

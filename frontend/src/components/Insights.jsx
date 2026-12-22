import { upcomingWeek, appointmentName } from "./myDay";
import FeedNotice, { unavailable } from "./FeedNotice";
import { clientActivity } from "./clientActivity";
import React, { useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  FaArrowRight,
  FaCalendarCheck,
  FaChartLine,
  FaClock,
  FaFire,
  FaHeart,
  FaRegLightbulb,
  FaUserCheck,
  FaUsers,
} from "react-icons/fa";
import { getWorkspaceEmail } from "../workspaceIdentity";
import {
  appointmentMonthKey,
  getBrowserTimeZone,
  formatDateKey,
} from "./appointmentDateTime";
import "./product-system.css";
import "./Insights.css";

const HEALTH_COLORS = ["#57d38c", "#f7cb53", "#ff9f66", "#ff6b6b"];
const SOURCE_COLORS = ["#f7cb53", "#57d38c", "#70a7ff", "#b891ff", "#ff9f66", "#7d8797"];

function contactName(contact) {
  return contact?.name || contact?.first_name || contact?.email || "Unnamed client";
}

function monthKey(value, timeZone = "") {
  return appointmentMonthKey(value, timeZone) || null;
}

function shortMonth(key) {
  if (!key) return "";
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "short" });
}


function compactNumber(value) {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

function Metric({ onClick, icon, label, value, detail, tone = "" }) {
  return (
    <article className={`insights-metric ${tone}`}>
      <div className="insights-metric-icon">{icon}</div>
      <div>
        <span>{label}</span>
        {onClick ? <button className="product-button" style={{minWidth:44,minHeight:44}} aria-label={label + " " + value} onClick={onClick}>{value}</button> : <strong>{value}</strong>}
        <small>{detail}</small>
      </div>
    </article>
  );
}

const SOURCE_NAMES = { import: "Imported list", manual: "Added by hand", direct: "Direct", calendly: "Calendly", square: "Square", whatsapp: "WhatsApp", instagram: "Instagram", google: "Google" };
function sourceLabel(name) {
  const key = String(name || "").trim();
  return SOURCE_NAMES[key.toLowerCase()] || key.charAt(0).toUpperCase() + key.slice(1);
}

function EmptyState({ children }) {
  return <div className="insights-empty">{children}</div>;
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="insights-tooltip">
      <strong>{label}</strong>
      {payload.map((item) => (
        <span key={item.dataKey} style={{ color: item.color }}>
          {item.name}: {item.value}
        </span>
      ))}
    </div>
  );
}

export default function Insights({ onClients, clientFeed, appointmentFeed, onAttention, events, leads = [], user }) {
  const workspaceEmail = getWorkspaceEmail(user);
  const visibleAppointments = useMemo(() => events || appointmentFeed?.appointments || [], [events, appointmentFeed?.appointments]);
  const appointmentsTimezone = appointmentFeed?.timezone;
  const loadingAppointments = appointmentFeed?.loading;
  const appointmentsError = appointmentFeed?.error && !appointmentFeed?.updated;
  const analytics = useMemo(() => {
    const contacts = Array.isArray(leads) ? leads : [];
    const now = new Date();
    const analyticsTimezone = appointmentsTimezone || user?.timezone || getBrowserTimeZone();
    const upcoming = upcomingWeek(visibleAppointments, analyticsTimezone, now);

    const activity = clientActivity(contacts, visibleAppointments, analyticsTimezone);
    const healthBucket = contact => {
      const {days, status} = activity.get(contact);
      if (status === "active") return "Healthy";
      if (status === "warning") return "Cooling";
      return days !== null && days <= 30 ? "At risk" : "Inactive";
    };
    const healthCounts = { Healthy: 0, Cooling: 0, "At risk": 0, "Inactive": 0 };
    contacts.forEach((contact) => {
      healthCounts[healthBucket(contact)] += 1;
    });
    const healthData = Object.entries(healthCounts).map(([name, value]) => ({ name, value }));

    const sourceMap = {};
    contacts.forEach((contact) => {
      const source = String(contact?.source || "Direct").trim() || "Direct";
      sourceMap[source] = (sourceMap[source] || 0) + 1;
    });
    const sourceData = Object.entries(sourceMap)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const months = new Map();
    const seed = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    for (let index = 0; index < 6; index += 1) {
      const date = new Date(seed.getFullYear(), seed.getMonth() + index, 1);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      months.set(key, { key, month: shortMonth(key), contacts: 0, appointments: 0 });
    }
    contacts.forEach((contact) => {
      const key = monthKey(contact?.createdAt || contact?.created_at, analyticsTimezone);
      if (months.has(key)) months.get(key).contacts += 1;
    });
    visibleAppointments.forEach((appointment) => {
      const key = monthKey(
        appointment?.appointment_time || appointment?.created_at,
        appointment?.timezone || analyticsTimezone
      );
      if (months.has(key)) months.get(key).appointments += 1;
    });

    const queue = contacts
      .map((contact) => {
        const bucket = healthBucket(contact);
        const age = activity.get(contact).days;
        const priority = bucket === "Inactive" ? 4 : bucket === "At risk" ? 3 : bucket === "Cooling" ? 2 : 1;
        return {
          id: contact?.id || contact?.email || contactName(contact),
          name: contactName(contact),
          email: contact?.email || "",
          bucket,
          age,
          priority:
            priority +
            ((contact?.tags || []).some((tag) => String(tag).toLowerCase() === "vip") ? 1 : 0),
          suggestion:
            bucket === "Inactive"
              ? "Send a personal win-back message"
              : bucket === "At risk"
              ? "Check in before the relationship cools"
              : "Keep the relationship moving",
        };
      })
      .filter((item) => item.bucket !== "Healthy")
      .sort((a, b) => b.priority - a.priority || (b.age || 0) - (a.age || 0))
      .slice(0, 6);

    const active = healthCounts.Healthy;
    const appointmentContactKeys = new Set(
      visibleAppointments
        .flatMap((item) => [item?.lead_id, String(item?.lead_email || "").toLowerCase()])
        .filter(Boolean)
    );
    const bookedContacts = contacts.filter(
      (contact) =>
        appointmentContactKeys.has(contact?.id) ||
        appointmentContactKeys.has(String(contact?.email || "").toLowerCase())
    ).length;

    return {
      total: contacts.length,
      active,
      atRisk: contacts.length - active,
      upcoming,
      healthData,
      sourceData,
      trend: Array.from(months.values()),
      queue,
      bookingRate: contacts.length ? Math.round((bookedContacts / contacts.length) * 100) : 0,
    };
  }, [appointmentsTimezone, leads, user?.timezone, visibleAppointments]);

  const headline =
    analytics.atRisk > 0
      ? `${analytics.atRisk} ${analytics.atRisk === 1 ? "client needs" : "clients need"} attention`
      : "Your client relationships look healthy";

  const notice = <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />;
  if (unavailable(clientFeed) || unavailable(appointmentFeed)) return notice;
  if (!analytics.total) return <div className="product-card">{notice}<h1>Insights</h1>
    <p>Add a client to see who needs a follow-up.</p>
    <button className="product-button" style={{minHeight:44}} onClick={onClients}>Open clients</button>
  </div>;
  return (
    <div className="product-page insights-page">
      {notice}
      <header className="product-hero insights-hero">
        <div>
          <div className="product-eyebrow">Relationship intelligence</div>
          <h1>Insights</h1>
          <p>{headline}. Use this page to decide who to contact and what to improve next.</p>
        </div>
        <div className="insights-workspace">
          <span>Workspace</span>
          <strong>{workspaceEmail || "Current account"}</strong>
          {!clientFeed?.error && !appointmentFeed?.error && clientFeed?.updated && <small>Last updated {new Date(clientFeed.updated).toLocaleString()}</small>}
        </div>
      </header>

      <section className="insights-metric-grid" aria-label="Key relationship metrics">
        <Metric icon={<FaUsers />} label="Total clients" value={compactNumber(analytics.total)} detail="People in this workspace" />
        <Metric icon={<FaUserCheck />} label="Recently engaged" value={compactNumber(analytics.active)} detail="Activity in the last 7 days" tone="healthy" />
        <Metric icon={<FaFire />} label="Needs attention" value={analytics.atRisk} onClick={onAttention} detail="No contact or visit in 7 days" tone={analytics.atRisk ? "warning" : "healthy"} />
        <Metric
          icon={<FaCalendarCheck />}
          label="Next 7 days"
          onClick={() => document.getElementById("insights-week")?.focus()}
          value={appointmentsError ? "—" : analytics.upcoming.length}
          detail={appointmentsError ? "Appointment data unavailable" : "Upcoming appointments"}
        />
        <Metric icon={<FaChartLine />} label="Client-to-booking" value={`${analytics.bookingRate}%`} detail="Clients with an appointment" />
      </section>

      <section className="insights-primary-grid">
        <article className="product-card insights-chart-card">
          <div className="product-card-header">
            <div>
              <div className="product-eyebrow">Six-month movement</div>
              <h2>Growth and bookings</h2>
              <p className="product-card-copy">New clients compared with appointments created.</p>
            </div>
          </div>
          <div className="insights-chart-legend" aria-hidden="true">
            <span><i style={{ background: "#f7cb53" }} /> New clients</span>
            <span><i style={{ background: "#57d38c" }} /> Appointments</span>
          </div>
          <div className="insights-chart">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={analytics.trend} margin={{ top: 10, right: 6, left: -22, bottom: 0 }}>
                <defs>
                  <linearGradient id="contactsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#f7cb53" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#f7cb53" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,.06)" vertical={false} />
                <XAxis dataKey="month" stroke="#7d8797" tickLine={false} axisLine={false} />
                <YAxis stroke="#7d8797" tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip content={<ChartTooltip />} />
                <Area type="monotone" dataKey="contacts" name="New clients" stroke="#f7cb53" fill="url(#contactsFill)" strokeWidth={3} />
                <Area type="monotone" dataKey="appointments" name="Appointments" stroke="#57d38c" fill="transparent" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="product-card">
          <div className="product-card-header">
            <div>
              <div className="product-eyebrow">Client health</div>
              <h2>Relationship mix</h2>
              <p className="product-card-copy">Based on the recency of each client interaction.</p>
            </div>
          </div>
          {analytics.total ? (
            <>
              <div className="insights-donut">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics.healthData} dataKey="value" nameKey="name" innerRadius={64} outerRadius={92} paddingAngle={3}>
                      {analytics.healthData.map((entry, index) => <Cell key={entry.name} fill={HEALTH_COLORS[index]} aria-label={`${entry.name}: ${entry.value}`} />)}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div><strong>{analytics.total}</strong><span>clients</span></div>
              </div>
              <div className="insights-legend">
                {analytics.healthData.map((item, index) => (
                  <div key={item.name}><i style={{ background: HEALTH_COLORS[index] }} /><span>{item.name}</span><strong>{item.value}</strong></div>
                ))}
              </div>
            </>
          ) : <EmptyState>Import clients to see relationship health.</EmptyState>}
        </article>
      </section>

      <section className="insights-secondary-grid">
        <article className="product-card">
          <div className="product-card-header">
            <div>
              <div className="product-eyebrow">Recommended next actions</div>
              <h2>Retention queue</h2>
              <p className="product-card-copy">The relationships most likely to benefit from attention now.</p>
            </div>
          </div>
          <div className="insights-action-list">
            {analytics.queue.map((item) => (
              <div className="insights-action-row" key={item.id}>
                <div className="insights-avatar">{item.name.slice(0, 2).toUpperCase()}</div>
                <div>
                  <strong>{item.name}</strong>
                  <span>{item.suggestion}</span>
                  <small>{item.age === null ? "No previous activity" : `${item.age} days since activity`}</small>
                </div>
                <span className={`status-pill ${item.bucket === "Inactive" ? "past_due" : "trial"}`}>{item.bucket}</span>
                <button className="insights-icon-button" title="Open Clients" onClick={() => window.dispatchEvent(new CustomEvent("retainai:navigate", { detail: "dashboard" }))}>
                  <FaArrowRight />
                </button>
              </div>
            ))}
            {!analytics.queue.length && <EmptyState>No urgent follow-ups right now.</EmptyState>}
          </div>
        </article>

        <article className="product-card">
          <div className="product-card-header">
            <div>
              <div className="product-eyebrow">Acquisition</div>
              <h2>Where clients come from</h2>
              <p className="product-card-copy">Use reliable sources to decide where to focus marketing.</p>
            </div>
          </div>
          {analytics.sourceData.length ? (
            <>
              <ul className="insights-source-list" aria-label="Clients by source">
                {analytics.sourceData.map((item, index) => {
                  const share = analytics.total ? Math.round((item.value / analytics.total) * 100) : 0;
                  return (
                    <li key={item.name}>
                      <div><span>{sourceLabel(item.name)}</span><span><b>{item.value}</b> <small>· {share}%</small></span></div>
                      <div className="insights-source-track" aria-hidden="true">
                        <i style={{ width: `${Math.max(share, 2)}%`, background: SOURCE_COLORS[index] }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {analytics.sourceData.length === 1 && (
                <p className="insights-source-note">Every client so far has one source. Tag new clients by how they found you (referral, Instagram, walk-in) to see which channel brings regulars.</p>
              )}
            </>
          ) : <EmptyState>Client-source data will appear after import.</EmptyState>}
        </article>
      </section>

      <section className="insights-bottom-grid">
        <article className="product-card">
          <div className="product-card-header">
            <div>
              <div className="product-eyebrow">Schedule</div>
              <h2 tabIndex={-1} id="insights-week" style={{scrollMarginTop:90}}>Next 7 days</h2>
              <p className="product-card-copy">The next client commitments across your workspace.</p>
            </div>
          </div>
          <div className="insights-appointment-list">
            {analytics.upcoming.map((appointment, index) => (
              <div key={appointment.id || `${appointment.lead_email}-${index}`}>
                <div className="insights-calendar-icon"><FaCalendarCheck /></div>
                <div>
                  <strong>{appointmentName(appointment)}</strong>
                  <span>{appointment.title || appointment.service || "Appointment"}</span>
                </div>
                <time>{formatDateKey(appointment.date, { month: "short", day: "numeric" })} · {appointment.time}</time>
              </div>
            ))}
            {!analytics.upcoming.length && (
              <EmptyState>
                {loadingAppointments
                  ? "Loading appointments..."
                  : appointmentsError
                  ? "Appointments could not be loaded. Refresh to try again."
                  : "No upcoming appointments."}
              </EmptyState>
            )}
          </div>
        </article>

        <article className="product-card insights-briefing">
          <div className="insights-briefing-icon"><FaRegLightbulb /></div>
          <div>
            <div className="product-eyebrow">AI owner briefing</div>
            <h2>{headline}</h2>
            <p>
              {analytics.atRisk
                ? "Start with the retention queue, send one personal message, and record the outcome. Small daily follow-ups compound into stronger retention."
                : "Keep your momentum by confirming upcoming appointments and asking recent clients for referrals or reviews."}
            </p>
          </div>
          <div className="insights-briefing-facts">
            <span><FaHeart /> {analytics.active} engaged clients</span>
            <span><FaClock /> {analytics.upcoming.length} bookings in the next 7 days</span>
          </div>
        </article>
      </section>
    </div>
  );
}

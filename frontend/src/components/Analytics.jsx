import React, { useEffect, useMemo, useState } from "react";
import { API_BASE } from "../apiBase";
import { plural } from "../visitState";
import { getWorkspaceEmail } from "../workspaceIdentity";
import {
  appointmentDateTimeParts,
  compareAppointmentToNow,
  dateKeyFromParts,
  getBrowserTimeZone,
  timeKeyFromParts,
} from "./appointmentDateTime";
import { appointmentStatus } from "./appointmentStatus";
import "./product-system.css";
import "./Insights.css";

// Bookings: how visits turned out, and when in the week they are booked.
// It reads the calendar itself, so it can stand on any page.

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIMES = [["Before noon", 12], ["Noon to 3", 15], ["3 to 6", 18], ["After 6", 24]];
const lower = (value) => String(value || "").trim().toLowerCase();

/** Every booking once, cancelled ones left out. The server's outcome wins over an older copy on the client. */
export function allBookings(appointments, leads, timeZone) {
  const fromServer = appointments.map((visit) => {
    const zone = visit?.timezone || timeZone;
    const parts = appointmentDateTimeParts(visit?.appointment_time, zone);
    return parts && {
      who: visit.lead_id || visit.lead_email,
      title: visit.title || visit.lead_first_name || visit.business_name,
      day: dateKeyFromParts(parts),
      time: timeKeyFromParts(parts),
      zone,
      status: appointmentStatus(visit),
    };
  });
  const fromClients = leads.flatMap((lead) => (lead.appointments || []).map((visit) => (visit.date && {
    who: lead.id || lead.email,
    title: visit.title,
    day: visit.date,
    time: visit.time || "00:00",
    zone: timeZone,
    status: appointmentStatus(visit),
  })));
  const once = new Map();
  for (const visit of [...fromServer, ...fromClients].filter(Boolean)) {
    const key = [lower(visit.who), lower(visit.title || "Appointment"), visit.day, visit.time].join("|");
    if (!once.has(key)) once.set(key, visit);
  }
  return [...once.values()].filter((visit) => visit.status !== "cancelled");
}

export function outcomes(bookings, now = new Date()) {
  const count = { completed: 0, noShow: 0, unmarked: 0, ahead: 0 };
  for (const visit of bookings) {
    if (visit.status === "completed") count.completed += 1;
    else if (visit.status === "no_show") count.noShow += 1;
    else if (compareAppointmentToNow(visit.day, visit.time, visit.zone, now) < 0) count.unmarked += 1;
    else count.ahead += 1;
  }
  return count;
}

/** Seven days, Monday first, by four parts of the day. */
export function busyTimes(bookings) {
  const week = DAYS.map(() => TIMES.map(() => 0));
  for (const visit of bookings) {
    const day = (new Date(`${visit.day}T12:00:00Z`).getUTCDay() + 6) % 7;
    const part = TIMES.findIndex(([, before]) => Number(visit.time.slice(0, 2)) < before);
    if (week[day] && part >= 0) week[day][part] += 1;
  }
  return week;
}

const ENOUGH = 10; // fewer bookings than this say nothing about a week

function busiest(totals, all) {
  if (all < ENOUGH) return `${plural(all, "booking")} so far`;
  const most = Math.max(...totals);
  const days = DAYS.filter((_, index) => totals[index] === most).map((day) => `${day}s`);
  if (days.length > 2) return `${plural(all, "booking")}, spread over the week`;
  return `${days.join(" and ")} are your busiest ${days.length > 1 ? "days" : "day"}`;
}

export default function Analytics({ leads = [], user }) {
  const email = getWorkspaceEmail(user);
  const [server, setServer] = useState({ email: "", appointments: [], timezone: "" });
  const [loading, setLoading] = useState(Boolean(email));
  const [error, setError] = useState("");
  const current = server.email === email ? server : { appointments: [], timezone: "" };
  const timeZone = current.timezone || user?.timezone || getBrowserTimeZone();

  useEffect(() => {
    if (!email) return undefined;
    let left = false;
    const load = async () => {
      setLoading(true);
      try {
        const response = await fetch(`${API_BASE}/api/appointments/${encodeURIComponent(email)}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(data?.appointments)) throw new Error("Your calendar could not be loaded.");
        if (left) return;
        setServer({ email, appointments: data.appointments, timezone: data.timezone || "" });
        setError("");
      } catch {
        if (!left) setError("Your calendar could not be loaded. These counts may be missing bookings.");
      } finally {
        if (!left) setLoading(false);
      }
    };
    const whenVisible = () => { if (document.visibilityState === "visible") load(); };
    load();
    window.addEventListener("appointments:changed", load);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      left = true;
      window.removeEventListener("appointments:changed", load);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [email]);

  const bookings = useMemo(() => allBookings(current.appointments, leads, timeZone), [current.appointments, leads, timeZone]);
  const count = outcomes(bookings);
  const week = busyTimes(bookings);
  const totals = week.map((day) => day.reduce((sum, value) => sum + value, 0));
  const most = Math.max(1, ...week.flat());
  const figures = [["Completed", count.completed], ["No-shows", count.noShow], ["Past, not marked", count.unmarked], ["Booked ahead", count.ahead]];

  return (
    <section className="bookings" aria-labelledby="bookings-title">
      <h2 id="bookings-title">{bookings.length ? busiest(totals, bookings.length) : loading ? "Bookings" : "No bookings yet"}</h2>
      {loading && !bookings.length ? <p>Loading your calendar.</p> : null}
      {error ? <div role="alert" className="ui-notice bad"><span>{error}</span></div> : null}
      {bookings.length ? (
        <>
          <p>All {plural(bookings.length, "booking")} on record, without cancelled ones.</p>
          <div className="metric-grid">
            {figures.map(([label, value]) => <div key={label} role="group" aria-label={label} className="metric-card"><span>{label}</span><strong>{value}</strong></div>)}
          </div>
          <table className="bookings-week">
            <caption>Bookings by day and time</caption>
            <thead><tr><td />{TIMES.map(([label]) => <th key={label} scope="col">{label}</th>)}<th scope="col">All day</th></tr></thead>
            <tbody>
              {DAYS.map((day, index) => (
                <tr key={day}>
                  <th scope="row">{day}</th>
                  {week[index].map((value, part) => <td key={TIMES[part][0]} data-shade={Math.ceil((value / most) * 4)}>{value}</td>)}
                  <td>{totals[index]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : !loading && !error ? <p>When you book visits in Calendar, this shows how they turned out and which days fill up.</p> : null}
    </section>
  );
}

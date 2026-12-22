import React, { useMemo } from "react";
import { daysFromToday, shortDay, visitSentence, visitState, visitWords } from "../visitState";
import "./VisitLine.css";

// The visit line: one client's completed visits, their next expected one and
// today, on an axis that every line in the same list shares. Everything is
// placed at  --tx + days from today * --d , both set by the list (VisitLine.css).

const mark = (kind, day, key, children) => (
  <i key={key} className={kind} style={{ "--n": day }}>{children}</i>
);
const span = (kind, from, to, key) => (
  <i key={key} className={kind} style={{ "--n": from, "--w": to - from }} />
);

const DATE_GAP = 24; // days between two written dates

const Tick = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 10.4l2.7 2.7L14 7.4" /></svg>
);

/**
 * item     one entry from rebookingSuggestions(), or null for no visits yet
 * today    YYYY-MM-DD in the workspace's time zone
 * label    false leaves out the phrase beside the line
 * dates    "always" shows the dates under the marks; by default they appear
 *          when the row is hovered or focused
 * state    overrides what the item says: "done" ticks the last visit, for a
 *          booking that was completed today
 */
export default function VisitLine({ item, today, label = true, dates = "", state = "", words = "" }) {
  const now = state || visitState(item);
  if (!item) return <span className="vl" data-state="none">{label ? <span className="vl-label">{words || visitWords(null, today)}</span> : null}</span>;

  const day = (dateKey) => daysFromToday(dateKey, today);
  const visits = item.visitDates.map(day);
  const last = visits[visits.length - 1];
  const booked = now === "booked";
  const goal = day(booked ? item.bookedFor : item.dueDate);
  const late = !booked && goal < 0;

  // Dates are written from the newest back, leaving out any that would touch.
  let written = goal;
  const dated = new Set();
  for (let index = visits.length - 1; index >= 0; index -= 1) {
    if (Math.abs(written - visits[index]) < DATE_GAP) continue;
    dated.add(index);
    written = visits[index];
  }
  const stamp = (dateKey, at) => <em className={`vl-date${at <= 0 && at > -14 ? " by-today" : ""}`}>{shortDay(dateKey, today)}</em>;

  const parts = [];
  if (visits.length > 1) parts.push(span("vl-line", visits[0], last, "line"));
  if (visits.length) parts.push(span("vl-next", last, goal, "next"));
  if (late) parts.push(span("vl-bar", goal, 0, "bar"));
  parts.push(mark(booked ? "vl-booked" : `vl-ring${late ? " is-late" : ""}`, goal, "goal", stamp(booked ? item.bookedFor : item.dueDate, goal)));
  item.visitDates.forEach((dateKey, index) => {
    const ticked = now === "done" && index === visits.length - 1;
    parts.push(mark(ticked ? "vl-tick" : "vl-visit", visits[index], dateKey, <>{ticked ? <Tick /> : null}{dated.has(index) ? stamp(dateKey, visits[index]) : null}</>));
  });

  // A date past the end of the scale is said in words instead of drawn.
  const reach = goal > 21 ? " is-far" : goal > 4 ? " is-ahead" : "";
  return (
    <span className={`vl${dates === "always" ? " has-dates" : ""}${reach}`} data-state={now}>
      <span className="vl-marks" aria-hidden="true">{parts}</span>
      {label ? <span className={`vl-label${goal >= 0 ? " after-ring" : ""}`} style={{ "--n": Math.max(goal, 0) }}>{words || visitWords(item, today)}</span> : null}
      <span className="ui-sr">{visitSentence(item, today)}</span>
    </span>
  );
}

/**
 * The scale above a list of lines, with the months and Today. Decorative: each
 * line says its own dates aloud.
 */
export function VisitRuler({ today, days = 210, ahead = 60 }) {
  const months = useMemo(() => {
    const at = new Date(`${today}T00:00:00Z`);
    if (Number.isNaN(at.getTime())) return [];
    const out = [];
    for (let step = -Math.ceil(days / 28); step <= Math.ceil(ahead / 28); step += 1) {
      const first = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + step, 1));
      const key = first.toISOString().slice(0, 10);
      const day = daysFromToday(key, today);
      if (day < -days || day > ahead) continue;
      out.push({ key, day, name: first.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }).replace(".", "") });
    }
    return out;
  }, [today, days, ahead]);
  return (
    <div className="va-ruler" aria-hidden="true">
      {months.map((month) => (
        <React.Fragment key={month.key}>
          <span className="va-month-mark" style={{ "--n": month.day }} />
          <span className="va-month" style={{ "--n": month.day }}>{month.name}</span>
        </React.Fragment>
      ))}
      <span className="va-now">Today</span>
    </div>
  );
}

/** A client with a booking today and no completed visits yet. */
export const firstVisit = (today) => ({ visitDates: [], completedVisits: 0, bookedFor: today, dueDate: today, daysUntilDue: 0 });

/** Holds a list of lines and gives them one shared axis. */
export function VisitAxis({ className = "", today, ruler = true, children, ...rest }) {
  return (
    <div className="va-scale">
      <div className={`va ${className}`} {...rest}>
        {ruler ? <VisitRuler today={today} /> : null}
        {children}
      </div>
    </div>
  );
}

/**
 * One client in a list of lines: who, their line, and what can be done.
 * `actions` sits above the row's own press target, so a button in it works.
 * `which` tells two clients with the same name apart. `lead` writes this one
 * larger, with its dates: the person to start with.
 */
export function VisitRow({ id, name, which = "", detail, item, today, actions, onOpen, state = "", label = true, words = "", lead = false, className = "", ...rest }) {
  const now = state || visitState(item);
  return (
    <li className={`va-row${lead ? " is-lead" : ""} ${className}`} data-flip={id} data-state={now} {...rest}>
      <span className="va-rule" aria-hidden="true" />
      <div className="va-who">
        {onOpen
          ? <button type="button" className="va-name" aria-haspopup="dialog" onClick={onOpen}>{name}</button>
          : <strong className="va-name">{name}</strong>}
        {which || detail ? (
          <span className="va-detail">
            {which ? <span className="va-which">{which}</span> : null}{which && detail ? ", " : null}{detail}
          </span>
        ) : null}
      </div>
      <VisitLine item={item} today={today} state={state} label={label} words={words} dates={lead ? "always" : ""} />
      {actions ? <div className="va-actions">{actions}</div> : null}
    </li>
  );
}

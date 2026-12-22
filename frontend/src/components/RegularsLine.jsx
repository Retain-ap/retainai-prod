import React, { useMemo } from "react";
import { daysFromToday, plural, visitState, visitWords } from "../visitState";
import { leadName } from "./clientHealth";

// Everyone who comes back, on one line: each mark is a client, standing in the
// week they are next expected. The marks are the ones from the visit line, so
// yellow is past the usual visit here too.

const TALLEST = 10;
const STATES = ["late", "waiting", "soon", "ok", "booked"];
const KEY = [
  ["late", ["late"], "past due"],
  ["waiting", ["waiting"], "contacted, waiting to book"],
  ["ok", ["soon", "ok"], "expected"],
  ["booked", ["booked"], "booked"],
];
const between = (low, value, high) => Math.min(high, Math.max(low, value));

export default function RegularsLine({ rhythm, today }) {
  const { weeks, counts, each, back, ahead, earlier, later } = useMemo(() => {
    const totals = {};
    const placed = rhythm.map((item) => ({ item, state: visitState(item), week: Math.floor(daysFromToday(item.bookedFor || item.dueDate, today) / 7) }));
    // As many weeks as the people on it need, within reason. Anyone further out
    // stands in one column at the end, which says so.
    const behind = between(6, -Math.min(0, ...placed.map(({ week }) => week)), 12);
    const before = between(6, Math.max(0, ...placed.map(({ week }) => week)) + 1, 8);
    const tooEarly = placed.some(({ week }) => week < -behind);
    const tooLate = placed.some(({ week }) => week >= before);
    const first = -behind - (tooEarly ? 1 : 0);
    const last = before - (tooLate ? 0 : 1);
    const columns = Array.from({ length: last - first + 1 }, () => ({}));
    placed.forEach(({ item, state, week }) => {
      const column = columns[between(first, week, last) - first];
      (column[state] ||= []).push(item);
      totals[state] = (totals[state] || 0) + 1;
    });
    const tallest = Math.max(1, ...columns.map((column) => Object.values(column).reduce((sum, items) => sum + items.length, 0)));
    return { weeks: columns, counts: totals, each: Math.ceil(tallest / TALLEST), back: -first, ahead: last + 1, earlier: tooEarly, later: tooLate };
  }, [rhythm, today]);

  const position = (day) => `${((back * 7 + day) / (weeks.length * 7)) * 100}%`;
  const months = useMemo(() => {
    const at = new Date(`${today}T00:00:00Z`);
    if (Number.isNaN(at.getTime())) return [];
    // Clear of the words at either end.
    const from = -back * 7 + (earlier ? 14 : 0);
    const to = ahead * 7 - (later ? 16 : 7);
    return Array.from({ length: 7 }, (_, step) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + step - 3, 1)))
      .map((first) => ({ key: first.toISOString().slice(0, 10), name: first.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }).replace(".", "") }))
      .map((month) => ({ ...month, day: daysFromToday(month.key, today) }))
      .filter((month) => month.day >= from && month.day <= to);
  }, [today, back, ahead, earlier, later]);

  return (
    <div className="rl">
      <div className="rl-figure" aria-hidden="true" style={{ "--weeks": weeks.length }}>
        <div className="rl-weeks">
          {weeks.map((column, index) => (
            <span key={index} className="rl-week">
              {STATES.flatMap((state) => {
                const items = column[state] || [];
                return Array.from({ length: Math.ceil(items.length / each) }, (_, at) => {
                  const group = items.slice(at * each, (at + 1) * each);
                  return <i key={`${state}-${at}`} className={`rl-mark is-${state}`} title={group.map((item) => `${leadName(item.lead)}: ${visitWords(item, today)}`).join("\n")} />;
                });
              })}
            </span>
          ))}
          <span className="rl-today" style={{ left: position(0) }}>Today</span>
        </div>
        <div className="rl-axis">
          {earlier ? <span className="rl-end">Earlier</span> : null}
          {months.map((month) => <span key={month.key} className="rl-month" style={{ left: position(month.day) }}>{month.name}</span>)}
          {later ? <span className="rl-end is-last">Later</span> : null}
        </div>
      </div>
      <div>
        <ul className="rl-key">
          {KEY.map(([mark, states, words]) => [mark, states.reduce((sum, state) => sum + (counts[state] || 0), 0), words])
            .filter(([, count]) => count)
            .map(([mark, count, words]) => (
              <li key={mark}><i className={`rl-mark is-${mark}`} aria-hidden="true" /><b>{count}</b> {words}</li>
            ))}
        </ul>
        {each > 1 ? <p className="ui-hint">One mark stands for up to {plural(each, "client")}.</p> : null}
      </div>
    </div>
  );
}

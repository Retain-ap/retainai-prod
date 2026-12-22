import React, { useState } from "react";
import { LuCheck } from "react-icons/lu";
import { rebookingSuggestions } from "../rebooking";
import { daysFromToday, plural, rhythmWords, visitState } from "../visitState";
import VisitLine, { VisitAxis, VisitRow, VisitRuler } from "./VisitLine";
import "./LandingPage.css";

// The clients shown on the public pages are invented. Their dates go through
// the same calculation and the same components as a real workspace, so the
// pages can't show a result the product would not give. The day is fixed, and
// so is what each line says.

const TODAY = "2026-12-22";
const EVENING = `${TODAY}T18:00:00Z`;

const CLIENTS = [
  { id: "lily", name: "Lily Pham", visits: ["2025-11-02", "2025-11-30", "2025-12-28", "2026-01-25", "2026-02-22", "2026-03-22", "2026-04-19", "2026-05-17", "2026-06-14", "2026-07-12", "2026-08-09", "2026-09-07", "2026-10-04", "2026-11-01"] },
  { id: "samir", name: "Samir Khan", visits: ["2026-07-20", "2026-08-17", "2026-09-14", "2026-10-12", "2026-11-09"] },
  { id: "omar", name: "Omar Haddad", visits: ["2026-06-19", "2026-07-24", "2026-08-28", "2026-10-02", "2026-11-06"] },
  { id: "maya", name: "Maya Okafor", visits: ["2026-06-28", "2026-08-09", "2026-09-20", "2026-11-01"] },
  { id: "theo", name: "Theo Martin", visits: ["2026-09-10", "2026-10-01", "2026-10-22", "2026-11-12", "2026-12-03"] },
  { id: "ava", name: "Ava Tremblay", visits: ["2026-07-07", "2026-08-18", "2026-09-29", "2026-11-10"], booked: TODAY },
];

/** One client's line, worked out as the workspace does it. */
function lineOf(id, { visits = [], booked = true, contacted = false } = {}) {
  const client = CLIENTS.find((item) => item.id === id);
  const appointments = [
    ...[...client.visits, ...visits].map((date) => ({ lead_id: id, date, status: "completed" })),
    ...(booked && client.booked ? [{ lead_id: id, date: client.booked, status: "scheduled" }] : []),
  ];
  const lead = { id, name: client.name, ...(contacted ? { last_outreach_at: EVENING } : {}) };
  return rebookingSuggestions({ leads: [lead], appointments, today: TODAY, timeZone: "UTC" })[0];
}

const LILY = lineOf("lily");
const OTHERS = ["samir", "omar", "maya", "theo", "ava"].map((id) => lineOf(id));
/* On a phone the small rows say only "Every 35 days", so the words stop before Today. */
const rhythmDetail = (item) => {
  const words = rhythmWords(item);
  return words.startsWith("usually ") ? <><span className="lp-usually">usually </span>{words.slice(8)}</> : words;
};
const lateBy = (item) => plural(-item.daysUntilDue, "day");

/** The list of lines, with one client drawn large at the top of it. */
export function ExampleList({ large = true }) {
  return (
    <figure className="lp-example" aria-label="Example clients on December 22">
      <VisitAxis className="lp-lines" today={TODAY} ruler={false}>
        <VisitRuler today={TODAY} days={430} ahead={100} />
        <div className="va-section">
          <ul>
            {large ? (
              <li className="va-row lp-large">
                <span className="va-rule" aria-hidden="true" />
                <div className="va-who">
                  <strong className="va-name">{LILY.lead.name}</strong>
                  <span className="va-detail">{rhythmWords(LILY)}</span>
                </div>
                <div className="lp-large-line">
                  <VisitLine item={LILY} today={TODAY} label={false} dates="always" />
                  <p><span>{lateBy(LILY)}</span> <span>late</span></p>
                </div>
              </li>
            ) : null}
            {[...(large ? [] : [LILY]), ...OTHERS].map((item) => (
              <VisitRow
                key={item.lead.id}
                id={item.lead.id}
                name={item.lead.name}
                detail={rhythmDetail(item)}
                item={item}
                today={TODAY}
                words={visitState(item) === "booked" ? <>Booked today<span className="lp-time">, 9:30{"\u00a0"}AM</span></> : ""}
              />
            ))}
          </ul>
        </div>
      </VisitAxis>
      <figcaption>Example data for a hair salon on December 22.</figcaption>
    </figure>
  );
}

/** The large client's line again, with the days between the visits written on it. */
export function RhythmLine({ label = false }) {
  const visits = LILY.visitDates.map((date) => daysFromToday(date, TODAY));
  return (
    <div className="lp-rhythm-line">
      <span className="lp-gaps" aria-hidden="true">
        {visits.slice(1).map((day, index) => (
          <span key={day} style={{ "--n": visits[index], "--w": day - visits[index] }}><b>{day - visits[index]} days</b></span>
        ))}
      </span>
      <VisitLine item={LILY} today={TODAY} label={label} />
    </div>
  );
}

/** The same line outside the home page, as a labelled picture. */
export function RhythmFigure() {
  return (
    <figure className="lp-rhythm-figure lp-band">
      <VisitAxis className="lp-rhythm" today={TODAY} ruler={false}>
        <div className="lp-rhythm-top">
          <span className="lp-today" aria-hidden="true"><b>Today</b></span>
          <RhythmLine label />
        </div>
        <figcaption>Example data. Lily Pham comes in about every 28 days. She was expected on November 29, so on December 22 she is 23 days late.</figcaption>
      </VisitAxis>
    </figure>
  );
}

const HOW = [
  ["Completed visits are counted", <>Each time you complete a booking, its date joins the client’s line. Cancelled bookings and <span className="lp-whole">no-shows</span> do not.</>],
  ["The middle gap is the rhythm", "Lily’s gaps run from 27 to 29 days. RetainAI takes the middle one, 28, so a single early or late visit does not throw it off."],
  ["The expected day passes", "Lily was expected on November 29 and has nothing booked. On December 22 she is 23 days late, so she is on your list."],
];

export function HowItWorks() {
  return (
    <section className="lp-how lp-band" id="how-it-works" aria-labelledby="how-title">
      <VisitAxis className="lp-rhythm" today={TODAY} ruler={false}>
        <div className="lp-rhythm-top">
          <span className="lp-today" aria-hidden="true"><b>Today</b></span>
          <div className="lp-how-words">
            <h2 id="how-title">How the rhythm is worked out</h2>
            <p>This is Lily’s line again. It comes from her completed visits, not from a guess about how often people should come in.</p>
          </div>
          <RhythmLine />
        </div>
        <ol className="lp-how-steps">
          {HOW.map(([title, copy]) => <li key={title}><h3>{title}</h3><p>{copy}</p></li>)}
        </ol>
      </VisitAxis>
      <p className="lp-how-note">With only one visit on record, RetainAI starts from what is typical for your business, and says so beside the name.</p>
    </section>
  );
}

/**
 * One row of the Today list that answers a press the way the product does.
 * It is an example: nothing is saved or sent.
 */
function TryRow({ id, detail, before, after, doneState = "", action, doneText, said }) {
  const [done, setDone] = useState(false);
  const item = done ? after : before;
  return (
    <div className="lp-try">
      <VisitAxis today={TODAY} ruler={false}>
        <ul>
          <VisitRow
            id={id}
            className={done && doneState ? "is-fresh" : ""}
            state={done ? doneState : ""}
            name={before.lead.name}
            detail={detail}
            item={item}
            today={TODAY}
            label={done || visitState(item) !== "booked"}
            actions={(
              <>
                {done ? <span key="done" className="lp-done"><LuCheck aria-hidden="true" /> {doneText}</span> : null}
                <button key="press" type="button" className="product-button" onClick={() => setDone(!done)}>
                  {done ? "Undo" : action}
                </button>
              </>
            )}
          />
        </ul>
      </VisitAxis>
      <p className="ui-sr" role="status">{done ? said : ""}</p>
    </div>
  );
}

const AVA = lineOf("ava");
const AVA_DONE = lineOf("ava", { visits: [TODAY], booked: false });
const OMAR = lineOf("omar");
const OMAR_DONE = lineOf("omar", { contacted: true });

export function TryCompleting() {
  return (
    <TryRow
      id="try-ava"
      detail={<><b>9:30 AM</b> Cut and blow-dry</>}
      before={AVA}
      after={AVA_DONE}
      doneState="done"
      action="Complete"
      doneText="Complete"
      said="Example: Ava’s visit joined her line, and her next one is expected on February 2."
    />
  );
}

export function TryContacting() {
  return (
    <TryRow
      id="try-omar"
      detail={rhythmWords(OMAR)}
      before={OMAR}
      after={OMAR_DONE}
      action="Mark as contacted"
      doneText="Waiting to book"
      said="Example: Omar is marked as contacted today and is waiting to book."
    />
  );
}

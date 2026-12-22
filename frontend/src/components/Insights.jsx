import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LuChevronDown } from "react-icons/lu";
import { rebookingSuggestions } from "../rebooking";
import { plural, rhythmWords, visitWords } from "../visitState";
import { clientName, comingBack, drifting, inWords, longDay, midSentence, monthName, newClients } from "../insights";
import { appointmentDateKey, dayKeyNow, getBrowserTimeZone } from "./appointmentDateTime";
import { clientActivity } from "./clientActivity";
import { onSchedule } from "./clientHealth";
import { clientVisits } from "./clientVisits";
import FeedNotice, { unavailable } from "./FeedNotice";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./VisitLine.css";
import "./Insights.css";

const DRIFTING_SHOWN = 6;
const PEOPLE_SHOWN = 12;
// Past their usual visit by less than a week is late, not drifting away.
const DRIFT_DAYS = 7;

// A month and its day stay on one line.
const whole = (text) => text.replace(" ", "\u00a0");
const day = (dateKey, today) => whole(longDay(dateKey, today));

/** The people behind a count. Each opens their own record where that is possible. */
function People({ list, onOpenClient }) {
  const [all, setAll] = useState(false);
  const names = useRef(null);
  const shown = all ? list : list.slice(0, PEOPLE_SHOWN);
  // The button that showed everyone is gone, so go on from the first new name.
  useLayoutEffect(() => {
    if (all) (names.current.children[PEOPLE_SHOWN].querySelector("button") || names.current).focus({ preventScroll: true });
  }, [all]);
  return (
    <ul className="insights-people" ref={names} tabIndex={-1}>
      {shown.map((lead, index) => (
        <li key={lead.id || lead.email || index}>
          {onOpenClient
            ? <button type="button" className="ui-link" aria-haspopup="dialog" onClick={() => onOpenClient(lead)}>{clientName(lead)}</button>
            : clientName(lead)}
        </li>
      ))}
      {list.length > shown.length ? (
        <li><button type="button" className="product-button" onClick={() => setAll(true)}>Show all {list.length}</button></li>
      ) : null}
    </ul>
  );
}

const cameBack = (count) => `${plural(count, "client")} came back`;

/* Months side by side. Each column is a tab that names the people it counts,
   so the chart can be read, checked and used with a keyboard. */
function MonthChart({ report, today, onOpenClient }) {
  const { months, now, before, soFar } = report;
  const [picked, setPicked] = useState("");
  const chosen = months.find((item) => item.month === picked) || now;
  const tabs = useRef(null);
  const max = Math.max(...months.map((item) => item.total), 1);
  const split = soFar && months.some((item) => item.early < item.total);
  // Written inside the bar where it is tall enough: the month compared with, and the one picked.
  const early = (item) => (item === before || item === chosen) && item.early < item.total && item.early / max >= 0.16;

  const move = (event) => {
    const at = months.indexOf(chosen);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: months.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = months[Math.max(0, Math.min(months.length - 1, next))];
    setPicked(target.month);
    tabs.current?.querySelector(`[data-month="${target.month}"]`)?.focus();
  };

  // Starts with the month as it is written under the bar, for people who say what they see.
  const said = (item) => {
    const words = `${monthName(item.month, "", "short")}: ${cameBack(item.total)} in ${monthName(item.month, today)}`;
    if (item.current) return `${words} so far`;
    return soFar && item.early < item.total ? `${words}, ${item.early} of them by ${longDay(`${item.month}-${String(item.cut).padStart(2, "0")}`)}` : words;
  };

  return (
    <div className="insights-evidence">
      <div className="insights-months" role="tablist" aria-label="Clients who came back, by month" ref={tabs} onKeyDown={move} style={{ "--max": max }}>
        <TabMarker active={`${chosen.month}${months.length}`} />
        {months.map((item) => (
          <button
            key={item.month}
            type="button"
            role="tab"
            id={`insights-tab-${item.month}`}
            data-month={item.month}
            aria-selected={item === chosen}
            aria-controls="insights-month-people"
            aria-label={said(item)}
            tabIndex={item === chosen ? 0 : -1}
            className="insights-month"
            onClick={() => setPicked(item.month)}
          >
            <span className="insights-column" aria-hidden="true">
              <b>{item.total}</b>
              {item.total > item.early ? <i className="insights-bar is-open" style={{ "--n": item.total - item.early }} /> : null}
              {item.early > 0 ? (
                <i className="insights-bar" style={{ "--n": item.early }}>
                  {early(item) ? item.early : null}
                </i>
              ) : null}
            </span>
            <span className="insights-month-name" aria-hidden="true">{monthName(item.month, "", "short")}</span>
          </button>
        ))}
      </div>
      {split ? (
        <p className="insights-key">
          <span><i className="insights-swatch" aria-hidden="true" /> By day {report.now.cut} of the month</span>
          <span><i className="insights-swatch is-open" aria-hidden="true" /> Later in the month</span>
        </p>
      ) : null}
      <div role="tabpanel" id="insights-month-people" aria-labelledby={`insights-tab-${chosen.month}`} className="insights-month-people">
        <p className="insights-people-title">{chosen.total ? "Who came back in" : "No client came back in"} {whole(monthName(chosen.month, today))}{chosen.current ? " so far" : ""}</p>
        <People key={chosen.month} list={chosen.people.map((item) => item.lead)} onOpenClient={onOpenClient} />
      </div>
      <details className="insights-table">
        <summary>Show as a table <LuChevronDown aria-hidden="true" /></summary>
        <table>
          <thead>
            <tr><th scope="col">Month</th>{split ? <th scope="col">Back by day {now.cut}</th> : null}<th scope="col">Back in all</th><th scope="col">First visits</th></tr>
          </thead>
          <tbody>
            {[...months].reverse().map((item) => (
              <tr key={item.month}>
                <th scope="row">{monthName(item.month, today)}{item.current ? " so far" : ""}</th>
                {split ? <td>{item.early}</td> : null}
                <td>{item.total}</td>
                <td>{item.firstVisits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const VERDICT = {
  more: "More regulars are coming back",
  fewer: "Fewer regulars are coming back",
  same: "About as many regulars are coming back",
};

const unmarkedWords = (count, month) => `${plural(count, "past booking")} in ${month} ${count === 1 ? "is" : "are"} not marked completed, no-show or cancelled in Calendar`;

function Returning({ report, today, onOpenClient, onClients }) {
  const { ready, soFar, now, before, since, unmarked, returnedThisMonth } = report;
  let title;
  let words;
  if (!since) {
    title = "No completed visits recorded yet";
    words = "Mark a booking complete in Calendar when the client has been in. Once there are about three months of completed visits, this page says whether more clients are coming back than the month before.";
  } else if (!ready) {
    title = "It is too early to compare months";
    words = `Completed visits are recorded here since ${day(since, today)}. From ${day(report.readyOn, today)}, this page compares how many clients came back with the month before.`;
  } else {
    title = report.direction === "none"
      ? `No client ${soFar ? `has come back in ${monthName(now.month)} so far` : `came back in ${monthName(now.month, today)}`}`
      : VERDICT[report.direction] || `${monthName(now.month)} may be busier than it looks`;
    const name = whole(monthName(before.month, today));
    words = soFar
      ? `${cameBack(now.early)} between ${monthName(now.month)}\u00a01 and\u00a0${now.cut}. ${before.whole ? `In all of ${name}` : `In the same days of ${name}`} it was ${before.early}.`
      : `${cameBack(now.total)} in ${monthName(now.month, today)}. In ${name} it was ${before.total}. ${monthName(today.slice(0, 7))} is compared from ${day(`${today.slice(0, 7)}-08`)}.`;
  }
  return (
    <section className="insights-finding is-first" aria-labelledby="insights-returning">
      <div className="insights-says">
        <h2 id="insights-returning">{title}</h2>
        <p>{words}</p>
        {report.direction === "none" ? <p>If clients have been in, mark their bookings complete in Calendar and they are counted here.</p> : null}
        {unmarked ? <p>{unmarkedWords(unmarked, monthName(now.month))}, so more clients may have come back.</p> : null}
        {ready ? (
          <p className="insights-basis">
            Someone comes back when a visit is marked complete after an earlier one. The first months of records are left out, because few clients could have returned by then.
          </p>
        ) : null}
        {!since && onClients ? <button type="button" className="product-button" onClick={onClients}>Open clients</button> : null}
      </div>
      {ready ? <MonthChart report={report} today={today} onOpenClient={onOpenClient} /> : null}
      {!ready && returnedThisMonth.length ? (
        <div className="insights-evidence">
          <p className="insights-people-title">{cameBack(returnedThisMonth.length)} in {monthName(today.slice(0, 7))} so far</p>
          <People list={returnedThisMonth.map((item) => item.lead)} onOpenClient={onOpenClient} />
        </div>
      ) : null}
    </section>
  );
}

// Marks every so many weeks, few enough that their names never touch.
function scaleSteps(span) {
  const step = [1, 2, 4, 8, 13, 26].find((weeks) => span / (weeks * 7) < 4) || 52;
  return Array.from({ length: Math.floor(span / (step * 7)) }, (_, index) => (index + 1) * step);
}

/* Every line starts at the client's last visit, so the lines compare how far
   each one has stretched. Same marks as the visit lines on Today. */
function DriftChart({ items, today, onOpenClient }) {
  const span = Math.max(...items.map((item) => item.intervalDays - item.daysUntilDue));
  const steps = scaleSteps(span);
  return (
    <div className="insights-drift" style={{ "--span": span }}>
      <div className="insights-drift-scale" aria-hidden="true">
        <span className="insights-ticks">
          <em style={{ "--n": 0 }}>Last visit</em>
          {steps.map((weeks) => <em key={weeks} className={weeks * 7 > span * 0.92 ? "is-end" : ""} style={{ "--n": weeks * 7 }}>{plural(weeks, "week")}</em>)}
        </span>
      </div>
      <ul>
        {items.map((item) => (
          <li key={item.lead.id || item.lead.email}>
            <div className="insights-drift-who">
              {onOpenClient
                ? <button type="button" className="va-name" aria-haspopup="dialog" onClick={() => onOpenClient(item.lead)}>{clientName(item.lead)}</button>
                : <strong className="va-name">{clientName(item.lead)}</strong>}
              <span className="va-detail">{rhythmWords(item)}</span>
            </div>
            <span className="vl insights-stretch" aria-hidden="true">
              {steps.map((weeks) => <u key={weeks} style={{ "--n": weeks * 7 }} />)}
              <i className="vl-next" style={{ "--n": 0, "--w": item.intervalDays }} />
              <i className="vl-bar" style={{ "--n": item.intervalDays, "--w": -item.daysUntilDue }} />
              <i className="vl-ring is-late" style={{ "--n": item.intervalDays }} />
              <i className="vl-visit" style={{ "--n": 0 }} />
            </span>
            <strong className="insights-drift-late">{visitWords(item, today)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Drifting({ report, attention, known, today, onOpenClient, onOpenClients, onAttention }) {
  const { regulars, once, uneven, pastDue, quiet, quietRegulars } = report;
  const have = (count) => (count === 1 ? "One client has" : `${count} clients have`);
  const within = uneven ? "whose usual gap is known is within it" : "with two or more completed visits is within their usual gap";
  const items = report.drifting.slice(0, DRIFTING_SHOWN);
  const away = items.filter((item) => -item.daysUntilDue >= DRIFT_DAYS);
  const lead = (away.length > 3 ? away.slice(0, 2) : away).map((item) => clientName(item.lead));
  let title;
  let words;
  if (items.length) {
    title = !away.length
      ? `${items.length === 1 ? `${clientName(items[0].lead)} is` : `${report.drifting.length} regulars are`} just past their usual visit`
      : away.length === 1 ? `${lead[0]} is drifting away`
        : away.length > 3 ? `${inWords(lead)} have drifted furthest` : `${inWords(lead)} are drifting away`;
    words = `${items.length === 1 ? "They are past their own usual gap between visits." : "Each is past their own usual gap between visits, furthest first."} The ring is when they normally return, and the yellow runs from there to today.`;
  } else if (quietRegulars.length) {
    title = quietRegulars.length === 1 ? `${clientName(quietRegulars[0].lead)} has gone quiet` : `${quietRegulars.length} regulars have gone quiet`;
    words = `They are late by more than two of their usual gaps, and by at least three months. Every other client ${within}, booked, or was contacted in the last week.`;
  } else if (regulars) {
    title = "No regular is past their usual visit";
    words = `Every client ${within}, booked, or was contacted in the last week. Anyone who falls behind their own rhythm shows here.`;
  } else if (known) {
    title = once && !uneven ? "Usual gaps appear after a second visit" : "No usual gap to go by yet";
    words = [
      once ? `${have(once)} one completed visit. After their second, RetainAI knows how long each of them usually waits and shows who is falling behind it.` : "",
      uneven ? `${have(uneven)} more than one completed visit, but less than a week or more than a year apart, so their usual gap isn't known yet.` : "",
    ].filter(Boolean).join(" ");
  } else {
    title = attention
      ? `${have(attention)} had no contact or visit in the last 7 days`
      : "You have been in touch with everyone in the last 7 days";
    words = "Who is drifting is measured against each client's own usual gap, which takes two completed visits to learn. Until then, recent contact is what this page can go by.";
  }
  return (
    <section className="insights-finding" aria-labelledby="insights-drifting">
      <div className="insights-says">
        <h2 id="insights-drifting">{title}</h2>
        <p>{words}</p>
        {onOpenClients && (pastDue || quiet) ? (
          <p className="insights-links">
            {pastDue ? <button type="button" className="ui-link" onClick={() => onOpenClients("due")}>{pastDue > items.length ? `See all ${pastDue} clients past due` : "Open past due clients"}</button> : null}
            {quiet ? <button type="button" className="ui-link" onClick={() => onOpenClients("quiet")}>See {plural(quiet, "client")} gone quiet</button> : null}
          </p>
        ) : null}
        {!known && attention && onAttention ? (
          <button type="button" className="product-button" onClick={onAttention}>{attention === 1 ? "See this client" : `See these ${attention} clients`}</button>
        ) : null}
      </div>
      {items.length ? <DriftChart items={items} today={today} onOpenClient={onOpenClient} /> : null}
    </section>
  );
}

function Sources({ report, onOpenClient, onClients }) {
  const { rows, unknown, listed, total, top } = report;
  const max = Math.max(...rows.map((row) => row.total), unknown.length, 1);
  const returned = rows.reduce((sum, row) => sum + row.returned, 0) + unknown.filter((item) => item.returned).length;
  const outside = listed ? `${plural(listed, "client")} came in on an imported list, so when and how they found you isn't known.` : "";
  const howTo = "Give a client a tag such as Referral, Walk-in or Instagram and they are counted by it here.";
  let title;
  let words;
  if (!total) {
    title = "No new clients in the last 12 months";
    words = `Clients you add one by one, and those who come through your website form or bookings, are counted here by what brought them.`;
  } else if (!rows.length) {
    title = "What brought new clients isn't recorded yet";
    words = `${plural(total, "client")} joined in the last 12 months without a source.`;
  } else {
    title = rows.length === 1
      ? `Every new client with a source came from one place: ${midSentence(rows[0].name)}`
      : top.length === rows.length ? `New clients came ${rows[0].total === rows[rows.length - 1].total ? "evenly" : "almost evenly"} from ${rows.length} sources`
        : top.length < 3 ? `${inWords(top.map((name, index) => (index ? midSentence(name) : name)))} brought the most new clients`
          : "No one source stands out for new clients";
    words = `${plural(total, "new client")} in the last 12 months. ${returned === total ? "All of them have" : returned === 1 ? "1 of them has" : returned ? `${returned} of them have` : "None of them have"} come back for a second visit.`;
  }
  const list = [...rows, ...(unknown.length ? [{ name: "Not recorded", people: unknown, total: unknown.length, returned: unknown.filter((item) => item.returned).length, blank: true }] : [])];
  return (
    <section className="insights-finding" aria-labelledby="insights-sources">
      <div className="insights-says">
        <h2 id="insights-sources">{title}</h2>
        <p>{words}</p>
        {outside || unknown.length || rows.length < 2 ? (
          <p className="insights-basis">{[outside, unknown.length || rows.length < 2 ? howTo : ""].filter(Boolean).join(" ")}</p>
        ) : null}
        {!rows.length && onClients ? <button type="button" className="product-button" onClick={onClients}>Open clients</button> : null}
      </div>
      {total ? (
        <ul className="insights-sources" style={{ "--max": max }}>
          {list.map((row) => (
            <li key={row.name}>
              <details>
                <summary>
                  <span className="insights-source-name">{row.name}</span>
                  <span className={`insights-source-bar${row.blank ? " is-blank" : ""}`} aria-hidden="true">
                    {row.returned ? <i className="insights-bar" style={{ "--n": row.returned }} /> : null}
                    {row.total > row.returned ? <i className="insights-bar is-open" style={{ "--n": row.total - row.returned }} /> : null}
                  </span>
                  <span className="insights-source-words"><b>{row.total}</b> new, <b>{row.returned}</b> came back</span>
                  <LuChevronDown aria-hidden="true" />
                </summary>
                <People list={row.people.map((item) => item.lead)} onOpenClient={onOpenClient} />
              </details>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** A day that turns over at midnight, for an app left open. */
function useToday(zone) {
  const [today, setToday] = useState(() => dayKeyNow(zone));
  useEffect(() => {
    const check = () => setToday(dayKeyNow(zone));
    check();
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [zone]);
  return today;
}

export default function Insights({
  clientFeed, appointmentFeed, leads, events, user,
  onClients, onAttention, onOpenClient, onOpenClients,
}) {
  const clients = useMemo(() => (Array.isArray(leads) ? leads : []), [leads]);
  const appointments = useMemo(() => events || appointmentFeed?.appointments || [], [events, appointmentFeed?.appointments]);
  const zone = appointmentFeed?.timezone || user?.timezone || getBrowserTimeZone();
  const today = useToday(zone);

  const rhythm = useMemo(
    () => rebookingSuggestions({ leads: clients, appointments, user, today, timeZone: zone }),
    [clients, appointments, user, today, zone]
  );
  const returning = useMemo(() => comingBack(rhythm, today, appointments), [rhythm, today, appointments]);
  const drift = useMemo(() => drifting(rhythm), [rhythm]);
  const sources = useMemo(
    () => newClients(clients, rhythm, today, (value) => (value ? appointmentDateKey(value, zone) : "")),
    [clients, rhythm, today, zone]
  );
  const attention = useMemo(() => {
    if (rhythm.length) return 0;
    const activity = clientActivity(clients, appointments, zone);
    const visits = clientVisits({ leads: clients, appointments, user, today, timeZone: zone });
    return clients.filter((lead) => activity.get(lead).status !== "active" && !onSchedule(lead, visits.get(lead))).length;
  }, [rhythm.length, clients, appointments, user, today, zone]);

  const waiting = unavailable(clientFeed) || unavailable(appointmentFeed);
  const empty = !waiting && !clients.length;
  return (
    <div className="insights">
      <header className="insights-head">
        <h1>Insights</h1>
        {!waiting && returning.since ? (
          <p>Worked out from {plural(returning.visits, "completed visit")} since {day(returning.since, today)}.</p>
        ) : null}
      </header>
      <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />

      {empty ? (
        <section className="insights-empty">
          <p>There is nothing to show until you have clients and completed visits. Then this page answers three questions:</p>
          <dl>
            <div><dt>Are more regulars coming back?</dt><dd>After about three months of completed visits.</dd></div>
            <div><dt>Who is drifting away?</dt><dd>As soon as a client has two completed visits.</dd></div>
            <div><dt>What brought new clients?</dt><dd>As soon as a new client has a source or a tag for it.</dd></div>
          </dl>
          <button type="button" className="product-button primary" onClick={onClients}>Open clients</button>
        </section>
      ) : null}

      {!waiting && !empty ? (
        <>
          <Returning report={returning} today={today} onOpenClient={onOpenClient} onClients={onClients} />
          <Drifting report={drift} attention={attention} known={rhythm.length > 0} today={today}
            onOpenClient={onOpenClient} onOpenClients={onOpenClients} onAttention={onAttention} />
          <Sources report={sources} onOpenClient={onOpenClient} onClients={onClients} />
        </>
      ) : null}
    </div>
  );
}

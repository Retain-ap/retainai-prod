import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LuChevronDown } from "react-icons/lu";
import { EASE_OUT, MOTION, prefersCalm } from "../motion";
import { MAX_INTERVAL_DAYS, MIN_INTERVAL_DAYS } from "../rebooking";
import { longGone, plural, rhythmWords, shortDay, visitWords } from "../visitState";
import { VisitAxis, VisitRow } from "./VisitLine";
import FlipScope from "./FlipScope";
import { useNotify } from "./Notices";
import { emailPermission, mayDraft } from "./emailPermission";
import { followUpContext } from "./followUpContext";
import { leadName, money, recordedValue } from "./clientHealth";
import usePressOnce from "./usePressOnce";

const SHOWN = 12;
// The name every list gives a client's row, so a notice can find it again.
const keyOf = (lead) => `c-${lead.id || lead.email}`;
// "Contacted Dec 20" may break before the date, never inside it.
const lineWords = (item, today) => visitWords(item, today).replace(/ (?=\d)/g, "\u00a0");

/** Why no email can be sent to this client, or nothing. */
function noEmail(lead) {
  if (!lead.email) return "No email address";
  if (lead.email_delivery) return "Email isn't reaching them";
  return emailPermission(lead) === "withdrawn" ? "Unsubscribed from email" : "";
}

const places = (list) => new Map([...list.querySelectorAll(".va-row, .va-head, .va-note, .due-note")].map((node) => [node, node.getBoundingClientRect().top]));

/** Everything that moved because details opened or closed slides to its new place. */
function glide(before) {
  if (!before || prefersCalm()) return;
  const moves = [...before].filter(([node]) => node.isConnected).map(([node, top]) => [node, top - node.getBoundingClientRect().top]);
  moves.forEach(([node, y]) => {
    if (Math.abs(y) >= 1) node.animate([{ transform: `translateY(${y}px)` }, { transform: "none" }], { duration: MOTION.panel, easing: EASE_OUT });
  });
}

function IntervalForm({ id, item, onSave, onCancel, onLateError }) {
  const [value, setValue] = useState(String(item.intervalDays));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    input.current?.select();
    return () => { alive.current = false; };
  }, []);

  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    const days = Number(value.trim() || NaN);
    if (!Number.isInteger(days) || days < MIN_INTERVAL_DAYS || days > MAX_INTERVAL_DAYS) {
      setError(`Enter a whole number of days from ${MIN_INTERVAL_DAYS} to ${MAX_INTERVAL_DAYS}.`);
      input.current?.focus();
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onSave(days);
    } catch (failure) {
      const message = failure?.message || "The interval could not be saved.";
      if (alive.current) setError(message);
      else onLateError(message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <form
      className="due-interval"
      noValidate
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || busy) return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <label htmlFor={`${id}-days`}>Days between visits</label>
      <div className="due-interval-field">
        <input
          ref={input}
          id={`${id}-days`}
          className="product-input"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          value={value}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-help`}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="submit" className="product-button primary" aria-disabled={busy || undefined}>{busy ? "Saving" : "Save"}</button>
        <button type="button" className="product-button quiet" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      <p id={`${id}-help`} className={error ? "due-error" : "ui-hint"} role={error ? "alert" : undefined}>
        {error || `From ${MIN_INTERVAL_DAYS} to ${MAX_INTERVAL_DAYS} days.`}
      </p>
    </form>
  );
}

function Details({ id, row, onSaveInterval, onLateError, onRelationship }) {
  const { lead, item, reasons } = row;
  const [editing, setEditing] = useState(false);
  const setButton = useRef(null);
  const back = useRef(false);
  const value = recordedValue(lead);
  useEffect(() => {
    if (editing || !back.current) return;
    back.current = false;
    setButton.current?.focus();
  }, [editing]);
  const done = () => {
    back.current = true;
    setEditing(false);
  };
  return (
    <li className="due-more" id={id}>
      <div>
        <h3>Why this client is here</h3>
        {reasons.map((text) => <p key={text}>{text}</p>)}
      </div>
      <div>
        <h3>Recorded value</h3>
        {value !== null
          ? <p><b>{money(value)}</b> you recorded for this client. It is not revenue.</p>
          : <><p>No value recorded</p><p className="ui-hint">Left out of the total, not guessed.</p></>}
      </div>
      {editing ? (
        <IntervalForm id={id} item={item} onCancel={done} onLateError={onLateError} onSave={async (days) => { await onSaveInterval(lead, days); done(); }} />
      ) : (
        <div>
          <h3>{item ? `Expected every ${plural(item.intervalDays, "day")}` : "No usual gap yet"}</h3>
          <div className="due-more-actions">
            {item && onSaveInterval ? <button type="button" ref={setButton} className="product-button" onClick={() => setEditing(true)}>Set interval</button> : null}
            {item?.basis === "override" && onSaveInterval ? (
              <button type="button" className="product-button" onClick={() => onSaveInterval(lead, null).catch((failure) => onLateError(failure?.message || "The change could not be saved."))}>Use visit history</button>
            ) : null}
            <button type="button" className="product-button quiet" aria-haspopup="dialog" onClick={() => onRelationship(lead)}>Relationship</button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Everyone who is due, past due or long gone, on the same axis as Today, and
 * the people already contacted. What explains or changes one client is behind
 * that row's details.
 */
export default function DueToRebook({ today, due, quiet, waiting, onContacted, onDraftFollowUp, onUpdateLead, clientNow, onOpenClient, onRelationship, which = () => "" }) {
  const notify = useNotify();
  const [openRow, setOpenRow] = useState("");
  const [all, setAll] = useState({});
  // Said at the foot of the page, which is in view wherever the row was.
  const sayError = (message) => notify(message, { tone: "bad" });
  const list = useRef(null);
  const once = usePressOnce();
  const nextFocus = useRef("");
  const before = useRef(null);

  const groups = [
    { key: "late", title: "Past due", rows: due.filter((item) => item.daysUntilDue < 0 && !longGone(item)) },
    { key: "soon", title: "Due this week", rows: due.filter((item) => item.daysUntilDue >= 0) },
    { key: "gone", title: "Away much longer", note: "More than two of their usual gaps have passed, and at least three months.", rows: due.filter(longGone) },
  ].map((group) => ({ ...group, rows: group.rows.map((item) => ({ lead: item.lead, item, reasons: item.reasons, detail: rhythmWords(item) })) }));
  groups.push({
    key: "quiet",
    title: "No completed visit recorded",
    note: "Nothing has happened with these clients for more than 90 days.",
    rows: quiet.map(({ lead, health }) => ({
      lead,
      item: null,
      detail: `${plural(health.days, "day")} since any contact`,
      reasons: [`Win-back: no completed visit is recorded, and the last contact was ${plural(health.days, "day")} ago.`],
    })),
  });
  const shown = groups.filter((group) => group.rows.length);
  const everyone = shown.flatMap((group) => group.rows);

  useEffect(() => {
    if (!nextFocus.current) return;
    const row = [...(list.current?.querySelectorAll("[data-flip]") || [])].find((node) => node.dataset.flip === nextFocus.current);
    nextFocus.current = "";
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = row?.querySelector("button, a") || list.current?.querySelector("h2");
    target?.focus({ preventScroll: true });
    // Once the row has settled, make sure no header covers it.
    Promise.all((row?.getAnimations?.() || []).map((animation) => animation.finished))
      .then(() => target?.scrollIntoView?.({ block: "nearest", behavior: prefersCalm() ? "auto" : "smooth" }))
      .catch(() => {});
  });

  useLayoutEffect(() => {
    glide(before.current);
    before.current = null;
  }, [openRow]);

  const toggle = (key) => {
    before.current = places(list.current);
    setOpenRow((current) => (current === key ? "" : key));
  };

  // A row that leaves the list takes the keyboard's place with it.
  const passFocusOn = (lead) => {
    const at = everyone.findIndex((row) => row.lead === lead);
    const next = everyone[at + 1] || everyone[at - 1];
    nextFocus.current = next ? keyOf(next.lead) : "heading";
  };

  const contact = (row) => {
    passFocusOn(row.lead);
    if (openRow === keyOf(row.lead)) setOpenRow("");
    onContacted(row.lead);
  };

  const saveInterval = onUpdateLead ? async (lead, days) => {
    const setTo = (client) => client.rebook_interval_days ?? null;
    const previous = setTo(lead);
    // False when it was not stored and the dashboard said so: it kept it to try
    // again, or kept what someone else had set by then.
    const put = async (value) => {
      try {
        const stored = await onUpdateLead({ ...lead, rebook_interval_days: value }, { rebook_interval_days: value });
        return !stored || setTo(stored) === value;
      } catch (error) { if (error?.kept) return false; throw error; }
    };
    passFocusOn(lead);
    if (!(await put(days))) return;
    notify(days === null ? `${leadName(lead)}: back to the gap from their visits.` : `${leadName(lead)} is now expected every ${plural(days, "day")}.`, {
      row: keyOf(lead),
      undo: async () => {
        const now = clientNow?.(lead);
        if (now && setTo(now) !== days) throw new Error(`${leadName(lead)}'s interval has changed since, so it was left as it is.`);
        await put(previous);
      },
    });
  } : null;

  // Only the people a message would bring back get the filled button.
  const actions = (row, main) => {
    const { lead, item } = row;
    const button = `product-button${main ? " primary" : ""}`;
    const key = keyOf(lead);
    const canDraft = onDraftFollowUp && mayDraft(lead);
    const phone = lead.phone || lead.phone_number;
    return (
      <>
        {canDraft ? (
          <button type="button" className={button} aria-label={`Draft follow-up ${leadName(lead)}`} onClick={() => onDraftFollowUp(lead, item ? followUpContext(item) : "")}>Draft follow-up</button>
        ) : phone ? <a className={button} aria-label={`Call ${leadName(lead)}`} href={`tel:${phone}`}>Call</a> : null}
        {onContacted && lead.id ? <button type="button" className="product-button quiet" aria-label={`Mark as contacted ${leadName(lead)}`} onClick={() => contact(row)}>Mark as contacted</button> : null}
        <button
          type="button"
          className="due-toggle"
          aria-expanded={openRow === key}
          aria-controls={openRow === key ? `due-${key}` : undefined}
          aria-label={`Details for ${leadName(lead)}`}
          title="Details"
          onClick={() => toggle(key)}
        >
          <LuChevronDown aria-hidden="true" />
        </button>
      </>
    );
  };

  return (
    <div ref={list} className="due">
      <FlipScope dep={[...everyone.map((row) => keyOf(row.lead)), "|", ...waiting.map((item) => keyOf(item.lead))].join()} onClickCapture={once}>
        <VisitAxis today={today} ruler={everyone.length + waiting.length > 0} className={everyone.length + waiting.length ? "" : "is-empty"}>
          {shown.map(({ key, title, note, rows }) => {
            const visible = all[key] ? rows : rows.slice(0, SHOWN);
            return (
              <section key={key} className="va-section" aria-labelledby={`due-${key}-title`}>
                <div className="va-head">
                  <h2 id={`due-${key}-title`} tabIndex={-1}>{title}</h2>
                  <span className="va-count">{rows.length}</span>
                </div>
                {note ? <p className="due-note"><span>{note}</span></p> : null}
                <ul>
                  {visible.map((row) => {
                    const id = keyOf(row.lead);
                    return (
                      <React.Fragment key={id}>
                        <VisitRow
                          id={id}
                          className={openRow === id ? "is-open" : ""}
                          name={leadName(row.lead)}
                          which={which(row.lead)}
                          detail={<>
                            {row.detail}
                            {noEmail(row.lead) ? <span className="due-reach">{noEmail(row.lead)}</span> : null}
                          </>}
                          item={row.item}
                          label={Boolean(row.item)}
                          words={row.item ? lineWords(row.item, today) : ""}
                          today={today}
                          onOpen={onOpenClient ? () => onOpenClient(row.lead) : undefined}
                          actions={actions(row, key === "late")}
                        />
                        {openRow === id ? <Details id={`due-${id}`} row={row} onSaveInterval={saveInterval} onLateError={sayError} onRelationship={onRelationship} /> : null}
                      </React.Fragment>
                    );
                  })}
                </ul>
                {rows.length > visible.length ? (
                  <p className="va-note"><button type="button" className="ui-link" onClick={() => { nextFocus.current = keyOf(rows[SHOWN].lead); setAll({ ...all, [key]: true }); }}>Show all {rows.length}</button></p>
                ) : null}
              </section>
            );
          })}
          {!everyone.length ? (
            <section className="va-section">
              <div className="va-head"><h2 tabIndex={-1}>No one is due right now</h2></div>
              <p className="va-note"><span>Clients appear here when their usual time between completed visits has nearly passed. Mark bookings complete to keep this up to date.</span></p>
            </section>
          ) : null}
          {waiting.length ? (
            <section className="va-section" aria-labelledby="due-waiting-title">
              <div className="va-head"><h2 id="due-waiting-title">Contacted, waiting to book ({waiting.length})</h2></div>
              <ul>
                {waiting.map((item) => (
                  <VisitRow
                    key={keyOf(item.lead)}
                    id={keyOf(item.lead)}
                    name={leadName(item.lead)}
                    which={which(item.lead)}
                    detail={rhythmWords(item)}
                    item={item}
                    words={lineWords(item, today)}
                    today={today}
                    onOpen={onOpenClient ? () => onOpenClient(item.lead) : undefined}
                    actions={<p className="due-back">Back on the list {shortDay(item.waitingUntil, today)} if they haven't booked.</p>}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </VisitAxis>
      </FlipScope>
    </div>
  );
}

import React, { useId, useMemo, useRef, useState } from "react";
import { LuCheck, LuChevronDown } from "react-icons/lu";
import { appointmentStatusLabel, appointmentTimezoneLabel } from "./appointmentStatus";
import { addDaysToDateKey, compareAppointmentToNow, formatDateKey, formatTimeKey } from "./appointmentDateTime";
import { fold, formatPhone } from "./clientText";
import "./product-system.css";
import "./BookingParts.css";

// The pieces the calendar's day list, the appointment list and both booking
// forms are made of.

export const DEFAULT_LENGTH = 30;
const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240];
const MATCHES_SHOWN = 40;

export const clockTime = (timeKey) => formatTimeKey(timeKey, { hour: "numeric", minute: "2-digit" });

/** Ends a sentence once: in some languages a time already does, as in "2:15 p.m." */
export const sentence = (text) => (text.endsWith(".") ? text : `${text}.`);

/** 45 min, 1 hr, 1 hr 30 min */
export function lengthWords(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return "";
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return [hours ? `${hours} hr` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ");
}

export const firstNameOf = (name) => {
  const text = String(name || "").trim();
  return !text || text.includes("@") ? "" : text.split(/\s+/)[0];
};

/** Only a new booking is emailed. */
export const noEmailTo = (clientName) => `${firstNameOf(clientName) || "The client"} won't get an email, so let them know yourself.`;

export const isAhead = (dateKey, timeKey, timeZone) => compareAppointmentToNow(dateKey, timeKey, timeZone) > 0;

/** How a booking ended, in a word. A tick only for a visit that happened. */
export function BookingState({ status }) {
  return (
    <span className="bk-state" data-status={status}>
      {status === "completed" ? <LuCheck aria-hidden="true" /> : null}
      {appointmentStatusLabel(status)}
    </span>
  );
}

/**
 * One line in a day. `when` and `under` are the time column, `zone` is written
 * only where the booking keeps another time zone than the list around it.
 */
export function BookingRow({ id, label, when, under, name, detail, note, zone, state, actions, problem, onOpen, className = "" }) {
  return (
    <li data-flip={id}>
      <article className={`bk-row ${className}`} aria-label={label}>
        <span className="bk-when">
          <b>{when}</b>
          {under ? <span>{under}</span> : null}
        </span>
        <div className="bk-who">
          {onOpen
            ? <button type="button" className="bk-name" aria-haspopup="dialog" onClick={onOpen}>{name}</button>
            : <strong className="bk-name">{name}</strong>}
          {detail || zone ? (
            <span className="bk-detail">
              {detail ? <span>{detail}</span> : null}
              {zone ? <span title={zone}>{appointmentTimezoneLabel(zone)}</span> : null}
            </span>
          ) : null}
        </div>
        {note ? <p className="bk-note">{note}</p> : null}
        {problem ? <p className="bk-error" role="alert">{problem}</p> : null}
        {state ? <span className="bk-end">{state}</span> : actions ? <span className="bk-end bk-actions">{actions}</span> : null}
      </article>
    </li>
  );
}

/** Where the day has got to: the same black line as Today on a visit line. */
export function NowRule({ time }) {
  return <li className="bk-now" aria-hidden="true"><span>Now, {clockTime(time)}</span></li>;
}

function FieldError({ id, children }) {
  return children ? <p id={id} className="bk-error" role="alert">{children}</p> : null;
}

const nameOf = (lead) => String(lead.name || lead.email || lead.phone || "Unnamed client");

/** Type a few letters, pick a client. Arrow keys, Enter and Escape work as in any list. */
export function ClientPicker({ id, leads, value, onChange, error, autoFocus }) {
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef(null);
  const selected = leads.find((lead) => String(lead.id) === String(value)) || null;
  const sorted = useMemo(() => [...leads].sort((a, b) => nameOf(a).localeCompare(nameOf(b))), [leads]);
  const query = fold(typed.trim());
  // Names that start with what was typed come first, then any other match.
  const starts = (lead) => (` ${fold(nameOf(lead))}`.includes(` ${query}`) ? 0 : 1);
  const found = query
    ? sorted.filter((lead) => fold(`${lead.name || ""} ${lead.email || ""} ${lead.phone || ""}`).includes(query))
      .sort((a, b) => starts(a) - starts(b))
    : sorted;
  const shown = found.slice(0, MATCHES_SHOWN);
  const nobody = leads.length && !found.length ? `No client matches “${typed.trim()}”.` : "";

  const choose = (lead) => {
    onChange(String(lead.id));
    setTyped("");
    setOpen(false);
  };
  const move = (step) => {
    if (!shown.length) return;
    const next = open ? (active + step + shown.length) % shown.length : Math.max(0, shown.indexOf(selected));
    setOpen(true);
    setActive(next);
    requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView?.({ block: "nearest" }));
  };

  return (
    <div className="bk-picker">
      <input
        id={id}
        className="product-input"
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        placeholder={leads.length ? "Type a name" : ""}
        data-autofocus={autoFocus ? "" : undefined}
        aria-autocomplete="list"
        aria-expanded={open && leads.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : leads.length ? undefined : `${id}-none`}
        value={selected ? nameOf(selected) : typed}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          // Changing a chosen name starts the search again.
          setTyped(event.target.value);
          setActive(0);
          setOpen(true);
          if (value) onChange("");
        }}
        onBlur={() => {
          setOpen(false);
          if (selected || !query) return;
          const exact = leads.filter((lead) => fold(nameOf(lead).trim()) === query);
          if (exact.length === 1) choose(exact[0]);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            move(event.key === "ArrowDown" ? 1 : -1);
          } else if (event.key === "Enter" && open && shown[active]) {
            event.preventDefault();
            choose(shown[active]);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      <LuChevronDown className="bk-picker-mark" aria-hidden="true" />
      {/* Pressing a name must not take the focus out of the field first. */}
      <div className="bk-options" hidden={!open || !leads.length} onMouseDown={(event) => event.preventDefault()}>
        <ul id={`${id}-list`} ref={list} role="listbox" aria-label="Clients">
          {shown.map((lead, index) => {
            const contact = lead.name ? lead.email || formatPhone(lead.phone) : "";
            return (
              <li
                key={lead.id}
                id={`${id}-${index}`}
                role="option"
                aria-selected={lead === selected}
                className={index === active ? "is-active" : undefined}
                onClick={() => choose(lead)}
              >
                <span>{nameOf(lead)}</span>
                {contact ? <small>{contact}</small> : null}
              </li>
            );
          })}
        </ul>
        {nobody ? <p aria-hidden="true">{nobody}</p>
          : found.length > shown.length ? <p>Keep typing to see the other {found.length - shown.length}.</p> : null}
      </div>
      <span role="status" className="ui-sr">{open ? nobody : ""}</span>
      {leads.length ? null : <p id={`${id}-none`} className="ui-hint">No clients yet. Add one in Clients first.</p>}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

/** What still has to be filled in, by field. Empty when the form can be saved. `client` is whether one can be chosen. */
export function missingFields(form, client = true) {
  return {
    ...(form.leadId || !client ? {} : { leadId: "Choose a client from the list." }),
    ...(String(form.title || "").trim() ? {} : { title: "Write what the visit is for." }),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(form.date) ? {} : { date: "Choose a day." }),
    ...(/^\d{2}:\d{2}$/.test(form.time) ? {} : { time: "Choose a time." }),
  };
}

/** Move to the first field that needs something. */
export function focusFirstMissing(formElement) {
  requestAnimationFrame(() => formElement?.querySelector('[aria-invalid="true"]')?.focus());
}

/**
 * Client, service, day, time, length, notes: the order a booking is taken over
 * the phone. `focus` names the one to start in; `untold` is said under the day
 * and time.
 */
export function BookingFields({ form, onChange, leads, errors = {}, timeZone, client = true, day = true, length = true, notes = true, moves = false, untold = "", services = [], taken = [], focus = "" }) {
  const id = useId().replace(/:/g, "");
  const minutes = Number(form.duration) || DEFAULT_LENGTH;
  const lengths = LENGTHS.includes(minutes) ? LENGTHS : [...LENGTHS, minutes].sort((a, b) => a - b);
  const zone = appointmentTimezoneLabel(timeZone);
  const dayName = formatDateKey(form.date, { weekday: "long", month: "long", day: "numeric" });
  const text = (key) => (event) => onChange({ [key]: event.target.value });
  const described = (key, hint = "") => [errors[key] ? `${id}-${key}-error` : "", hint].filter(Boolean).join(" ") || undefined;

  return (
    <>
      {client ? (
        <div className="ui-field">
          <label htmlFor={`${id}-client`}>Client</label>
          <ClientPicker id={`${id}-client`} leads={leads} value={form.leadId} onChange={(leadId) => onChange({ leadId })} error={errors.leadId} autoFocus={focus === "client"} />
        </div>
      ) : null}

      <div className="ui-field">
        <label htmlFor={`${id}-title`}>Service</label>
        <input
          id={`${id}-title`}
          className="product-input"
          value={form.title}
          onChange={text("title")}
          placeholder="What the visit is for"
          maxLength={160}
          autoComplete="off"
          data-autofocus={focus === "service" ? "" : undefined}
          list={services.length ? `${id}-services` : undefined}
          aria-invalid={Boolean(errors.title)}
          aria-describedby={described("title")}
        />
        {services.length ? <datalist id={`${id}-services`}>{services.map((name) => <option key={name} value={name} />)}</datalist> : null}
        <FieldError id={`${id}-title-error`}>{errors.title}</FieldError>
      </div>

      <div className="bk-slot" data-day={day}>
        {day ? (
          <div className="ui-field">
            <label htmlFor={`${id}-date`}>Day</label>
            <input
              id={`${id}-date`}
              className="product-input"
              type="date"
              value={form.date}
              onChange={text("date")}
              data-autofocus={focus === "day" ? "" : undefined}
              aria-invalid={Boolean(errors.date)}
              aria-describedby={described("date", `${id}-day-hint`)}
            />
            <FieldError id={`${id}-date-error`}>{errors.date}</FieldError>
          </div>
        ) : null}
        <div className="ui-field">
          <label htmlFor={`${id}-time`}>Time</label>
          <input
            id={`${id}-time`}
            className="product-input"
            type="time"
            value={form.time}
            onChange={text("time")}
            aria-invalid={Boolean(errors.time)}
            aria-describedby={described("time", `${id}-day-hint`)}
          />
          <FieldError id={`${id}-time-error`}>{errors.time}</FieldError>
        </div>
        {length ? (
          <div className="ui-field">
            <label htmlFor={`${id}-length`}>Length</label>
            <select id={`${id}-length`} className="product-input" value={minutes} onChange={(event) => onChange({ duration: Number(event.target.value) })}>
              {lengths.map((value) => <option key={value} value={value}>{lengthWords(value)}</option>)}
            </select>
          </div>
        ) : null}
        <p id={`${id}-day-hint`} className="ui-hint">
          {day && dayName ? `${dayName}. ` : ""}
          {taken.length ? `${sentence(`Already booked that day: ${taken.join(", ")}`)} ` : ""}
          {zone ? `Times are in ${zone}.` : ""}
        </p>
        {moves ? (
          <p className="bk-moves">
            <span>Move it</span>
            {[[1, "1 day later"], [3, "3 days later"], [7, "1 week later"]].map(([days, words]) => (
              <button key={days} type="button" className="product-button quiet" onClick={() => onChange({ date: addDaysToDateKey(form.date, days) || form.date })}>{words}</button>
            ))}
          </p>
        ) : null}
        {untold ? <p className="bk-untold">{untold}</p> : null}
      </div>

      {notes ? (
        <div className="ui-field">
          <label htmlFor={`${id}-notes`}>Notes, if any</label>
          <textarea id={`${id}-notes`} className="product-input" rows={3} maxLength={4000} value={form.notes} onChange={text("notes")} />
        </div>
      ) : null}
    </>
  );
}

export const NO_ADDRESS = "No confirmation email goes out until you add your mailing address in Settings.";
const NO_ADDRESS_MEMBER = "No confirmation email goes out until the workspace owner adds the mailing address in Settings.";
/** Only the owner can write the address, so nobody else is asked to. */
export const noAddressWords = (user) => (user?.canEditBusiness === false ? NO_ADDRESS_MEMBER : NO_ADDRESS);

/** Said once a new booking is stored. A visit entered afterwards is not one to come. */
export const savedBookingWords = (name, when, result, unsent) => (result?.confirmation_reason === "visit_in_past" ? sentence(`Visit on ${when} added for ${name}`)
  : `${sentence(`${name} is booked for ${when}`)}${result?.confirmation_sent === true ? " A confirmation email was sent." : unsent ? " No confirmation email was sent." : ""}`);

/**
 * What saving a new booking sends to the client, said before it happens. A
 * user's `mailingAddress` of "" is one that is not filled in; undefined is not
 * known. `unsure` is a time that may be past or ahead: the workspace's time zone
 * is not here yet.
 */
export function ConfirmationHint({ lead, past = false, unsure = false, user }) {
  return (
    <p className="ui-hint bk-email">
      {past ? "This visit is in the past, so no email is sent."
        : lead && !lead.email ? `${firstNameOf(lead.name) || "This client"} has no email address, so no confirmation is sent.`
          : user?.mailingAddress === "" ? noAddressWords(user)
            : unsure ? `If this visit is still ahead, a confirmation email goes to ${lead?.email || "the client"}.`
            : lead ? `This also sends a confirmation email to ${lead.email}.`
              : "This also sends a confirmation email, if the client has an address."}
    </p>
  );
}

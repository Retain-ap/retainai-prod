import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LuArrowDown, LuSearch } from "react-icons/lu";
import { EASE_OUT, MOTION, prefersCalm } from "../motion";
import { plural } from "../visitState";
import { fold, formatPhone } from "./clientText";
import { emailPermission, mayDraft } from "./emailPermission";
import FlipScope from "./FlipScope";
import TabMarker from "./TabMarker";
import { FIRSTNAME, fieldHintForKind, friendlyLabelForKind, languageName, shownText, templateParts, templateTitle } from "./messageText";

// The pieces Messages is laid out from. Each one shows what it is given; the
// requests and the rules about what may be sent are in Messages.jsx.

export const callName = (client) => FIRSTNAME(client?.name) || "this client";
export const messageKey = (message, index) => String(message.id || message.message_id || `${message.time || ""}-${index}`);
const isMine = (message) => message.direction === "outbound" || message.from === "user";
const didNotGo = (message) => message.status === "failed" || message.status === "unknown";

/* ---------- when ---------- */
const dayOf = (value) => {
  const at = new Date(value || NaN);
  return Number.isNaN(at.getTime()) ? null : new Date(at.getFullYear(), at.getMonth(), at.getDate());
};
const daysAgo = (day) => Math.round((dayOf(Date.now()) - day) / 86400000);
const clock = (value) => new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function dayWords(value) {
  const day = dayOf(value);
  if (!day) return "";
  const ago = daysAgo(day);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  const otherYear = day.getFullYear() !== new Date().getFullYear();
  return day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(otherYear ? { year: "numeric" } : {}) });
}

function shortWhen(value) {
  const day = dayOf(value);
  if (!day) return "";
  const ago = daysAgo(day);
  if (ago <= 0) return clock(value);
  if (ago === 1) return "Yesterday";
  if (ago < 7) return day.toLocaleDateString(undefined, { weekday: "long" });
  const otherYear = day.getFullYear() !== new Date().getFullYear();
  return day.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(otherYear ? { year: "numeric" } : {}) });
}

/** "Wednesday 9:12 AM": when the 24 hours after a client's message are up. */
export function windowEnds(value) {
  const end = Date.parse(value || "") + 24 * 60 * 60 * 1000;
  if (!(end > Date.now())) return "";
  const day = new Date(end);
  return `${daysAgo(dayOf(end)) === 0 ? "today" : day.toLocaleDateString(undefined, { weekday: "long" })} at ${clock(end)}`;
}

/* ---------- a button that says what it is doing and keeps its width ---------- */
export function BusyButton({ busy, busyText, className = "", disabled, onClick, children, ...rest }) {
  // While it works it stays focusable, so the keyboard doesn't lose its place.
  return (
    <button
      type="button"
      className={`product-button msg-busy ${className}`}
      disabled={disabled && !busy}
      aria-disabled={busy || undefined}
      onClick={busy ? undefined : onClick}
      {...rest}
    >
      <span aria-hidden={busy || undefined}>{children}</span>
      <span aria-hidden={!busy || undefined}>{busyText}</span>
    </button>
  );
}

/* ---------- the clients ---------- */
function ClientRow({ client, talk, chosen, onOpen }) {
  const waiting = Number(talk?.unread || 0) > 0;
  const failed = talk?.status === "failed";
  const text = shownText(talk?.text);
  const number = formatPhone(client.whatsapp || client.phone);
  return (
    <li data-flip={client.id}>
      <button
        type="button"
        className={`msg-client${chosen ? " active" : ""}${waiting ? " is-waiting" : ""}`}
        aria-current={chosen ? "true" : undefined}
        data-client={client.id}
        onClick={(event) => onOpen(client.id, event.detail === 0)}
      >
        <span className="msg-client-name">{client.name || client.email || number}</span>
        {talk?.time ? <time className="msg-client-when" dateTime={talk.time}>{shortWhen(talk.time)}</time> : null}
        <span className="msg-client-text">
          {failed ? <b className="msg-bad">Not delivered: </b> : talk?.direction === "outbound" && text ? "You: " : null}
          {text || number || "No phone number"}
        </span>
        {waiting ? <span className="msg-client-mark"><span className="ui-sr">Needs a reply</span></span> : null}
      </button>
    </li>
  );
}

export function ClientList({ clients, talks, chosenId, covered, search, onSearch, onOpen, notice }) {
  const list = useRef(null);
  const field = useRef(null);
  const wanted = fold(search.trim());
  const shown = wanted
    ? clients.filter((client) => [client.name, client.email, client.phone, client.whatsapp].some((value) => fold(value).includes(wanted)))
    : clients;
  const talking = shown.filter((client) => talks[String(client.id)]?.count);
  const others = shown.filter((client) => !talks[String(client.id)]?.count);
  const order = shown.map((client) => client.id).join("|");

  const step = (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [field.current, ...list.current.querySelectorAll(".msg-client")];
    const next = rows[rows.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  const row = (client) => (
    <ClientRow
      key={client.id}
      client={client}
      talk={talks[String(client.id)]}
      chosen={String(client.id) === String(chosenId)}
      onOpen={onOpen}
    />
  );

  return (
    <section className="msg-clients" aria-label="Clients" inert={covered} ref={list}>
      <div className="msg-search">
        <LuSearch aria-hidden="true" />
        <input
          ref={field}
          type="search"
          className="product-input"
          aria-label="Search clients"
          placeholder="Search clients"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={step}
        />
      </div>
      <div className="msg-clients-scroll">
        {notice}
        <FlipScope dep={wanted ? "" : order} className="msg-rows" onKeyDown={step}>
          <TabMarker axis="y" active={`${chosenId}|${order}`} />
          {talking.length ? <ul aria-label="Conversations">{talking.map(row)}</ul> : null}
          {talking.length && others.length ? <h2>Other clients</h2> : null}
          {others.length ? <ul aria-label={talking.length ? "Other clients" : "Clients"}>{others.map(row)}</ul> : null}
        </FlipScope>
        {wanted && !shown.length ? (
          <div className="msg-none">
            <p>No client matches “{search.trim()}”.</p>
            <button type="button" className="product-button" onClick={() => { onSearch(""); field.current?.focus(); }}>Clear search</button>
          </div>
        ) : null}
        <p className="ui-sr" role="status">
          {!wanted ? "" : shown.length ? `${plural(shown.length, "client")} found.` : "No matching clients."}
        </p>
      </div>
    </section>
  );
}

/* ---------- the conversation ---------- */
const STATUS = {
  sending: "Sending",
  sent: "Sent",
  sent_request: "Sent",
  automation_sent: "Sent",
  delivered: "Delivered",
  read: "Read",
};

function Bubble({ message, name, last, actions }) {
  const mine = isMine(message);
  const text = shownText(message.text);
  if (!text) return null;
  const failed = didNotGo(message);
  return (
    <li className={`msg-bubble${mine ? " is-mine" : ""}${failed ? " is-failed" : ""}`} data-last={last || undefined}>
      <div className="msg-words">
        <span className="ui-sr">{mine ? "You: " : `${name}: `}</span>
        {text}
        <span className="msg-meta">
          {message._rendered_template ? <span>Template</span> : null}
          {message.time ? <time dateTime={message.time}>{clock(message.time)}</time> : null}
          {mine && STATUS[message.status] ? <span>{STATUS[message.status]}</span> : null}
        </span>
      </div>
      {mine && (failed || message.note) ? (
        <div className={`msg-after${failed ? " msg-bad" : ""}`} role={message._local ? (failed ? "alert" : "status") : undefined}>
          <p>{message.note || "WhatsApp couldn’t deliver this message."}</p>
          {actions}
        </div>
      ) : null}
    </li>
  );
}

/**
 * Keeps the newest message in view while the reader is at it, and leaves the
 * page alone while they are reading further up. A new message glides in: the
 * column starts where it was and travels up by the height that was added.
 */
function useLatest(threadKey, lastKey) {
  const scroller = useRef(null);
  const column = useRef(null);
  const held = useRef(true);
  const seen = useRef({ thread: "", last: "" });
  const glide = useRef(null);
  const end = useRef(0);
  const [away, setAway] = useState(false);
  const [news, setNews] = useState(false);

  // The end of the conversation, unless what follows it is taller than the
  // screen: then the last message stays at the top, above it. The column is
  // measured rather than scrollHeight, which counts its movement as length.
  const latest = useCallback(() => {
    const box = scroller.current;
    const last = column.current?.querySelector("[data-last]");
    end.current = !box || !last ? 0 : Math.max(0, Math.min(column.current.offsetHeight - box.clientHeight, last.offsetTop - 12));
    return end.current;
  }, []);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const before = seen.current;
    seen.current = { thread: threadKey, last: lastKey };
    if (before.thread !== threadKey || !before.last) {
      held.current = true;
      box.scrollTop = latest();
      setAway(false);
      setNews(false);
      return;
    }
    if (before.last === lastKey) return;
    if (!held.current) {
      setNews(true);
      return;
    }
    const from = box.scrollTop;
    const to = Math.max(from, latest());
    const under = glide.current?.playState === "running" ? new DOMMatrix(getComputedStyle(column.current).transform).m42 : 0;
    box.scrollTop = to;
    if (prefersCalm() || to - from + under < 1) return;
    glide.current?.cancel();
    glide.current = column.current.animate(
      [{ transform: `translateY(${to - from + under}px)` }, { transform: "none" }],
      { duration: MOTION.panel, easing: EASE_OUT }
    );
  }, [threadKey, lastKey, latest]);

  // The box changes height with the keyboard and the message field, and what
  // follows the messages arrives after them.
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === "undefined") return undefined;
    const settle = () => {
      const to = latest();
      if (held.current) box.scrollTop = Math.max(box.scrollTop, to);
    };
    const watch = new ResizeObserver(settle);
    watch.observe(box);
    watch.observe(column.current);
    return () => watch.disconnect();
  }, [latest]);

  const onScroll = () => {
    // Against the end as it was last seen: what has just grown below it is
    // followed by settle, not taken for the reader leaving.
    held.current = scroller.current.scrollTop >= end.current - 40;
    setAway(!held.current);
    if (held.current) setNews(false);
  };
  const toLatest = () => {
    scroller.current?.scrollTo?.({ top: latest(), behavior: prefersCalm() ? "auto" : "smooth" });
    scroller.current?.focus({ preventScroll: true });
  };
  return { scroller, column, onScroll, toLatest, away, news };
}

export function History({ threadKey, name, messages, keys, before, empty, children, actionsFor }) {
  const lastKey = messages.length ? keys[messages.length - 1] : "";
  const { scroller, column, onScroll, toLatest, away, news } = useLatest(threadKey, lastKey);
  const newest = messages[messages.length - 1];
  const below = !news || !newest ? "Latest message"
    : !isMine(newest) ? "New message"
    : newest.status === "failed" ? "Message not sent"
    : newest.status === "unknown" ? "Message not confirmed"
    : "Your message";
  let day = "";
  return (
    <div className="msg-history">
      {/* A scrolling region has to be reachable by keyboard. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="msg-scroll" ref={scroller} onScroll={onScroll} tabIndex={0} role="region" aria-label={`Messages with ${name}`}>
        <div className="msg-column" ref={column}>
          {messages.length ? before : null}
          {messages.length ? (
            <div role="log" aria-relevant="additions">
              <ol>
                {messages.map((message, index) => {
                  const words = dayWords(message.time);
                  const divider = words && words !== day ? words : "";
                  if (words) day = words;
                  return (
                    <React.Fragment key={keys[index]}>
                      {divider ? <li className="msg-day"><span>{divider}</span></li> : null}
                      <Bubble message={message} name={name} last={index === messages.length - 1} actions={actionsFor(message, index)} />
                    </React.Fragment>
                  );
                })}
              </ol>
            </div>
          ) : <>{empty}{before}</>}
          {children}
        </div>
      </div>
      {away && messages.length ? (
        <button type="button" className="product-button msg-latest" onClick={toLatest}>
          <LuArrowDown aria-hidden="true" />
          {below}
        </button>
      ) : null}
    </div>
  );
}

/* ---------- approved templates ---------- */
export function TemplateForm({
  templates, loading, error, onReload, chosen, onChoose, approved, info, values, onValue, missing, onAutofill, onClear, children,
}) {
  const count = info.count || 0;
  const label = (index) => friendlyLabelForKind(info.kinds?.[index], index, chosen.name, info.keys?.[index]);
  const example = (index) => info.example?.[index] ?? fieldHintForKind(info.kinds?.[index], chosen.name);
  const parts = templateParts(info.body, values);
  const listed = templates.some((item) => item.name === chosen.name && item.languageUI === chosen.language);
  // The language is only worth reading when there is a choice of them.
  const mixed = new Set(templates.map((item) => item.languageUI)).size > 1;
  const named = (name, language) => `${templateTitle(name)}${mixed ? ` in ${languageName(language)}` : ""}`;
  return (
    <section className="msg-template" aria-label="Approved template">
      <h3>Send approved template</h3>
      <p className="msg-rule">After 24 hours without a client reply, WhatsApp requires an approved template.</p>

      {loading ? <p className="ui-hint" role="status">Loading templates…</p> : null}
      {error ? (
        <div className="ui-notice bad" role="alert">
          <span>{error}</span>
          <button type="button" className="product-button" onClick={onReload}>Try again</button>
        </div>
      ) : null}
      {!loading && !error && !templates.length ? (
        <p>No templates available yet. Create and approve one in Meta first.</p>
      ) : null}

      {templates.length ? (
        <div className="msg-template-grid">
          <div className="ui-field">
            <label htmlFor="msg-template">Message template</label>
            <select
              id="msg-template"
              className="product-input"
              value={`${chosen.name}|${chosen.language}`}
              onChange={(event) => onChoose(...event.target.value.split("|"))}
            >
              {!listed && chosen.name ? <option value={`${chosen.name}|${chosen.language}`}>{named(chosen.name, chosen.language)}</option> : null}
              {templates.map((item) => (
                <option key={`${item.name}-${item.languageUI}`} value={`${item.name}|${item.languageUI}`}>
                  {named(item.name, item.languageUI)}{item.status === "APPROVED" ? "" : ", not approved"}
                </option>
              ))}
            </select>
            {approved ? null : <p className="ui-hint msg-bad">This template is not approved for sending right now.</p>}
            {info.error ? <p className="ui-hint msg-bad" role="alert">{info.error}</p> : null}
          </div>
          {info.body ? (
            <div className="msg-preview">
              <h4>What the client will receive</h4>
              <p className="msg-words">
                {parts.map((part, index) => (part.text !== undefined
                  ? part.text
                  : part.value || <mark key={index}>{label(part.field)}</mark>))}
              </p>
            </div>
          ) : null}
          {count ? (
            <fieldset className="msg-fields">
              <legend>Fill the required fields</legend>
              {Array.from({ length: count }, (_, index) => (
                <div className="ui-field" key={index}>
                  <label htmlFor={`msg-field-${index}`}>{label(index)}</label>
                  <input
                    id={`msg-field-${index}`}
                    className="product-input"
                    autoComplete="off"
                    value={values[index] ?? ""}
                    aria-invalid={missing && !String(values[index] ?? "").trim() ? "true" : undefined}
                    placeholder={example(index) ? `For example ${example(index)}` : undefined}
                    onChange={(event) => onValue(index, event.target.value)}
                  />
                </div>
              ))}
              <div className="msg-field-tools">
                <button type="button" className="product-button quiet" onClick={onAutofill}>Autofill</button>
                <button type="button" className="product-button quiet" onClick={onClear}>Clear</button>
              </div>
            </fieldset>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/* ---------- reaching a client without WhatsApp ---------- */
const dialable = (phone) => String(phone || "").replace(/[^+0-9]/g, "");

/**
 * Call, text and email in the person's own apps, with whatever has been
 * written so far. The first one suits the device: texting from a phone,
 * email from a laptop.
 */
export function OtherWays({ client, draft = "", lead = true, onDraft }) {
  const words = encodeURIComponent(draft.trim());
  const phone = dialable(client?.phone || client?.whatsapp);
  const unwanted = Boolean(client?.email) && emailPermission(client) === "withdrawn";
  const email = mayDraft(client) ? client.email : "";
  const text = phone ? { key: "text", verb: "Text", href: `sms:${phone}${words ? `?&body=${words}` : ""}` } : null;
  const mail = email ? { key: "email", verb: "Email", href: `mailto:${email}${words ? `?body=${words}` : ""}` } : null;
  const call = phone ? { key: "call", verb: "Call", href: `tel:${phone}` } : null;
  const onPhone = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const ways = (onPhone ? [text, call, mail] : [mail, text, call]).filter(Boolean);
  return (
    <>
      {ways.length ? (
        <div className="msg-ways">
          {ways.map((way, index) => (
            // The name gives way on a phone, so the three stay side by side.
            <a key={way.key} className={`product-button${lead && index === 0 ? " primary" : ""}`} href={way.href}>{way.verb}{" "}<span>{callName(client)}</span></a>
          ))}
          {onDraft && !unwanted ? <button type="button" className="product-button quiet" onClick={onDraft}>Draft in AI Studio</button> : null}
        </div>
      ) : unwanted ? null : (
        <p>There is no phone number or email for {callName(client)} yet. Add one in Clients.</p>
      )}
      {unwanted ? <p className="ui-hint">Email is not offered because {callName(client)} does not want your emails.</p>
        : client?.email && client.email_delivery ? <p className="ui-hint">Email is not offered. {client.email_delivery.reason}</p> : null}
    </>
  );
}

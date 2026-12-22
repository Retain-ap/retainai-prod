import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router";
import { GoogleLogin } from "@react-oauth/google";
import { Wordmark } from "./BrandMark";
import GoogleAuthWrapper from "./GoogleAuthProvider";
import { VisitAxis, VisitRow, VisitRuler } from "./VisitLine";
import { addDaysToDateKey, dayKeyNow, getBrowserTimeZone } from "./appointmentDateTime";
import { rhythmWords } from "../visitState";
import "./auth.css";

// The page every way in shares: log in, two-factor, a new password, sign up,
// an invitation and signing out. The form stands to the right of Today; what a
// few example clients' visits look like runs up to it from the left.

// Days ago for each completed visit, newest last, and the usual gap in days.
const EXAMPLES = [
  { name: "Lily Pham", every: 28, visits: [191, 163, 135, 106, 79, 51] },
  { name: "Maya Okafor", every: 42, visits: [218, 177, 135, 93, 51] },
  { name: "Theo Martin", every: 21, visits: [103, 82, 61, 40, 19] },
  { name: "Nora Bélanger", every: 42, visits: [204, 163, 121, 79, 37], booked: 4 },
  { name: "Ava Tremblay", every: 42, visits: [168, 126, 84, 42], booked: 0 },
];

function exampleClients(today) {
  return EXAMPLES.map(({ name, every, visits, booked }) => {
    const daysUntilDue = every - visits[visits.length - 1];
    return {
      name,
      item: {
        visitDates: visits.map((days) => addDaysToDateKey(today, -days)),
        completedVisits: visits.length,
        intervalDays: every,
        basis: "personal",
        daysUntilDue,
        dueDate: addDaysToDateKey(today, daysUntilDue),
        bookedFor: booked === undefined ? "" : addDaysToDateKey(today, booked),
      },
    };
  });
}

// Kept still while someone types in the form beside it.
const VisitExample = memo(function VisitExample({ note }) {
  const today = useMemo(() => dayKeyNow(getBrowserTimeZone()), []);
  const clients = useMemo(() => exampleClients(today), [today]);
  return (
    <aside className="auth-aside" aria-label="How RetainAI shows clients">
      <VisitAxis className="auth-visits" today={today} ruler={false}>
        {/* Only the months whose names fit whole. */}
        <VisitRuler today={today} days={149} ahead={28} />
        <div className="va-section">
          <ul aria-hidden="true">
            {clients.map(({ name, item }) => (
              <VisitRow key={name} name={name} detail={rhythmWords(item)} item={item} today={today} />
            ))}
          </ul>
          <p className="va-note"><span>{note}</span></p>
        </div>
      </VisitAxis>
    </aside>
  );
});

/** The name, going home. Some of these screens can stand outside the router. */
function Brand() {
  const inApp = useInRouterContext();
  const props = { className: "auth-brand", "aria-label": "RetainAI home" };
  return inApp
    ? <Link to="/" {...props}><Wordmark size={24} /></Link>
    : <a href="/" {...props}><Wordmark size={24} /></a>;
}

/**
 * aside  the other way in, for people who came to the wrong one
 * note   the sentence under the example clients
 */
export default function AuthPage({ aside = null, note = "Example clients. Each line is one person's visits, up to today.", children }) {
  return (
    <div className="auth-page">
      <header className="auth-header">
        <Brand />
        {aside ? <p>{aside}</p> : null}
      </header>
      <div className="auth-layout">
        <main className="auth-main"><div className="auth-panel">{children}</div></main>
        <VisitExample note={note} />
      </div>
    </div>
  );
}

/** Someone to write to, for when the page itself is not enough. */
export function AuthHelp() {
  return <p className="auth-help">Need a hand? <a href="mailto:owner@retainai.ca">Email Mateo at RetainAI</a>.</p>;
}

/** Ties a field to its help and, while it is the one at fault, to the message that says so. */
export function fieldNote(wrong, messageId, helpId = "") {
  return {
    "aria-invalid": wrong || undefined,
    "aria-describedby": [wrong ? messageId : "", helpId].filter(Boolean).join(" ") || undefined,
  };
}

/**
 * A button is disabled while its request runs, and the browser then forgets
 * where the keyboard was. This puts it back, unless the page moved on.
 */
export function useKeepPlace(busy) {
  const place = useRef(null);
  useLayoutEffect(() => {
    if (busy) {
      place.current = document.activeElement;
      return;
    }
    const was = place.current;
    place.current = null;
    if (was?.isConnected && document.activeElement === document.body) was.focus({ preventScroll: true });
  }, [busy]);
}

/** A password with Show and Hide. `onToggle` is left out where another field has it. */
export function PasswordInput({ shown, onToggle, ...props }) {
  return (
    <div className={`auth-password${onToggle ? " has-toggle" : ""}`}>
      <input className="product-input" type={shown ? "text" : "password"} {...props} />
      {onToggle ? (
        <button type="button" onClick={onToggle} aria-label={shown ? "Hide password" : "Show password"}>
          {shown ? "Hide" : "Show"}
        </button>
      ) : null}
    </div>
  );
}

const GOOGLE_PATIENCE = 6000;

/**
 * Google draws its own button here once its script arrives. Until then, and
 * when it is blocked, the same space says so instead of standing empty.
 */
export function GoogleButton({ missing, ...props }) {
  const slot = useRef(null);
  const [width, setWidth] = useState(0);
  const [late, setLate] = useState(false);

  // Google takes a width between 200 and 400 pixels, not a percentage, so its
  // button is drawn again when the form's own width settles or the phone turns.
  useLayoutEffect(() => {
    const measure = () => setWidth(Math.max(200, Math.min(400, Math.floor(slot.current?.clientWidth || 320))));
    measure();
    if (!window.ResizeObserver) return undefined;
    let settled;
    const watch = new ResizeObserver(() => {
      clearTimeout(settled);
      settled = setTimeout(measure, 120);
    });
    watch.observe(slot.current);
    return () => { clearTimeout(settled); watch.disconnect(); };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), GOOGLE_PATIENCE);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="auth-google" ref={slot}>
      <GoogleAuthWrapper>
        {width ? <GoogleLogin key={width} theme="outline" shape="rectangular" size="large" width={String(width)} {...props} /> : null}
      </GoogleAuthWrapper>
      <p className="auth-google-wait">{late ? missing : "Loading Google…"}</p>
    </div>
  );
}

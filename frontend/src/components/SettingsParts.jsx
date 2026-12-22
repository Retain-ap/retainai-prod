import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { keepOnEscape } from "./FlipScope";

// The few pieces every settings section is made of.

/** The top of a section: its name, one line about it, and at most one action. */
export function SectionHead({ title, children, action }) {
  return (
    <header className="set-head">
      <div>
        <h1>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
      {action}
    </header>
  );
}

/** Rows of a name and what it is. `Fact` is one of them. */
export const Facts = ({ children }) => <dl className="set-rows">{children}</dl>;

export function Fact({ label, tone = "", children }) {
  return (
    <div className="set-row">
      <dt>{label}</dt>
      <dd className={tone}>{children}</dd>
    </div>
  );
}

/** The next thing to use when the control that had the keyboard has gone: its row, or the section. */
export function focusRow(row) {
  const next = (row?.isConnected && (row.querySelector("button, select, a[href]") || row.querySelector("h2, h3")))
    || document.querySelector(".set-panel h1");
  if (!next) return;
  if (/^H/.test(next.tagName)) next.tabIndex = -1;
  next.focus();
}

// The buttons of a row change with its state: Connect goes when it has worked.
// If the one that went had the keyboard's place, the next one in the row takes it.
function useRowFocus() {
  const row = useRef(null);
  const held = useRef(null);
  useEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (document.activeElement === document.body) focusRow(row.current);
  });
  return {
    ref: row,
    onFocus: (event) => { held.current = event.target; },
    onBlur: () => { held.current = null; },
  };
}

/** One thing you can do here: what it is, what it means, and its button. */
export function Task({ title, as: Title = "h2", children, action, below }) {
  const row = useRowFocus();
  return (
    <section className="set-task" {...row}>
      <div>
        <Title>{title}</Title>
        {children}
      </div>
      {action ? <div className="set-task-action">{action}</div> : null}
      {below}
    </section>
  );
}

/** A connected service: its mark, its state in words, the account, and one action. */
export function AppRow({ mark, name, state, tone = "", account, children, action, more }) {
  const row = useRowFocus();
  return (
    <section className="set-app" {...row}>
      <span className="set-app-mark" aria-hidden="true">{mark}</span>
      <div className="set-app-copy">
        <h2>{name}</h2>
        {state ? (
          <p className="set-account">
            <span className={`set-state ${tone}`}>{state}</span>
            {account ? <> <span>{account}</span></> : null}
          </p>
        ) : null}
        {children}
      </div>
      {action ? <div className="set-task-action">{action}</div> : null}
      {more ? <div className="set-app-more">{more}</div> : null}
    </section>
  );
}

/** What happened, beside the control that did it. */
export function Said({ text, error = false, id }) {
  if (!text) return null;
  return error
    ? <p id={id} role="alert" className="ui-notice bad">{text}</p>
    : <p id={id} role="status" className="ui-notice">{text}</p>;
}

/** What happened, for people who hear it. Everyone else sees it: the row has changed. */
export const Heard = ({ text }) => <span role="status" className="ui-sr">{text || ""}</span>;

/**
 * How a press is going: "idle", "busy", then "done" for a moment.
 * const [saving, run] = useAnswer(); run(() => save()) throws what save throws.
 */
export function useAnswer() {
  const [state, setState] = useState("idle");
  const timer = useRef(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  const run = useCallback(async (work) => {
    clearTimeout(timer.current);
    setState("busy");
    try {
      const result = await work();
      if (live.current) {
        setState("done");
        timer.current = setTimeout(() => setState("idle"), 1800);
      }
      return result;
    } catch (error) {
      if (live.current) setState("idle");
      throw error;
    }
  }, []);
  return [state, run];
}

/**
 * A button that answers for itself: words={["Save", "Saving", "Saved"]}. All
 * three are laid out, so it never changes width. While busy it keeps the
 * keyboard's place and ignores presses. `about` finishes the name for people
 * who hear the button without seeing its row: "Connect" "Stripe".
 */
export function StateButton({ state = "idle", words, about, className = "", type = "button", onClick, ...rest }) {
  const current = state === "busy" ? 1 : state === "done" && words[2] ? 2 : 0;
  return (
    <>
      <button
        {...rest}
        type={type}
        className={`product-button ${className}`}
        aria-disabled={state === "busy" || undefined}
        onClick={(event) => {
          if (state === "busy") event.preventDefault();
          else onClick?.(event);
        }}
      >
        <span className="set-words">
          {words.map((word, index) => (
            <span key={word} className={index === current ? "is-on" : ""} aria-hidden={index !== current || undefined}>{word}</span>
          ))}
        </span>
        {about ? <>{" "}<span className="ui-sr">{about}</span></> : null}
      </button>
      <span role="status" className="ui-sr">{current === 2 ? words[2] : ""}</span>
    </>
  );
}

/** The dialog frame. Keep it mounted and tell it `open`, so it can leave the way it came. */
export function SettingsDialog({ open, saving, onClose, title, children }) {
  return (
    <Dialog open={open} onClose={onClose} onKeyDown={keepOnEscape(saving)} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel">
          <div className="ui-dialog-head">
            <DialogTitle as="h2">{title}</DialogTitle>
            <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
          </div>
          {children}
        </DialogPanel>
      </div>
    </Dialog>
  );
}

/**
 * Asks before something that is hard to take back.
 *
 * ask = { title, text, act: "Remove", acting: "Removing", keep: "Cancel", run }
 * `run` may throw: its message stays in the dialog. `phrase` must be typed
 * exactly first (`mismatch` is said when it is not). `last` is a second and
 * final question, asked after the first has been answered.
 */
export function ConfirmDialog({ ask, onClose }) {
  const [shown, setShown] = useState({ ask: null, count: 0 });
  const [busy, setBusy] = useState(false);
  if (ask && ask !== shown.ask) setShown({ ask, count: shown.count + 1, pressed: document.activeElement });
  const close = () => { if (!busy) onClose(); };
  return (
    <SettingsDialog open={Boolean(ask)} saving={busy} onClose={close} title={shown.ask?.title}>
      {shown.ask ? <Question key={shown.count} ask={shown.ask} pressed={shown.pressed} busy={busy} setBusy={setBusy} onClose={onClose} /> : null}
    </SettingsDialog>
  );
}

function Question({ ask, pressed, busy, setBusy, onClose }) {
  const id = useId();
  const keep = useRef(null);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");
  const [final, setFinal] = useState(false);

  // The second question starts on the way out, not on the button just pressed.
  useEffect(() => {
    if (final) keep.current?.focus();
  }, [final]);

  // The answer often replaces the button that asked, so the dialog has nowhere
  // to hand the keyboard back to. This runs after it has tried.
  useEffect(() => {
    const row = pressed?.closest?.(".set-task, .set-app, li");
    return () => setTimeout(() => {
      if (pressed && !pressed.isConnected) focusRow(row);
    });
  }, [pressed]);

  const answer = async (event) => {
    event.preventDefault();
    if (busy) return;
    setProblem("");
    if (ask.phrase && typed.trim() !== ask.phrase) {
      setProblem(ask.mismatch);
      return;
    }
    if (ask.last && !final) {
      setFinal(true);
      return;
    }
    setBusy(true);
    try {
      await ask.run();
      onClose();
    } catch (error) {
      setProblem(error?.message || "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="set-dialog" onSubmit={answer} noValidate>
      <p className="set-ask">{final ? ask.last : ask.text}</p>
      {ask.phrase && !final ? (
        <div className="ui-field">
          <label htmlFor={id}>Type <span className="set-phrase">{ask.phrase}</span> to confirm</label>
          <input
            id={id}
            className="product-input"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck="false"
            aria-invalid={problem ? true : undefined}
            data-autofocus
          />
        </div>
      ) : null}
      {problem ? <p role="alert" className="ui-notice bad">{problem}</p> : null}
      <div className="ui-actions">
        <button type="submit" className="product-button danger" aria-disabled={busy || undefined}>
          {busy ? ask.acting : ask.act}
        </button>
        <button type="button" ref={keep} className="product-button" onClick={() => { if (!busy) onClose(); }} data-autofocus={ask.phrase ? undefined : true}>
          {ask.keep || "Cancel"}
        </button>
      </div>
    </form>
  );
}

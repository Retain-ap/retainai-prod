import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { focusInPlace } from "./FlipScope";
import "./Notices.css";

// One short line at the bottom of the workspace that says what just happened,
// with Undo where the change can be taken back.
const NoticeContext = createContext(() => {});

/**
 * notify("Lily Pham marked as contacted.", { undo: async () => "Undone.", row: "c-12" })
 * notify("Could not save.", { tone: "bad" })
 *
 * undo  takes the change back. What it returns is said next; an error it
 *       throws is said instead.
 * row   the data-flip name of the row the change was about. A keyboard that
 *       was on Undo goes back there.
 * Outside the workspace (and in component tests) it does nothing.
 */
export const useNotify = () => useContext(NoticeContext);

const STAY = 6000;
const STAY_LONGER = 9000;  // something to press, or something that went wrong
const STAY_KEYS = 30000;   // the same, for someone without a pointer
const LEAVE = 200;         // as long as the fade in Notices.css

const onApple = () => /Mac|iPhone|iPad/.test(navigator.platform || "");
const typing = (element) => Boolean(element?.closest?.("input, textarea, select, [contenteditable]"));

// Where the keyboard goes once Undo, which it was on, has gone.
function placeFocus(row) {
  const home = row && [...document.querySelectorAll("[data-flip]")].find((item) => item.dataset.flip === row);
  const heading = document.querySelector(".crm-main-content h1");
  heading?.setAttribute("tabindex", "-1");
  focusInPlace(home?.querySelector("button, a") || heading);
}

export function NoticeProvider({ children }) {
  const [notice, setNotice] = useState(null);
  const [shown, setShown] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const timer = useRef(0);
  const count = useRef(0);
  const current = useRef(null);
  const busy = useRef(false);
  const withKeys = useRef(false);
  const button = useRef(null);
  const landing = useRef(null); // the row to give the keyboard to after the next render

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    if (button.current && button.current === document.activeElement) landing.current = { row: current.current?.row };
    current.current = null;
    busy.current = false;
    setShown(false);
    // The words stay for the fade, then leave the page.
    timer.current = setTimeout(() => setNotice(null), LEAVE);
  }, []);
  const wait = useCallback(() => {
    const now = current.current;
    if (!now || busy.current) return;
    clearTimeout(timer.current);
    const long = now.undo || now.tone === "bad";
    timer.current = setTimeout(hide, !long ? STAY : withKeys.current ? STAY_KEYS : STAY_LONGER);
  }, [hide]);
  const hold = () => { if (current.current) clearTimeout(timer.current); };

  const notify = useCallback((text, options = {}) => {
    count.current += 1;
    current.current = { id: count.current, text, ...options };
    busy.current = false;
    setUndoing(false);
    setNotice(current.current);
    setShown(true);
    wait();
  }, [wait]);

  const undo = useCallback(async () => {
    const taking = current.current;
    if (!taking?.undo || busy.current) return;
    busy.current = true;
    clearTimeout(timer.current);
    setUndoing(true);
    if (button.current && button.current === document.activeElement) landing.current = { row: taking.row };
    try {
      const said = await taking.undo();
      if (count.current !== taking.id) return;
      if (said) notify(said);
      else hide();
    } catch (error) {
      // Said even when something else is showing: this one did not happen.
      notify(error?.message || "That could not be undone.", { tone: "bad", row: taking.row });
    }
  }, [hide, notify]);

  // After the render that took the button away, which is also the one that put
  // the row back in its list. Never while the undo is still on its way.
  useEffect(() => {
    if (!landing.current || busy.current) return;
    const { row } = landing.current;
    landing.current = null;
    const at = document.activeElement;
    if (!at || at === document.body || at.disabled) placeFocus(row);
  }, [notice, shown]);

  useEffect(() => {
    // A press made with keys, or by a screen reader, arrives with no detail.
    const how = (event) => { withKeys.current = event.detail === 0; };
    const keys = (event) => {
      if (event.key.toLowerCase() !== "z" || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      if (!current.current?.undo || typing(event.target)) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("click", how, true);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("click", how, true);
      window.removeEventListener("keydown", keys);
    };
  }, [undo]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const bad = notice?.tone === "bad";
  return (
    <NoticeContext.Provider value={notify}>
      {children}
      {/* On the body, so an open dialog neither covers it nor counts a press on
          Undo as a press outside itself. Reading it stops the clock. Both live
          regions are always here: one that arrives with its words is not read. */}
      {createPortal(
        <div
          className={`ui-toast${shown ? " is-shown" : ""}${bad ? " bad" : ""}`}
          onMouseEnter={hold}
          onMouseLeave={wait}
          onFocus={hold}
          onBlur={wait}
        >
          <span role="status">
            {notice && !bad ? notice.text : ""}
            {shown && !bad && notice?.undo ? <span className="ui-sr"> {onApple() ? "Command" : "Control"} Z undoes it.</span> : null}
          </span>
          <span aria-live="assertive" aria-atomic="true">{bad ? notice.text : ""}</span>
          {notice?.undo ? (
            // Not disabled while it works: that would drop the keyboard's place.
            <button ref={button} type="button" onClick={undo} disabled={!shown} aria-disabled={undoing || undefined} aria-keyshortcuts="Control+Z Meta+Z">
              {undoing ? "Undoing" : "Undo"}
            </button>
          ) : null}
        </div>,
        document.body
      )}
    </NoticeContext.Provider>
  );
}

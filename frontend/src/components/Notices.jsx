import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import "./Notices.css";

// One short line at the bottom of the workspace that says what just happened,
// with Undo where the change can be taken back.
const NoticeContext = createContext(() => {});

/**
 * notify("Lily Pham marked as contacted.", { undo: async () => {…} })
 * notify("Could not save.", { tone: "bad" })
 * Outside the workspace (and in component tests) it does nothing.
 */
export const useNotify = () => useContext(NoticeContext);

const STAY = 6000;
const STAY_LONGER = 9000; // something to press, or something that went wrong

export function NoticeProvider({ children }) {
  const [notice, setNotice] = useState(null);
  const [shown, setShown] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const timer = useRef(0);
  const count = useRef(0);

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setShown(false);
  }, []);
  const wait = useCallback((current) => {
    clearTimeout(timer.current);
    if (current) timer.current = setTimeout(hide, current.undo || current.tone === "bad" ? STAY_LONGER : STAY);
  }, [hide]);

  const notify = useCallback((text, options = {}) => {
    count.current += 1;
    const next = { id: count.current, text, ...options };
    setUndoing(false);
    setNotice(next);
    setShown(true);
    wait(next);
  }, [wait]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const undo = async () => {
    const current = notice;
    clearTimeout(timer.current);
    setUndoing(true);
    try {
      await current.undo();
      if (count.current === current.id) hide();
    } catch (error) {
      if (count.current === current.id) notify(error?.message || "That could not be undone.", { tone: "bad" });
    }
  };

  const value = useMemo(() => notify, [notify]);
  return (
    <NoticeContext.Provider value={value}>
      {children}
      {/* Reading it or reaching for Undo stops the clock. */}
      <div
        className={`ui-toast${shown ? " is-shown" : ""}${notice?.tone === "bad" ? " bad" : ""}`}
        onMouseEnter={() => clearTimeout(timer.current)}
        onMouseLeave={() => shown && wait(notice)}
        onFocus={() => clearTimeout(timer.current)}
        onBlur={() => shown && wait(notice)}
      >
        <span role="status">{shown ? notice?.text : ""}</span>
        {shown && notice?.undo ? (
          <button type="button" onClick={undo} disabled={undoing}>{undoing ? "Undoing" : "Undo"}</button>
        ) : null}
      </div>
    </NoticeContext.Provider>
  );
}

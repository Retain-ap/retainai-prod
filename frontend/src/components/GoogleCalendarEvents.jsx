// src/components/GoogleCalendarEvents.jsx
import React, { useState, useEffect, useId, useRef, useCallback } from "react";
import { SiGooglecalendar } from "react-icons/si";
import { apiUrl } from "../apiBase";
import { readLocal, removeLocal, writeLocal } from "../browserStorage";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { AppRow, ConfirmDialog, Heard, Said, StateButton, useAnswer } from "./SettingsParts";
import { fetchJson } from "./settingsRequest";

// The calendar each workspace chose, kept in this browser.
const calendarKey = (email) => `retainai_selected_calendar_${email}`;

function chooseCalendar(email, calendars) {
  const saved = readLocal(calendarKey(email));
  if (saved && calendars.some((calendar) => calendar.id === saved)) return saved;
  return (calendars.find((calendar) => calendar.primary) || calendars[0])?.id || "";
}

/** The status, or an error when the answer is not the JSON it should be. */
async function readStatus(email) {
  const data = await fetchJson(apiUrl(`google/status/${encodeURIComponent(email)}`));
  if (!data || typeof data !== "object") throw new Error("Unexpected answer");
  return data;
}

export default function GoogleCalendarEvents({ user, onEvents, onStatus, onCalendarChange }) {
  const workspaceEmail = getWorkspaceEmail(user);
  const id = useId();
  const [connected, setConnected] = useState(false);
  const [phase, setPhase] = useState("checking"); // checking | ready | failed | connecting
  const [calendars, setCalendars] = useState([]);
  const [calendarId, setCalendarId] = useState("");
  const [message, setMessage] = useState(null); // { text, error }
  const [heard, setHeard] = useState(""); // what the row already shows, said aloud
  const [ask, setAsk] = useState(null);
  const [checking, answerCheck] = useAnswer();

  const pollingRef = useRef(null);
  const popupRef = useRef(null);
  const activeWorkspaceRef = useRef(workspaceEmail);
  activeWorkspaceRef.current = workspaceEmail;

  const stopPolling = useCallback(() => {
    clearInterval(pollingRef.current);
    pollingRef.current = null;
  }, []);

  const show = useCallback((isConnected, list = []) => {
    setConnected(isConnected);
    setCalendars(list);
    setCalendarId(isConnected ? chooseCalendar(activeWorkspaceRef.current, list) : "");
  }, []);

  // Asked for again, it leaves the row as it is until there is an answer.
  const refreshStatus = useCallback(async (again) => {
    const requestedWorkspace = workspaceEmail;
    setMessage(null);
    setHeard("");
    if (!requestedWorkspace) {
      show(false);
      setPhase("ready");
      onEvents?.([]);
      onStatus?.("not_connected");
      return;
    }

    if (!again) setPhase("checking");
    try {
      const data = await readStatus(requestedWorkspace);
      if (activeWorkspaceRef.current !== requestedWorkspace) return;
      show(Boolean(data.connected), data.calendars || []);
      setPhase("ready");
      if (data.reconnect_required) setMessage({ text: "Google stopped sharing this calendar. Connect it again to carry on.", error: true });
      onStatus?.(data.connected ? "loaded" : "not_connected");
    } catch {
      if (activeWorkspaceRef.current !== requestedWorkspace) return;
      show(false);
      setPhase("failed");
      setMessage({ text: "We could not check Google Calendar. Please try again.", error: true });
      onEvents?.([]);
      onStatus?.("error");
    }
  }, [workspaceEmail, onEvents, onStatus, show]);

  useEffect(() => {
    stopPolling();
    show(false);
    refreshStatus();
  }, [refreshStatus, stopPolling, show]);

  useEffect(() => {
    if (!workspaceEmail || !calendarId) return;
    writeLocal(calendarKey(workspaceEmail), calendarId);
    onCalendarChange?.(calendarId);
    // eslint-disable-next-line
  }, [calendarId, workspaceEmail]);

  const tryClosePopup = useCallback(() => {
    // Google's page may block access to its window. Try to close it, and never
    // read popup.closed, which logs a warning.
    try {
      popupRef.current?.close();
    } catch {}
  }, []);

  useEffect(() => () => {
    stopPolling();
    tryClosePopup();
  }, [stopPolling, tryClosePopup]);

  const connect = async () => {
    if (!workspaceEmail) return;
    const requestedWorkspace = workspaceEmail;
    const stop = (text) => {
      stopPolling();
      setPhase("ready");
      setMessage({ text, error: true });
    };

    setPhase("connecting");
    setMessage(null);
    setHeard("");
    try {
      const data = await fetchJson(apiUrl(`google/auth-url?user_email=${encodeURIComponent(workspaceEmail)}`));
      if (!data?.url) throw new Error("No address to open");
      popupRef.current = window.open(data.url, "googleConnect", "width=520,height=720");
    } catch {
      stop("Google sign-in could not be opened. Please try again.");
      onStatus?.("error");
      return;
    }
    if (!popupRef.current) {
      stop("The Google sign-in window was blocked. Allow pop-ups for RetainAI and try again.");
      return;
    }

    setMessage({ text: "Finish signing in to Google in the window that opened." });
    stopPolling();
    let checks = 0;
    // Only the status is polled. After about two minutes the wait is over.
    pollingRef.current = setInterval(async () => {
      checks += 1;
      if (checks > 100) {
        tryClosePopup();
        stop("Google did not finish connecting. Please try again.");
        return;
      }
      try {
        const data = await readStatus(requestedWorkspace);
        if (activeWorkspaceRef.current !== requestedWorkspace) {
          stopPolling();
          return;
        }
        if (!data.connected || !pollingRef.current) return;
        stopPolling();
        tryClosePopup();
        show(true, data.calendars || []);
        setMessage(null);
        setHeard("Google Calendar is connected.");
        setPhase("ready");
        onStatus?.("loaded");
      } catch {
        // One missed check does not end the wait.
      }
    }, 1200);
  };

  const disconnect = async () => {
    try {
      await fetchJson(apiUrl(`google/disconnect/${encodeURIComponent(workspaceEmail)}`), { method: "POST" });
    } catch {
      throw new Error("Google Calendar could not be disconnected. Please try again.");
    }
    stopPolling();
    tryClosePopup();
    show(false);
    setMessage(null);
    setHeard("Google Calendar is disconnected.");
    removeLocal(calendarKey(workspaceEmail));
    onEvents?.([]);
    onStatus?.("not_connected");
  };

  const connecting = phase === "connecting";
  const again = () => answerCheck(() => refreshStatus(true));
  // Google names the main calendar after the account it belongs to.
  const account = calendars.find((calendar) => calendar.primary && String(calendar.id).includes("@"))?.id;
  const state = phase === "checking" ? "Checking" : phase === "failed" ? "Could not check" : connected ? "Connected" : "Not connected";

  return (
    <>
      <AppRow
        mark={<SiGooglecalendar className="google" />}
        name="Google Calendar"
        state={state}
        tone={connected ? "good" : phase === "failed" ? "bad" : ""}
        account={account}
        action={phase === "checking" || connected ? null : phase === "failed"
          ? <StateButton key="again" state={checking} words={["Try again", "Checking"]} about="with Google Calendar" onClick={again} />
          : <StateButton key="connect" state={connecting ? "busy" : "idle"} words={["Connect", "Connecting"]} about="Google Calendar" onClick={connect} />}
        more={message || connected ? (
          <>
            <Said {...message} />
            {connected && calendars.length > 0 ? (
              <div className="ui-field">
                <label htmlFor={id}>Calendar used by RetainAI</label>
                <select id={id} className="product-input" value={calendarId} onChange={(event) => setCalendarId(event.target.value)}>
                  {calendars.map((calendar) => (
                    <option key={calendar.id} value={calendar.id}>
                      {calendar.summary}{calendar.primary ? " (Primary)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : connected ? (
              <p>No calendars have come through from Google yet.</p>
            ) : null}
            {connected ? (
              <div className="set-actions set-foot">
                <StateButton className="quiet" state={checking} words={["Check again", "Checking", "Checked"]} about="with Google Calendar" onClick={again} />
                <button type="button" className="product-button quiet set-red" onClick={() => setAsk({
                  title: "Disconnect Google Calendar?",
                  text: "Google events stop showing in RetainAI. Your bookings here and your Google calendar stay as they are.",
                  act: "Disconnect", acting: "Disconnecting", keep: "Stay connected", run: disconnect,
                })}>Disconnect <span className="ui-sr">Google Calendar</span></button>
              </div>
            ) : null}
          </>
        ) : null}
      >
        <p>See your Google events beside your bookings. RetainAI reads them and never changes them.</p>
        <Heard text={heard} />
      </AppRow>
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

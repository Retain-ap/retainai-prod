import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../apiBase";
import { Heard } from "./SettingsParts";

async function readPreferences(response) {
  if (!response.ok) throw new Error("Preference request failed");
  const data = await response.json();
  const preferences = data?.preferences;
  if (typeof preferences?.lead_reminder_emails !== "boolean" || typeof preferences?.birthday_greeting_emails !== "boolean") {
    throw new Error("Invalid preference response");
  }
  return preferences;
}

const emailSettings = [
  {
    key: "lead_reminder_emails",
    title: "Follow-up reminder emails",
    label: "Email me when clients need attention",
    description: "Lists clients with no contact or completed visit in the last 14 days, or 7 to 30 days for some types of business. Anyone who is booked, not due yet, or newly added and not past due is left out.",
    detail: "Sent to the workspace owner in the daytime, at most once a day. While the same people are on the list, at most once a week.",
  },
  {
    key: "birthday_greeting_emails",
    title: "Client birthday emails",
    label: "Allow birthday emails to clients",
    description: "Allow scheduled greetings and sends from the Birthday playbook for clients who have agreed to email. You can still receive birthday reminders for yourself when this is off.",
  },
];

export default function WorkspaceEmailSettings({ ownerEmail }) {
  const normalizedOwnerEmail = String(ownerEmail || "").trim().toLowerCase();
  const [preferences, setPreferences] = useState(null);
  const [phase, setPhase] = useState("loading");
  const [message, setMessage] = useState("");
  const requestId = useRef(0);
  const controller = useRef(null);
  const pending = useRef(false);
  const boxes = useRef({});
  const [change, setChange] = useState(null); // { key, value }: the one being saved, or last saved
  // A link can point at one setting: /app?tab=notifications#description-<key>.
  const [target] = useState(() => window.location.hash.replace("#description-", ""));

  const cancelPendingRequest = useCallback(() => {
    ++requestId.current;
    controller.current?.abort();
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    controller.current?.abort();
    controller.current = new AbortController();
    pending.current = true;
    setPreferences(null);
    setPhase("loading");
    setMessage("");
    if (!normalizedOwnerEmail) {
      pending.current = false;
      setPhase("error");
      setMessage("Sign in as the workspace owner to manage email preferences.");
      return;
    }
    try {
      const value = await readPreferences(await fetch(apiUrl("email/preferences"), {
        credentials: "include", signal: controller.current.signal,
        headers: { "X-User-Email": normalizedOwnerEmail },
      }));
      if (id !== requestId.current) return;
      setPreferences(value);
      setPhase("ready");
    } catch {
      if (id !== requestId.current) return;
      setPhase("error");
      setMessage("Email preferences could not be loaded. Try again.");
    } finally {
      if (id === requestId.current) pending.current = false;
    }
  }, [normalizedOwnerEmail]);

  useEffect(() => {
    load();
    return cancelPendingRequest;
  }, [load, cancelPendingRequest]);

  const ready = phase === "ready";
  // A box loses the keyboard's place while it is disabled.
  const changed = change?.key;
  useEffect(() => {
    if (ready && changed && document.activeElement === document.body) boxes.current[changed]?.focus({ preventScroll: true });
  }, [ready, changed]);
  useEffect(() => {
    const box = ready ? boxes.current[target] : null;
    if (!box) return;
    box.closest("li").scrollIntoView?.({ block: "center" });
    box.focus({ preventScroll: true });
  }, [ready, target]);

  async function save(setting, value) {
    if (!normalizedOwnerEmail || pending.current || !ready) return;
    pending.current = true;
    setChange({ key: setting.key, value });
    const id = ++requestId.current;
    controller.current = new AbortController();
    setPhase("saving");
    setMessage("");
    try {
      const confirmed = await readPreferences(await fetch(apiUrl("email/preferences"), {
        method: "POST", credentials: "include", signal: controller.current.signal,
        headers: { "Content-Type": "application/json", "X-User-Email": normalizedOwnerEmail },
        body: JSON.stringify({ [setting.key]: value }),
      }));
      if (id !== requestId.current) return;
      setPreferences(confirmed);
      setPhase("ready");
      setMessage(`${setting.title} turned ${confirmed[setting.key] ? "on" : "off"}.`);
    } catch {
      if (id !== requestId.current) return;
      setPreferences(null);
      setPhase("error");
      setMessage("We could not confirm the change. Reload the setting before trying again.");
    } finally {
      if (id === requestId.current) pending.current = false;
    }
  }

  const saving = phase === "saving";
  return (
    <>
      <ul className="set-toggles">
        {emailSettings.map((setting) => {
          const { key } = setting;
          const mine = change?.key === key;
          return (
            <li className={`set-toggle${target === key ? " is-target" : ""}`} key={key}>
              <input
                id={`email-${key}`}
                ref={(box) => { boxes.current[key] = box; }}
                type="checkbox"
                checked={(saving && mine ? change.value : preferences?.[key]) === true}
                disabled={!ready}
                aria-describedby={`description-${key}`}
                onChange={(event) => save(setting, event.target.checked)}
              />
              <label htmlFor={`email-${key}`}>{setting.label}</label>
              <span className="set-said" aria-hidden="true">{mine && saving ? "Saving" : mine && ready ? "Saved" : ""}</span>
              <p id={`description-${key}`}>{setting.description}</p>
              {setting.detail && <p>{setting.detail}</p>}
              <Heard text={mine && ready ? message : ""} />
            </li>
          );
        })}
      </ul>
      {phase === "loading" && <p role="status" className="ui-loading">Loading email preference…</p>}
      {phase === "error" && (
        <div role="alert" className="ui-notice bad">
          <span>{message}</span>
          {normalizedOwnerEmail && <button type="button" className="product-button" onClick={load}>Reload email preference</button>}
        </div>
      )}
    </>
  );
}

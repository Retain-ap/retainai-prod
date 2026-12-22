import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../apiBase";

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
    description: "Remind the workspace owner about clients needing attention. This email setting applies across devices.",
    detail: "Reminders arrive during daytime hours, at most once a day. Unchanged follow-ups are reminded at most once a week.",
  },
  {
    key: "birthday_greeting_emails",
    title: "Customer birthday emails",
    label: "Allow birthday emails to customers",
    description: "Allow scheduled greetings and sends from the Birthday playbook for customers who have agreed to email. You can still receive birthday reminders for yourself when this is off.",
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

  async function save(setting, value) {
    if (!normalizedOwnerEmail || pending.current || phase !== "ready") return;
    pending.current = true;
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

  return (
    <>
      {emailSettings.map((setting) => (
        <article className="account-card" key={setting.key}>
          <div className="account-card-copy">
            <h3>{setting.title}</h3>
            <p id={`description-${setting.key}`}>{setting.description}</p>
            {setting.detail && <p>{setting.detail}</p>}
          </div>
          <div className="account-card-actions">
            <label className="email-preference-switch">
              <input type="checkbox" checked={preferences?.[setting.key] === true} disabled={phase !== "ready"}
                aria-describedby={`description-${setting.key}`} onChange={(event) => save(setting, event.target.checked)} />{" "}
              {setting.label}
            </label>
          </div>
        </article>
      ))}
      {phase === "loading" && <p role="status">Loading email preference…</p>}
      {phase === "saving" && <p role="status">Saving email preference…</p>}
      {message && <p role={phase === "error" ? "alert" : "status"}>{message}</p>}
      {phase === "error" && normalizedOwnerEmail && <button type="button" className="account-secondary-btn" onClick={load}>Reload email preference</button>}
    </>
  );
}

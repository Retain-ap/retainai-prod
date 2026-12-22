import { workspaceRequest } from "../workspaceRequest";
import React, { useEffect, useState } from "react";
import { LuCircleCheck } from "react-icons/lu";
import { apiUrl } from "../apiBase";
import { readLocal, writeLocal } from "../browserStorage";

const options = [
  ["calendar", "Connect calendar", "integrations", "Calendar connected"],
  ["whatsapp", "Connect WhatsApp", "integrations", "WhatsApp connected"],
  ["stripe", "Connect Stripe", "integrations", "Stripe connected"],
  ["team", "Invite a teammate", "team", "Teammate invited"],
];

export default function OnboardingGuide({ user, onSettings }) {
  const [ready, setReady] = useState({});
  const key = "retainai:setup-skip:" + user.email + ":";
  const [skipped, setSkipped] = useState(() => options.filter(([id]) => readLocal(key + id) === "1").map(([id]) => id));

  useEffect(() => {
    const controller = new AbortController();
    async function check(path, step, matches) {
      try {
        const response = await workspaceRequest(apiUrl(path), { credentials: "include", signal: controller.signal });
        if (response.ok && matches(response.data) && !controller.signal.aborted) {
          setReady(previous => ({ ...previous, [step]: true }));
        }
      } catch { /* Leave the shortcut available if readiness is unknown. */ }
    }
    check("google/status/" + encodeURIComponent(user.email), "calendar", data => data.connected);
    check("integrations/whatsapp", "whatsapp", data => data.connected);
    check("team/invites", "team", data => data.invites?.length);
    check("team/members", "team", data => data.members?.some(member => member.role !== "owner"));
    return () => controller.abort();
  }, [user.email]);

  const done = { ...ready, stripe: user.stripe_connected === true };
  const shown = options.filter(([id]) => !skipped.includes(id));
  if (!shown.length) return null;
  return (
    <div className="setup-optional">
      <h3>Optional</h3>
      <ul>
        {shown.map(([id, label, tab, finished]) => (
          <li key={id} className={done[id] ? "done" : ""}>
            {done[id] ? (
              <><LuCircleCheck aria-hidden="true" /> <span>{finished}</span></>
            ) : (
              <>
                <button type="button" className="ui-link" onClick={() => onSettings(tab)}>{label}</button>
                <button type="button" className="setup-skip" aria-label={"Skip " + label} onClick={() => {
                  writeLocal(key + id, "1");
                  setSkipped((previous) => [...previous, id]);
                }}>Skip</button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

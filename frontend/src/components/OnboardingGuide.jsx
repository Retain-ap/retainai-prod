import { workspaceRequest } from "../workspaceRequest";
import React, { useEffect, useState } from "react";
import { FaCheckCircle, FaRegCircle } from "react-icons/fa";
import { apiUrl } from "../apiBase";
import { readLocal, writeLocal } from "../browserStorage";

const options = [
  ["calendar", "Connect calendar", "integrations"],
  ["whatsapp", "Connect WhatsApp", "integrations"],
  ["stripe", "Connect Stripe", "integrations"],
  ["team", "Invite a teammate", "team"],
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
    if (user.stripe_connected || user.stripe_account_id) {
      check("stripe/account", "stripe", data => (data.account || data).charges_enabled === true);
    }
    check("team/invites", "team", data => data.invites?.length);
    check("team/members", "team", data => data.members?.some(member => member.role !== "owner"));
    return () => controller.abort();
  }, [user.email, user.stripe_account_id, user.stripe_connected]);

  return options.map(([id, label, tab]) => skipped.includes(id) ? null : (
    <li key={id} className={ready[id] ? "optional done" : "optional"}>
      {ready[id] ? <FaCheckCircle aria-hidden="true" /> : <FaRegCircle aria-hidden="true" />}
      <span>{ready[id] ? label + " · Done" :
        <button className="product-button" onClick={() => onSettings(tab)}>{label}</button>}
        <small>Optional</small>
      </span>
      {!ready[id] && <button className="product-button" aria-label={"Skip " + label} onClick={() => {
        writeLocal(key + id, "1");
        setSkipped(previous => [...previous, id]);
      }}>Skip</button>}
    </li>
  ));
}

import React, { useEffect, useRef, useState } from "react";
import { fetchJson, serverError, teamProblem } from "./settingsRequest";
import { intoView, Said, SettingsDialog, StateButton, useAnswer } from "./SettingsParts";
import { apiUrl } from "../apiBase";
import "./product-system.css";
import "./settings.css";

/** Said when the people or invitations of the workspace have changed. */
export const TEAM_CHANGED = "retainai:team-changed";

const ROLES = [
  ["member", "Member", "Works with clients, messages, the calendar and insights. Can see automations, but not change them."],
  ["manager", "Manager", "Does everything a member does, and can change automations."],
];

export const roleName = (role) => (role === "manager" ? "Manager" : "Member");
/** The last day an invitation's link works: "Dec 23". */
export const lastDay = (invite) => new Date(invite.expires_at * 1000).toLocaleDateString([], { month: "short", day: "numeric" });

/** Invite someone to the workspace. Keep it mounted with `open`, so it can leave the way it came. */
export default function InviteTeamModal({ user, onClose, open = true }) {
  return (
    <SettingsDialog open={open} onClose={onClose} title="Invite a teammate">
      <Invite user={user} onClose={onClose} />
    </SettingsDialog>
  );
}

// Mounted with each opening, so every invitation starts from a blank form.
function Invite({ user, onClose }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [invite, setInvite] = useState(null); // { accept_url, email, role, email_sent, existing }
  const [error, setError] = useState("");
  const [sending, answerSend] = useAnswer();
  const [copied, answerCopy] = useAnswer();
  // The form, and the keyboard's place in it, give way to the link.
  const copyButton = useRef(null);
  useEffect(() => { if (invite) copyButton.current?.focus(); }, [invite]);
  const field = useRef(null);

  const refuse = (text) => {
    setError(text);
    field.current?.focus();
  };

  const send = async (event) => {
    event.preventDefault();
    if (sending === "busy") return;
    setError("");
    if (!email.trim()) {
      refuse("Enter their email address first.");
      return;
    }
    try {
      const data = await answerSend(() => fetchJson(apiUrl("team/invite"), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-User-Email": user?.email || "" },
        body: JSON.stringify({ email: email.trim(), role }),
      }));
      const made = data?.invite || data;
      if (!made?.accept_url) throw new Error("No invitation in the answer");
      setInvite({ email: email.trim(), ...made, existing: Boolean(data?.existing) });
      window.dispatchEvent(new Event(TEAM_CHANGED));
    } catch (failure) {
      refuse(teamProblem(serverError(failure)));
    }
  };

  const copy = () => {
    setError("");
    answerCopy(() => navigator.clipboard.writeText(invite.accept_url))
      .catch(() => setError("The link could not be copied. Select it above and copy it by hand."));
  };

  if (invite) {
    const subject = encodeURIComponent("You're invited to join RetainAI");
    const body = encodeURIComponent(
      `Hey,\n\nYou've been invited to join our RetainAI workspace.\nClick to accept: ${invite.accept_url}\n\nThanks!`
    );
    return (
      <div>
        {invite.existing ? (
          <p id="invite-created" role="status" className="set-ask">
            <strong>{invite.email} already has an invitation.</strong>{" "}
            They would join as a {roleName(invite.role)}, and this link works until {lastDay(invite)}. No new email was sent.{" "}
            {role === invite.role
              ? "To email it, open Team in Settings and press Resend."
              : `To make them a ${roleName(role)}, cancel this invitation under Team in Settings, then invite them again.`}
          </p>
        ) : (
          <p id="invite-created" role="status" className="set-ask">
            <strong>Invitation ready.</strong>{" "}
            {invite.email_sent
              ? `We emailed ${invite.email}. You can share this link with them too.`
              : `Send this link to ${invite.email} yourself.`}{" "}
            It works for 7 days.
          </p>
        )}
        <p className="invite-link">{invite.accept_url}</p>
        {error ? <p role="alert" ref={intoView} className="ui-notice bad set-after">{error}</p> : null}
        <div className="ui-actions">
          <StateButton ref={copyButton} aria-describedby="invite-created" className="primary" state={copied} words={["Copy link", "Copying", "Copied"]} onClick={copy} />
          <a className="product-button" href={`mailto:${encodeURIComponent(invite.email)}?subject=${subject}&body=${body}`}>Email it</a>
          <a className="product-button" href={`https://wa.me/?text=${encodeURIComponent(`Join our RetainAI workspace: ${invite.accept_url}`)}`} target="_blank" rel="noreferrer">
            Send by WhatsApp
          </a>
          <button type="button" className="product-button quiet" onClick={onClose}>Done</button>
        </div>
      </div>
    );
  }

  return (
    <form className="set-dialog" onSubmit={send} noValidate>
      <div className="ui-field">
        <label htmlFor="invite-email">Email address</label>
        <input
          id="invite-email"
          ref={field}
          className="product-input"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "invite-problem" : undefined}
          data-autofocus
        />
      </div>
      <Said id="invite-problem" text={error} error />
      <fieldset className="set-choice">
        <legend>What they can use</legend>
        {ROLES.map(([value, name, line]) => (
          <label key={value}>
            <input type="radio" name="invite-role" value={value} checked={role === value} onChange={() => setRole(value)} />
            <strong>{name}</strong>
            <small>{line}</small>
          </label>
        ))}
      </fieldset>
      <div className="ui-actions">
        <StateButton type="submit" className="primary" state={sending} words={["Send invitation", "Sending"]} />
        <button type="button" className="product-button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

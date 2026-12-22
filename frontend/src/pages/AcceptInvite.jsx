// src/pages/AcceptInvite.jsx
import React, { useEffect, useState } from "react";
import { apiUrl } from "../apiBase";
import AuthPage, { PasswordInput, fieldNote, useKeepPlace } from "../components/AuthPage";
import { LateText } from "../components/WorkspaceFrame";

export const INVITE_PASSWORD_MIN_LENGTH = 12;

export function getInvitePasswordError(password) {
  const value = String(password || "");
  if (value.length < INVITE_PASSWORD_MIN_LENGTH) {
    return `Use at least ${INVITE_PASSWORD_MIN_LENGTH} characters.`;
  }
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value)) {
    return "Include both uppercase and lowercase letters.";
  }
  if (!/\d/.test(value)) {
    return "Include at least one number.";
  }
  if (!/[^A-Za-z0-9]/.test(value)) {
    return "Include at least one symbol.";
  }
  return "";
}

// The server answers with codes. These say what each one means for the reader.
const ASK_AGAIN = "Ask the person who invited you to send a new one.";
const REASONS = {
  not_found: `This invitation doesn't exist or was cancelled. ${ASK_AGAIN}`,
  expired: `This invitation has expired. ${ASK_AGAIN}`,
  already_accepted: "This invitation has already been used. Log in with the password you chose.",
  bad_request: "This invitation link is incomplete. Open the link in your email again, or ask for a new one.",
  email_mismatch: "This invitation was sent to a different email address.",
  email_in_use: "This email already belongs to another RetainAI workspace. Ask to be invited at a different address.",
  org_not_found: "The workspace that invited you no longer exists.",
  storage_not_ready: "We couldn't save your account just now. Please try again.",
};
const UNREACHABLE = "We couldn't reach RetainAI. Check your connection and try again.";
// A code this page doesn't know, or a browser's own wording, is never shown.
const reasonFor = (data, fallback) =>
  data?.message || REASONS[data?.error] || (/\s/.test(data?.error || "") ? data.error : fallback);
const refusal = (data, fallback) => Object.assign(new Error(reasonFor(data, fallback)), { plain: true });
const wordsFor = (error) => (error?.plain ? error.message : UNREACHABLE);

export default function AcceptInvite() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";

  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" }); // `field` is the one an error is about
  const noteFor = (field, helpId) => fieldNote(msg.field === field, "invite-message", helpId);
  useKeepPlace(busy);

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      setMsg({ type: "", text: "" });
      try {
        if (!token) throw refusal({ error: "bad_request" });
        const res = await fetch(apiUrl(`team/invite/${encodeURIComponent(token)}`));
        const data = await res.json();
        if (!res.ok) throw refusal(data, "Something went wrong on our side. Open the link again in a moment.");
        if (mounted) {
          setInvite(data.invite);
          setEmail(data.invite.email || "");
        }
      } catch (e) {
        if (mounted) setMsg({ type: "err", text: wordsFor(e) });
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [token]);

  function fail(field, text) {
    setMsg({ type: "err", text, field });
    document.getElementById(field)?.focus();
  }

  async function accept(event) {
    event?.preventDefault?.();
    if (!name.trim()) return fail("invite-name", "Please enter your name.");
    const passwordError = getInvitePasswordError(password);
    if (passwordError) return fail("invite-password", passwordError);
    if (password !== confirmPassword) return fail("invite-password-confirm", "Passwords do not match.");
    setBusy(true);
    setMsg({ type: "", text: "" });
    try {
      const res = await fetch(apiUrl("team/accept"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name: name.trim(), email, password })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw refusal(data, REASONS.storage_not_ready);
      setJoined(true);
      setMsg({ type: "ok", text: "Invite accepted. Taking you to log in…" });
      setTimeout(() => { window.location.href = "/login"; }, 900);
    } catch (e) {
      setMsg({ type: "err", text: wordsFor(e) });
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <AuthPage><LateText>Opening your invitation…</LateText></AuthPage>;

  if (!invite) {
    return (
      <AuthPage>
        <h1>We can't open this invitation</h1>
        <p role="alert" className="auth-lead">{msg.text}</p>
        <a className="auth-back" href="/login">Go to log in</a>
      </AuthPage>
    );
  }

  const inviter = invite.inviter_name || invite.org_id;
  const role = invite.role || "member";
  return (
    <AuthPage>
      <h1>{invite.business ? `Join ${invite.business}` : "Join your team"}</h1>
      <p className="auth-lead">{inviter} invited you to RetainAI as a {role}.</p>

      <form className="auth-form" onSubmit={accept} noValidate>
        <div className="auth-field">
          <label htmlFor="invite-name">Your name</label>
          <input
            id="invite-name"
            className="product-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="name"
            autoFocus
            {...noteFor("invite-name")}
          />
        </div>

        <div className="auth-field">
          <label htmlFor="invite-email">Email</label>
          <input id="invite-email" className="product-input" value={email} autoComplete="email" aria-describedby="invite-email-help" readOnly />
          <p id="invite-email-help" className="auth-hint">The invitation was sent to this address, so it can't be changed here.</p>
        </div>

        <div className="auth-field">
          <label htmlFor="invite-password">Create a password</label>
          <PasswordInput
            id="invite-password"
            shown={showPassword}
            onToggle={() => setShowPassword((visible) => !visible)}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            {...noteFor("invite-password", "invite-password-help")}
          />
          <p id="invite-password-help" className="auth-hint">
            Use {INVITE_PASSWORD_MIN_LENGTH} or more characters with uppercase and lowercase letters, a number, and a symbol.
          </p>
        </div>

        <div className="auth-field">
          <label htmlFor="invite-password-confirm">Confirm password</label>
          <PasswordInput
            id="invite-password-confirm"
            shown={showPassword}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            autoComplete="new-password"
            {...noteFor("invite-password-confirm")}
          />
        </div>

        {msg.text && (
          <p id="invite-message" className={`auth-message ${msg.type === "err" ? "bad" : "good"}`} role={msg.type === "err" ? "alert" : "status"}>
            {msg.text}
          </p>
        )}

        <button className="product-button primary" type="submit" disabled={busy || joined}>
          {busy ? "Joining…" : joined ? "Joined" : "Accept invite"}
        </button>
      </form>
    </AuthPage>
  );
}

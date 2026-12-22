import React, { useEffect, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { apiUrl } from "../apiBase";
import "./product-system.css";

/** Invite someone to the workspace. Keep it mounted with `open`, so it can leave the way it came. */
export default function InviteTeamModal({ user, onClose, open = true }) {
  return (
    <Dialog open={open} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel">
          <div className="ui-dialog-head">
            <DialogTitle as="h2">Invite a teammate</DialogTitle>
            <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
          </div>
          <Invite user={user} onClose={onClose} />
        </DialogPanel>
      </div>
    </Dialog>
  );
}

// Mounted with each opening, so every invitation starts from a blank form.
function Invite({ user, onClose }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null); // { accept_url, token }
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  // The form, and the keyboard's place in it, give way to the link.
  const copyButton = useRef(null);
  useEffect(() => { if (result) copyButton.current?.focus(); }, [result]);

  async function createInvite(e) {
    e.preventDefault();
    setError("");
    if (!email) {
      setError("Email is required.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(apiUrl("team/invite"), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-User-Email": user?.email || ""
        },
        body: JSON.stringify({ email, role })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to create invite.");
      }
      const invite = data.invite || data;
      setResult({ accept_url: invite.accept_url, token: invite.token });
    } catch (e) {
      setError(e.message || "Failed to create invite.");
    } finally {
      setLoading(false);
    }
  }

  async function copyLink() {
    if (!result?.accept_url) return;
    try {
      await navigator.clipboard.writeText(result.accept_url);
      setCopyStatus("Invite link copied.");
    } catch {
      setCopyStatus("Could not copy automatically. Select the link above.");
    }
  }

  const subject = encodeURIComponent("You're invited to join RetainAI");
  const body = encodeURIComponent(
    `Hey,\n\nYou've been invited to join our RetainAI workspace.\nClick to accept: ${result?.accept_url}\n\nThanks!`
  );

  if (!result) {
    return (
      <form onSubmit={createInvite}>
        <div className="ui-field">
          <label htmlFor="invite-email">Email</label>
          <input
            id="invite-email"
            className="product-input"
            type="email"
            placeholder="teammate@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-autofocus
            required
          />
        </div>
        <div className="ui-field">
          <label htmlFor="invite-role">Role</label>
          <select id="invite-role" className="product-input" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="member">Member</option>
            <option value="manager">Manager</option>
          </select>
        </div>
        {error && <div role="alert" className="ui-notice bad">{error}</div>}
        <div className="ui-actions">
          <button type="submit" className="product-button primary" disabled={loading}>
            {loading ? "Creating…" : "Create invite"}
          </button>
          <button type="button" className="product-button" onClick={onClose}>Cancel</button>
        </div>
      </form>
    );
  }

  return (
    <div>
      <p id="invite-created">Invite created. Share this link with your teammate:</p>
      <p className="invite-link">{result.accept_url}</p>
      <div className="ui-actions">
        <button ref={copyButton} type="button" className="product-button primary" aria-describedby="invite-created" onClick={copyLink}>Copy link</button>
        <a className="product-button" href={`mailto:?subject=${subject}&body=${body}`}>Send by email</a>
        <a
          className="product-button"
          href={`https://wa.me/?text=${encodeURIComponent(`Join our RetainAI workspace: ${result.accept_url}`)}`}
          target="_blank" rel="noreferrer"
        >
          Send by WhatsApp
        </a>
        <button type="button" className="product-button quiet" onClick={onClose}>Done</button>
      </div>
      <p role="status" className="ui-hint">{copyStatus}</p>
    </div>
  );
}

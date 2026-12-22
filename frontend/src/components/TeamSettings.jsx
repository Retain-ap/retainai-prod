import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiUrl } from "../apiBase";
import FlipScope from "./FlipScope";
import { fold } from "./clientText";
import InviteTeamModal, { lastDay, roleName, TEAM_CHANGED } from "./InviteTeamModal";
import { useNotify } from "./Notices";
import { ConfirmDialog, Heard, SectionHead, StateButton, useAnswer } from "./SettingsParts";
import { fetchJson, serverError, teamProblem } from "./settingsRequest";
import { plural } from "../visitState";

// A list this short is quicker to read than to search.
const SEARCH_FROM = 9;

const nameOf = (member) => member.name || member.email;

// One role change per person at a time, also after leaving this tab and coming
// back: two at once can reach the server in either order.
const savingRoles = new Set();

function lastActive(value) {
  const date = new Date(value || NaN);
  if (Number.isNaN(date.getTime())) return "Has not signed in yet";
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return `Last active today at ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  }
  return `Last active ${date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
  })}`;
}

/** Who can open the workspace, and who has been asked to join it. */
export default function TeamSettings({ user }) {
  const userEmail = user.email;
  const ownerEmail = user.orgOwnerEmail || user.email;
  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [search, setSearch] = useState("");
  const [phase, setPhase] = useState("loading"); // loading | ready | failed
  const [error, setError] = useState("");
  const [serverCanManage, setServerCanManage] = useState(Boolean(user.canInviteTeam));
  const [inviting, setInviting] = useState(false);
  const [ask, setAsk] = useState(null);
  const notify = useNotify();
  const canManage = Boolean(serverCanManage || user.canInviteTeam || user.role === "owner");

  const teamRequest = useCallback(
    (path, body) => fetchJson(apiUrl(path), {
      headers: { "X-User-Email": userEmail || "", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    }),
    [userEmail]
  );

  /** The same request, with what went wrong already in words. */
  const teamAction = useCallback(async (path, body) => {
    try {
      return await teamRequest(path, body);
    } catch (failure) {
      throw new Error(teamProblem(serverError(failure)));
    }
  }, [teamRequest]);

  // What is on screen stays there while the list is read again. Only the newest
  // answer counts, and a role still being saved stays as it was chosen here.
  const newestRead = useRef(0);
  const listed = useRef(false);
  const loadTeam = useCallback(async (event) => {
    if (!userEmail) return;
    const turn = ++newestRead.current;
    try {
      const memberData = await teamAction("team/members");
      const allowed = Boolean(memberData?.can_manage);
      const inviteData = allowed ? await teamAction("team/invites") : null;
      if (turn !== newestRead.current) return;
      const rows = Array.isArray(memberData?.members) ? memberData.members : [];
      setMembers((current) => rows.map((row) => {
        const chosen = savingRoles.has(row.email) && current.find((item) => item.email === row.email);
        return chosen ? { ...row, role: chosen.role } : row;
      }));
      setInvites(Array.isArray(inviteData?.invites) ? inviteData.invites : []);
      setServerCanManage(allowed);
      setError("");
      listed.current = true;
      setPhase("ready");
    } catch (failure) {
      if (turn !== newestRead.current) return;
      if (listed.current && event?.detail?.quiet) return;
      setError(failure.message);
      setPhase((current) => (current === "loading" ? "failed" : current));
    }
  }, [teamAction, userEmail]);

  // Read again after a change here: a list asked for before it would undo it on screen.
  const readAgain = () => loadTeam({ detail: { quiet: true } });

  useEffect(() => {
    loadTeam();
    // Someone may have accepted while this tab was in the background.
    const back = () => { if (document.visibilityState === "visible") loadTeam(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener(TEAM_CHANGED, loadTeam);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener(TEAM_CHANGED, loadTeam);
    };
  }, [loadTeam]);

  const shown = useMemo(() => {
    const words = fold(search.trim());
    if (!words) return members;
    return members.filter((member) => [member.name, member.email, member.role, member.status]
      .some((value) => fold(value).includes(words)));
  }, [members, search]);

  const [heldRoles, setHeldRoles] = useState([]);
  const setRole = async (member, role) => {
    if (savingRoles.has(member.email)) throw new Error(`The role for ${nameOf(member)} is still being saved. Try again in a moment.`);
    const swap = (next) => setMembers((current) => current.map((item) => (item.email === member.email ? { ...item, ...next } : item)));
    savingRoles.add(member.email);
    setHeldRoles((held) => [...held, member.email]);
    swap({ role });
    try {
      const data = await teamAction("team/role", { email: member.email, role });
      if (data?.member) swap(data.member);
    } catch (failure) {
      swap({ role: member.role });
      throw failure;
    } finally {
      savingRoles.delete(member.email);
      setHeldRoles((held) => held.filter((email) => email !== member.email));
      // The list may have been opened again since, and a lost answer may still have been saved.
      // Quiet, because how the change went is already said.
      window.dispatchEvent(new CustomEvent(TEAM_CHANGED, { detail: { quiet: true } }));
    }
  };

  const changeRole = async (member, role) => {
    try {
      await setRole(member, role);
      notify(`${nameOf(member)} is now a ${role}.`, { undo: () => setRole({ ...member, role }, member.role) });
    } catch (failure) {
      notify(failure.message, { tone: "bad" });
    }
  };

  const askRemove = (member) => setAsk({
    title: `Remove ${nameOf(member)}?`,
    text: "They lose access to this workspace right away. Clients, messages and bookings stay. To bring them back, invite them again.",
    act: "Remove", acting: "Removing",
    run: async () => {
      await teamAction("team/remove", { email: member.email });
      setMembers((current) => current.filter((item) => item.email !== member.email));
      readAgain();
      notify(`${nameOf(member)} was removed from the workspace.`);
    },
  });

  const askCancel = (invite) => setAsk({
    title: "Cancel this invitation?",
    text: `The link sent to ${invite.email} stops working.`,
    act: "Cancel invitation", acting: "Cancelling", keep: "Keep it",
    run: async () => {
      await teamAction("team/invite/cancel", { token: invite.token });
      setInvites((current) => current.filter((item) => item.token !== invite.token));
      readAgain();
      notify(`The invitation for ${invite.email} was cancelled.`);
    },
  });

  // The old link stops working, so the new one takes its place right away.
  const resend = async (invite) => {
    const { invite: renewed } = await teamAction("team/invite/resend", { token: invite.token });
    setInvites((current) => current.map((item) => (item.token === invite.token ? renewed : item)));
    readAgain();
    return renewed.email_sent;
  };

  return (
    <>
      <SectionHead
        title="Team"
        action={canManage ? <button type="button" className="product-button primary" onClick={() => setInviting(true)}>Invite member</button> : null}
      >
        The people who can open this workspace.
      </SectionHead>

      {error ? (
        <div role="alert" className="ui-notice bad">
          <span>{error}</span>
          <button type="button" className="product-button" onClick={loadTeam}>Try again</button>
        </div>
      ) : null}
      {phase === "loading" ? <p role="status" className="ui-loading">Loading your team…</p> : null}

      {phase === "ready" ? (
        <>
          {members.length >= SEARCH_FROM ? (
            <div className="ui-field set-search">
              <label htmlFor="team-search">Find someone</label>
              <input id="team-search" type="search" className="product-input" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
          ) : null}
          <FlipScope dep={shown.map((member) => member.email).join()}>
            <ul className="set-people" aria-label="Team members">
              {shown.map((member) => {
                const isOwner = member.role === "owner" || member.email === ownerEmail;
                const isYou = member.email === userEmail;
                // An owner's status is the plan's ("trial"), which Billing shows.
                const status = isOwner ? "active" : String(member.status || "active").toLowerCase();
                const seen = status !== "active" ? `Status: ${status}` : isYou && !member.last_login ? "" : lastActive(member.last_login);
                return (
                  <li key={member.email} data-flip={member.email}>
                    <div>
                      <strong>{nameOf(member)}{isYou ? " (you)" : ""}</strong>
                      {member.name ? <small>{member.email}</small> : null}
                      {seen ? <small>{seen}</small> : null}
                    </div>
                    {isOwner ? <span className="set-only">Owner</span>
                      : !canManage ? <span className="set-only">{roleName(member.role)}</span>
                      : (
                        <>
                          <select className="product-input" aria-label={`Role for ${nameOf(member)}`} value={member.role || "member"} aria-disabled={heldRoles.includes(member.email) || undefined} onChange={(event) => changeRole(member, event.target.value)}>
                            <option value="manager">Manager</option>
                            <option value="member">Member</option>
                          </select>
                          <button type="button" className="product-button quiet set-red" onClick={() => askRemove(member)}>Remove <span className="ui-sr">{nameOf(member)}</span></button>
                        </>
                      )}
                  </li>
                );
              })}
            </ul>
          </FlipScope>
          {shown.length === 0 ? <p className="set-note">Nobody on the team matches that search.</p> : null}
          <Heard text={!search.trim() ? "" : shown.length ? `${plural(shown.length, "team member")} found.` : "Nobody on the team matches."} />
          {canManage && members.length === 1 && invites.length === 0 ? (
            <p className="set-note">It's only you so far. Invite someone and they get their own sign-in, with the access you choose.</p>
          ) : null}
          {canManage && members.length > 1 ? (
            <p className="set-note">Members use clients, messages, the calendar, insights and notifications. Managers can also change automations. Only you see invoices and payments.</p>
          ) : null}

          {canManage && invites.length > 0 ? (
            <section className="set-group">
              <h2>Pending invitations</h2>
              <ul className="set-people">
                {invites.map((invite) => <InviteRow key={invite.email} invite={invite} onResend={resend} onCancel={askCancel} />)}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      <InviteTeamModal open={inviting} user={user} onClose={() => setInviting(false)} />
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

function InviteRow({ invite, onResend, onCancel }) {
  const [copied, answerCopy] = useAnswer();
  const [sent, answerSend] = useAnswer();
  const [showLink, setShowLink] = useState("");
  const notify = useNotify();

  const copy = () => answerCopy(() => navigator.clipboard.writeText(invite.accept_url))
    .catch(() => setShowLink("Select this link and copy it by hand:"));

  const resend = async () => {
    setShowLink("");
    try {
      const emailed = await answerSend(() => onResend(invite));
      if (emailed) notify(`Invitation sent again to ${invite.email}. Any link they had before has stopped working.`);
      else setShowLink("No email was sent, and the link they had before has stopped working. Send them this new one yourself:");
    } catch (failure) {
      notify(failure.message, { tone: "bad" });
    }
  };

  return (
    <li>
      <div>
        <strong>{invite.email}</strong>
        <small>{roleName(invite.role)}, link works until {lastDay(invite)}</small>
      </div>
      <div className="set-actions">
        <StateButton className="quiet" state={copied} words={["Copy link", "Copying", "Copied"]} about={`for ${invite.email}`} onClick={copy} />
        <StateButton className="quiet" state={sent} words={["Resend", "Sending", "Done"]} about={`to ${invite.email}`} onClick={resend} />
        <button type="button" className="product-button quiet set-red" onClick={() => onCancel(invite)}>Cancel <span className="ui-sr">the invitation for {invite.email}</span></button>
      </div>
      {showLink ? <p role="status" className="invite-link">{showLink} {invite.accept_url}</p> : null}
    </li>
  );
}

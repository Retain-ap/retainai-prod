import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LuCheck, LuCopy, LuSearch } from "react-icons/lu";
import { apiUrl } from "../apiBase";
import { daysFromToday, plural, visitState, visitWords } from "../visitState";
import sendAiEmail, { isUnsettled, sameAddress } from "./aiEmail";
import { dayKeyNow, formatDateKey, getBrowserTimeZone } from "./appointmentDateTime";
import { fold } from "./clientText";
import { clientVisits } from "./clientVisits";
import { contactUpdates } from "./contactUpdates";
import FeedNotice, { unavailable } from "./FeedNotice";
import { followUpContext } from "./followUpContext";
import { useNotify } from "./Notices";
import plainFailure from "./plainFailure";
import VisitLine from "./VisitLine";
import { BUSINESS_SETTINGS_PATH, HELD_DRAFT_MAX_CHARS, consumeHeldDraft, heldDraftPart, heldDraftScope, heldDraftsUnder, holdDraft, isBusinessProfileRequired } from "../businessProfile";
import "./product-system.css";
import "./AiPrompts.css";

const PLAYBOOKS = [
  { key: "followup", label: "Follow-up", description: "Carries on the conversation and makes the next step easy." },
  { key: "reengage", label: "Reconnect", description: "A gentle hello to someone who has gone quiet." },
  { key: "birthday", label: "Birthday", description: "A birthday greeting, with nothing to sell." },
  { key: "apology", label: "Apology", description: "Answers a concern you have written down, and offers a next step." },
  { key: "upsell", label: "Recommendation", description: "Suggests something only when what you know about them supports it." },
];

// send-ai-message accepts up to 5000 characters; the box and held draft match it.
const DRAFT_MAX_CHARS = HELD_DRAFT_MAX_CHARS;
const TONES = ["Warm", "Professional", "Friendly", "Concise"];
const LENGTHS = ["Short", "Standard", "Detailed"];
const CLIENTS_SHOWN = 40;
const NO_VISITS = [];
// The kinds of message that are about coming back. The others say nothing about visits.
const ABOUT_VISITS = ["followup", "reengage"];
const visitFacts = (visit) => (visit ? followUpContext(visit).slice(0, 800) : "");
// Someone who is due or already booked starts with those dates, ready to edit.
const startFrom = (visit, kind) => (ABOUT_VISITS.includes(kind) && ["late", "soon", "booked"].includes(visitState(visit)) ? visitFacts(visit) : "");
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";
const SUBJECTS = {
  followup: (name) => firstName(name) ? `Checking in, ${firstName(name)}` : "Checking in",
  reengage: () => "A quick check-in",
  birthday: (name) => firstName(name) ? `Happy birthday, ${firstName(name)}!` : "Happy birthday!",
  apology: () => "Following up on your experience",
  upsell: () => "An option you may find helpful",
};

// Unsent words are kept for each client on their own, one letter each.
const keepWords = (scope, words) => holdDraft(heldDraftPart(scope, words.leadId), words);
const keptWords = (scope, leadId) => heldDraftsUnder(scope).find((held) => String(held.leadId) === String(leadId));

/** One client's line, as wide as the page. */
function ClientLine({ item, today }) {
  const days = item.visitDates.map((day) => -daysFromToday(day, today));
  const last = days[days.length - 1] || 0;
  const recent = days[Math.max(0, days.length - 4)] || 0;
  const span = Math.max(last + 12, Math.min(200, Math.max(60, recent + 8)));
  return (
    <div className="letter-line va-scale">
      <div className={`va${span > 200 ? " is-long" : ""}${visitState(item) === "late" ? " is-lead" : ""}`} style={{ "--span": span }}>
        <span className="letter-today" aria-hidden="true">Today</span>
        <VisitLine item={item} today={today} dates="always" />
      </div>
    </div>
  );
}

/** What the draft is written from, besides the extra context below it. */
function RecordFacts({ lead, playbook }) {
  const notes = contactUpdates(lead).filter((note) => String(note.text || "").trim())
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  const tags = (Array.isArray(lead.tags) ? lead.tags : []).map(String).filter((tag) => tag.trim());
  const contacted = /^\d{4}-\d{2}-\d{2}/.exec(String(lead.last_contacted || lead.lastContacted || ""))?.[0];
  const birthday = playbook === "birthday" ? String(lead.birthday || "").slice(0, 10) : "";
  const facts = [
    notes.length && ["Notes", notes.slice(0, 3).map((note) => <span key={`${note.date}${note.text}`} className="letter-fact">{note.text}</span>)],
    tags.length && ["Tags", tags.join(", ")],
    contacted && ["Last contacted", formatDateKey(contacted, { month: "short", day: "numeric", year: "numeric" })],
    birthday && ["Birthday", formatDateKey(birthday, { month: "long", day: "numeric" }) || birthday],
  ].filter(Boolean);
  return (
    <>
      {facts.length ? (
        <dl className="letter-facts">
          {facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
        </dl>
      ) : <p className="letter-none">No notes or tags saved for this client yet.</p>}
      <p className="ui-hint">Your recent messages with them are used too.</p>
    </>
  );
}

/**
 * A letter to one client. appointments, timeZone and appointmentFeed are
 * optional: with them the screen also shows the client's line of visits.
 */
export default function AiPromptsDashboard({ appointments = null, appointmentFeed, timeZone, onOpenClient, clientFeed, onClients, onAddClient, leads = [], user = {}, onSendAIPromptEmail, onOpenBusinessSettings, initialFocus = null, onFocusApplied }) {
  const [search, setSearch] = useState("");
  const [focusedLead, setFocusedLead] = useState(null);
  const [activePlaybook, setActivePlaybook] = useState(PLAYBOOKS[0].key);
  const [tone, setTone] = useState("Warm");
  const [length, setLength] = useState("Standard");
  const [context, setContext] = useState("");
  const [draft, setDraft] = useState("");
  const [pendingAction, setPendingAction] = useState("");
  const loading = Boolean(pendingAction);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(""); // what was pressed: "generate", "copy" or "send"
  const [needsBusinessName, setNeedsBusinessName] = useState(false);
  const [missingFocus, setMissingFocus] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [clientsShown, setClientsShown] = useState(CLIENTS_SHOWN);
  const [sentDraft, setSentDraft] = useState("");
  const notify = useNotify();
  const titleRef = useRef(null);
  const searchRef = useRef(null);
  const clientList = useRef(null);
  const letterRef = useRef(null);
  const errorRef = useRef(null);
  const letterNow = useRef(0); // changes when another letter takes this one's place
  const leaving = useRef(null); // what to keep if the owner leaves now
  const here = useRef(true); // false once this screen has closed
  const copied = status === "Copied to clipboard.";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setStatus(""), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  // Held drafts belong to one workspace and signed-in person; "" (nothing held) when unknown.
  const heldScope = heldDraftScope("ai-studio", user);

  const zone = timeZone || user?.timezone || getBrowserTimeZone();
  const today = dayKeyNow(zone);
  const visitsKnown = Array.isArray(appointments) && !unavailable(appointmentFeed);
  // The order of the list depends on the bookings, so it waits for them once.
  const [bookingsFailed, setBookingsFailed] = useState(false);
  if (appointmentFeed?.error && !bookingsFailed) setBookingsFailed(true);
  const waiting = Array.isArray(appointments) && !visitsKnown && !bookingsFailed;
  const visits = useMemo(() => {
    const known = visitsKnown ? appointments : NO_VISITS;
    return clientVisits({ leads, appointments: known, user, today, timeZone: zone });
  }, [appointments, leads, today, user, visitsKnown, zone]);

  // The people longest past their usual visit come first; the rest keep their order.
  const orderedLeads = useMemo(() => {
    const late = (lead) => {
      const item = visits.get(lead);
      return visitState(item) === "late" ? -item.daysUntilDue : 0;
    };
    return visits.size ? [...leads].sort((a, b) => late(b) - late(a)) : leads;
  }, [leads, visits]);

  const filteredLeads = useMemo(() => {
    const query = fold(search.trim());
    if (!query) return orderedLeads;
    return orderedLeads.filter((lead) =>
      [lead.name, lead.email, lead.status, ...(lead.tags || [])]
        .filter(Boolean)
        .some((value) => fold(value).includes(query))
    );
  }, [orderedLeads, search]);

  // Put back what the owner had written before leaving this screen. It is
  // removed only once it is back on screen for this account's same client;
  // while clients are still loading it stays where it is.
  // Set once a client has been chosen in this visit (here, from the rebooking
  // list or by a held draft), so a draft held later, or a newer client list,
  // cannot replace the client and words on screen.
  const chosenRef = useRef(false);

  const putBack = useCallback((held, lead) => {
    // With the address it was written for: a change since then has to be said.
    setFocusedLead(held.email ? { ...lead, email: held.email } : lead);
    if (PLAYBOOKS.some((playbook) => playbook.key === held.playbook)) setActivePlaybook(held.playbook);
    if (TONES.includes(held.tone)) setTone(held.tone);
    if (LENGTHS.includes(held.length)) setLength(held.length);
    setContext(String(held.context || ""));
    setDraft(String(held.draft || ""));
    consumeHeldDraft(held.scope, held);
  }, []);

  useEffect(() => {
    // A client the owner chose wins; a held draft stays stored until they choose its client.
    if (initialFocus || chosenRef.current) return;
    const clientOf = (held) => leads.find((item) => String(item.id) === String(held.leadId));
    const held = heldDraftsUnder(heldScope).find(clientOf);
    if (!held) return;
    const lead = clientOf(held);
    chosenRef.current = true;
    putBack(held, lead);
    notify(`What you wrote for ${lead.name || "this client"} is still here.`);
  }, [heldScope, initialFocus, leads, notify, putBack]);

  // Open on a client chosen from the rebooking list, with factual context the
  // owner can edit. This only prepares the screen: nothing is generated or sent.
  useEffect(() => {
    if (!initialFocus?.leadId || !leads.length) return;
    // Any explicit request, even for a client who no longer exists, keeps an
    // unrelated held draft from appearing in its place.
    chosenRef.current = true;
    if (leaving.current) keepWords(heldScope, leaving.current);
    letterNow.current += 1;
    setPendingAction("");
    const lead = leads.find((item) => String(item.id) === String(initialFocus.leadId));
    setMissingFocus(!lead);
    setChoosing(false);
    setSentDraft("");
    if (!lead) {
      setFocusedLead(null);
      setDraft("");
      setContext("");
    } else {
      setFocusedLead(lead);
      if (PLAYBOOKS.some((playbook) => playbook.key === initialFocus.playbook)) setActivePlaybook(initialFocus.playbook);
      setContext(String(initialFocus.context || "").slice(0, 800));
      setDraft("");
      setError("");
      setNeedsBusinessName(false);
      setStatus("");
    }
    if (typeof onFocusApplied === "function") onFocusApplied();
  }, [heldScope, initialFocus, leads, onFocusApplied]);

  const showError = (err, fallback, pressed = "send") => {
    setStatus("");
    setFailed(pressed);
    setNeedsBusinessName(isBusinessProfileRequired(err));
    setError(plainFailure(err, fallback));
  };

  const currentRecipient = focusedLead && leads.find((item) => (focusedLead.id == null
    ? item === focusedLead || (item.id == null && Boolean(item.email) && item.email === focusedLead.email)
    : item.id != null && String(item.id) === String(focusedLead.id)));
  const record = currentRecipient || focusedLead;
  const visit = record ? visits.get(record) : null;

  // What the owner wrote and has not sent stays in this tab, through another
  // screen, Settings or a reload.
  const written = { leadId: String(focusedLead?.id ?? ""), email: String(focusedLead?.email || ""), playbook: activePlaybook, tone, length, context, draft };
  const unsent = written.leadId && pendingAction !== "send" && (
    (draft.trim() && draft !== sentDraft) || (!draft.trim() && context.trim() && context !== visitFacts(visit))
  );
  useEffect(() => { leaving.current = unsent ? written : null; });
  useEffect(() => {
    const hold = () => { if (leaving.current) keepWords(heldScope, leaving.current); };
    // A page the browser kept whole still has the letter on it.
    const back = (event) => {
      const held = event.persisted && leaving.current && keptWords(heldScope, leaving.current.leadId);
      if (held) consumeHeldDraft(held.scope, held);
    };
    window.addEventListener("pagehide", hold);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("pagehide", hold);
      window.removeEventListener("pageshow", back);
      hold();
    };
  }, [heldScope]);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      letterNow.current += 1;
    };
  }, []);

  // The same words go out once; editing them makes it a new message.
  const alreadySent = Boolean(sentDraft) && draft === sentDraft && pendingAction !== "send";
  // A letter goes to the address on screen, so an address changed elsewhere is
  // shown and said before it is used. A send that may have reached the old one
  // is settled there first.
  if (currentRecipient && !sameAddress(currentRecipient.email, focusedLead.email) && !alreadySent && pendingAction !== "send"
    && !isUnsettled(user, { leadId: focusedLead.id, leadEmail: focusedLead.email, message: draft.trim() })) {
    const name = currentRecipient.name || "This client";
    setFocusedLead(currentRecipient);
    setFailed("send");
    setNeedsBusinessName(false);
    setError(currentRecipient.email
      ? `${name}’s email address is now ${currentRecipient.email}. Check it, then send.`
      : `${name} no longer has an email address. Add one, then send.`);
  }

  const openBusinessSettings = (event) => {
    if (written.leadId) keepWords(heldScope, written);
    if (typeof onOpenBusinessSettings === "function") {
      event.preventDefault();
      onOpenBusinessSettings();
    }
  };

  // Words that were on screen can be brought back.
  const offerUndo = (text) => {
    if (!draft.trim() || draft === sentDraft) return;
    const name = focusedLead?.name || "this client";
    notify(text, {
      undo: () => {
        if (!here.current) {
          if (!keepWords(heldScope, written)) throw new Error("That can no longer be undone.");
          return `What you wrote for ${name} is kept in AI Studio.`;
        }
        // Words for the client on screen now wait until that client is chosen again.
        if (leaving.current && leaving.current.leadId !== written.leadId) keepWords(heldScope, leaving.current);
        letterNow.current += 1;
        setPendingAction("");
        clearMessages();
        setSentDraft("");
        putBack(written, focusedLead);
        setChoosing(false);
        // The Undo button leaves with its notice.
        requestAnimationFrame(() => titleRef.current?.focus({ preventScroll: true }));
      },
    });
  };

  const clearMessages = () => {
    setError("");
    setNeedsBusinessName(false);
    setStatus("");
  };

  const showLetter = () => {
    setChoosing(false);
    // The pressed row is gone from the page: carry on from the letter's title.
    requestAnimationFrame(() => {
      titleRef.current?.focus({ preventScroll: true });
      titleRef.current?.scrollIntoView?.({ block: "nearest" });
    });
  };

  const selectLead = (lead) => {
    chosenRef.current = true;
    setMissingFocus(false);
    if (focusedLead && currentRecipient === lead) {
      showLetter();
      return;
    }
    offerUndo(`Draft for ${focusedLead?.name || "the last client"} cleared.`);
    setFocusedLead(lead);
    setDraft("");
    setSentDraft("");
    setContext(startFrom(visits.get(lead), activePlaybook));
    const held = keptWords(heldScope, lead.id);
    if (held) putBack(held, lead);
    clearMessages();
    showLetter();
  };

  const chooseAnother = () => {
    setSearch("");
    setChoosing(true);
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  // The last press takes the button away: the keyboard goes on to the first client it showed.
  const showMore = () => {
    flushSync(() => setClientsShown(clientsShown + CLIENTS_SHOWN));
    clientList.current?.children[clientsShown]?.querySelector("button").focus();
  };

  const selectPlaybook = (playbookKey) => {
    if (playbookKey === activePlaybook) return;
    offerUndo("Draft cleared for the new kind of message.");
    setActivePlaybook(playbookKey);
    if (!ABOUT_VISITS.includes(playbookKey) && context === visitFacts(visit)) setContext("");
    else if (!ABOUT_VISITS.includes(activePlaybook) && !context.trim()) setContext(startFrom(visit, playbookKey));
    setDraft("");
    setSentDraft("");
    clearMessages();
  };

  const generateDraft = async () => {
    if (!focusedLead || loading) return;
    const asked = letterNow.current;
    setPendingAction("generate");
    setError("");
    setNeedsBusinessName(false);
    setStatus("");
    try {
      const response = await fetch(apiUrl("generate_prompt"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadId: focusedLead.id,
          promptType: activePlaybook,
          tone,
          length,
          additionalContext: context,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (asked !== letterNow.current) return;
      if (isBusinessProfileRequired(data)) return showError(data, "RetainAI could not create a draft.", "generate");
      if (!response.ok || !data.prompt) throw new Error(data.error || "RetainAI could not create a draft.");
      offerUndo("New version written over the last one.");
      setDraft(String(data.prompt).replace(/^(subject:.*)$/gim, "").trim());
      setSentDraft("");
      setStatus("Draft ready. Review it before sending.");
      requestAnimationFrame(() => letterRef.current?.scrollIntoView?.({ block: "nearest" }));
    } catch (err) {
      if (asked === letterNow.current) showError(err, "RetainAI could not create a draft.", "generate");
    } finally {
      if (asked === letterNow.current) setPendingAction("");
    }
  };

  const copyDraft = async () => {
    if (!draft.trim() || loading) return;
    setPendingAction("copy");
    setStatus("");
    setError("");
    setNeedsBusinessName(false);
    try {
      await navigator.clipboard.writeText(draft);
      setStatus("Copied to clipboard.");
    } catch {
      showError({ message: "Couldn’t copy. Select the message and copy it manually." }, "", "copy");
    } finally {
      setPendingAction("");
    }
  };

  const permissionMessage = currentRecipient?.email_opt_out
    ? "This address is unsubscribed from marketing emails."
    : currentRecipient?.email_consent_status !== "confirmed"
      ? "Record marketing email permission in the client's contact details before sending."
      : "";

  const sendDraft = async () => {
    if (loading || alreadySent) return;
    if (permissionMessage) return showError({ message: permissionMessage });
    if (!focusedLead?.email) return showError({ message: "This client needs an email address before you can send." });
    if (!draft.trim()) return showError({ message: "Create or write a message before sending." });
    if (draft.trim().length > DRAFT_MAX_CHARS) return showError({ message: `Shorten the message to ${DRAFT_MAX_CHARS} characters or fewer before sending.` });
    const asked = letterNow.current;
    const to = focusedLead.name || focusedLead.email;
    setPendingAction("send");
    setError("");
    setNeedsBusinessName(false);
    setStatus("Sending…");
    try {
      const subject = (SUBJECTS[activePlaybook] || SUBJECTS.followup)(focusedLead.name);
      if (typeof onSendAIPromptEmail === "function") {
        const sent = await onSendAIPromptEmail(
          focusedLead,
          draft.trim(),
          subject,
          activePlaybook
        );
        if (sent !== true) throw new Error("Message could not be sent.");
      } else {
        await sendAiEmail(user, { leadId: focusedLead.id, leadEmail: focusedLead.email, message: draft.trim(), subject, promptType: activePlaybook });
      }
      if (asked !== letterNow.current) {
        notify(`Message sent to ${to}.`);
        return;
      }
      setSentDraft(draft);
      setStatus("Message sent successfully.");
    } catch (err) {
      if (asked === letterNow.current) showError(err, "Message could not be sent.");
      else {
        const kept = keepWords(heldScope, written);
        const outcome = err?.unconfirmed
          ? `We could not confirm that the message to ${to} was sent. Check Notifications before you send it again.`
          : `The message to ${to} was not sent.`;
        notify(`${outcome}${kept ? " It is kept in AI Studio." : ""}`, { tone: "bad" });
      }
    } finally {
      if (asked === letterNow.current) setPendingAction("");
    }
  };

  if (unavailable(clientFeed)) return <FeedNotice clientFeed={clientFeed} />;
  if (!leads.length) {
    return (
      <div className="studio-empty">
        <h2>No clients yet</h2>
        <p>Add a client to draft a personal message for them.</p>
        <button type="button" className="product-button primary" onClick={onAddClient || onClients}>{onAddClient ? "Add your first client" : "Open clients"}</button>
      </div>
    );
  }

  const letter = Boolean(focusedLead);
  const playbook = PLAYBOOKS.find((item) => item.key === activePlaybook) || PLAYBOOKS[0];
  const canSend = Boolean(draft.trim()) && !permissionMessage && !alreadySent;
  const problem = error ? (
    <p className="letter-error" role="alert" ref={errorRef}>
      {error}{needsBusinessName ? <> <a className="ui-link" href={BUSINESS_SETTINGS_PATH} onClick={openBusinessSettings}>{/mailing address/i.test(error) ? "Add mailing address in Settings" : "Add business name in Settings"}</a></> : null}
    </p>
  ) : null;

  return (
    <div className="studio">
      <section className={`studio-choose${letter && !choosing ? " is-away" : ""}`} aria-labelledby="studio-choose-title">
        <h2 id="studio-choose-title">{missingFocus ? "That client is no longer in your client list" : "Who is it for?"}</h2>
        {missingFocus ? <p role="status">They may have been removed or merged. Choose a client from the list to start a draft.</p> : null}
        <div className="studio-find">
          <label className="studio-search">
            <LuSearch aria-hidden="true" />
            <input ref={searchRef} className="product-input" value={search} onChange={(event) => { setSearch(event.target.value); setClientsShown(CLIENTS_SHOWN); }} placeholder="Name, email or tag" aria-label="Search clients" autoComplete="off" />
          </label>
          {letter ? <button type="button" className="product-button" onClick={showLetter}>Back to the draft</button> : null}
        </div>
        {Array.isArray(appointments) ? <FeedNotice appointmentFeed={appointmentFeed} /> : null}
        {waiting ? null : filteredLeads.length ? (
          <ul className="studio-clients" ref={clientList}>
            {filteredLeads.slice(0, clientsShown).map((lead) => {
              const item = visits.get(lead);
              const chosen = Boolean(currentRecipient) && currentRecipient === lead;
              return (
                <li key={lead.id || lead.email}>
                  <button type="button" className={chosen ? "active" : undefined} disabled={loading} aria-pressed={chosen} onClick={() => selectLead(lead)}>
                    <strong>{lead.name || "Unnamed client"}</strong>
                    <span>{lead.email || "No email address"}</span>
                    {item ? <em data-state={visitState(item)}>{visitWords(item, today)}</em> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="studio-none">
            <p>No matching clients.</p>
            <button type="button" className="product-button" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>Clear search</button>
          </div>
        )}
        <p className="ui-sr" role="status">
          {waiting || !search.trim() ? "" : filteredLeads.length ? `${plural(filteredLeads.length, "client")} found.` : "No matching clients."}
        </p>
        {!waiting && filteredLeads.length > clientsShown ? (
          <button type="button" className="product-button studio-more" onClick={showMore}>Show more</button>
        ) : null}
      </section>

      {letter ? (
        <section className={`letter${choosing ? " is-away" : ""}`} aria-labelledby="letter-title">
          <div className="letter-head">
            <h2 id="letter-title" ref={titleRef} tabIndex={-1}><span>Writing for</span> {focusedLead.name || "Unnamed client"}</h2>
            <button type="button" className="product-button quiet" disabled={loading} onClick={chooseAnother}>Choose another client</button>
          </div>
          {visit ? <ClientLine item={visit} today={today} /> : visitsKnown ? <p className="letter-none">No completed visits recorded.</p> : null}

          <div className="letter-body">
            <div className="letter-from">
              <h3>What the draft uses</h3>
              <RecordFacts lead={record} playbook={activePlaybook} />
              <div className="ui-field">
                <label htmlFor="letter-context">Extra context</label>
                <textarea id="letter-context" className="product-input" rows={3} value={context} onChange={(event) => setContext(event.target.value)} placeholder="Example: They asked about booking again next month." maxLength={800} aria-describedby="letter-context-hint" />
                <p id="letter-context-hint" className="ui-hint letter-context-hint"><span>Add only what you know is right.</span> <span className="ui-num">{context.length}/800</span></p>
              </div>
            </div>

            <div className="letter-write">
              <div className="letter-kinds" role="group" aria-label="Kind of message" aria-describedby="letter-kind-hint">
                {PLAYBOOKS.map((item) => (
                  <button key={item.key} type="button" className={`product-button${activePlaybook === item.key ? " active" : ""}`} disabled={loading} aria-pressed={activePlaybook === item.key} onClick={() => selectPlaybook(item.key)}>{item.label}</button>
                ))}
              </div>
              <p id="letter-kind-hint" className="ui-hint">{playbook.description}</p>
              <div className="letter-tune">
                <label>Tone<select className="product-input" value={tone} onChange={(event) => setTone(event.target.value)}>{TONES.map((item) => <option key={item}>{item}</option>)}</select></label>
                <label>Length<select className="product-input" value={length} onChange={(event) => setLength(event.target.value)}>{LENGTHS.map((item) => <option key={item}>{item}</option>)}</select></label>
                <button type="button" className={`product-button letter-create${draft ? "" : " primary"}`} onClick={generateDraft} aria-disabled={loading} data-busy={pendingAction === "generate" || undefined}>
                  {pendingAction === "generate" ? "Creating your draft…" : draft ? "Generate another version" : "Create message"}
                </button>
              </div>
              {failed === "generate" ? problem : null}

              <div className="letter-sheet" ref={letterRef} data-busy={pendingAction === "generate" || undefined}>
                <dl>
                  <div><dt>To</dt><dd>{focusedLead.email || "No email address"}</dd></div>
                  <div><dt>Subject</dt><dd>{(SUBJECTS[activePlaybook] || SUBJECTS.followup)(focusedLead.name)}</dd></div>
                </dl>
                <textarea
                  value={draft}
                  readOnly={loading}
                  onChange={(event) => { setDraft(event.target.value); setStatus(""); }}
                  placeholder="Your generated message will appear here. You can also write your own."
                  aria-label="Message draft"
                  maxLength={DRAFT_MAX_CHARS}
                  aria-describedby="ai-draft-count letter-permission"
                />
                <small id="ai-draft-count" className="ui-num">{draft.length}/{DRAFT_MAX_CHARS}</small>
              </div>

              {failed === "generate" ? null : problem}
              <div className={`letter-permission${permissionMessage ? " is-held" : ""}`} id="letter-permission">
                <p>{permissionMessage || "Confirm the message is accurate and appropriate before sending. Avoid sensitive personal or medical details."}</p>
                {permissionMessage && onOpenClient && currentRecipient ? (
                  <button type="button" className="product-button" onClick={() => onOpenClient(currentRecipient)}>Open client</button>
                ) : null}
              </div>
              <div className="letter-actions">
                <button
                  type="button"
                  className={`product-button letter-send${canSend ? " primary" : ""}`}
                  onClick={sendDraft}
                  disabled={!canSend && !alreadySent}
                  aria-disabled={loading || !canSend}
                >
                  {pendingAction === "send" ? "Sending…" : alreadySent ? "Email sent" : "Send email"}
                </button>
                <button type="button" className="product-button letter-copy" onClick={copyDraft} disabled={!draft.trim()} aria-disabled={loading || !draft.trim()}>
                  {copied ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />}
                  {copied ? "Copied" : pendingAction === "copy" ? "Copying…" : "Copy"}
                </button>
                {/* The buttons already show what is under way or copied. */}
                <p role="status" aria-atomic="true" className={copied || loading ? "ui-sr" : "letter-status"}>
                  {error ? "" : pendingAction === "generate" ? "Creating your draft…" : status}
                </p>
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

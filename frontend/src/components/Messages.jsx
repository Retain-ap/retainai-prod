// src/components/Messages.jsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LuChevronLeft } from "react-icons/lu";
import { API_BASE } from "../config";
import { writeLocal } from "../browserStorage";
import { EASE_IN, MOTION, prefersCalm } from "../motion";
import { rhythmWords } from "../visitState";
import { getWorkspaceEmail, getWorkspaceCapabilities, normalizeWorkspaceEmail } from "../workspaceIdentity";
import { BUSINESS_PROFILE_MESSAGE, BUSINESS_PROFILE_REQUIRED, BUSINESS_SETTINGS_PATH, consumeHeldDraft, heldDraftScope, holdDraft, isBusinessProfileRequired, peekHeldDraft } from "../businessProfile";
import { sentence } from "./BookingParts";
import { buildAppointmentTimestamp, compareAppointmentToNow, dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import { bookingConfirmationWarning } from "./appointmentStatus";
import { formatPhone } from "./clientText";
import { clientVisits } from "./clientVisits";
import { mayDraft } from "./emailPermission";
import { unavailable } from "./FeedNotice";
import { followUpContext } from "./followUpContext";
import { useNotify } from "./Notices";
import VisitLine from "./VisitLine";
import {
  AUTO_LOG_KEY,
  FIRSTNAME,
  SUG_KEYS,
  buildConversationHistory,
  buildSmartAutofillValues,
  cleanAIText,
  digits,
  htmlToText,
  latestLeadSignal,
  loadJSON,
  normApi,
  normalizeThreadMessages,
  numberPlaceholders,
  paramKinds,
  parseApptFromText,
  ping,
  pushTemplateRenderCache,
  quickSuggestionFromInbound,
  renderTemplate,
  saveJSON,
  shownText,
  sigForSuggestion,
  stripGreetingIfNeeded,
  toApiLang,
  toUiLang,
} from "./messageText";
import { BusyButton, ClientList, History, OtherWays, TemplateForm, callName, messageKey, windowEnds } from "./MessageParts";
import "./product-system.css";
import "./Messages.css";

// Below this the list and the conversation take turns on the screen.
const ONE_AT_A_TIME = "(max-width: 999px)";
const HAS_KEYBOARD = "(hover: hover) and (pointer: fine)";
const SEND_KEYS = /Mac/i.test(window.navigator?.platform || "") ? "⌘ + Enter" : "Ctrl + Enter";
// An open conversation is a place of its own on a phone, so the phone's Back
// returns to the list. It is a note on the history entry: the address stays.
const PLACE = "retainaiConversation";
const placeInHistory = () => String(window.history.state?.[PLACE] || "");

const JSON_GET = { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } };
const JSON_POST = { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" } };
const NO_GATE = { key: "", known: false, inside24h: false, templateApproved: false };
const NO_INFO = { key: "", count: null, body: "", example: null, keys: [], kinds: [], error: "" };

const without = (map, key) => {
  const { [key]: _gone, ...rest } = map;
  return rest;
};

function useMedia(query) {
  const [matches, setMatches] = useState(() => Boolean(window.matchMedia?.(query)?.matches));
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media?.addEventListener) return undefined;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/**
 * iOS draws the keyboard over the page without telling the layout, so the
 * open conversation is fitted to what is still visible above it.
 */
function useAboveKeyboard(pane, active) {
  useEffect(() => {
    const view = window.visualViewport;
    const element = pane.current;
    if (!active || !view || !element) return undefined;
    const fit = () => {
      const covered = Math.round(window.innerHeight - view.height - view.offsetTop);
      const typing = view.scale < 1.05 && covered > 120;
      element.classList.toggle("is-typing", typing);
      element.style.setProperty("--msg-below", typing ? `${covered}px` : "");
      element.style.setProperty("--msg-above", typing && view.offsetTop > 0 ? `${Math.round(view.offsetTop)}px` : "");
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [pane, active]);
}

/**
 * What became of a message that didn't go out. `failed`: it was refused and
 * nothing reached the client, so it is safe to try again. `unknown`: WhatsApp
 * didn't answer in time and may have sent it. Meta's codes are read the way the
 * server reads them for automations (backend/wa_delivery.py).
 */
function refusal(status, data) {
  const failed = (note, final = false) => ({ status: "failed", note, final });
  const code = Number(data?.code) || 0;
  if (status >= 500 && data?.code !== "GRAPH_LIST_TEMPLATES_FAILED") return { status: "unknown", note: UNCONFIRMED };
  if (data?.code === "TEMPLATE_REQUIRED_OUTSIDE_24H") return failed("The 24 hours to reply are over. WhatsApp requires an approved template.");
  if (data?.code === "TEMPLATE_NOT_APPROVED_ANY_LOCALE") return failed("Choose an approved template to send this message.");
  if (status === 429 || [4, 80007, 130429, 131048, 131056].includes(code)) return failed("WhatsApp is limiting messages right now. Try again in a few minutes.");
  if (status === 401 && !data?.code) return failed("Your sign-in has ended. Sign in again to send this message.");
  if (status === 401 || (status === 403 && data?.code) || [10, 190, 368, 131031, 131042].includes(code) || (code >= 200 && code <= 299)) {
    return failed("WhatsApp no longer accepts this connection. Reconnect WhatsApp in Settings.");
  }
  if (status === 409) return failed("WhatsApp isn’t connected. Connect it in Settings, then try again.");
  if (status === 403) return failed("This client can’t receive WhatsApp messages.", true);
  return failed("WhatsApp couldn’t send your message. Check the number and try again.");
}
// Sent when words are held for a conversation that may be open again already.
const HELD = "messages:held";
const UNCONFIRMED = "We couldn’t confirm the send. Check WhatsApp before trying again.";

// Meta's reasons for a message it accepted and then could not deliver.
const UNDELIVERED = {
  131026: "This number can’t receive WhatsApp messages.",
  131047: "It was more than 24 hours since they last wrote.",
  131049: "WhatsApp held this back because the client has had many business messages lately.",
};
const undeliveredReason = (message) => UNDELIVERED[message.errors?.[0]?.code] || "WhatsApp couldn’t deliver this message.";

const CHANNELS = { whatsapp: "WhatsApp", email: "Email", sms: "Text message" };

const optedOut = (client) => Boolean(client?.wa_opt_out)
  && (!client.wa_opt_out_number || digits(client.wa_opt_out_number).slice(-10) === digits(client.whatsapp || client.phone).slice(-10));

export default function Messages({
  user,
  leads = [],
  clientFeed,
  defaultTemplate = "",
  language = "en",
  onOpenBusinessSettings,
  onOpenIntegrations,
  onAddClient,
  onOpenClient,
  onDraftFollowUp,
}) {
  const API = (() => {
    const env = (v) => (v && v.trim()) || "";
    const fromEnv =
      env(process.env.REACT_APP_API_URL) ||
      env(process.env.REACT_APP_API_BASE);
    if (fromEnv) return fromEnv.replace(/\/$/, "");
    return API_BASE;
  })();
  const notify = useNotify();
  const workspaceEmail = getWorkspaceEmail(user);
  const actor = normalizeWorkspaceEmail(user?.email);
  const { isWorkspaceOwner } = getWorkspaceCapabilities(user);
  const clients = useMemo(() => (Array.isArray(leads) ? leads : []), [leads]);
  const oneAtATime = useMedia(ONE_AT_A_TIME);
  const hasKeyboard = useMedia(HAS_KEYBOARD);

  /* ---------- visits: the time zone for bookings, and each client's line ---------- */
  const fallbackTimeZone = user?.timezone || getBrowserTimeZone();
  const [calendar, setCalendar] = useState({ timeZone: "", appointments: [] });
  const timeZone = calendar.timeZone || fallbackTimeZone;
  useEffect(() => {
    let live = true;
    setCalendar({ timeZone: "", appointments: [] });
    if (!API || !workspaceEmail) return undefined;
    const load = () => fetch(`${API}/api/appointments/${encodeURIComponent(workspaceEmail)}`, JSON_GET)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!live || !response.ok) return;
        setCalendar({
          timeZone: payload?.timezone || "",
          appointments: Array.isArray(payload?.appointments) ? payload.appointments : [],
        });
      })
      .catch(() => {
        // The browser or profile time zone is a safe fallback for a new booking.
      });
    load();
    window.addEventListener("appointments:changed", load);
    return () => {
      live = false;
      window.removeEventListener("appointments:changed", load);
    };
  }, [API, workspaceEmail]);
  const today = dayKeyNow(timeZone);
  const visits = useMemo(
    () => clientVisits({ leads: clients, appointments: calendar.appointments, user, today, timeZone }),
    [clients, calendar.appointments, user, today, timeZone]
  );

  /* ---------- the list ---------- */
  const [search, setSearch] = useState("");
  const [listed, setTalks] = useState(null);
  const [talksFailed, setTalksFailed] = useState(false);
  const [threads, setThreads] = useState({});
  const [unmatchedCount, setUnmatchedCount] = useState(0);
  useEffect(() => {
    if (!API || !workspaceEmail) return undefined;
    let stop = false;
    const loadTalks = async () => {
      try {
        const r = await fetch(`${API}/api/whatsapp/conversations?_=${Date.now()}`, JSON_GET);
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || "Conversation list unavailable");
        if (stop) return;
        const next = j?.conversations || {};
        setTalks((current) => (current && JSON.stringify(current) === JSON.stringify(next) ? current : next));
        setUnmatchedCount(Number(j?.unmatched_count || 0));
        setTalksFailed(false);
      } catch {
        if (stop) return;
        setTalks((current) => current || {});
        setTalksFailed(true);
      }
    };
    loadTalks();
    const timer = setInterval(loadTalks, 10000);
    // A slow answer must not keep the page waiting to choose a conversation.
    const patience = setTimeout(() => setTalks((current) => current || {}), 2500);
    return () => {
      stop = true;
      clearInterval(timer);
      clearTimeout(patience);
    };
  }, [API, workspaceEmail]);
  // A conversation that has been opened is fresher than the list, which is only
  // fetched now and then.
  const talks = useMemo(() => {
    if (!listed) return listed;
    const fresh = { ...listed };
    Object.entries(threads).forEach(([key, rows]) => {
      const last = rows[rows.length - 1];
      const id = key.slice(workspaceEmail.length + 1);
      if (!last || !key.startsWith(`${workspaceEmail}|`) || Date.parse(listed[id]?.time || 0) > Date.parse(last.time || 0)) return;
      fresh[id] = {
        count: rows.length,
        unread: last.direction === "inbound" ? 1 : 0,
        text: last.text,
        time: last.time,
        direction: last.direction,
        status: last.status || null,
      };
    });
    return fresh;
  }, [listed, threads, workspaceEmail]);
  // People you are talking with first, the latest at the top, then everyone else.
  const ordered = useMemo(() => {
    const talk = (client) => talks?.[String(client.id)];
    const at = (client) => Date.parse(talk(client)?.time || "") || 0;
    return [
      ...clients.filter((client) => talk(client)?.count).sort((a, b) => at(b) - at(a)),
      ...clients.filter((client) => !talk(client)?.count),
    ];
  }, [clients, talks]);

  /* ---------- the open conversation ---------- */
  const [chosenId, setChosenId] = useState(() => placeInHistory() || null);
  const lead = useMemo(() => clients.find((client) => String(client.id) === String(chosenId)), [clients, chosenId]);
  const pane = useRef(null);
  const heading = useRef(null);
  const returnTo = useRef("");
  const focusHeading = useRef(false);
  const firstId = ordered[0]?.id;
  useEffect(() => {
    // Side by side, the page never opens on an empty half.
    if (!oneAtATime && !lead && talks && firstId !== undefined) setChosenId(String(firstId));
  }, [oneAtATime, lead, talks, firstId]);

  const openClient = (id, byKeyboard) => {
    focusHeading.current = oneAtATime || byKeyboard;
    if (String(id) === String(chosenId)) heading.current?.focus({ preventScroll: true });
    setChosenId(String(id));
    if (oneAtATime) window.history.pushState({ ...window.history.state, [PLACE]: String(id) }, "");
  };
  const closeConversation = useCallback(() => {
    const done = () => {
      setChosenId((id) => {
        returnTo.current = id;
        return null;
      });
    };
    if (!pane.current || prefersCalm()) {
      done();
      return;
    }
    const leaving = pane.current.animate(
      [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(24px)" }],
      { duration: MOTION.fast, easing: EASE_IN, fill: "forwards" }
    );
    leaving.onfinish = done;
    leaving.oncancel = done;
  }, []);
  useEffect(() => {
    if (!oneAtATime) return undefined;
    const moved = () => {
      const place = placeInHistory();
      if (place) setChosenId(place);
      else closeConversation();
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, [oneAtATime, closeConversation]);
  const back = useCallback(() => (placeInHistory() ? window.history.back() : closeConversation()), [closeConversation]);

  const openId = lead ? String(lead.id) : "";
  useEffect(() => {
    if (!oneAtATime || !openId) return undefined;
    // Messages in the bottom bar, pressed again, goes back to the list.
    const again = (event) => {
      if (event.target.closest?.('.crm-bottom-bar [aria-current="page"]')) back();
    };
    document.addEventListener("click", again);
    return () => document.removeEventListener("click", again);
  }, [oneAtATime, openId, back]);
  useLayoutEffect(() => {
    if (openId && focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus({ preventScroll: true });
    } else if (!openId && returnTo.current) {
      const row = [...document.querySelectorAll("[data-client]")].find((item) => item.dataset.client === returnTo.current);
      returnTo.current = "";
      row?.focus({ preventScroll: true });
    }
  }, [openId]);
  useAboveKeyboard(pane, Boolean(oneAtATime && openId));

  const toE164 = digits(lead?.whatsapp || lead?.phone);
  const activeThreadKey = `${workspaceEmail}|${openId}`;
  const activeThreadKeyRef = useRef(activeThreadKey);
  activeThreadKeyRef.current = activeThreadKey;
  const first = callName(lead);

  /* ---------- what has been written, kept for each client while the page is open ---------- */
  const [drafts, setDrafts] = useState({});
  const draftKey = `${actor}|${activeThreadKey}`;
  const input = drafts[draftKey] || "";
  const writeDraft = useCallback((key, change) => {
    setDrafts((all) => ({ ...all, [key]: typeof change === "function" ? change(all[key] || "") : change }));
  }, []);
  // Held replies are keyed to this workspace, the signed-in person and the thread's
  // customer; "" (nothing held) until all three are known. A reply held when
  // Messages was left comes back to its thread once.
  const heldScope = heldDraftScope("messages", user, lead?.id);
  const [heldTick, setHeldTick] = useState(0);
  useEffect(() => {
    const again = () => setHeldTick((n) => n + 1);
    window.addEventListener(HELD, again);
    return () => window.removeEventListener(HELD, again);
  }, []);
  useEffect(() => {
    const held = peekHeldDraft(heldScope);
    if (!held || typeof held.text !== "string") return;
    writeDraft(draftKey, (text) => (!text.trim() || text === held.text ? held.text : `${held.text}\n\n${text}`));
    if (held.unconfirmed) setBanners((all) => ({ ...all, [activeThreadKey]: { bad: true, text: UNCONFIRMED } }));
    consumeHeldDraft(heldScope, held);
  }, [heldScope, heldTick, draftKey, activeThreadKey, writeDraft]);

  /* ---------- messages ---------- */
  const [outbox, setOutbox] = useState([]);
  // Leaving Messages holds what is written and not sent, and what did not go out.
  const left = useRef(false);
  const latest = useRef({});
  latest.current = { drafts, outbox, user, mine: `${actor}|${workspaceEmail}|` };
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      const { drafts: written, outbox: items, user: person, mine } = latest.current;
      const unsent = items.filter((item) => ["failed", "unknown"].includes(item.status) && !item.final && !item.payload.template_name);
      const keys = new Set([...unsent.map((item) => item.draftKey), ...Object.keys(written)]);
      [...keys].filter((key) => key.startsWith(mine)).forEach((key) => {
        const theirs = unsent.filter((item) => item.draftKey === key);
        const text = [...theirs.map((item) => item.text), written[key]].filter((words) => words?.trim()).join("\n\n");
        if (text) holdDraft(heldDraftScope("messages", person, key.slice(mine.length)), { text, unconfirmed: theirs.some((item) => item.status === "unknown") ? 1 : 0 });
      });
    };
  }, []);
  const [syncFailed, setSyncFailed] = useState("");
  const [syncTick, setSyncTick] = useState(0);
  const syncNow = () => setSyncTick((n) => n + 1);
  const stored = threads[activeThreadKey];
  // Whether they may be written to, as of the last answer: a STOP or a START
  // arrives here before the client list is read again.
  const [permission, setPermission] = useState({ key: "" });
  const leadId = lead?.id;
  useEffect(() => {
    if (!API || !workspaceEmail || !leadId) return undefined;
    let stop = false;
    let timer = null;
    const key = `${workspaceEmail}|${leadId}`;
    const tick = async () => {
      try {
        const r = await fetch(
          `${API}/api/whatsapp/messages?user_email=${encodeURIComponent(workspaceEmail)}&lead_id=${encodeURIComponent(leadId)}&_=${Date.now()}`,
          { ...JSON_GET, headers: { ...JSON_GET.headers, "X-User-Email": workspaceEmail } }
        );
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Message sync failed (${r.status})`);
        if (stop) return;
        const next = normalizeThreadMessages(j?.messages, workspaceEmail, leadId);
        setThreads((all) => (all[key] && JSON.stringify(all[key]) === JSON.stringify(next) ? all : { ...all, [key]: next }));
        if (typeof j?.wa_opt_out === "boolean") {
          const told = { key, wa_opt_out: j.wa_opt_out, wa_opt_out_number: j.wa_opt_out_number };
          setPermission((current) => (JSON.stringify(current) === JSON.stringify(told) ? current : told));
        }
        setSyncFailed("");
      } catch {
        if (!stop) setSyncFailed(key);
      }
      if (!stop) timer = setTimeout(tick, document.visibilityState === "hidden" ? 10000 : 3000);
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [API, workspaceEmail, leadId, syncTick]);

  // A sent message stays the same line on the page from "Sending" to "Read":
  // the stored copy takes over its place and its key.
  const thread = useMemo(() => stored || [], [stored]);
  const { messages, keys } = useMemo(() => {
    const local = outbox.filter((item) => item.threadKey === activeThreadKey);
    const twin = (item, row) => (item.messageId
      ? String(row.message_id || row.id || "") === item.messageId
      : item.status === "sent" && !item.unsaved && row.direction === "outbound" && row.text === item.text && Date.parse(row.time) > Date.parse(item.time) - 60000);
    const lines = thread.map((row, index) => ({ row, key: local.find((item) => twin(item, row))?.id || messageKey(row, index) }));
    local.filter((item) => !thread.some((row) => twin(item, row))).forEach((item) => {
      // One that didn't go out, or wasn't saved, keeps its place as others follow.
      const stays = item.unsaved || item.status === "failed" || item.status === "unknown";
      const next = stays ? lines.findIndex(({ row }) => Date.parse(row.time) > Date.parse(item.time)) : -1;
      lines.splice(next < 0 ? lines.length : next, 0, { row: item, key: item.id });
    });
    return { messages: lines.map((line) => line.row), keys: lines.map((line) => line.key) };
  }, [thread, outbox, activeThreadKey]);

  const lastInbound = useMemo(() => [...thread].reverse().find((row) => row.from === "lead" && typeof row.text === "string"), [thread]);
  const lastInboundText = lastInbound?.text || "";
  const leadSignal = useMemo(() => latestLeadSignal(thread), [thread]);
  const recentBusinessText = useMemo(
    () => cleanAIText([...thread].reverse().find((row) => row.from === "user")?.text || ""),
    [thread]
  );

  /* ---------- the connection ---------- */
  const [health, setHealth] = useState(null);
  const [healthTick, setHealthTick] = useState(0);
  useEffect(() => {
    setHealth(null);
  }, [API, workspaceEmail]);
  useEffect(() => {
    if (!API || !workspaceEmail) return undefined;
    let stop = false;
    const loadHealth = async () => {
      try {
        const r = await fetch(`${API}/api/whatsapp/health`, JSON_GET);
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `WhatsApp health check failed (${r.status})`);
        if (!stop) setHealth(j);
      } catch {
        // One failed check must not hide a working conversation or a draft.
        if (!stop) setHealth((current) => current || { unavailable: true });
      }
    };
    loadHealth();
    const timer = setInterval(loadHealth, 15000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [API, workspaceEmail, healthTick]);
  const disconnected = health?.graph_ok === false || Boolean(health?.unavailable);

  /* ---------- approved templates ---------- */
  const [templates, setTemplates] = useState([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState("");
  const [templatesTick, setTemplatesTick] = useState(0);
  const [template, setTemplate] = useState({ name: defaultTemplate, language });
  useEffect(() => {
    let stop = false;
    setTemplates([]);
    if (!API || !workspaceEmail) return undefined;
    (async () => {
      setTemplatesLoading(true);
      setTemplatesError("");
      try {
        const r = await fetch(`${API}/api/whatsapp/templates`, JSON_GET);
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Template request failed (${r.status})`);
        const rows =
          Array.isArray(j?.data?.data) ? j.data.data :
          Array.isArray(j?.data) ? j.data :
          Array.isArray(j?.templates) ? j.templates :
          [];
        if (stop) return;
        setTemplates(
          rows
            .filter((t) => String(t?.name || "").toLowerCase() !== "hello_world")
            .map((t) => ({
              name: t.name,
              languageUI: toUiLang(t.normalized_language || t.language),
              status: String(t.status || "").toUpperCase(),
            }))
        );
      } catch {
        if (!stop) setTemplatesError("Could not load WhatsApp templates.");
      } finally {
        if (!stop) setTemplatesLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
  }, [API, workspaceEmail, templatesTick]);
  useEffect(() => {
    if (!templates.length || templates.some((t) => t.name === template.name && t.languageUI === template.language)) return;
    const preferredName = (health?.default_template || defaultTemplate || "").trim();
    const preferredLanguage = toUiLang(health?.default_lang_api || language);
    const choice =
      (preferredName &&
        templates.find((t) => t.name === preferredName && t.languageUI === preferredLanguage && t.status === "APPROVED")) ||
      (preferredName && templates.find((t) => t.name === preferredName && t.status === "APPROVED")) ||
      templates.find((t) => t.status === "APPROVED") ||
      templates[0];
    if (choice) setTemplate({ name: choice.name, language: choice.languageUI });
  }, [templates, health, defaultTemplate, language, template]);

  /* ---------- the 24-hour window ---------- */
  const templateName = (template.name || "").trim();
  const templateLanguage = normApi(toApiLang(template.language));
  const [gateFor, setGateFor] = useState(NO_GATE);
  const gate = gateFor.key === activeThreadKey ? gateFor : NO_GATE;
  const refreshWindow = async (force = false) => {
    if (!API || !workspaceEmail || !lead?.id) return;
    const key = activeThreadKey;
    try {
      const r = await fetch(
        `${API}/api/whatsapp/window-state?user_email=${encodeURIComponent(workspaceEmail)}&lead_id=${encodeURIComponent(lead.id)}&template_name=${encodeURIComponent(templateName)}&language_code=${encodeURIComponent(templateLanguage)}${force ? "&force=1" : ""}`,
        { ...JSON_GET, headers: { ...JSON_GET.headers, "X-User-Email": workspaceEmail } }
      );
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `Messaging window check failed (${r.status})`);
      if (activeThreadKeyRef.current !== key) return;
      setGateFor({
        key,
        known: true,
        template: `${templateName}|${templateLanguage}`,
        inside24h: Boolean(d.inside24h),
        templateApproved: Boolean(d.templateApproved),
      });
    } catch {
      // Without an answer, assume the stricter rule: a template is needed.
      if (activeThreadKeyRef.current === key) setGateFor((current) => (current.key === key && current.known ? current : { ...NO_GATE, key, known: true }));
    }
  };
  const forceFirst = useRef(true);
  useEffect(() => {
    if (!openId) return;
    refreshWindow(forceFirst.current);
    forceFirst.current = false;
  }, [API, workspaceEmail, openId, templateName, templateLanguage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!leadSignal) return undefined;
    const timer = setTimeout(() => refreshWindow(true), 250);
    return () => clearTimeout(timer);
  }, [leadSignal, activeThreadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Until the answer for a newly chosen template is in, go by the list.
  const approved = gate.template === `${templateName}|${templateLanguage}`
    ? gate.templateApproved
    : templates.some((t) => t.name === template.name && t.languageUI === template.language && t.status === "APPROVED");

  /* ---------- the chosen template's fields ---------- */
  const [info, setInfo] = useState(NO_INFO);
  const [values, setValues] = useState([]);
  const [fieldsMissing, setFieldsMissing] = useState(false);
  const [templateSent, setTemplateSent] = useState("");
  useEffect(() => {
    setInfo(NO_INFO);
    if (!API || !templateName || templateName.toLowerCase() === "hello_world") return undefined;
    let stop = false;
    (async () => {
      try {
        const r = await fetch(
          `${API}/api/whatsapp/template-info?name=${encodeURIComponent(templateName)}&language_code=${encodeURIComponent(templateLanguage)}`,
          JSON_GET
        );
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Template details request failed (${r.status})`);
        if (stop) return;
        const found = (j.templates || [])[0];
        if (!found) {
          setInfo({ ...NO_INFO, error: "Could not read this template’s placeholders." });
          return;
        }
        const count = typeof found.body_param_count === "number" ? found.body_param_count : null;
        const body = (Array.isArray(found.components) ? found.components : []).find((c) => String(c.type || "").toUpperCase() === "BODY");
        const text = numberPlaceholders(body?.text, found.body_param_keys);
        const example = body?.example?.body_text;
        setInfo({
          ...NO_INFO,
          count,
          body: text,
          example: Array.isArray(example) && example.length ? example[0] : null,
          keys: found.body_param_keys || [],
          kinds: count ? paramKinds(text, count, templateName, found.body_param_keys) : [],
        });
      } catch {
        if (!stop) setInfo({ ...NO_INFO, error: "Could not load this template’s details." });
      }
    })();
    return () => {
      stop = true;
    };
  }, [API, templateName, templateLanguage]);
  const sender = {
    name: user?.name,
    business: user?.business || user?.businessName || user?.business_name,
    businessType: user?.businessType,
    location: user?.location,
    email: workspaceEmail,
  };
  const knownValues = (more = {}) => (info.count > 0
    ? buildSmartAutofillValues(info.count, info.kinds, { user: sender, lead, input: "", suggestion: null, ...more })
    : []);
  // Start each client, and each template, from the names already on file.
  useEffect(() => {
    setValues(knownValues());
    setFieldsMissing(false);
  }, [info, openId, gate.inside24h]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (gate.inside24h) setTemplateSent("");
  }, [gate.inside24h]);

  /* ---------- a notice for this conversation ---------- */
  const [banners, setBanners] = useState({});
  const banner = banners[activeThreadKey];
  const setBanner = (key, content) => setBanners((all) => (content ? { ...all, [key]: content } : without(all, key)));

  /* ---------- a time the client mentioned ---------- */
  const [suggestionSaving, setSuggestionSaving] = useState(false);
  const [consumedMap, setConsumedMap] = useState({});
  useEffect(() => {
    setConsumedMap(loadJSON(SUG_KEYS(workspaceEmail).consumed, {}));
  }, [workspaceEmail]);
  const suggestion = useMemo(() => {
    if (!workspaceEmail || !lead?.id) return null;
    const found = parseApptFromText(lastInboundText, timeZone, lastInbound?.time);
    if (!found || consumedMap[sigForSuggestion(lead.id, found)]) return null;
    // "Tomorrow at 3" from last week is not a booking to make now.
    return compareAppointmentToNow(found.date, found.time, timeZone) < 0 ? null : found;
  }, [workspaceEmail, lead?.id, lastInboundText, lastInbound?.time, timeZone, consumedMap]);
  // When the buttons someone is on go away, the keyboard stays with the messages.
  const stayWithMessages = (leaving) => {
    if (document.activeElement?.closest(leaving)) {
      pane.current?.querySelector(".msg-scroll")?.focus({ preventScroll: true });
    }
  };
  const markConsumed = (sug) => {
    if (!sug || !workspaceEmail || !lead?.id) return;
    const key = SUG_KEYS(workspaceEmail).consumed;
    const next = { ...loadJSON(key, {}), ...consumedMap, [sigForSuggestion(lead.id, sug)]: true };
    setConsumedMap(next);
    saveJSON(key, next);
    stayWithMessages(".msg-suggestion");
  };
  const onConfirmSuggestion = async () => {
    if (!suggestion || !workspaceEmail || !lead?.id || suggestionSaving) return;
    const key = activeThreadKey;
    const wanted = { ...suggestion };
    setSuggestionSaving(true);
    setBanner(key, null);
    try {
      const appointment_time = buildAppointmentTimestamp(wanted.date, wanted.time);
      if (!appointment_time) throw new Error("The suggested booking date or time is invalid.");
      const res = await fetch(`${API}/api/appointments/${encodeURIComponent(workspaceEmail)}`, {
        ...JSON_POST,
        body: JSON.stringify({
          lead_email: lead?.email || "",
          lead_first_name: FIRSTNAME(lead?.name || "") || "Client",
          user_name: user?.name || "",
          user_email: workspaceEmail,
          business_name: sender.business || user?.businessType || "",
          appointment_time,
          timezone: calendar.timeZone || undefined,
          appointment_location: lead?.location || user?.location || "TBD",
          duration: 30,
          notes: "Auto-created from WhatsApp confirmation",
          lead_id: String(lead?.id || ""),
          status: "scheduled",
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner(key, { bad: true, text: "We couldn’t add the booking. Check the details and try again." });
        return;
      }
      const warning = bookingConfirmationWarning(j);
      if (warning) setBanner(key, { text: warning });
      else notify(sentence(`Booking added for ${formatDateKey(wanted.date, { weekday: "long", month: "long", day: "numeric" })} at ${formatTimeKey(wanted.time, { hour: "numeric" })}`));
      markConsumed(wanted);
      ping("appointments:changed");
      setTimeout(syncNow, 250);
    } catch {
      setBanner(key, { bad: true, text: "We couldn’t confirm the booking. Check your calendar before trying again." });
    } finally {
      setSuggestionSaving(false);
    }
  };

  /* ---------- earlier replies ---------- */
  const [reconciling, setReconciling] = useState(false);
  const reconcileReplies = async () => {
    if (!API || !lead?.id || reconciling) return;
    setReconciling(true);
    try {
      const response = await fetch(`${API}/api/whatsapp/reconcile`, { ...JSON_POST, body: JSON.stringify({ lead_id: lead.id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not match replies");
      if (data.matched_count > 0) {
        notify(`${data.matched_count} client ${data.matched_count === 1 ? "reply was" : "replies were"} restored.`);
        stayWithMessages(".msg-bar");
        setUnmatchedCount((count) => Math.max(0, count - data.matched_count));
        syncNow();
      } else {
        notify("No other replies match this client’s phone number.");
      }
    } catch {
      notify("We couldn’t match replies. Please try again.", { tone: "bad" });
    } finally {
      setReconciling(false);
    }
  };

  /* ---------- sending ---------- */
  const inside = gate.known && gate.inside24h;
  const blocked = health?.unavailable ? "unchecked"
    : health?.graph_ok === false ? "disconnected"
    : !toE164 ? "no-number"
    : optedOut(permission.key === activeThreadKey ? { ...lead, ...permission } : lead) ? "opted-out"
    : "";
  const sending = outbox.some((item) => item.threadKey === activeThreadKey && item.status === "sending");
  const box = useRef(null);
  const form = useRef(null);
  // The box goes away by itself on a STOP, a lost connection or the end of the
  // 24 hours. Whoever was in it is taken to the messages, not the top of the page.
  const heldFocus = useRef(null);
  useLayoutEffect(() => {
    if (!heldFocus.current || heldFocus.current.isConnected) return;
    heldFocus.current = null;
    if (document.activeElement === document.body) pane.current?.querySelector(".msg-scroll")?.focus({ preventScroll: true });
  }, [blocked, inside]);

  const settle = (id, change) => setOutbox((items) => items.map((item) => (item.id === id ? { ...item, ...change } : item)));
  // An answer that comes once Messages is closed is said on the page that is
  // open, and the words wait in their conversation.
  const tellIfLeft = (item, { status, note, final, unsaved }) => {
    if (!left.current || (status === "sent" && !unsaved)) return;
    if (status === "sent") {
      notify(`The message to ${item.to} was sent but not saved. Please don’t send it again.`, { tone: "bad" });
      return;
    }
    const unknown = status === "unknown";
    let kept = false;
    if (!item.payload.template_name && !final) {
      const scope = heldDraftScope("messages", user, item.payload.lead_id);
      const held = peekHeldDraft(scope);
      kept = holdDraft(scope, { text: [item.text, held?.text].filter(Boolean).join("\n\n"), unconfirmed: unknown || held?.unconfirmed ? 1 : 0 });
      window.dispatchEvent(new Event(HELD));
    }
    notify(`${unknown ? `We couldn’t confirm the message to ${item.to}. Check WhatsApp before trying again.` : `The message to ${item.to} was not sent. ${note}`}${kept ? " Your words are still in Messages." : ""}`, { tone: "bad" });
  };
  const deliver = async (item) => {
    settle(item.id, { status: "sending", note: "" });
    try {
      const res = await fetch(`${API}/api/whatsapp/send`, { ...JSON_POST, body: JSON.stringify(item.payload) });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const refused = refusal(res.status, data);
        settle(item.id, refused);
        tellIfLeft(item, refused);
        if (item.payload.template_name) setTemplateSent("");
        if (activeThreadKeyRef.current === item.threadKey) refreshWindow(true);
        return;
      }
      if (item.payload.template_name) {
        pushTemplateRenderCache(workspaceEmail, item.payload.lead_id, item.text, item.payload);
      }
      settle(item.id, {
        status: "sent",
        messageId: String(data.message_id || ""),
        unsaved: data.saved === false,
        note: data.saved === false ? "Message sent but not saved. Please don’t send it again." : "",
      });
      tellIfLeft(item, { status: "sent", unsaved: data.saved === false });
      writeLocal("retainai:onboarding-test-message", "1");
      setTimeout(() => {
        if (activeThreadKeyRef.current === item.threadKey) syncNow();
      }, 250);
    } catch {
      settle(item.id, { status: "unknown", note: UNCONFIRMED });
      tellIfLeft(item, { status: "unknown" });
    }
  };

  const queue = (text, payload, extra = {}) => {
    const item = {
      id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      _local: true,
      threadKey: activeThreadKey,
      draftKey,
      to: first || "this client",
      from: "user",
      direction: "outbound",
      text,
      time: new Date().toISOString(),
      status: "sending",
      payload: { to: toE164, user_email: workspaceEmail, lead_id: lead.id, ...payload },
      ...extra,
    };
    setOutbox((items) => [...items, item]);
    deliver(item);
  };

  const onSend = () => {
    if (blocked || !inside || sending) return;
    const text = input.trim();
    if (!text) {
      setBanner(activeThreadKey, { text: "Type a message to send inside the 24-hour session." });
      box.current?.focus();
      return;
    }
    setBanner(activeThreadKey, null);
    writeDraft(draftKey, "");
    queue(text, { message: text, skip_personalization: true });
  };

  const onSendTemplate = () => {
    if (blocked || inside || sending) return;
    if (!templateName) {
      setBanner(activeThreadKey, { text: "Pick a template to send outside the 24-hour window." });
      return;
    }
    if (!approved) {
      setBanner(activeThreadKey, { bad: true, text: "Choose an approved template to send this message." });
      form.current?.querySelector("select")?.focus();
      return;
    }
    const filled = values.map((value) => String(value || "").trim()).slice(0, info.count || 0);
    if (info.count > 0 && filled.some((value) => !value)) {
      setFieldsMissing(true);
      setBanner(activeThreadKey, { bad: true, text: `This template needs ${info.count} field${info.count > 1 ? "s" : ""}. Please fill all of them.` });
      form.current?.querySelectorAll("fieldset input")[filled.findIndex((value) => !value)]?.focus();
      return;
    }
    setBanner(activeThreadKey, null);
    setFieldsMissing(false);
    queue(
      renderTemplate(info.body, filled) || `Template: ${templateName}`,
      { template_name: templateName, language_code: templateLanguage, ...(info.count > 0 ? { template_params: filled } : {}) },
      { _rendered_template: true }
    );
    setValues(knownValues());
    setTemplateSent(activeThreadKey);
    stayWithMessages(".msg-foot");
  };

  const takeBack = (item) => {
    const isTemplate = Boolean(item.payload.template_name);
    if (isTemplate) stayWithMessages(".msg-after");
    // The message box may only appear once there is something in it.
    flushSync(() => {
      setOutbox((items) => items.filter((other) => other.id !== item.id));
      if (!isTemplate) writeDraft(draftKey, (text) => (text.trim() ? `${item.text}\n\n${text}` : item.text));
    });
    if (!isTemplate) box.current?.focus();
  };
  const actionsFor = (message, index) => {
    if (message._local) {
      if (message.status !== "failed" && message.status !== "unknown") return null;
      const isTemplate = Boolean(message.payload.template_name);
      // The same request is only accepted while the same rule applies: words
      // within the 24 hours, a template outside them.
      const again = message.status === "failed" && !message.final && !blocked && gate.known && gate.inside24h !== isTemplate;
      return (
        <div>
          {again ? <button type="button" className="product-button" onClick={() => { stayWithMessages(".msg-after"); deliver(message); }}>Try again</button> : null}
          {message.final || isTemplate
            ? <button type="button" className="product-button quiet" onClick={() => takeBack(message)}>Remove</button>
            : <button type="button" className="product-button quiet" onClick={() => takeBack(message)}>Edit message</button>}
        </div>
      );
    }
    if (message.status !== "failed" || blocked || !inside) return null;
    const text = shownText(message.text);
    // Older records of a template hold other words than the client got, or only its name.
    if (message._rendered_template || /^Template sent: /.test(text)) return null;
    // Offered until the same words have gone out again.
    if (messages.slice(index + 1).some((row) => row.direction === "outbound" && shownText(row.text) === text)) return null;
    return (
      <div>
        <button
          type="button"
          className="product-button"
          disabled={sending}
          onClick={() => { stayWithMessages(".msg-after"); queue(text, { message: text, skip_personalization: true }); }}
        >
          Send it again
        </button>
      </div>
    );
  };

  /* ---------- a drafted reply ---------- */
  const [drafting, setDrafting] = useState("");
  const onDraftAI = async () => {
    if (!API || !lead || drafting) return;
    const key = activeThreadKey;
    const into = draftKey;
    setBanner(key, null);
    setDrafting(key);
    const fallback = quickSuggestionFromInbound(lastInboundText, lead?.name);
    const place = (reply, written) => {
      if (!reply) {
        setBanner(key, { bad: true, text: "No reply could be drafted right now. Please try again." });
        return;
      }
      writeDraft(into, (text) => (text.trim() ? `${text.trim()}\n\n${reply}` : reply));
      if (!written) setBanner(key, { text: "AI didn’t answer, so this is a standard reply. Check it before you send it." });
      if (activeThreadKeyRef.current === key) box.current?.focus();
    };
    try {
      const r = await fetch(`${API}/api/generate-message`, {
        ...JSON_POST,
        body: JSON.stringify({
          lead: {
            id: lead.id,
            name: lead.name || "",
            email: lead.email || "",
            phone: lead.phone || lead.whatsapp || "",
            tags: lead.tags || [],
            notes: lead.notes || "",
          },
          last_message: lastInboundText,
          conversation_history: buildConversationHistory(thread, 8),
          user_name: user?.name || "",
        }),
      });
      const j = await r.json();
      if (isBusinessProfileRequired(j)) {
        // No local template either: the owner adds their business name first.
        // The typed reply stays in the box and is held while Settings is open.
        // A marker, not markup: the Settings link is rendered from current state,
        // so it holds the reply as it is when clicked, edits included.
        setBanner(key, { kind: BUSINESS_PROFILE_REQUIRED, bad: true, text: BUSINESS_PROFILE_MESSAGE });
        return;
      }
      const written = j?.reply ? cleanAIText(j.reply) : "";
      const reply = written || fallback;
      place(stripGreetingIfNeeded(reply, recentBusinessText) || reply, Boolean(written));
    } catch {
      place(stripGreetingIfNeeded(fallback, recentBusinessText) || fallback, false);
    } finally {
      setDrafting("");
    }
  };

  /* ---------- messages automations send while this page is open ---------- */
  const [autoLog, setAutoLog] = useState([]);
  const [showAutoLog, setShowAutoLog] = useState(false);
  useEffect(() => {
    setAutoLog(workspaceEmail && leadId ? loadJSON(AUTO_LOG_KEY(workspaceEmail, leadId), []) : []);
    setShowAutoLog(false);
  }, [workspaceEmail, leadId]);
  useEffect(() => {
    const handler = (e) => {
      const items = (e?.detail?.items || []).filter(Boolean);
      if (!items.length || !lead || !workspaceEmail) return;
      const leadEmail = String(lead.email || "").toLowerCase();
      const leadPhone = digits(lead.whatsapp || lead.phone);
      const matched = items.filter((it) => {
        const toLower = String(it.to || "").toLowerCase();
        const toDigits = digits(it.to || "");
        return (
          (leadEmail && toLower && toLower === leadEmail) ||
          (leadPhone && toDigits && (toDigits.endsWith(leadPhone) || leadPhone.endsWith(toDigits)))
        );
      });
      if (!matched.length) return;
      const key = `${workspaceEmail}|${lead.id}`;
      setThreads((all) => ({
        ...all,
        [key]: [
          ...(all[key] || []),
          ...matched.map((it) => ({
            from: "user",
            direction: "outbound",
            text: htmlToText(it.text || it.subject || it.html || ""),
            time: it.created_at || new Date().toISOString(),
          })),
        ],
      }));
      setAutoLog((prev) => {
        const next = [...prev, ...matched];
        saveJSON(AUTO_LOG_KEY(workspaceEmail, lead.id), next);
        return next;
      });
    };
    window.addEventListener("app:message-sent", handler);
    return () => window.removeEventListener("app:message-sent", handler);
  }, [lead, workspaceEmail]);

  /* ---------- the page ---------- */
  if (!clients.length) {
    if (unavailable(clientFeed)) {
      return (
        <div className="messages-page">
          {clientFeed.loading
            ? <p role="status" className="ui-loading">Loading clients…</p>
            : <div role="alert" className="ui-notice bad"><span>Could not load your clients.</span><button type="button" className="product-button" onClick={clientFeed.reload}>Try again</button></div>}
        </div>
      );
    }
    return (
      <div className="messages-page msg-setup">
        <h2>Message your clients</h2>
        <p>Once you have a client, you can write to them here.</p>
        <button type="button" className="product-button primary" onClick={onAddClient}>Add your first client</button>
      </div>
    );
  }

  const visit = lead ? visits.get(lead) : null;
  const number = formatPhone(lead?.whatsapp || lead?.phone);
  const byEmail = mayDraft(lead);
  const carriers = [number && "the text", byEmail && "the email"].filter(Boolean).join(" or ");
  const showSent = templateSent === activeThreadKey;
  const usable = templates.length > 0;
  // Words typed here can only go out as a template's details, or in another app.
  const showNotes = !showSent && (!usable || info.kinds.includes("details") || input.trim());
  const ends = inside ? windowEnds(lastInbound?.time) : "";
  const checking = !blocked && (health === null || !gate.known);
  const draftWithStudio = onDraftFollowUp && lead ? () => onDraftFollowUp(lead, visit ? followUpContext(visit) : "") : undefined;

  const integrations = isWorkspaceOwner
    ? <button type="button" className="product-button" onClick={onOpenIntegrations}>Open Integrations in Settings</button>
    : <p>Ask your workspace owner to connect WhatsApp.</p>;

  const listNotice = oneAtATime && health?.graph_ok === false ? (
    <div className="ui-notice">
      <span>WhatsApp isn’t connected. You can still call, text or email from here.</span>
    </div>
  ) : oneAtATime && talksFailed ? (
    // Side by side, the open conversation says so itself.
    <div className="ui-notice bad" role="alert">
      <span>We couldn’t load your WhatsApp messages. Trying again every few seconds.</span>
    </div>
  ) : oneAtATime && !disconnected && unmatchedCount > 0 ? (
    <div className="ui-notice">
      <span>Some replies need matching. Open the client who wrote them, then check for earlier replies.</span>
    </div>
  ) : null;
  const checkReplies = (className) => (
    <BusyButton className={className} busy={reconciling} busyText="Matching" disabled={reconciling} onClick={reconcileReplies}>
      Check for earlier replies
    </BusyButton>
  );

  const noticeBar = banner ? (
    <div className={`ui-notice${banner.bad ? " bad" : ""}`} role={banner.bad ? "alert" : "status"}>
      <span>{banner.text}</span>
      {banner.kind === BUSINESS_PROFILE_REQUIRED ? (
        <a
          className="product-button"
          href={BUSINESS_SETTINGS_PATH}
          onClick={(event) => {
            holdDraft(heldScope, { text: input });
            if (typeof onOpenBusinessSettings === "function") {
              event.preventDefault();
              onOpenBusinessSettings();
            }
          }}
        >
          Add business name in Settings
        </a>
      ) : null}
    </div>
  ) : null;

  const messageBox = (placeholder, describedBy) => (
    <textarea
      ref={box}
      className="product-input"
      aria-label="Message"
      aria-describedby={describedBy}
      rows={2}
      maxLength={2000}
      placeholder={placeholder}
      value={input}
      onChange={(event) => writeDraft(draftKey, event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && inside) onSend();
      }}
    />
  );
  const aiButton = (
    <BusyButton busy={drafting === activeThreadKey} busyText="Drafting" disabled={Boolean(drafting)} onClick={onDraftAI} title="Draft a reply from this conversation">
      Draft with AI
    </BusyButton>
  );

  return (
    <div className={`messages-page${oneAtATime && lead ? " is-open" : ""}`}>
      <div className="msg-layout">
        <ClientList
          clients={ordered}
          talks={talks || {}}
          chosenId={lead ? openId : ""}
          covered={Boolean(oneAtATime && lead)}
          search={search}
          onSearch={setSearch}
          onOpen={openClient}
          notice={listNotice}
        />

        {lead ? (
          <section
            className="msg-pane"
            key={openId}
            ref={pane}
            aria-labelledby="msg-with"
            onFocus={(event) => { heldFocus.current = event.target; }}
            // Another window in front takes nothing away here: the box is still the active element.
            onBlur={(event) => { if (document.activeElement !== event.target) heldFocus.current = null; }}
          >
            <header className="msg-head">
              {oneAtATime ? (
                <button type="button" className="msg-back" onClick={back} aria-label="Back to clients">
                  <LuChevronLeft aria-hidden="true" />
                </button>
              ) : null}
              <div className="msg-who">
                <h2 id="msg-with" ref={heading} tabIndex={-1}>
                  {onOpenClient
                    ? <button type="button" onClick={() => onOpenClient(lead)}>{lead.name || lead.email}</button>
                    : lead.name || lead.email}
                </h2>
                <p>
                  <span>{number || "No phone number"}</span>
                  {visit ? <span>{visit.completedVisits ? rhythmWords(visit) : "First visit"}</span> : null}
                </p>
              </div>
              {visit ? <div className="msg-visits"><div><VisitLine item={visit} today={today} /></div></div> : null}
              {autoLog.length ? (
                <button type="button" className="product-button" aria-expanded={showAutoLog} onClick={() => setShowAutoLog((on) => !on)}>
                  Automation sends ({autoLog.length})
                </button>
              ) : null}
            </header>

            {showAutoLog ? (
              <ul className="msg-auto" aria-label="Messages sent by automations">
                {[...autoLog].reverse().map((it, index) => (
                  <li key={index}>
                    <span>{CHANNELS[String(it.channel || "").toLowerCase()] || "Automation"}, {new Date(it.created_at || Date.now()).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                    <p>{htmlToText(it.text || it.subject || it.html || "")}</p>
                  </li>
                ))}
              </ul>
            ) : null}

            {!disconnected && syncFailed === activeThreadKey ? (
              <div className="ui-notice bad msg-bar" role="alert">
                <span>We couldn’t refresh replies. Please try again shortly.</span>
                <button type="button" className="product-button" onClick={syncNow}>Try again</button>
              </div>
            ) : null}

            {!disconnected && health && unmatchedCount > 0 ? (
              <div className="ui-notice msg-bar">
                <span>Some replies need matching. Is one from {first}?</span>
                {checkReplies("")}
              </div>
            ) : null}

            <History
              threadKey={activeThreadKey}
              name={first}
              messages={messages.map((row) => (row.status === "failed" && !row._local ? { ...row, note: undeliveredReason(row) } : row))}
              keys={keys}
              actionsFor={actionsFor}
              before={!disconnected && health && stored && !unmatchedCount ? <div className="msg-earlier">{checkReplies("quiet")}</div> : null}
              empty={disconnected ? null : stored
                ? <p className="msg-quiet">No messages with {first} yet.</p>
                : syncFailed === activeThreadKey ? null : <p className="msg-quiet" role="status">Loading messages…</p>}
            >
              {blocked ? (
                <section className="msg-blocked" aria-label="Reach this client">
                  <h3>{{
                    disconnected: "WhatsApp isn’t connected",
                    unchecked: "We couldn’t check WhatsApp",
                    "no-number": "No WhatsApp number for this client",
                    "opted-out": "This client can’t receive WhatsApp messages",
                  }[blocked]}</h3>
                  {blocked === "unchecked" ? (
                    <div className="msg-check">
                      <p>Try again in a moment.</p>
                      <button type="button" className="product-button primary" onClick={() => { stayWithMessages(".msg-check"); setHealth(null); setHealthTick((n) => n + 1); }}>Check WhatsApp again</button>
                    </div>
                  ) : null}
                  <p>{{
                    disconnected: `You can still reach ${first} from this device. RetainAI doesn’t send these for you.`,
                    unchecked: `You can also reach ${first} from this device. RetainAI doesn’t send these for you.`,
                    "no-number": `Add a phone number to ${first}’s details to write to them here.`,
                    "opted-out": `${first} asked not to get them. To start again, ${first} has to reply START on WhatsApp.`,
                  }[blocked]}</p>
                  <OtherWays client={lead} draft={input} lead={blocked !== "unchecked" && blocked !== "opted-out"} onDraft={draftWithStudio} />
                  {input.trim() && carriers ? <p className="ui-hint">What you had written goes with {carriers}.</p> : null}
                  {blocked === "disconnected" ? (
                    <div className="msg-connect">
                      <p>Connect WhatsApp to send booking details and keep client replies together in one conversation.</p>
                      {integrations}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {!blocked && suggestion ? (
                <div className="msg-suggestion">
                  <p>Suggested booking <strong>{formatDateKey(suggestion.date, { weekday: "short", month: "short", day: "numeric" })} at {formatTimeKey(suggestion.time, { hour: "numeric" })}</strong></p>
                  <div>
                    <BusyButton busy={suggestionSaving} busyText="Adding" disabled={suggestionSaving} onClick={onConfirmSuggestion}>Add to calendar</BusyButton>
                    <button type="button" className="product-button quiet" disabled={suggestionSaving} onClick={() => markConsumed(suggestion)}>Dismiss</button>
                  </div>
                </div>
              ) : null}

              {!blocked && !checking && !inside && showSent ? (
                <div className="msg-template">
                  <p>You can write freely for 24 hours once {first} replies.</p>
                  <button type="button" className="product-button" onClick={() => { stayWithMessages(".msg-template"); setTemplateSent(""); }}>Send another template</button>
                </div>
              ) : null}

              {!blocked && !checking && !inside && !showSent ? (
                <div ref={form}>
                  <TemplateForm
                    templates={templates}
                    loading={templatesLoading}
                    error={templatesError}
                    onReload={() => setTemplatesTick((n) => n + 1)}
                    chosen={template}
                    onChoose={(name, lang) => setTemplate({ name, language: lang })}
                    approved={approved}
                    info={info}
                    values={values}
                    missing={fieldsMissing}
                    onValue={(index, value) => {
                      const next = Array.from({ length: info.count }, (_, i) => (i === index ? value : values[i] ?? ""));
                      setValues(next);
                      if (fieldsMissing && next.every((item) => item.trim())) {
                        setFieldsMissing(false);
                        setBanner(activeThreadKey, null);
                      }
                    }}
                    onAutofill={() => setValues(knownValues({ input, suggestion }).map((value, index) => value || values[index] || ""))}
                    onClear={() => setValues(Array.from({ length: info.count || 0 }, () => ""))}
                  >
                    {showNotes ? (
                      <div className="msg-notes">
                        {messageBox(usable ? "Optional notes for AI or autofill" : `Write to ${first} by text${byEmail ? " or email" : ""}`, "msg-notes-hint")}
                        <div>
                          {aiButton}
                          <p className="ui-hint" id="msg-notes-hint">
                            {usable
                              ? "This box is optional while using a template. It helps Draft with AI and Autofill, and is not sent on its own."
                              : `What you write here goes with ${carriers}. RetainAI doesn’t send it for you.`}
                          </p>
                        </div>
                        {usable ? null : <OtherWays client={lead} draft={input} />}
                      </div>
                    ) : null}
                  </TemplateForm>
                </div>
              ) : null}
            </History>

            {blocked ? null : (
              <footer className="msg-foot">
                {noticeBar}
                {checking ? <p className="msg-quiet msg-checking" role="status">Checking WhatsApp…</p> : null}
                {!checking && inside ? (
                  <>
                    <div className="msg-compose">
                      {messageBox(hasKeyboard ? `Type a message (${SEND_KEYS} to send)` : "Type a message", "msg-until")}
                      {aiButton}
                      <BusyButton
                        className="primary"
                        busy={sending}
                        busyText="Sending"
                        onClick={onSend}
                        // Pressing Send leaves the keyboard up for the next message.
                        onMouseDown={(event) => { if (document.activeElement === box.current) event.preventDefault(); }}
                        title={`Send (${SEND_KEYS})`}
                      >
                        Send
                      </BusyButton>
                    </div>
                    <p className="ui-hint" id="msg-until">
                      {ends
                        ? <>You can write freely until {ends}. <span>After that, only approved templates.</span></>
                        : "You can write freely for 24 hours after a client’s message."}
                    </p>
                  </>
                ) : null}
                {!checking && !inside && !showSent && usable ? (
                  <div className="msg-send-template">
                    <BusyButton className="primary" busy={sending} busyText="Sending" disabled={sending || !templateName} onClick={onSendTemplate}>Send template</BusyButton>
                  </div>
                ) : null}
              </footer>
            )}
          </section>
        ) : oneAtATime ? null : <section className="msg-pane" aria-label="Conversation"><p className="msg-quiet" role="status">Loading messages…</p></section>}
      </div>
    </div>
  );
}

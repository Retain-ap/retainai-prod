// src/components/Messages.jsx
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LuChevronLeft } from "react-icons/lu";
import { API_BASE } from "../config";
import { writeLocal } from "../browserStorage";
import { EASE_IN, MOTION, prefersCalm } from "../motion";
import { rebookingSuggestions } from "../rebooking";
import { rhythmWords } from "../visitState";
import { getWorkspaceEmail, getWorkspaceCapabilities, normalizeWorkspaceEmail } from "../workspaceIdentity";
import { BUSINESS_PROFILE_MESSAGE, BUSINESS_PROFILE_REQUIRED, BUSINESS_SETTINGS_PATH, consumeHeldDraft, heldDraftScope, holdDraft, isBusinessProfileRequired, peekHeldDraft } from "../businessProfile";
import { buildAppointmentTimestamp, compareAppointmentToNow, dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone } from "./appointmentDateTime";
import { bookingConfirmationWarning } from "./appointmentStatus";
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
  fmtNA,
  htmlToText,
  inferParamKindsFromBody,
  latestLeadSignal,
  loadJSON,
  normApi,
  normalizeThreadMessages,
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
// An open conversation is a place of its own on a phone, so the phone's Back
// returns to the list. It is a note on the history entry: the address stays.
const PLACE = "retainaiConversation";
const placeInHistory = () => String(window.history.state?.[PLACE] || "");

const JSON_GET = { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } };
const JSON_POST = { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" } };
const NO_GATE = { key: "", known: false, inside24h: false, templateApproved: false };
const NO_INFO = { key: "", count: null, body: "", example: null, kinds: [], error: "" };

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

/** Why a message was refused. Nothing reached the client, so it is safe to try again. */
function refusalReason(status, data) {
  if (status === 403) return "This client can’t receive WhatsApp messages.";
  if (data?.code === "TEMPLATE_REQUIRED_OUTSIDE_24H") return "The 24 hours to reply are over. WhatsApp requires an approved template.";
  if (data?.code === "TEMPLATE_NOT_APPROVED_ANY_LOCALE") return "Choose an approved template to send this message.";
  if (status === 429) return "WhatsApp is limiting messages right now. Try again in a few minutes.";
  if (status === 401) return "WhatsApp no longer accepts this connection. Reconnect WhatsApp in Settings.";
  return "WhatsApp couldn’t send your message. Check the number and try again.";
}

// Meta's reasons for a message it accepted and then could not deliver.
const UNDELIVERED = {
  131026: "This number can’t receive WhatsApp messages.",
  131047: "It was more than 24 hours since they last wrote.",
  131049: "WhatsApp held this back because the client has had many business messages lately.",
};
const undeliveredReason = (message) => UNDELIVERED[message.errors?.[0]?.code] || "WhatsApp couldn’t deliver this message.";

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
    () => new Map(rebookingSuggestions({ leads: clients, appointments: calendar.appointments, user, today, timeZone })
      .map((item) => [String(item.lead.id || ""), item])),
    [clients, calendar.appointments, user, today, timeZone]
  );

  /* ---------- the list ---------- */
  const [search, setSearch] = useState("");
  const [listed, setTalks] = useState(null);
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
      } catch {
        // The open conversation says when replies can't be refreshed.
        if (!stop) setTalks((current) => current || {});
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
  const back = () => (placeInHistory() ? window.history.back() : closeConversation());

  const openId = lead ? String(lead.id) : "";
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
  // customer; "" (nothing held) until all three are known. A reply held while the
  // owner added a business name comes back to its thread once.
  const heldScope = heldDraftScope("messages", user, lead?.id);
  useEffect(() => {
    const held = peekHeldDraft(heldScope);
    if (!held || typeof held.text !== "string") return;
    writeDraft(draftKey, held.text);
    consumeHeldDraft(heldScope, held);
  }, [heldScope, draftKey, writeDraft]);

  /* ---------- messages ---------- */
  const [outbox, setOutbox] = useState([]);
  const [syncFailed, setSyncFailed] = useState("");
  const [syncTick, setSyncTick] = useState(0);
  const syncNow = () => setSyncTick((n) => n + 1);
  const stored = threads[activeThreadKey];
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
    const waiting = local.filter((item) => !thread.some((row) => twin(item, row)));
    return {
      messages: [...thread, ...waiting],
      keys: [
        ...thread.map((row, index) => local.find((item) => twin(item, row))?.id || messageKey(row, index)),
        ...waiting.map((item) => item.id),
      ],
    };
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
        const example = body?.example?.body_text;
        setInfo({
          ...NO_INFO,
          count,
          body: body?.text || "",
          example: Array.isArray(example) && example.length ? example[0] : null,
          kinds: count ? inferParamKindsFromBody(body?.text || "", count, templateName) : [],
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
      if (!appointment_time) throw new Error("The suggested appointment date or time is invalid.");
      const res = await fetch(`${API}/api/appointments/${encodeURIComponent(workspaceEmail)}`, {
        ...JSON_POST,
        body: JSON.stringify({
          lead_email: lead?.email || "",
          lead_first_name: FIRSTNAME(lead?.name || "") || "Client",
          user_name: user?.name || "",
          user_email: workspaceEmail,
          business_name: sender.business || user?.businessType || "",
          appointment_time,
          timezone: timeZone,
          appointment_location: lead?.location || user?.location || "TBD",
          duration: 30,
          notes: "Auto-created from WhatsApp confirmation",
          lead_id: String(lead?.id || ""),
          status: "scheduled",
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBanner(key, { bad: true, text: "We couldn’t add the appointment. Check the details and try again." });
        return;
      }
      const warning = bookingConfirmationWarning(j);
      if (warning) setBanner(key, { text: warning });
      else notify(`Appointment added for ${formatDateKey(wanted.date, { weekday: "long", month: "long", day: "numeric" })} at ${formatTimeKey(wanted.time, { hour: "numeric" })}.`);
      markConsumed(wanted);
      ping("appointments:changed");
      setTimeout(syncNow, 250);
    } catch {
      setBanner(key, { bad: true, text: "We couldn’t confirm the appointment. Check your calendar before trying again." });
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
    : optedOut(lead) ? "opted-out"
    : "";
  const sending = outbox.some((item) => item.threadKey === activeThreadKey && item.status === "sending");
  const box = useRef(null);
  const form = useRef(null);

  const settle = (id, change) => setOutbox((items) => items.map((item) => (item.id === id ? { ...item, ...change } : item)));
  const deliver = async (item) => {
    settle(item.id, { status: "sending", note: "" });
    try {
      const res = await fetch(`${API}/api/whatsapp/send`, { ...JSON_POST, body: JSON.stringify(item.payload) });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        settle(item.id, { status: "failed", note: refusalReason(res.status, data), final: res.status === 403 });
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
      writeLocal("retainai:onboarding-test-message", "1");
      setTimeout(() => {
        if (activeThreadKeyRef.current === item.threadKey) syncNow();
      }, 250);
    } catch {
      settle(item.id, { status: "unknown", note: "We couldn’t confirm the send. Check WhatsApp before trying again." });
    }
  };

  const queue = (text, payload, extra = {}) => {
    const item = {
      id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      _local: true,
      threadKey: activeThreadKey,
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
    setOutbox((items) => items.filter((other) => other.id !== item.id));
    if (item.payload.template_name) return;
    writeDraft(draftKey, (text) => (text.trim() ? `${item.text}\n\n${text}` : item.text));
    box.current?.focus();
  };
  const actionsFor = (message) => {
    if (message._local) {
      if (message.status !== "failed" && message.status !== "unknown") return null;
      const isTemplate = Boolean(message.payload.template_name);
      return (
        <div>
          {message.status === "failed" && !message.final ? <button type="button" className="product-button" onClick={() => deliver(message)}>Try again</button> : null}
          {message.final || isTemplate
            ? <button type="button" className="product-button quiet" onClick={() => takeBack(message)}>Remove</button>
            : <button type="button" className="product-button quiet" onClick={() => takeBack(message)}>Edit message</button>}
        </div>
      );
    }
    if (message.status !== "failed" || blocked || !inside) return null;
    const text = shownText(message.text);
    return (
      <div>
        <button type="button" className="product-button" disabled={sending} onClick={() => queue(text, { message: text, skip_personalization: true })}>Send it again</button>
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
        <p>Add your first client to start a conversation.</p>
        <button type="button" className="product-button primary" onClick={onAddClient}>Add a client</button>
      </div>
    );
  }

  const visit = lead ? visits.get(openId) : null;
  const number = fmtNA(lead?.whatsapp || lead?.phone);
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
  ) : !disconnected && unmatchedCount > 0 ? (
    <div className="ui-notice">
      <span>Some replies need matching. Open the client who wrote them, then check for earlier replies.</span>
    </div>
  ) : null;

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
      AI Reply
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
          <section className="msg-pane" key={openId} ref={pane} aria-labelledby="msg-with">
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
                  {visit ? <span>{rhythmWords(visit)}</span> : null}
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
                    <span>{it.channel ? String(it.channel).replace(/^./, (letter) => letter.toUpperCase()) : "Automation"}, {new Date(it.created_at || Date.now()).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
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

            <History
              threadKey={activeThreadKey}
              name={first}
              messages={messages.map((row) => (row.status === "failed" && !row._local ? { ...row, note: undeliveredReason(row) } : row))}
              keys={keys}
              actionsFor={actionsFor}
              before={!disconnected && health && stored ? (
                <div className="msg-earlier">
                  <BusyButton className="quiet" busy={reconciling} busyText="Matching" disabled={reconciling} onClick={reconcileReplies}>
                    Check for earlier replies
                  </BusyButton>
                </div>
              ) : null}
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
                  <p>{{
                    disconnected: `You can still reach ${first} from this device. RetainAI doesn’t send these for you.`,
                    unchecked: `Try again in a moment, or reach ${first} from this device. RetainAI doesn’t send these for you.`,
                    "no-number": `Add a phone number to ${first}’s details to write to them here.`,
                    "opted-out": `${first} asked not to get them. To start again, ${first} has to reply START on WhatsApp.`,
                  }[blocked]}</p>
                  <OtherWays client={lead} draft={input} onDraft={draftWithStudio} />
                  {input.trim() ? <p className="ui-hint">What you had written goes with the text or the email.</p> : null}
                  {blocked === "disconnected" ? (
                    <div className="msg-connect">
                      <p>Connect WhatsApp to send appointment details and keep client replies together in one conversation.</p>
                      {integrations}
                    </div>
                  ) : null}
                  {blocked === "unchecked" ? (
                    <div className="msg-connect">
                      <button type="button" className="product-button" onClick={() => { setHealth(null); setHealthTick((n) => n + 1); }}>Check WhatsApp again</button>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {!blocked && suggestion ? (
                <div className="msg-suggestion">
                  <p>Suggested appointment <strong>{formatDateKey(suggestion.date, { weekday: "short", month: "short", day: "numeric" })} at {formatTimeKey(suggestion.time, { hour: "numeric" })}</strong></p>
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
                    onValue={(index, value) => setValues((all) => Array.from({ length: info.count }, (_, i) => (i === index ? value : all[i] ?? "")))}
                    onAutofill={() => setValues(knownValues({ input, suggestion }))}
                    onClear={() => setValues(Array.from({ length: info.count || 0 }, () => ""))}
                  >
                    {showNotes ? (
                      <div className="msg-notes">
                        {messageBox(usable ? "Optional notes for AI Reply or autofill" : `Write to ${first} by text or email`, "msg-notes-hint")}
                        <div>
                          {aiButton}
                          <p className="ui-hint" id="msg-notes-hint">
                            {usable
                              ? "This box is optional while using a template. It helps AI Reply and Autofill, and is not sent on its own."
                              : "What you write here goes with the text or the email. RetainAI doesn’t send these for you."}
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
                {checking ? <p className="msg-quiet" role="status">Checking WhatsApp…</p> : null}
                {!checking && inside ? (
                  <>
                    <div className="msg-compose">
                      {messageBox("Type a message", "msg-until")}
                      {aiButton}
                      <BusyButton
                        className="primary"
                        busy={sending}
                        busyText="Sending"
                        onClick={onSend}
                        // Pressing Send leaves the keyboard up for the next message.
                        onMouseDown={(event) => { if (document.activeElement === box.current) event.preventDefault(); }}
                        title="Send (Ctrl or ⌘ + Enter)"
                      >
                        Send
                      </BusyButton>
                    </div>
                    <p className="ui-hint" id="msg-until">
                      {ends ? `You can write freely until ${ends}. After that, only approved templates.` : "You can write freely for 24 hours after a client’s message."}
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

// src/components/Messages.jsx
import { bookingConfirmationWarning } from "./appointmentStatus";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SiWhatsapp } from "react-icons/si";
import { API_BASE } from "../config";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { BUSINESS_PROFILE_MESSAGE, BUSINESS_PROFILE_REQUIRED, BUSINESS_SETTINGS_PATH, consumeHeldDraft, heldDraftScope, holdDraft, isBusinessProfileRequired, peekHeldDraft } from "../businessProfile";
import {
  addDaysToDateKey,
  buildAppointmentTimestamp,
  dayKeyNow,
  formatDateKey,
  formatTimeKey,
  getBrowserTimeZone,
  timeKeyNow,
} from "./appointmentDateTime";
import "./Messages.css";

/** ===== THEME ===== */
const C = {
  bg: "#0f1115",
  panel: "#171a1f",
  header: "#12151a",
  border: "#2a2f37",
  text: "#f3f4f5",
  sub: "#9aa3ab",
  accent: "#f7cb53",
  wa: "#25D366",
  danger: "#e66565",
  success: "#25D366",
  in: "#20252c",
  out: "#1d5146",
  soft: "#1e2326",
  softer: "#15181a",
  mutedBlue: "#1e2a30",
};
const PANEL_H = "calc(100vh - 210px)";

/** ===== HELPERS ===== */
function cleanAIText(t) {
  const readable = (value) => {
    if (value == null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) return value.map(readable).filter(Boolean).join(" ");
    if (typeof value === "object") {
      for (const key of ["body", "text", "message", "title", "description", "caption", "value"]) {
        const candidate = readable(value?.[key]);
        if (candidate) return candidate;
      }
      return "";
    }
    return String(value);
  };
  let s = readable(t);
  if (s.trim() === "[object Object]") {
    return "Legacy message details were not stored correctly.";
  }

  s = s
    .replace(/^(Subject|Lead Name|Recipient):.*(\n|$)/gi, "")
    .replace(/^\s*[\w ]+:\s*$/gim, "")
    .replace(/^\s*\n+/g, "")
    .replace(/^\s*\[template:[^\]]+\]\s*/i, "");

  const introAnywhere = new RegExp(
    String.raw`(^|[\s]*[,;:\-\u2013\u2014]\s*)` +
      String.raw`(?:it'?s|it\u2019s|this\s+is)\s+` +
      String.raw`[^,\n\r;:\-\u2013\u2014]{1,60}\s+` +
      String.raw`(?:from|at)\s+` +
      String.raw`[^,\n\r;:\-\u2013\u2014]{1,120}\s*` +
      String.raw`[\-\u2013\u2014:]\s*`,
    "gi"
  );

  let prev = null;
  while (prev !== s) {
    prev = s;
    s = s.replace(introAnywhere, (_m, keep) => keep || "");
  }

  s = s.replace(/[ \t]{2,}/g, " ");
  return s.trim();
}

const htmlToText = (s) => {
  if (!s) return "";
  let t = String(s);
  t = t.replace(/<br\s*\/?>/gi, "\n");
  t = t.replace(/<\/p>\s*<p>/gi, "\n\n");
  t = t.replace(/<\/?[^>]+>/g, "");
  return t.trim();
};

const firstName = (name = "", email = "") => {
  const n = String(name || "").trim();
  if (n) return n.split(/\s+/)[0];
  const e = String(email || "").trim();
  if (e.includes("@")) return e.split("@")[0];
  return e || "";
};

const initials = (name, email) => {
  const first = firstName(name, email);
  if (!first) return "?";
  return first.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "?";
};

const digits = (s = "") => (s || "").replace(/\D/g, "");

const fmtNA = (num) => {
  const n = digits(num);
  return n.length === 11 && n.startsWith("1")
    ? `(${n.slice(1, 4)}) ${n.slice(4, 7)}-${n.slice(7)}`
    : num || "";
};

const FIRSTNAME = (s = "") => String(s).trim().split(/\s+/)[0] || "";
const LOWER = (s = "") => String(s).toLowerCase();

const toApiLang = (ui) => String(ui || "").replace("-", "_");
const normApi = (code) => {
  if (!code) return "en";
  const c = String(code).replace("-", "_").trim();
  const p = c.split("_");
  return p.length === 2 ? `${p[0].toLowerCase()}_${p[1].toUpperCase()}` : p[0].toLowerCase();
};
const toUiLang = (api) => {
  const a = String(api || "").toLowerCase();
  if (!a) return "en";
  return a.startsWith("en") ? "en" : api;
};

const ping = (name) => window.dispatchEvent(new Event(name));

function pad2(n) {
  return String(n).padStart(2, "0");
}
function dayOfWeek(dateKey) {
  const match = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}
function nextDowDateKey(fromDateKey, targetDow, allowToday = false) {
  const currentDow = dayOfWeek(fromDateKey);
  if (currentDow == null) return "";
  let delta = (targetDow - currentDow + 7) % 7;
  if (delta === 0 && !allowToday) delta = 7;
  return addDaysToDateKey(fromDateKey, delta);
}

function parseApptFromText(text, timeZone = getBrowserTimeZone()) {
  if (!text) return null;
  const t = String(text).toLowerCase();

  const ampm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  const hhmm = !ampm && t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);

  let hours = null;
  let minutes = 0;

  if (ampm) {
    const h = parseInt(ampm[1], 10);
    const m = ampm[2] ? parseInt(ampm[2], 10) : 0;
    const isPM = /p/i.test(ampm[3]);
    hours = (h % 12) + (isPM ? 12 : 0);
    minutes = m;
  } else if (hhmm) {
    hours = parseInt(hhmm[1], 10);
    minutes = parseInt(hhmm[2], 10);
  } else {
    const bareHour = t.match(/\bat\s*(\d{1,2})\b/);
    if (bareHour) {
      const h = parseInt(bareHour[1], 10);
      if (h >= 1 && h <= 12) {
        hours = h <= 7 ? h + 12 : h;
      }
    }
  }

  const dows = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  let targetDate = "";
  const now = new Date();
  const today = dayKeyNow(timeZone, now);
  const currentTime = timeKeyNow(timeZone, now);

  if (/\btoday\b/.test(t)) {
    targetDate = today;
  } else if (/\btomorrow\b/.test(t)) {
    targetDate = addDaysToDateKey(today, 1);
  } else {
    const dowMatch = t.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
    if (dowMatch) {
      const dow = dows[dowMatch[1].toLowerCase()];
      const suggestedTime = `${pad2(hours ?? 0)}:${pad2(minutes)}`;
      const canUseToday = suggestedTime > currentTime;
      if (/\bthis\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(t)) {
        targetDate = nextDowDateKey(today, dow, canUseToday);
      } else if (/\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(t)) {
        targetDate = nextDowDateKey(today, dow, false);
      } else {
        targetDate = nextDowDateKey(today, dow, canUseToday);
      }
    }
  }

  if (!targetDate || hours == null) return null;

  return {
    date: targetDate,
    time: `${pad2(hours)}:${pad2(minutes)}`,
  };
}

/** ===== LOCAL PERSISTENCE ===== */
const SUG_KEYS = (email) => ({
  consumed: `msg_suggestions_consumed_${email || "anon"}`,
});
const AUTO_LOG_KEY = (userEmail, leadId) =>
  `auto_log_${(userEmail || "anon").toLowerCase()}_${String(leadId || "lead")}`;
const TEMPLATE_RENDER_KEY = (userEmail, leadId) =>
  `wa_template_render_cache_${(userEmail || "anon").toLowerCase()}_${String(leadId || "lead")}`;

const loadJSON = (k, fallback) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
const saveJSON = (k, obj) => {
  try {
    localStorage.setItem(k, JSON.stringify(obj || {}));
  } catch {}
};

const sigForSuggestion = (leadId, sug) =>
  `${String(leadId || "lead")}|${sug?.date || ""}|${sug?.time || ""}`;

/** ===== TEMPLATE PARSING / RENDERING ===== */
const between = (txt, startIdx, endIdx, span = 40) => {
  const left = Math.max(0, startIdx - span);
  const right = Math.min(txt.length, endIdx + span);
  return {
    left: LOWER(txt.slice(left, startIdx)),
    right: LOWER(txt.slice(endIdx, right)),
  };
};

function inferParamKindsFromBody(bodyText, count, templateName = "") {
  const kinds = Array.from({ length: count }, () => null);
  const body = String(bodyText || "");
  const nameLower = LOWER(templateName);

  // Approved templates have an explicit field contract. Apply it before
  // prose heuristics so nearby words such as "from" cannot misclassify {{2}}.
  if (/schedule.*appointment|appointment.*schedule|technician.*visit/.test(nameLower)) {
    return kinds.map((_, i) =>
      i === 0 ? "lead_name" :
      i === 1 ? "service" :
      i === 2 ? "date" :
      i === 3 ? "start_time" :
      i === 4 ? "end_time" :
      "details"
    );
  }

  if (/outreach|welcome|intro/.test(nameLower)) {
    return kinds.map((_, i) =>
      i === 0 ? "lead_name" :
      i === 1 ? "user_name" :
      i === 2 ? "business" :
      "details"
    );
  }

  for (let i = 1; i <= count; i++) {
    const re = new RegExp(`\\{\\{\\s*${i}\\s*\\}\\}`, "g");
    const m = re.exec(body);
    if (!m) continue;
    const { index } = m;
    const ctx = between(body, index, index + m[0].length, 48);
    const around = `${ctx.left} ${ctx.right}`;

    if (/\b(tech|technician|provider|stylist|artist|specialist|staff member)\b/.test(around)) {
      kinds[i - 1] = "provider_name";
      continue;
    }
    if (/(^|\s)(hi|hello|hey|dear)\s*$/.test(ctx.left) || /(client|customer|guest|lead|name)\s*$/.test(ctx.left)) {
      kinds[i - 1] = "lead_name";
      continue;
    }
    if (/(i'?m|i am|this is)\s*$/.test(ctx.left)) {
      kinds[i - 1] = "user_name";
      continue;
    }
    if (/(from|at)\s*$/.test(ctx.left) || /^(\s*(from|at)\b)/.test(ctx.right) || /\bbusiness\b/.test(around)) {
      kinds[i - 1] = "business";
      continue;
    }
    if (/\b(date|day|tomorrow|today|scheduled for|booked for|visit date|call date)\b/.test(around)) {
      kinds[i - 1] = "date";
      continue;
    }
    if (/\b(time|slot|pm|am|o'clock|appointment time|call time|visit time)\b/.test(around)) {
      kinds[i - 1] = "time";
      continue;
    }
    if (/\b(location|address|studio|office|salon|shop|site|visit location)\b/.test(around)) {
      kinds[i - 1] = "location";
      continue;
    }
    if (/\b(service|treatment|package|appointment type|visit type)\b/.test(around)) {
      kinds[i - 1] = "service";
      continue;
    }
    if (/\b(price|quote|budget|total|cost)\b/.test(around)) {
      kinds[i - 1] = "price";
      continue;
    }
    if (/\bemail\b/.test(around)) {
      kinds[i - 1] = "email";
      continue;
    }
    if (/\bphone|number|call\b/.test(around)) {
      kinds[i - 1] = "phone";
      continue;
    }
  }

  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i]) continue;

    if (/technician|tech/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "provider_name" :
        i === 2 ? "business" :
        i === 3 ? "date" :
        i === 4 ? "time" :
        i === 5 ? "location" :
        i === 6 ? "service" :
        "details";
      continue;
    }

    if (/outreach/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "user_name" :
        i === 2 ? "business" :
        i === 3 ? "details" :
        "details";
      continue;
    }

    if (/call/.test(nameLower) && /reminder/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "business" :
        i === 2 ? "date" :
        i === 3 ? "time" :
        i === 4 ? "phone" :
        "details";
      continue;
    }

    if (/resched|reschedule/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "business" :
        i === 2 ? "date" :
        i === 3 ? "time" :
        i === 4 ? "location" :
        "details";
      continue;
    }

    if (/confirm|confirmation/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "business" :
        i === 2 ? "date" :
        i === 3 ? "time" :
        i === 4 ? "location" :
        "details";
      continue;
    }

    if (/follow|reminder/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "business" :
        i === 2 ? "date" :
        i === 3 ? "time" :
        "details";
      continue;
    }

    if (/welcome|intro/.test(nameLower)) {
      kinds[i] =
        i === 0 ? "lead_name" :
        i === 1 ? "user_name" :
        i === 2 ? "business" :
        i === 3 ? "details" :
        "details";
      continue;
    }

    kinds[i] =
      i === 0 ? "lead_name" :
      i === 1 ? "business" :
      i === 2 ? "date" :
      i === 3 ? "time" :
      i === 4 ? "location" :
      "details";
  }

  return kinds;
}

function valueForKind(kind, { user, lead, input, suggestion }) {
  switch (kind) {
    case "lead_name":
      return FIRSTNAME(lead?.name) || lead?.name || (lead?.email ? lead.email.split("@")[0] : "") || "there";
    case "user_name":
      return user?.name || "";
    case "provider_name":
      return user?.name || "";
    case "business":
      return user?.business || user?.businessType || "";
    case "details":
      return (input || "").trim();
    case "date":
      return suggestion?.date || "";
    case "time":
      return suggestion?.time || "";
    case "start_time":
      return suggestion?.start_time || suggestion?.time || "";
    case "end_time":
      return suggestion?.end_time || "";
    case "location":
      return lead?.location || user?.location || "";
    case "service":
      return Array.isArray(lead?.tags) && lead.tags.length ? lead.tags[0] : "";
    case "price":
      return "";
    case "email":
      return lead?.email || user?.email || "";
    case "phone":
      return lead?.whatsapp || lead?.phone || "";
    default:
      return "";
  }
}

function friendlyLabelForKind(kind, i, templateName = "") {
  const n = LOWER(templateName);

  if (kind === "provider_name") return /technician|tech/.test(n) ? "Technician name" : "Your name";
  if (kind === "date" && /technician|tech|visit/.test(n)) return "Visit date";
  if (kind === "time" && /technician|tech|visit/.test(n)) return "Visit time";
  if (kind === "location" && /technician|tech|visit/.test(n)) return "Visit location";
  if (kind === "date" && /call/.test(n)) return "Call date";
  if (kind === "time" && /call/.test(n)) return "Call time";

  switch (kind) {
    case "lead_name":
      return "Lead first name";
    case "user_name":
      return "Your name";
    case "business":
      return "Business name";
    case "details":
      return "Message details";
    case "date":
      return "Appointment date";
    case "time":
      return "Appointment time";
    case "start_time":
      return "Start time";
    case "end_time":
      return "End time";
    case "location":
      return "Location";
    case "service":
      return "Service";
    case "price":
      return "Price";
    case "email":
      return "Email";
    case "phone":
      return "Phone";
    default:
      return `Field ${i + 1}`;
  }
}

function fieldHintForKind(kind, templateName = "") {
  const n = LOWER(templateName);

  if (kind === "provider_name") return "Mateo";
  if (kind === "date" && /technician|tech|visit/.test(n)) return "2026-05-24";
  if (kind === "time" && /technician|tech|visit/.test(n)) return "2:00 PM";
  if (kind === "location" && /technician|tech|visit/.test(n)) return "123 Main St";
  if (kind === "date" && /call/.test(n)) return "2026-05-24";
  if (kind === "time" && /call/.test(n)) return "7:00 PM";

  switch (kind) {
    case "lead_name":
      return "John";
    case "user_name":
      return "Mateo";
    case "business":
      return "Makijo Nails";
    case "details":
      return "your appointment is confirmed";
    case "date":
      return "2026-05-24";
    case "time":
      return "7:00 PM";
    case "start_time":
      return "10:00 AM";
    case "end_time":
      return "2:00 PM";
    case "location":
      return "123 Main St";
    case "service":
      return "Nail fill";
    case "price":
      return "$75";
    case "email":
      return "lead@email.com";
    case "phone":
      return "(226) 201-4738";
    default:
      return "Enter value";
  }
}

function renderTemplatePreview(bodyText, values = []) {
  let out = String(bodyText || "");
  values.forEach((v, idx) => {
    const re = new RegExp(`\\{\\{\\s*${idx + 1}\\s*\\}\\}`, "g");
    out = out.replace(re, v || `{{${idx + 1}}}`);
  });
  return cleanAIText(out).trim();
}

function parseTemplateEchoText(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  if (/^\[template:[^\]]+\]/i.test(raw)) {
    return { kind: "template_echo", text: "" };
  }

  if (/^\s*\{[\s\S]*payload[\s\S]*text[\s\S]*\}\s*$/i.test(raw)) {
    const textMatch =
      raw.match(/(?:^|[,{]\s*)text\s*:\s*'([^']*)'/i) ||
      raw.match(/(?:^|[,{]\s*)text\s*:\s*"([^"]*)"/i) ||
      raw.match(/['"]text['"]\s*:\s*'([^']*)'/i) ||
      raw.match(/['"]text['"]\s*:\s*"([^"]*)"/i);

    const payloadMatch =
      raw.match(/(?:^|[,{]\s*)payload\s*:\s*'([^']*)'/i) ||
      raw.match(/(?:^|[,{]\s*)payload\s*:\s*"([^"]*)"/i) ||
      raw.match(/['"]payload['"]\s*:\s*'([^']*)'/i) ||
      raw.match(/['"]payload['"]\s*:\s*"([^"]*)"/i);

    return {
      kind: "payload_echo",
      text: (textMatch?.[1] || payloadMatch?.[1] || "").trim(),
    };
  }

  return null;
}

function pushTemplateRenderCache(userEmail, leadId, renderedText, meta = {}) {
  const key = TEMPLATE_RENDER_KEY(userEmail, leadId);
  const existing = loadJSON(key, []);
  const next = [
    ...existing,
    {
      id: `${Date.now()}_${Math.random().toString(16).slice(2)}`,
      text: renderedText,
      template_name: meta.template_name || "",
      language_code: meta.language_code || "",
      created_at: new Date().toISOString(),
      used: false,
    },
  ].slice(-30);
  saveJSON(key, next);
}

function consumeTemplateRenderCache(userEmail, leadId, countNeeded) {
  const key = TEMPLATE_RENDER_KEY(userEmail, leadId);
  const existing = loadJSON(key, []);
  if (!Array.isArray(existing) || !existing.length) {
    return { consumed: [], nextCache: existing || [] };
  }

  const consumed = [];
  const nextCache = existing.map((item) => {
    if (!item.used && consumed.length < countNeeded) {
      consumed.push(item.text || "");
      return { ...item, used: true };
    }
    return item;
  });

  saveJSON(key, nextCache);
  return { consumed, nextCache };
}

function normalizeThreadMessages(rawMessages, userEmail, leadId) {
  const list = Array.isArray(rawMessages)
    ? rawMessages.map((m) => ({
        ...m,
        from:
          m?.from ||
          (m?.direction === "outbound" ? "user" : "lead"),
        direction:
          m?.direction ||
          (m?.from === "user" ? "outbound" : "inbound"),
      }))
    : [];
  const payloadIndexes = [];

  list.forEach((m, idx) => {
    const parsed = parseTemplateEchoText(m?.text);
    if (parsed) payloadIndexes.push({ idx, parsed });
  });

  if (!payloadIndexes.length) {
    return list.filter((m) => cleanAIText(m?.text || "") || m?.from === "lead");
  }

  const { consumed } = consumeTemplateRenderCache(userEmail, leadId, payloadIndexes.length);

  payloadIndexes.forEach((entry, i) => {
    const rendered = consumed[i];
    const fallbackExtracted = cleanAIText(entry?.parsed?.text || "");
    const finalText = cleanAIText(rendered || fallbackExtracted || "");

    list[entry.idx] = {
      ...list[entry.idx],
      from: "user",
      text: finalText || fallbackExtracted || "",
      _rendered_template: true,
      _payload_cleaned: true,
    };
  });

  return list.filter((m) => {
    const cleaned = cleanAIText(m?.text || "");
    return Boolean(cleaned) || m?.from === "lead";
  });
}

function getChatPreview(thread) {
  if (!Array.isArray(thread) || !thread.length) return "No messages yet";
  for (let i = thread.length - 1; i >= 0; i--) {
    const txt = cleanAIText(thread[i]?.text || "");
    if (txt) return txt;
  }
  return "No messages yet";
}

function buildConversationHistory(thread, maxItems = 8) {
  return (Array.isArray(thread) ? thread : [])
    .slice(-maxItems)
    .map((m) => ({
      role: m?.from === "user" ? "business" : "lead",
      text: cleanAIText(m?.text || ""),
      time: m?.time || "",
    }))
    .filter((m) => m.text);
}

function latestLeadSignal(thread) {
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i]?.from === "lead") {
      return `${thread[i]?.time || ""}|${cleanAIText(thread[i]?.text || "")}`;
    }
  }
  return "";
}

function stripGreetingIfNeeded(text, recentBusinessText = "") {
  let out = String(text || "").trim();
  const recent = String(recentBusinessText || "").trim().toLowerCase();

  const hadRecentGreeting = /^(hi|hey|hello)\b/i.test(recent);
  if (hadRecentGreeting) {
    out = out.replace(/^(hi|hey|hello)\s+[a-z0-9'’._-]+[!,.:\-\s]*/i, "");
    out = out.replace(/^(hi|hey|hello)[!,.:\-\s]*/i, "");
  }

  return out.trim();
}

function quickSuggestionFromInbound(text, leadName) {
  const inbound = String(text || "").trim();
  if (!inbound) return "";

  const name = FIRSTNAME(leadName) || "there";
  const t = inbound.toLowerCase();

  if (/(resched|reschedule|move|another time|tomorrow|next week|what time)/i.test(t)) {
    return `No problem at all — what time works best for you?`;
  }
  if (/(confirm|confirmed|okay sounds good|sounds good|works for me|perfect|see you then)/i.test(t)) {
    return `Perfect, you're all set. Let me know if you need anything before then.`;
  }
  if (/(price|cost|how much|quote)/i.test(t)) {
    return `Of course — tell me what service you're looking for and I’ll send the details over.`;
  }
  if (/(thanks|thank you)/i.test(t)) {
    return `You’re very welcome, ${name}!`;
  }
  return `Sounds good.`;
}

function buildSmartAutofillValues(expectedParams, paramKinds, context) {
  return Array.from({ length: expectedParams }, (_, idx) => {
    const kind = paramKinds?.[idx];
    return valueForKind(kind, context) || "";
  });
}

/** ===== COMPONENT ===== */
export default function Messages({ user, leads = [], defaultTemplate = "", language = "en", onOpenBusinessSettings }) {
  const API = (() => {
    const env = (v) => (v && v.trim()) || "";
    const fromEnv =
      env(process.env.REACT_APP_API_URL) ||
      env(process.env.REACT_APP_API_BASE);
    if (fromEnv) return fromEnv.replace(/\/$/, "");
    return API_BASE;
  })();
  const workspaceEmail = getWorkspaceEmail(user);
  const fallbackAppointmentTimezone = user?.timezone || getBrowserTimeZone();
  const [appointmentTimezone, setAppointmentTimezone] = useState(fallbackAppointmentTimezone);

  useEffect(() => {
    let cancelled = false;
    setAppointmentTimezone(fallbackAppointmentTimezone);
    if (!API || !workspaceEmail) return undefined;

    fetch(`${API}/api/appointments/${encodeURIComponent(workspaceEmail)}`, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || "Appointment timezone unavailable");
        if (!cancelled && payload?.timezone) setAppointmentTimezone(payload.timezone);
      })
      .catch(() => {
        // The explicit browser/profile timezone remains a safe creation fallback.
      });

    return () => {
      cancelled = true;
    };
  }, [API, fallbackAppointmentTimezone, workspaceEmail]);

  /** --- selection & list filter --- */
  const [q, setQ] = useState("");
  const filteredLeads = useMemo(() => {
    if (!q.trim()) return leads;
    const s = q.trim().toLowerCase();
    return leads.filter(
      (l) =>
        (l.name || "").toLowerCase().includes(s) ||
        (l.email || "").toLowerCase().includes(s) ||
        (l.phone || "").toLowerCase().includes(s) ||
        (l.whatsapp || "").toLowerCase().includes(s)
    );
  }, [leads, q]);

  const [activeLeadId, setActiveLeadId] = useState(filteredLeads?.[0]?.id ?? null);

  useEffect(() => {
    if (!filteredLeads.length) {
      setActiveLeadId(null);
      return;
    }
    if (!filteredLeads.find((l) => String(l.id) === String(activeLeadId))) {
      setActiveLeadId(filteredLeads[0]?.id ?? null);
    }
  }, [filteredLeads, activeLeadId]);

  const lead = useMemo(
    () => filteredLeads.find((l) => String(l.id) === String(activeLeadId)),
    [filteredLeads, activeLeadId]
  );

  const toE164 = useMemo(() => digits(lead?.whatsapp || lead?.phone), [lead]);

  /** --- thread state --- */
  const [thread, setThread] = useState([]);
  const [conversationSummaries, setConversationSummaries] = useState({});
  const [unmatchedCount, setUnmatchedCount] = useState(0);
  const [reconciling, setReconciling] = useState(false);
  const [loading, setLoading] = useState(false);
  const [threadSync, setThreadSync] = useState({ ok: true, lastAt: null, error: "" });
  const chatRef = useRef(null);
  const pollTimer = useRef(null);
  const activeThreadKey = `${workspaceEmail}|${String(lead?.id || "")}`;
  const activeThreadKeyRef = useRef(activeThreadKey);
  activeThreadKeyRef.current = activeThreadKey;

  const [autoLog, setAutoLog] = useState([]);
  const [showAutoLog, setShowAutoLog] = useState(false);
  // Held replies are keyed to this workspace, the signed-in person and the thread's
  // customer; "" (nothing held) until all three are known.
  const heldScope = heldDraftScope("messages", user, lead?.id);
  const restoredReplyRef = useRef(null);

  useEffect(() => {
    setThread([]);
    // A reply held while the owner added a business name comes back to its
    // thread; it is removed only once it is back in the box. The ref keeps it
    // through a repeated run of this effect for the same thread.
    const held = peekHeldDraft(heldScope);
    if (held && typeof held.text === "string") {
      restoredReplyRef.current = { scope: heldScope, text: held.text };
      consumeHeldDraft(heldScope, held);
    } else if (restoredReplyRef.current?.scope !== heldScope) {
      restoredReplyRef.current = null;
    }
    setInput(restoredReplyRef.current?.text || "");
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
    setSuggestion(null);
    setThreadSync({ ok: true, lastAt: null, error: "" });

    if (workspaceEmail && lead?.id) {
      const key = AUTO_LOG_KEY(workspaceEmail, lead.id);
      setAutoLog(loadJSON(key, []));
    } else {
      setAutoLog([]);
    }
    setShowAutoLog(false);
  }, [activeLeadId, heldScope, workspaceEmail, lead?.id]);

  useEffect(() => {
    if (!API || !workspaceEmail || !lead?.id) return;
    let stop = false;

    const tick = async () => {
      try {
        const r = await fetch(
          `${API}/api/whatsapp/messages?user_email=${encodeURIComponent(workspaceEmail)}&lead_id=${encodeURIComponent(
            lead.id
          )}&_=${Date.now()}`,
          {
            credentials: "include",
            cache: "no-store",
            headers: {
              Accept: "application/json",
              "X-User-Email": workspaceEmail,
            },
          }
        );
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Message sync failed (${r.status})`);

        const normalized = normalizeThreadMessages(j?.messages, workspaceEmail, lead.id);
        if (!stop) {
          setThread(Array.isArray(normalized) ? normalized : []);
          setThreadSync({ ok: true, lastAt: j?.server_time || new Date().toISOString(), error: "" });
        }
      } catch (error) {
        if (!stop) {
          setThreadSync({
            ok: false,
            lastAt: null,
            error: error?.message || "Unable to sync WhatsApp messages",
          });
        }
      }

      if (!stop) {
        const delay = typeof document !== "undefined" && document.visibilityState === "hidden" ? 10000 : 3000;
        pollTimer.current = setTimeout(tick, delay);
      }
    };

    tick();
    return () => {
      stop = true;
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [API, workspaceEmail, lead?.id]);

  useEffect(() => {
    if (!API || !workspaceEmail) return;
    let stop = false;
    const loadSummaries = async () => {
      try {
        const r = await fetch(`${API}/api/whatsapp/conversations?_=${Date.now()}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || "Conversation list unavailable");
        if (!stop) {
          setConversationSummaries(j?.conversations || {});
          setUnmatchedCount(Number(j?.unmatched_count || 0));
        }
      } catch {
        // The open-thread error state already gives the user an actionable warning.
      }
    };
    loadSummaries();
    const timer = setInterval(loadSummaries, 10000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [API, workspaceEmail]);

  useEffect(() => {
    chatRef.current?.scrollTo({ top: 1e9, behavior: "smooth" });
  }, [thread.length, activeLeadId]);

  /** --- 24h gate & templates --- */
  const [gate, setGate] = useState({
    inside24h: false,
    canFreeText: false,
    canTemplate: false,
    templateApproved: false,
    templateStatus: "UNKNOWN",
  });

  useLayoutEffect(() => {
    setGate({
      inside24h: false,
      canFreeText: false,
      canTemplate: false,
      templateApproved: false,
      templateStatus: "UNKNOWN",
    });
  }, [activeThreadKey]);

  const [templates, setTemplates] = useState([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState("");
  const [templateName, setTemplateName] = useState(defaultTemplate);
  const [templateLangUI, setTemplateLangUI] = useState(language);

  const [health, setHealth] = useState(null);
  useEffect(() => {
    setHealth(null);
    if (!API || !workspaceEmail) return;
    let stop = false;
    const loadHealth = async () => {
      try {
        const r = await fetch(`${API}/api/whatsapp/health`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `WhatsApp health check failed (${r.status})`);
        if (!stop) setHealth(j);
      } catch {}
    };
    loadHealth();
    const timer = setInterval(loadHealth, 15000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [API, workspaceEmail]);

  useEffect(() => {
    let stop = false;
    setTemplates([]);
    if (!API || !workspaceEmail) return undefined;
    (async () => {
      setTemplatesLoading(true);
      setTemplatesError("");
      try {
        const r = await fetch(`${API}/api/whatsapp/templates`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Template request failed (${r.status})`);

        const rows =
          Array.isArray(j?.data?.data) ? j.data.data :
          Array.isArray(j?.data) ? j.data :
          Array.isArray(j?.templates) ? j.templates :
          [];

        const cleaned = rows.filter((t) => String(t?.name || "").toLowerCase() !== "hello_world");

        if (!stop) {
          setTemplates(
            cleaned.map((t) => ({
              name: t.name,
              languageUI: toUiLang(t.normalized_language || t.language),
              status: String(t.status || "").toUpperCase(),
            }))
          );
        }

        if (!stop && !cleaned.length) {
          setTemplatesError("No WhatsApp templates were found for this account.");
        }
      } catch {
        if (!stop) setTemplatesError("Could not load WhatsApp templates.");
      } finally {
        if (!stop) setTemplatesLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
  }, [API, workspaceEmail]);

  useEffect(() => {
    if (!templates.length) return;
    const hasCurrent = templateName && templates.some((t) => t.name === templateName && t.languageUI === templateLangUI);
    if (hasCurrent) return;

    const preferredName = (health?.default_template || defaultTemplate || "").trim();
    const preferredLangUI = toUiLang(health?.default_lang_api || language);

    const choice =
      (preferredName &&
        templates.find((t) => t.name === preferredName && t.languageUI === preferredLangUI && t.status === "APPROVED")) ||
      (preferredName && templates.find((t) => t.name === preferredName && t.status === "APPROVED")) ||
      templates.find((t) => t.status === "APPROVED") ||
      templates[0];

    if (choice) {
      setTemplateName(choice.name);
      setTemplateLangUI(choice.languageUI);
    }
  }, [templates, health, defaultTemplate, language, templateName, templateLangUI]);

  const refreshWindow = async (force = false) => {
    if (!API || !workspaceEmail || !lead?.id) return;
    const requestThreadKey = activeThreadKey;
    const langApi = normApi(toApiLang(templateLangUI));
    const tpl = (templateName || "").trim();
    try {
      const url = `${API}/api/whatsapp/window-state?user_email=${encodeURIComponent(
        workspaceEmail
      )}&lead_id=${encodeURIComponent(lead.id)}&template_name=${encodeURIComponent(tpl)}&language_code=${encodeURIComponent(
        langApi
      )}${force ? "&force=1" : ""}`;
      const r = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "X-User-Email": workspaceEmail,
        },
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || `Messaging window check failed (${r.status})`);
      if (activeThreadKeyRef.current !== requestThreadKey) return;
      setGate({
        inside24h: !!d.inside24h,
        canFreeText: !!d.canFreeText,
        canTemplate: !!d.canTemplate,
        templateApproved: !!d.templateApproved,
        templateStatus: String(d.templateStatus || "UNKNOWN").toUpperCase(),
      });
    } catch {}
  };

  useEffect(() => {
    refreshWindow(false);
  }, [API, workspaceEmail, lead?.id, templateName, templateLangUI]); // eslint-disable-line

  useEffect(() => {
    refreshWindow(true);
  }, []); // eslint-disable-line

  /** --- template params --- */
  const [expectedParams, setExpectedParams] = useState(null);
  const [paramValues, setParamValues] = useState([]);
  const [templateBodyText, setTemplateBodyText] = useState("");
  const [templateExample, setTemplateExample] = useState(null);
  const [paramKinds, setParamKinds] = useState([]);
  const [templateInfoLoading, setTemplateInfoLoading] = useState(false);
  const [templateInfoError, setTemplateInfoError] = useState("");

  useEffect(() => {
    if (!API) return;
    let stop = false;
    const name = (templateName || "").trim();
    const languageCode = normApi(toApiLang(templateLangUI));

    if (!name || name.toLowerCase() === "hello_world") {
      setExpectedParams(null);
      setTemplateBodyText("");
      setTemplateExample(null);
      setParamValues([]);
      setParamKinds([]);
      setTemplateInfoError("");
      return;
    }

    (async () => {
      setTemplateInfoLoading(true);
      setTemplateInfoError("");
      try {
        const r = await fetch(
          `${API}/api/whatsapp/template-info?name=${encodeURIComponent(name)}&language_code=${encodeURIComponent(languageCode)}`,
          { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } }
        );
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `Template details request failed (${r.status})`);
        if (stop) return;
        const t = (j.templates || [])[0];

        if (t) {
          const count = typeof t.body_param_count === "number" ? t.body_param_count : null;
          setExpectedParams(count);

          const comps = Array.isArray(t.components) ? t.components : [];
          const body = comps.find((c) => String(c.type || "").toUpperCase() === "BODY");
          const bodyText = body?.text || "";
          setTemplateBodyText(bodyText);

          const ex = body?.example?.body_text;
          setTemplateExample(Array.isArray(ex) && ex.length ? ex[0] : null);

          if (typeof count === "number" && count > 0) {
            const inferred = inferParamKindsFromBody(bodyText || "", count, name);
            setParamKinds(inferred);
            setParamValues(
              buildSmartAutofillValues(count, inferred, {
                user: {
                  name: user?.name,
                  business: user?.business,
                  businessType: user?.businessType,
                  location: user?.location,
                  email: workspaceEmail,
                },
                lead: {
                  name: lead?.name,
                  email: lead?.email,
                  location: lead?.location,
                  tags: lead?.tags,
                  whatsapp: lead?.whatsapp,
                  phone: lead?.phone,
                },
                input: "",
                suggestion: null,
              })
            );
          } else {
            setParamKinds([]);
            setParamValues([]);
          }
        } else {
          setExpectedParams(null);
          setTemplateBodyText("");
          setTemplateExample(null);
          setParamKinds([]);
          setParamValues([]);
          setTemplateInfoError("Could not read this template’s placeholders.");
        }
      } catch {
        if (stop) return;
        setExpectedParams(null);
        setTemplateBodyText("");
        setTemplateExample(null);
        setParamKinds([]);
        setParamValues([]);
        setTemplateInfoError("Could not load this template’s details.");
      } finally {
        if (!stop) setTemplateInfoLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
  }, [
    API,
    templateName,
    templateLangUI,
    lead?.id,
    lead?.name,
    lead?.email,
    lead?.location,
    lead?.tags,
    lead?.whatsapp,
    lead?.phone,
    user?.name,
    user?.business,
    user?.businessType,
    user?.location,
    workspaceEmail,
  ]);

  /** --- composer --- */
  const [input, setInput] = useState("");
  const [banner, setBanner] = useState(null);

  const lastInbound = useMemo(() => {
    for (let i = thread.length - 1; i >= 0; i--) {
      if (thread[i]?.from === "lead" && typeof thread[i]?.text === "string") {
        return thread[i].text;
      }
    }
    return "";
  }, [thread]);

  const leadSignal = useMemo(() => latestLeadSignal(thread), [thread]);

  const recentBusinessText = useMemo(() => {
    for (let i = thread.length - 1; i >= 0; i--) {
      if (thread[i]?.from === "user") return cleanAIText(thread[i]?.text || "");
    }
    return "";
  }, [thread]);

  const conversationHistory = useMemo(() => buildConversationHistory(thread, 8), [thread]);

  const canSendBase = Boolean(API && workspaceEmail && lead?.id && toE164);

  const reconcileReplies = async () => {
    if (!API || !lead?.id || reconciling) return;
    setReconciling(true);
    setBanner(null);
    try {
      const response = await fetch(`${API}/api/whatsapp/reconcile`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lead_id: lead.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Could not match replies");
      if (data.matched_count > 0) {
        setBanner(`${data.matched_count} client ${data.matched_count === 1 ? "reply was" : "replies were"} restored.`);
        setUnmatchedCount((count) => Math.max(0, count - data.matched_count));
        setThreadSync((current) => ({ ...current, lastAt: null }));
      } else {
        setBanner("No quarantined reply matches this contact's phone number.");
      }
    } catch (error) {
      setBanner(error?.message || "Could not match replies.");
    } finally {
      setReconciling(false);
    }
  };

  /** ---- appointment suggestion state (+ persistence) ---- */
  const [suggestion, setSuggestion] = useState(null);
  const [suggestionSaving, setSuggestionSaving] = useState(false);
  const [consumedMap, setConsumedMap] = useState({});

  useEffect(() => {
    setConsumedMap(loadJSON(SUG_KEYS(workspaceEmail).consumed, {}));
  }, [workspaceEmail]);

  useEffect(() => {
    const s = parseApptFromText(lastInbound, appointmentTimezone);
    if (!s || !workspaceEmail || !lead?.id) {
      setSuggestion(null);
      return;
    }
    const sig = sigForSuggestion(lead.id, s);
    if (consumedMap[sig]) {
      setSuggestion(null);
      return;
    }
    setSuggestion({ ...s });
  }, [appointmentTimezone, lastInbound, workspaceEmail, lead?.id, consumedMap]);

  useEffect(() => {
    if (!API || !workspaceEmail || !lead?.id) return;
    if (!leadSignal) return;

    const t = setTimeout(() => {
      refreshWindow(true);
    }, 250);

    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadSignal, API, workspaceEmail, lead?.id, templateName, templateLangUI]);

  useEffect(() => {
    if (!gate.inside24h) return;
    setTemplateInfoError("");
    if (typeof expectedParams === "number" && expectedParams > 0) {
      setParamValues(Array.from({ length: expectedParams }, () => ""));
    }
  }, [gate.inside24h, expectedParams]);

  const markConsumed = (sug) => {
    if (!sug || !workspaceEmail || !lead?.id) return;
    const key = SUG_KEYS(workspaceEmail).consumed;
    const sig = sigForSuggestion(lead.id, sug);
    const next = { ...consumedMap, [sig]: true };
    setConsumedMap(next);
    saveJSON(key, next);
  };

  const autofillParams = () => {
    if (typeof expectedParams !== "number" || expectedParams <= 0) return;
    const values = buildSmartAutofillValues(expectedParams, paramKinds, {
      user,
      lead,
      input,
      suggestion,
    });
    setParamValues(values);
  };

  const onConfirmSuggestion = async () => {
    if (!suggestion || !workspaceEmail || !lead?.id || suggestionSaving) return;
    const appointmentThreadKey = activeThreadKey;
    const suggestionSnapshot = { ...suggestion };
    setSuggestionSaving(true);
    try {
      const appointment_time = buildAppointmentTimestamp(
        suggestionSnapshot.date,
        suggestionSnapshot.time
      );
      if (!appointment_time) throw new Error("The suggested appointment date or time is invalid.");

      const payload = {
        lead_email: lead?.email || "",
        lead_first_name: FIRSTNAME(lead?.name || "") || "Client",
        user_name: user?.name || "",
        user_email: workspaceEmail,
        business_name: user?.business || user?.businessType || "",
        appointment_time,
        timezone: appointmentTimezone,
        appointment_location: lead?.location || user?.location || "TBD",
        duration: 30,
        notes: "Auto-created from WhatsApp confirmation",
        lead_id: String(lead?.id || ""),
        status: "scheduled",
      };

      const res = await fetch(`${API}/api/appointments/${encodeURIComponent(workspaceEmail)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (activeThreadKeyRef.current === appointmentThreadKey) {
          setBanner(j?.error || `Failed to add appointment (${res.status})`);
        }
        return;
      }

      if (activeThreadKeyRef.current !== appointmentThreadKey) {
        const consumedKey = SUG_KEYS(workspaceEmail).consumed;
        const existing = loadJSON(consumedKey, {});
        saveJSON(consumedKey, {
          ...existing,
          [sigForSuggestion(lead.id, suggestionSnapshot)]: true,
        });
        ping("appointments:changed");
        return;
      }
      setBanner(bookingConfirmationWarning(j) || `Appointment added for ${suggestionSnapshot.date} at ${suggestionSnapshot.time}.`);
      markConsumed(suggestionSnapshot);
      setSuggestion(null);
      ping("appointments:changed");

      setTimeout(async () => {
        try {
          const r = await fetch(
            `${API}/api/whatsapp/messages?user_email=${encodeURIComponent(workspaceEmail)}&lead_id=${encodeURIComponent(
              lead.id
            )}&_=${Date.now()}`,
            {
              credentials: "include",
              cache: "no-store",
              headers: {
                Accept: "application/json",
                "X-User-Email": workspaceEmail,
              },
            }
          );
          const jj = await r.json();
          if (!r.ok || activeThreadKeyRef.current !== appointmentThreadKey) return;
          const normalized = normalizeThreadMessages(jj?.messages, workspaceEmail, lead.id);
          setThread(Array.isArray(normalized) ? normalized : []);
        } catch {}
      }, 250);
    } catch (e) {
      if (activeThreadKeyRef.current === appointmentThreadKey) {
        setBanner(e.message || "Failed to add appointment.");
      }
    } finally {
      setSuggestionSaving(false);
    }
  };

  const onSend = async () => {
    if (!canSendBase || loading) return;
    const sendThreadKey = activeThreadKey;
    const isStillActiveThread = () => activeThreadKeyRef.current === sendThreadKey;
    const text = input.trim();
    let successfulTemplateRender = null;
    setLoading(true);
    setBanner(null);

    try {
      const payload = {
        to: toE164,
        user_email: workspaceEmail,
        lead_id: lead.id,
      };

      if (gate.inside24h) {
        if (!text) {
          setBanner("Type a message to send inside the 24-hour session.");
          setLoading(false);
          return;
        }
        payload.message = text;
        payload.skip_personalization = true;

        setThread((prev) => [
          ...prev,
          {
            from: "user",
            text,
            time: new Date().toISOString(),
            _optimistic: true,
          },
        ]);
      } else {
        if (!templateName) {
          setBanner("Pick a template to send outside the 24-hour window.");
          setLoading(false);
          return;
        }

        if (!gate.templateApproved) {
          setBanner(`This template is not approved for sending right now (${gate.templateStatus}).`);
          setLoading(false);
          return;
        }

        payload.template_name = templateName;
        payload.language_code = normApi(toApiLang(templateLangUI));

        if (typeof expectedParams === "number" && expectedParams > 0) {
          const list = (paramValues || []).map((v) => String(v || "").trim()).slice(0, expectedParams);
          const missing = list.filter((v) => !v).length;
          if (missing) {
            setBanner(`This template needs ${expectedParams} field${expectedParams > 1 ? "s" : ""}. Please fill all of them.`);
            setLoading(false);
            return;
          }
          payload.template_params = list;
        }

        const rendered = renderTemplatePreview(templateBodyText, paramValues).trim();
        if (rendered) {
          successfulTemplateRender = {
            rendered,
            template_name: templateName,
            language_code: normApi(toApiLang(templateLangUI)),
          };

          setThread((prev) => [
            ...prev,
            {
              from: "user",
              text: rendered,
              time: new Date().toISOString(),
              _rendered_template: true,
              _optimistic: true,
            },
          ]);
        }
      }

      const res = await fetch(`${API}/api/whatsapp/send`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        if (isStillActiveThread()) {
          setBanner(data?.error || `Send failed (${res.status})`);
          setThread((prev) => prev.filter((m) => !m?._optimistic));
        }
        return;
      }

      if (successfulTemplateRender) {
        pushTemplateRenderCache(
          workspaceEmail,
          lead.id,
          successfulTemplateRender.rendered,
          {
            template_name: successfulTemplateRender.template_name,
            language_code: successfulTemplateRender.language_code,
          }
        );
      }

      if (!isStillActiveThread()) return;
      setBanner(data.mode === "template" ? "Template sent successfully." : null);
      localStorage.setItem("retainai:onboarding-test-message", "1");
      setInput("");

      if (typeof expectedParams === "number" && expectedParams > 0) {
        setParamValues(Array.from({ length: expectedParams }, () => ""));
      }

      setTimeout(async () => {
        try {
          const r = await fetch(
            `${API}/api/whatsapp/messages?user_email=${encodeURIComponent(workspaceEmail)}&lead_id=${encodeURIComponent(
              lead.id
            )}&_=${Date.now()}`,
            {
              credentials: "include",
              cache: "no-store",
              headers: {
                Accept: "application/json",
                "X-User-Email": workspaceEmail,
              },
            }
          );
          const j = await r.json();
          if (!r.ok) return;
          const normalized = normalizeThreadMessages(j?.messages, workspaceEmail, lead.id);
          if (isStillActiveThread()) {
            setThread(Array.isArray(normalized) ? normalized : []);
          }
        } catch {}
      }, 250);
    } catch (e) {
      if (isStillActiveThread()) {
        setBanner(e.message || "Send failed.");
        setThread((prev) => prev.filter((m) => !m?._optimistic));
      }
    } finally {
      setLoading(false);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSend();
  };

  const onDraftAI = async () => {
    if (!API || !lead) return;
    setBanner(null);

    const fallback = quickSuggestionFromInbound(lastInbound, lead?.name);

    try {
      const body = {
        lead: {
          id: lead.id,
          name: lead.name || "",
          email: lead.email || "",
          phone: lead.phone || lead.whatsapp || "",
          tags: lead.tags || [],
          notes: lead.notes || "",
        },
        last_message: lastInbound || "",
        conversation_history: conversationHistory,
        user_name: user?.name || "",
      };

      const r = await fetch(`${API}/api/generate-message`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const j = await r.json();
      if (isBusinessProfileRequired(j)) {
        // No local template either: the owner adds their business name first.
        // The typed reply stays in the box and is held while Settings is open.
        // A marker, not markup: the Settings link is rendered from current state,
        // so it holds the reply as it is when clicked, edits included.
        setBanner({ kind: BUSINESS_PROFILE_REQUIRED, message: String(j.error || BUSINESS_PROFILE_MESSAGE) });
        return;
      }
      const rawDraft = j?.reply ? cleanAIText(j.reply) : fallback;
      const softened = stripGreetingIfNeeded(rawDraft, recentBusinessText);
      const finalDraft = softened || rawDraft || fallback;

      setInput((prev) => (prev?.trim() ? prev.trim() + "\n\n" + finalDraft : finalDraft));
    } catch {
      const finalDraft = stripGreetingIfNeeded(fallback, recentBusinessText) || fallback;
      setInput((prev) => (prev?.trim() ? prev.trim() + "\n\n" + finalDraft : finalDraft));
    }
  };

  /** --- Listen to Automations sends and show instantly in thread + log --- */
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

      const bubbles = matched.map((it) => ({
        from: "user",
        text: htmlToText(it.text || it.subject || it.html || ""),
        time: it.created_at || new Date().toISOString(),
      }));

      setThread((prev) => [...prev, ...bubbles]);

      const key = AUTO_LOG_KEY(workspaceEmail, lead.id);
      setAutoLog((prev) => {
        const next = [...prev, ...matched];
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
        return next;
      });
    };

    window.addEventListener("app:message-sent", handler);
    return () => window.removeEventListener("app:message-sent", handler);
  }, [lead, workspaceEmail]);

  /** --- UI when no leads --- */
  if (!Array.isArray(leads) || !leads.length) {
    return (
      <div style={{ width: "100%", minHeight: "100vh", background: C.bg }}>
        <div style={{ color: C.sub, padding: 18 }}>Add a lead with a WhatsApp number to start chatting.</div>
      </div>
    );
  }

  const hasTemplateParams = typeof expectedParams === "number" && expectedParams > 0;
  const templatePreview = renderTemplatePreview(templateBodyText, paramValues);
  const lastPreview = getChatPreview(thread);

  return (
    <div className="messages-page" style={{ width: "100%", minHeight: "100vh", background: C.bg }}>
      <div className="messages-layout" style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 18 }}>
        {/* LEFT – chat list */}
        <div
          className="messages-contact-list"
          style={{
            background: C.panel,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            overflow: "hidden",
            height: PANEL_H,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              height: 50,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "0 12px",
              borderBottom: `1px solid ${C.border}`,
              color: C.text,
              fontWeight: 800,
            }}
          >
            <SiWhatsapp style={{ color: C.wa }} aria-hidden="true" />
            Chats
          </div>

          <div style={{ padding: 10, borderBottom: `1px solid ${C.border}` }}>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search..."
              style={{
                width: "100%",
                background: C.bg,
                color: C.text,
                border: `1px solid ${C.border}`,
                borderRadius: 10,
                padding: "8px 10px",
                fontSize: 14,
                outline: "none",
              }}
            />
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {unmatchedCount > 0 && (
              <div
                style={{
                  margin: 10,
                  padding: "10px 11px",
                  borderRadius: 10,
                  color: "#f7d978",
                  background: "rgba(247, 203, 83, 0.09)",
                  border: "1px solid rgba(247, 203, 83, 0.25)",
                  fontSize: 12,
                  lineHeight: 1.45,
                }}
              >
                {unmatchedCount} inbound WhatsApp {unmatchedCount === 1 ? "reply needs" : "replies need"} contact matching.
                <button
                  type="button"
                  onClick={reconcileReplies}
                  disabled={!lead?.id || reconciling}
                  style={{
                    display: "block",
                    marginTop: 8,
                    padding: "7px 9px",
                    borderRadius: 8,
                    border: "1px solid rgba(247, 203, 83, 0.4)",
                    background: "rgba(247, 203, 83, 0.12)",
                    color: "#f7d978",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  {reconciling ? "Matching…" : "Match replies to open contact"}
                </button>
              </div>
            )}
            {filteredLeads.map((ld) => {
              const active = String(ld.id) === String(activeLeadId);
              const summary = conversationSummaries[String(ld.id)] || {};
              const preview = active ? lastPreview : cleanAIText(summary.text || "") || "No messages yet";
              const unread = Number(summary.unread || 0);
              return (
                <button
                  key={ld.id}
                  onClick={() => setActiveLeadId(ld.id)}
                  style={{
                    width: "100%",
                    background: active ? C.header : "transparent",
                    border: 0,
                    borderBottom: `1px solid ${C.border}`,
                    color: C.text,
                    textAlign: "left",
                    cursor: "pointer",
                    padding: "10px 12px",
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: "50%",
                      background: C.header,
                      display: "grid",
                      placeItems: "center",
                      color: C.accent,
                      fontWeight: 800,
                      border: `1px solid ${C.border}`,
                      flex: "0 0 34px",
                    }}
                  >
                    {initials(ld.name, ld.email)}
                  </div>
                  <div style={{ overflow: "hidden", minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {ld.name || ld.email}
                      </div>
                      {unread > 0 && (
                        <span style={{ background: C.wa, color: "#07130d", borderRadius: 999, padding: "1px 6px", fontSize: 10, fontWeight: 900 }}>
                          {unread}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: C.sub }}>{fmtNA(ld.phone || ld.whatsapp)}</div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "#7f8a92",
                        marginTop: 3,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {preview}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT – thread + composer */}
        <div
          className="messages-thread"
          key={activeLeadId}
          style={{
            background: C.panel,
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            height: PANEL_H,
            display: "grid",
            gridTemplateRows: suggestion
              ? gate.inside24h
                ? "56px auto 1fr auto"
                : "56px auto auto 1fr auto"
              : gate.inside24h
              ? "56px 1fr auto"
              : "56px auto 1fr auto",
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <div
            style={{
              height: 56,
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "0 12px",
              borderBottom: `1px solid ${C.border}`,
              background: C.header,
              color: C.text,
            }}
          >
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: "50%",
                background: C.panel,
                display: "grid",
                placeItems: "center",
                color: C.accent,
                fontWeight: 800,
                border: `1px solid ${C.border}`,
                flex: "0 0 36px",
              }}
            >
              {initials(lead?.name, lead?.email)}
            </div>

            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 800 }}>{lead?.name || lead?.email}</div>
              <div style={{ fontSize: 12, color: C.sub }}>{fmtNA(lead?.phone || lead?.whatsapp)}</div>
            </div>

            <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
              <Pill
                color={threadSync.ok && health?.graph_ok ? C.wa : "#ff8a8a"}
                text={
                  !threadSync.ok
                    ? "RetainAI sync issue"
                    : health?.graph_ok
                    ? "Meta connected"
                    : "Meta action needed"
                }
              />

              <button
                onClick={() => setShowAutoLog((s) => !s)}
                style={{
                  background: "transparent",
                  color: C.accent,
                  border: `1px solid ${C.accent}`,
                  padding: "6px 10px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
                title="Show messages sent by automations"
              >
                Automation sends ({autoLog.length})
              </button>

              <Pill
                color={gate.inside24h ? C.wa : C.accent}
                text={
                  gate.inside24h
                    ? "Inside 24h session"
                    : gate.templateApproved
                    ? "Outside 24h · template ready"
                    : `Outside 24h (${gate.templateStatus})`
                }
              />
            </div>
          </div>

          {!threadSync.ok && (
            <div
              style={{
                padding: "9px 12px",
                background: "rgba(255, 96, 96, 0.10)",
                borderBottom: "1px solid rgba(255, 96, 96, 0.24)",
                color: "#ffb1b1",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              WhatsApp replies are not syncing right now: {threadSync.error}
            </div>
          )}

          {threadSync.ok && health && !health.graph_ok && (
            <div
              style={{
                padding: "9px 12px",
                background: "rgba(255, 96, 96, 0.10)",
                borderBottom: "1px solid rgba(255, 96, 96, 0.24)",
                color: "#ffb1b1",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              RetainAI is online, but Meta rejected the WhatsApp connection.{" "}
              {health.graph_error || "Check WHATSAPP_TOKEN and WHATSAPP_PHONE_ID in Render, then redeploy."}
            </div>
          )}

          {threadSync.ok && health?.graph_ok && !health?.webhook_last_seen_at && (
            <div
              style={{
                padding: "9px 12px",
                background: "rgba(247, 203, 83, 0.09)",
                borderBottom: "1px solid rgba(247, 203, 83, 0.22)",
                color: "#f7d978",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              Sending is connected, but Meta has not delivered a webhook yet. Confirm the callback URL and the
              WhatsApp messages subscription in Meta Developer settings.
            </div>
          )}

          {threadSync.ok && health?.graph_ok && (!health?.has_app_secret || health?.last_signature_rejected_at) && (
            <div
              style={{
                padding: "9px 12px",
                background: "rgba(255, 96, 96, 0.10)",
                borderBottom: "1px solid rgba(255, 96, 96, 0.24)",
                color: "#ffb1b1",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              Incoming replies are being blocked by webhook security. Ensure META_APP_SECRET is the Meta app secret
              for this WhatsApp app, then redeploy the backend.
            </div>
          )}

          {/* Template controls */}
          {!gate.inside24h && (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                padding: "10px 12px",
                borderBottom: `1px solid ${C.border}`,
                background: C.panel,
              }}
            >
              <div
                style={{
                  width: "100%",
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: 10,
                  alignItems: "center",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: C.text, fontSize: 13, fontWeight: 800 }}>
                    Send approved template
                  </div>
                  <div style={{ color: C.sub, fontSize: 12, marginTop: 3 }}>
                    Required outside the 24-hour WhatsApp session.
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={autofillParams}
                    style={btn("ghost")}
                    title="Autofill common fields"
                    disabled={!hasTemplateParams}
                  >
                    Autofill
                  </button>
                  <button
                    onClick={() => setParamValues(Array.from({ length: expectedParams || 0 }, () => ""))}
                    style={btn("outline")}
                    title="Clear fields"
                    disabled={!hasTemplateParams}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div style={{ width: "100%" }}>
                <select
                  aria-label="Message template"
                  value={`${templateName}|${templateLangUI}`}
                  onChange={(e) => {
                    const [n, l] = e.target.value.split("|");
                    setTemplateName(n);
                    setTemplateLangUI(l);
                    setTimeout(() => refreshWindow(true), 0);
                  }}
                  style={{
                    width: "100%",
                    background: C.bg,
                    color: C.text,
                    border: `1px solid ${C.border}`,
                    borderRadius: 10,
                    padding: "10px 12px",
                    fontSize: 13,
                  }}
                  disabled={templatesLoading}
                >
                  {!templates.find((t) => t.name === templateName && t.languageUI === templateLangUI) && templateName && (
                    <option value={`${templateName}|${templateLangUI}`}>
                      {templateName} ({templateLangUI})
                    </option>
                  )}
                  {templates.map((t) => (
                    <option key={`${t.name}-${t.languageUI}`} value={`${t.name}|${t.languageUI}`}>
                      {t.name} ({t.languageUI}) {t.status === "APPROVED" ? "✓" : "•"}
                    </option>
                  ))}
                </select>
              </div>

              {templatesLoading && (
                <div style={{ width: "100%", color: C.sub, fontSize: 12 }}>Loading templates...</div>
              )}

              {!!templatesError && (
                <div style={{ width: "100%", color: C.danger, fontSize: 12 }}>{templatesError}</div>
              )}

              {!templatesLoading && !templates.length && (
                <div style={{ width: "100%", color: C.sub, fontSize: 12 }}>
                  No templates available yet. Create and approve one in Meta first.
                </div>
              )}

              {!gate.templateApproved && templateName && (
                <div style={{ width: "100%", color: C.danger, fontSize: 12, fontWeight: 700 }}>
                  This template is not approved for sending right now.
                </div>
              )}

              {templateInfoLoading && (
                <div style={{ width: "100%", color: C.sub, fontSize: 12 }}>Loading template details...</div>
              )}

              {!!templateInfoError && (
                <div style={{ width: "100%", color: C.danger, fontSize: 12 }}>{templateInfoError}</div>
              )}

              {!!templateBodyText && (
                <div
                  style={{
                    width: "100%",
                    background: C.bg,
                    border: `1px solid ${C.border}`,
                    borderRadius: 10,
                    padding: "10px 12px",
                  }}
                >
                  <div style={{ color: C.sub, fontSize: 11, marginBottom: 6, fontWeight: 700 }}>
                    Template message
                  </div>
                  <div style={{ color: C.text, fontSize: 13, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>
                    {templateBodyText}
                  </div>
                </div>
              )}

              {hasTemplateParams && (
                <>
                  <div style={{ width: "100%", color: C.text, fontSize: 13, fontWeight: 800, marginTop: 2 }}>
                    Fill the required fields
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: 8,
                      width: "100%",
                    }}
                  >
                    {Array.from({ length: expectedParams }).map((_, i) => (
                      <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <label style={{ fontSize: 12, color: C.sub, fontWeight: 700 }}>
                          {friendlyLabelForKind(paramKinds?.[i], i, templateName)}
                        </label>
                        <input
                          value={paramValues?.[i] ?? ""}
                          onChange={(e) => {
                            const v = e.target.value;
                            setParamValues((prev) => {
                              const next = Array.from({ length: expectedParams }, (_, idx) => prev?.[idx] ?? "");
                              next[i] = v;
                              return next;
                            });
                          }}
                          placeholder={templateExample?.[i] ?? fieldHintForKind(paramKinds?.[i], templateName)}
                          style={{
                            background: C.bg,
                            color: C.text,
                            border: `1px solid ${C.border}`,
                            borderRadius: 10,
                            padding: "10px 12px",
                            fontSize: 13,
                            outline: "none",
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}

              {!!templateBodyText && (
                <div
                  style={{
                    width: "100%",
                    background: C.softer,
                    border: `1px solid ${C.border}`,
                    borderRadius: 10,
                    padding: "10px 12px",
                  }}
                >
                  <div style={{ color: C.sub, fontSize: 11, marginBottom: 6, fontWeight: 700 }}>
                    What the lead will receive
                  </div>
                  <div style={{ color: C.text, fontSize: 13, lineHeight: 1.45, whiteSpace: "pre-wrap" }}>
                    {templatePreview || "Complete the fields above to preview the final message."}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Automation sends panel */}
          {showAutoLog && (
            <div
              style={{
                padding: "8px 12px",
                borderBottom: `1px solid ${C.border}`,
                background: C.soft,
                maxHeight: 160,
                overflowY: "auto",
              }}
            >
              {autoLog.length === 0 ? (
                <div style={{ color: C.sub, fontSize: 12 }}>No automation messages yet for this lead.</div>
              ) : (
                autoLog
                  .slice()
                  .reverse()
                  .map((it, idx) => (
                    <div
                      key={idx}
                      className="ra-keep-grid"
                      style={{
                        display: "grid",
                        gridTemplateColumns: "90px 1fr",
                        gap: 10,
                        padding: "6px 0",
                        borderBottom: idx === autoLog.length - 1 ? "0" : `1px dashed ${C.border}`,
                      }}
                    >
                      <div style={{ color: C.sub, fontSize: 12 }}>
                        {it.channel?.toUpperCase() || "AUTO"} ·{" "}
                        {new Date(it.created_at || Date.now()).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                      <div style={{ color: C.text, fontSize: 13, whiteSpace: "pre-wrap" }}>
                        {htmlToText(it.text || it.subject || it.html || "")}
                      </div>
                    </div>
                  ))
              )}
            </div>
          )}

          {/* Appointment suggestion banner */}
          {suggestion && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 12px",
                borderBottom: `1px solid ${C.border}`,
                background: C.soft,
                flexWrap: "wrap",
              }}
            >
              <span style={{ color: C.accent, fontWeight: 900 }}>Suggested appointment</span>
              <span style={{ color: C.text, fontWeight: 800 }}>
                {formatDateKey(suggestion.date, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}{" "}
                at {formatTimeKey(suggestion.time)}
              </span>
              <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <button
                  style={{ ...btn("primary"), opacity: suggestionSaving ? 0.65 : 1 }}
                  onClick={onConfirmSuggestion}
                  disabled={suggestionSaving}
                >
                  {suggestionSaving ? "Adding…" : "Add to Calendar"}
                </button>
                <button
                  style={btn("ghost")}
                  disabled={suggestionSaving}
                  onClick={() => {
                    markConsumed(suggestion);
                    setSuggestion(null);
                  }}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Thread */}
          <div
            ref={chatRef}
            style={{
              overflowY: "auto",
              padding: "14px 16px",
              backgroundImage:
                "radial-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), radial-gradient(rgba(255,255,255,0.02) 1px, transparent 1px)",
              backgroundSize: "24px 24px, 48px 48px",
              backgroundPosition: "0 0, 12px 12px",
              paddingBottom: 110,
            }}
          >
            {thread.length === 0 && (
              <div style={{ textAlign: "center", color: C.sub, marginTop: 8 }}>
                No messages yet. Say hello 👋
              </div>
            )}
            {thread.map((m, i) => (
              <Bubble
                key={m.id || m.message_id || i}
                from={m.from}
                direction={m.direction}
                text={m.text}
                time={m.time}
                status={m.status}
                renderedTemplate={m._rendered_template}
              />
            ))}
          </div>

          {/* Composer */}
          <div style={{ background: C.panel, borderTop: `1px solid ${C.border}` }}>
            {banner && (
              <div
                style={{
                  padding: "6px 10px",
                  fontSize: 12,
                  color: "#d2b48c",
                  background: "#3a2a18",
                  borderBottom: `1px solid ${C.border}`,
                }}
              >
                {banner?.kind === BUSINESS_PROFILE_REQUIRED ? (
                  <span role="alert">
                    {banner.message}{" "}
                    <a
                      href={BUSINESS_SETTINGS_PATH}
                      style={{ color: "#f7cb53", fontWeight: 700 }}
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
                  </span>
                ) : banner}
              </div>
            )}

            <div style={{ padding: 10 }}>
              {!gate.inside24h && hasTemplateParams && (
                <div
                  style={{
                    marginBottom: 10,
                    color: C.sub,
                    fontSize: 12,
                    lineHeight: 1.4,
                  }}
                >
                  The box below is optional while using a template. It helps AI Reply and autofill.
                </div>
              )}

              <div style={{ display: "flex", gap: 10 }}>
                <textarea
                  rows={3}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder={
                    !toE164
                      ? "No WhatsApp number on this lead"
                      : gate.inside24h
                      ? "Type a message... (Ctrl/⌘ + Enter to send)"
                      : hasTemplateParams
                      ? "Optional notes for AI reply or autofill..."
                      : "Outside 24h — choose an approved template above"
                  }
                  style={{
                    flex: 1,
                    resize: "none",
                    background: C.bg,
                    color: C.text,
                    border: `1px solid ${C.border}`,
                    borderRadius: 12,
                    padding: "12px 14px",
                    fontSize: 15,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                  disabled={!canSendBase}
                  maxLength={2000}
                />

                <button
                  onClick={onDraftAI}
                  disabled={!canSendBase}
                  style={btn("ghost", !canSendBase)}
                  title="Draft from the live conversation"
                >
                  AI Reply
                </button>

                <button
                  onClick={onSend}
                  disabled={!canSendBase || loading || (!gate.inside24h && !templateName)}
                  style={btn("primary", !canSendBase || loading || (!gate.inside24h && !templateName))}
                  title="Send (Ctrl/⌘ + Enter)"
                >
                  {loading ? "Sending..." : "Send"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Pill({ color, text }) {
  return (
    <span
      style={{
        background: "transparent",
        color,
        border: `1px solid ${color}`,
        padding: "6px 10px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 800,
        whiteSpace: "nowrap",
        lineHeight: 1.1,
      }}
    >
      {text}
    </span>
  );
}

function btn(kind, disabled = false) {
  const base = {
    minWidth: 120,
    borderRadius: 999,
    padding: "12px 18px",
    fontWeight: 900,
    cursor: disabled ? "not-allowed" : "pointer",
  };

  if (kind === "primary") {
    return {
      ...base,
      border: 0,
      background: C.accent,
      color: "#1a1a1a",
      opacity: disabled ? 0.7 : 1,
    };
  }

  if (kind === "outline") {
    return {
      ...base,
      background: "transparent",
      color: C.accent,
      border: `2px solid ${C.accent}`,
      opacity: disabled ? 0.7 : 1,
    };
  }

  return {
    ...base,
    border: 0,
    background: C.mutedBlue,
    color: C.text,
    opacity: disabled ? 0.7 : 1,
  };
}

function Bubble({ from, direction, text, time, status, renderedTemplate }) {
  const you = direction === "outbound" || from === "user";
  const safe = cleanAIText(text);

  if (!safe) return null;

  return (
    <div
      style={{
        display: "flex",
        justifyContent: you ? "flex-end" : "flex-start",
        marginBottom: 8,
      }}
    >
      <div
        style={{
          maxWidth: "88%",
          background: you ? C.out : C.in,
          color: C.text,
          border: `1px solid ${C.border}`,
          borderRadius: you ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
          padding: "10px 12px",
          boxShadow: "0 1px 1px rgba(0,0,0,0.25)",
        }}
      >
        <div
          style={{
            fontSize: 10,
            fontWeight: 900,
            color: you ? "#b8decf" : "#f7d978",
            marginBottom: 5,
            textTransform: "uppercase",
            letterSpacing: 0.5,
          }}
        >
          {you ? "You" : "Client"}
        </div>
        {renderedTemplate && (
          <div
            style={{
              fontSize: 11,
              fontWeight: 800,
              color: "#b6d7c8",
              marginBottom: 5,
              textTransform: "uppercase",
              letterSpacing: 0.3,
            }}
          >
            Template message
          </div>
        )}
        <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 15 }}>{safe}</div>
        <div style={{ fontSize: 11, color: C.sub, textAlign: "right", marginTop: 6 }}>
          {time
            ? new Date(time).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : ""}
          {you && status ? ` · ${String(status).replaceAll("_", " ")}` : ""}
        </div>
      </div>
    </div>
  );
}

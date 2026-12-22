// What Messages reads from and writes to WhatsApp text: stored messages, dates
// clients mention, approved templates and their fields. No interface in here.
import { addDaysToDateKey, dayKeyNow, formatDateKey, formatTimeKey, getBrowserTimeZone, timeKeyNow } from "./appointmentDateTime";

// Older rows hold whole objects where the text should be.
function readable(value) {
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
}

const LEGACY_OBJECT = "Legacy message details were not stored correctly.";

/** A stored message as it was written, for reading. Nothing is reworded. */
export function shownText(value) {
  const text = readable(value).trim();
  if (text === "[object Object]") return LEGACY_OBJECT;
  return text.replace(/^\s*\[template:[^\]]+\]\s*/i, "").trim();
}

/** A drafted reply without the subject lines and introductions models add. */
export function cleanAIText(t) {
  let s = readable(t);
  if (s.trim() === "[object Object]") return LEGACY_OBJECT;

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

export const htmlToText = (s) => {
  if (!s) return "";
  let t = String(s);
  t = t.replace(/<br\s*\/?>/gi, "\n");
  t = t.replace(/<\/p>\s*<p>/gi, "\n\n");
  t = t.replace(/<\/?[^>]+>/g, "");
  return t.trim();
};

export const digits = (s = "") => String(s || "").replace(/\D/g, "");

export const FIRSTNAME = (s = "") => String(s).trim().split(/\s+/)[0] || "";
const LOWER = (s = "") => String(s).toLowerCase();

export const toApiLang = (ui) => String(ui || "").replace("-", "_");
export const normApi = (code) => {
  if (!code) return "en";
  const c = String(code).replace("-", "_").trim();
  const p = c.split("_");
  return p.length === 2 ? `${p[0].toLowerCase()}_${p[1].toUpperCase()}` : p[0].toLowerCase();
};
export const toUiLang = (api) => {
  const a = String(api || "").toLowerCase();
  if (!a) return "en";
  return a.startsWith("en") ? "en" : api;
};

export const ping = (name) => window.dispatchEvent(new Event(name));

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

/** `sentAt` is when the client wrote it: "tomorrow" counts from that day. */
export function parseApptFromText(text, timeZone = getBrowserTimeZone(), sentAt = null) {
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
  const wrote = new Date(sentAt || Date.now());
  const now = Number.isNaN(wrote.getTime()) ? new Date() : wrote;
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
export const SUG_KEYS = (email) => ({
  consumed: `msg_suggestions_consumed_${email || "anon"}`,
});
export const AUTO_LOG_KEY = (userEmail, leadId) =>
  `auto_log_${(userEmail || "anon").toLowerCase()}_${String(leadId || "lead")}`;
const TEMPLATE_RENDER_KEY = (userEmail, leadId) =>
  `wa_template_render_cache_${(userEmail || "anon").toLowerCase()}_${String(leadId || "lead")}`;

export const loadJSON = (k, fallback) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
export const saveJSON = (k, obj) => {
  try {
    localStorage.setItem(k, JSON.stringify(obj || {}));
  } catch {}
};

export const sigForSuggestion = (leadId, sug) =>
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

export function inferParamKindsFromBody(bodyText, count, templateName = "") {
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
    // "on {{3}} at {{4}}" is a day and a time, not the business name twice.
    if (/\bon\s*$/.test(ctx.left)) {
      kinds[i - 1] = "date";
      continue;
    }
    if (kinds[i - 2] === "date" && /\}\}\s*at\s*$/.test(ctx.left)) {
      kinds[i - 1] = "time";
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

// What a placeholder written with a name stands for. Any other name keeps its own words and starts empty.
const KIND_OF_NAME = [
  ["lead_name", /^((client|customer|guest|lead)_)?(first_)?name$/],
  ["user_name", /^sender(_name)?$/],
  ["business", /^(business|company|salon)(_name)?$/],
  ["service", /^service(_name)?$/],
  ["date", /^((appointment|booking|visit|call)_)?(date|day)$/],
  ["time", /^((appointment|booking|visit|call)_)?(time|hour)$/],
];
const isNamed = (key) => /\D/.test(key || "");

/** What each field of an approved template holds. Only numbered fields are guessed from the words around them. */
export function paramKinds(bodyText, count, templateName, keys) {
  if (!(keys || []).some(isNamed)) return inferParamKindsFromBody(bodyText, count, templateName);
  return keys.map((key) => KIND_OF_NAME.find(([, names]) => names.test(LOWER(key)))?.[0] || null);
}

function valueForKind(kind, { user, lead, input, suggestion }) {
  switch (kind) {
    case "lead_name":
      return FIRSTNAME(lead?.name) || lead?.name || String(lead?.email || "").split("@")[0] || "there";
    case "user_name":
      return user?.name || "";
    case "provider_name":
      return user?.name || "";
    case "business":
      return user?.business || user?.businessType || "";
    case "details":
      return (input || "").trim();
    case "date":
      return suggestion?.date ? formatDateKey(suggestion.date, { weekday: "long", month: "long", day: "numeric" }) : "";
    case "time":
      return suggestion?.time ? formatTimeKey(suggestion.time, { hour: "numeric" }) : "";
    case "start_time":
      return suggestion?.time ? formatTimeKey(suggestion.time, { hour: "numeric" }) : "";
    case "end_time":
      return "";
    case "location":
      return lead?.location || user?.location || "";
    case "service": // A client's tags are not services: "VIP", "Needs Attention".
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

export function friendlyLabelForKind(kind, i, templateName = "", key = "") {
  const n = LOWER(templateName);

  if (kind === "provider_name") return /technician|tech/.test(n) ? "Technician name" : "Your name";
  if (kind === "date" && /technician|tech|visit/.test(n)) return "Visit date";
  if (kind === "time" && /technician|tech|visit/.test(n)) return "Visit time";
  if (kind === "location" && /technician|tech|visit/.test(n)) return "Visit location";
  if (kind === "date" && /call/.test(n)) return "Call date";
  if (kind === "time" && /call/.test(n)) return "Call time";

  switch (kind) {
    case "lead_name":
      return "Client first name";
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
      return isNamed(key) ? templateTitle(key) : `Field ${i + 1}`;
  }
}

export function fieldHintForKind(kind, templateName = "") {
  const n = LOWER(templateName);

  if (kind === "provider_name") return "Sam";
  if (kind === "date" && /technician|tech|visit/.test(n)) return "Tuesday, May 26";
  if (kind === "time" && /technician|tech|visit/.test(n)) return "2:00 PM";
  if (kind === "location" && /technician|tech|visit/.test(n)) return "123 Main St";
  if (kind === "date" && /call/.test(n)) return "Tuesday, May 26";
  if (kind === "time" && /call/.test(n)) return "7:00 PM";

  switch (kind) {
    case "lead_name":
      return "Maya";
    case "user_name":
      return "Sam";
    case "business":
      return "Northside Hair";
    case "details":
      return "your appointment is confirmed";
    case "date":
      return "Tuesday, May 26";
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
      return "client@example.com";
    case "phone":
      return "(416) 555-0142";
    default:
      return "";
  }
}

/** "Hi {{first_name}}" as "Hi {{1}}". Meta allows both; the keys are the names in the order the server fills them. */
export const numberPlaceholders = (bodyText, keys) =>
  String(bodyText || "").replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (token, key) => {
    const index = (keys || []).indexOf(key);
    return index < 0 ? token : `{{${index + 1}}}`;
  });

/**
 * An approved template cut at its placeholders: [{ text }, { field, value }].
 * The preview and the sent text both come from this, so they always agree.
 */
export function templateParts(bodyText, values = []) {
  const parts = [];
  String(bodyText || "").split(/(\{\{\s*\d+\s*\}\})/).forEach((piece) => {
    const field = /^\{\{\s*(\d+)\s*\}\}$/.exec(piece);
    if (field) {
      const index = Number(field[1]) - 1;
      parts.push({ field: index, value: String(values?.[index] ?? "").trim() });
    } else if (piece) parts.push({ text: piece });
  });
  return parts;
}

export const renderTemplate = (bodyText, values) =>
  templateParts(bodyText, values).map((part) => part.text ?? part.value).join("").trim();

/** "appointment_reminder" as a person would say it. */
export function templateTitle(name) {
  const words = String(name || "").replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "";
}

/** "fr_CA" as "French (Canada)". */
export function languageName(code) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" }).of(String(code || "").replace("_", "-")) || code;
  } catch {
    return code;
  }
}

function parseTemplateEchoText(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  if (/^\[template:[^\]]+\]/i.test(raw)) {
    return { kind: "template_echo", text: raw.replace(/^\[template:[^\]]+\]\s*/i, "") };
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

export function pushTemplateRenderCache(userEmail, leadId, renderedText, meta = {}) {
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

export function normalizeThreadMessages(rawMessages, userEmail, leadId) {
  const list = Array.isArray(rawMessages)
    ? rawMessages.map((m) => ({
        ...m,
        from:
          m?.from ||
          (m?.direction === "outbound" ? "user" : "lead"),
        direction:
          m?.direction ||
          (m?.from === "user" ? "outbound" : "inbound"),
        ...(m?.type === "template" ? { _rendered_template: true } : {}),
      }))
    : [];
  const payloadIndexes = [];

  list.forEach((m, idx) => {
    const parsed = parseTemplateEchoText(m?.text);
    if (parsed?.kind === "template_echo" && parsed.text) list[idx] = { ...m, text: parsed.text, _rendered_template: true };
    else if (parsed) payloadIndexes.push({ idx, parsed });
  });

  if (!payloadIndexes.length) {
    return list.filter((m) => shownText(m?.text) || m?.from === "lead");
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
    return Boolean(shownText(m?.text)) || m?.from === "lead";
  });
}

export function buildConversationHistory(thread, maxItems = 8) {
  return (Array.isArray(thread) ? thread : [])
    .slice(-maxItems)
    .map((m) => ({
      role: m?.from === "user" ? "business" : "lead",
      text: cleanAIText(m?.text || ""),
      time: m?.time || "",
    }))
    .filter((m) => m.text);
}

export function latestLeadSignal(thread) {
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i]?.from === "lead") {
      return `${thread[i]?.time || ""}|${cleanAIText(thread[i]?.text || "")}`;
    }
  }
  return "";
}

export function stripGreetingIfNeeded(text, recentBusinessText = "") {
  let out = String(text || "").trim();
  const recent = String(recentBusinessText || "").trim().toLowerCase();

  const hadRecentGreeting = /^(hi|hey|hello)\b/i.test(recent);
  if (hadRecentGreeting) {
    out = out.replace(/^(hi|hey|hello)\s+[a-z0-9'’._-]+[!,.:\-\s]*/i, "");
    out = out.replace(/^(hi|hey|hello)[!,.:\-\s]*/i, "");
  }

  return out.trim();
}

export function quickSuggestionFromInbound(text, leadName) {
  const inbound = String(text || "").trim();
  if (!inbound) return "";

  const name = FIRSTNAME(leadName) || "there";
  const t = inbound.toLowerCase();

  if (/(resched|reschedule|move|another time|tomorrow|next week|what time)/i.test(t)) {
    return `No problem at all. What time works best for you?`;
  }
  if (/(confirm|confirmed|okay sounds good|sounds good|works for me|perfect|see you then)/i.test(t)) {
    return `Perfect, you're all set. Let me know if you need anything before then.`;
  }
  if (/(price|cost|how much|quote)/i.test(t)) {
    return `Of course. Tell me what service you're looking for and I’ll send the details over.`;
  }
  if (/(thanks|thank you)/i.test(t)) {
    return `You’re very welcome, ${name}!`;
  }
  return `Sounds good.`;
}

export function buildSmartAutofillValues(expectedParams, paramKinds, context) {
  return Array.from({ length: expectedParams }, (_, idx) => {
    const kind = paramKinds?.[idx];
    return valueForKind(kind, context) || "";
  });
}

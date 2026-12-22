// src/components/Automations.jsx
import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DialogTitle } from "@headlessui/react";
import { LuArrowLeft, LuChevronDown, LuPlus } from "react-icons/lu";
import { mayHoldDrafts } from "../businessProfile";
import { AUTOMATION_DRAFT } from "../clientCache";
import { prefersCalm } from "../motion";
import AppDialog from "./AppDialog";
import api from "./AutomationsService";
import { messagesOf, twinsOn } from "./automationsOn";
import FlipScope from "./FlipScope";
import { useNotify } from "./Notices";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./Automations.css";

/* -------------------- UI PRIMITIVES -------------------- */
/** A label, its control and a hint, tied together for screen readers. */
function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      {React.cloneElement(children, { id, "aria-describedby": hint ? `${id}-hint` : undefined })}
      {hint ? <p className="ui-hint" id={`${id}-hint`}>{hint}</p> : null}
    </div>
  );
}

/** A number that can be cleared and typed again without snapping back. Whole, unless `fractions` count too. */
function NumberField({ label, hint, value, min = 1, max, fractions, onChange }) {
  const [typed, setTyped] = useState(null);
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        inputMode={fractions ? "decimal" : "numeric"}
        step={fractions ? "any" : undefined}
        className="product-input au-number"
        min={min}
        max={max}
        value={typed ?? value}
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          // The server reads triggers, look-backs and limits as whole numbers. A wait can be part of a day or an hour.
          const amount = fractions ? Number(text) : Math.trunc(Number(text));
          if (text !== "" && amount >= min) onChange(max ? Math.min(amount, max) : amount);
        }}
        onBlur={() => setTyped(null)}
      />
    </Field>
  );
}

/** On or off, in words as well as by position. While `busy` it waits without losing the keyboard's place. */
function Switch({ checked, onChange, label, describedBy, busy }) {
  return (
    <label className="au-switch">
      <span aria-hidden="true">{checked ? "On" : "Off"}</span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        aria-describedby={describedBy}
        aria-checked={!!checked}
        checked={!!checked}
        aria-disabled={busy || undefined}
        onChange={(event) => { if (!busy) onChange(event.target.checked); }}
      />
    </label>
  );
}

/** What went wrong, next to what was pressed, and never under the edge of the screen. */
function Problem({ children }) {
  const line = useRef(null);
  useEffect(() => { line.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  return <p className="au-problem" role="alert" ref={line}>{children}</p>;
}

/** Asks before something that cannot be taken back. `ask` stays set while the dialog leaves. */
function Confirm({ open, ask, onClose }) {
  return (
    <AppDialog open={open} onClose={onClose}>
      <div className="ui-dialog-head">
        <DialogTitle as="h2">{ask?.title}</DialogTitle>
      </div>
      <p className="au-ask">{ask?.text}</p>
      <div className="ui-actions">
        <button
          type="button"
          className={`product-button ${ask?.danger ? "danger" : "primary"}`}
          onClick={() => {
            if (!open) return;
            onClose();
            ask.run();
          }}
        >
          {ask?.yes}
        </button>
        <button type="button" className="product-button" data-autofocus onClick={onClose}>{ask?.no || "Cancel"}</button>
      </div>
    </AppDialog>
  );
}

/* -------------------- WORDS -------------------- */
const count = (n, word) => `${n} ${word}${Number(n) === 1 ? "" : "s"}`;
const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const asSentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const ended = (text) => (/[.!?”]$/.test(text) ? text : `${text}.`);

function when(value) {
  const date = new Date(value);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
}

/** "20:00" the way this browser writes the time. */
function clock(time) {
  const date = new Date(`2000-01-01T${time}`);
  return Number.isNaN(date.getTime()) ? time : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const TRIGGERS = [
  {
    type: "no_reply",
    label: "A client goes quiet",
    sentence: (trigger) => `When a client has been quiet for ${count(trigger.days || 3, "day")}`,
    field: { key: "days", value: 3, label: "How many days with no reply?" },
  },
  {
    type: "new_lead",
    label: "A new client is added",
    sentence: () => "When a new client is added",
    field: { key: "within_hours", value: 24, label: "Treat as a new client for how many hours?" },
    note: "Clients you import and requests from your website do not start it.",
  },
  {
    type: "appointment_reminder",
    label: "It is the day before a booking",
    sentence: () => "The day before a booking",
  },
  {
    type: "appointment_no_show",
    label: "A client misses a booking",
    sentence: () => "When a client misses a booking",
  },
  {
    type: "appointment_completed",
    label: "A booking is completed",
    sentence: () => "After a completed booking",
    field: { key: "within_days", value: 2, max: 90, label: "Run for bookings completed within how many days?" },
  },
];

function triggerSentence(trigger) {
  if (!trigger?.type) return "";
  return TRIGGERS.find((item) => item.type === trigger.type)?.sentence(trigger) || asSentence(trigger.type.replaceAll("_", " "));
}
// Under the heading "When it starts" the sentence does not say "When" again.
const triggerDetail = (trigger) => asSentence(triggerSentence(trigger).replace(/^When /, ""));

const isCheck = (step) => step?.type === "if_no_reply" || step?.type === "if_no_booking";
const checkedFor = (step) => (step.type === "if_no_reply" ? "reply" : "booking");

// One step as part of a sentence: "wait 2 days", "send an email if there was no
// reply in the last 2 days". A check looks back over those days; it does not wait.
const lastDays = (step) => (Number(step.within_days || 2) === 1 ? "the last day" : `the last ${step.within_days || 2} days`);
function stepWords(step) {
  if (isCheck(step)) {
    const then = (step.then || []).map(stepWords);
    return then.length
      ? `${listed(then)} if there was no ${checkedFor(step)} in ${lastDays(step)}`
      : `check for a ${checkedFor(step)} in ${lastDays(step)}`;
  }
  switch (step?.type) {
    case "wait": {
      const time = [[step.days, "day"], [step.hours, "hour"], [step.minutes, "minute"]]
        .filter(([amount]) => Number(amount) > 0)
        .map(([amount, unit]) => count(amount, unit));
      return time.length ? `wait ${listed(time)}` : "wait, with no time set";
    }
    case "ai_draft":
      return "draft a message with AI";
    case "send_email":
      return "send an email";
    case "send_whatsapp":
      return "send a WhatsApp message";
    case "push_owner":
      return "notify the owner";
    case "add_tag":
      return `add the tag “${step.tag || "Needs Attention"}”`;
    default:
      return String(step?.type || "step").replaceAll("_", " ");
  }
}

const stepTitle = (step) => (isCheck(step)
  ? `If no ${checkedFor(step)} in ${lastDays(step)}`
  : asSentence(stepWords(step)));

const READABLE = {
  "{{lead.first_name}}": "[first name]",
  "{{lead.full_name}}": "[full name]",
  "{{business_name}}": "[business name]",
  "{{booking_link}}": "[booking link]",
  "{{appointment_time}}": "[booking time]",
  "{{last_ai_text}}": "[AI draft]",
};
const readable = (text) => String(text || "").replace(/\{\{[^{}]+\}\}/g, (code) => READABLE[code] || code);
// Messages are written as "Hi [first name]" and saved with the codes the server fills in.
const CODES = Object.fromEntries(Object.entries(READABLE).map(([code, words]) => [words.toLowerCase(), code]));
const coded = (text) => text.replace(/\[[^[\]]+\]/g, (words) => CODES[words.toLowerCase()] || words);

// The second line under a closed step: what it says, or what it leads to.
function stepDetail(step) {
  if (isCheck(step)) return step.then?.length ? asSentence(listed(step.then.map(stepWords))) : "Nothing happens yet";
  if (step.type === "send_email") return readable(step.subject) || "No subject";
  if (step.type === "send_whatsapp") return readable(step.text);
  if (step.type === "push_owner") return step.title || "";
  return "";
}

// What a client would read first. Two templates can take the same steps and
// say different things.
function firstMessage(steps) {
  for (const step of steps || []) {
    const text = step.type === "send_email" ? step.subject
      : step.type === "send_whatsapp" ? step.text
        : isCheck(step) ? firstMessage(step.then) : "";
    if (text) return readable(text);
  }
  return "";
}

function flowSentence(flow) {
  const starts = triggerSentence(flow?.trigger);
  const steps = (flow?.steps || []).map(stepWords);
  const does = steps.length > 1 ? `${steps.slice(0, -1).join(", ")}, then ${steps[steps.length - 1]}` : steps[0];
  if (!starts) return does ? `${asSentence(does)}.` : "Nothing set up yet.";
  return does ? `${starts}, ${does}.` : `${starts}. No steps yet.`;
}

/** Asked before the same client can hear from two automations at once. `flow` would run beside `twins`. */
function twinQuestion(flow, twins, run) {
  const names = listed(twins.map((twin) => `“${twin.name}”`));
  const byEmail = [flow, ...twins].every((item) => messagesOf(item.steps).includes("send_email"));
  return {
    title: flow.enabled ? "Keep both on?" : "Turn this on too?",
    text: `${names} ${twins.length > 1 ? "are" : "is"} already on. ${triggerSentence(flow.trigger)}, the same client can get ${byEmail ? "an email" : "a message"} from each.`,
    yes: flow.enabled ? "Save anyway" : "Turn on anyway",
    no: flow.enabled ? "Keep editing" : "Keep it off",
    run,
  };
}

function howManyOn(flows) {
  const on = flows.filter((flow) => flow.enabled).length;
  if (flows.length === 1) return on ? "Your automation is on" : "Your automation is off";
  if (!on) return `None of your ${flows.length} automations are on`;
  return on === flows.length ? `All ${on} automations are on` : `${on} of ${flows.length} automations are on`;
}

// The server's own wording, in the words the rest of the page uses.
const SERVER_WORDS = [
  [/^lead[ _]not[ _]found\b.*$/i, "No client has that email address. Check the spelling, or add it to the client first."],
  [/^not_found$/, "This automation no longer exists. Reload to see the current list."],
  [/^.*(failed to fetch|load failed|networkerror|network request failed).*$/i, "RetainAI could not be reached. Check your connection and try again."],
  [/\bWhatsApp templates could not be verified\b.*$/s, "Your WhatsApp templates could not be checked. Try again shortly."],
  [/ -> step /g, "."],
  [/^Complete the automation profile settings\.$/, "Add your business name and booking link in Automations, under Settings."],
  [/^Customer (?=has |opted )/, "The client "],
  [/\bCustomer\b/g, "Client"],
  [/\bcustomer\b/g, "client"],
  [/\bappointment\b/g, "booking"],
];
const plain = (text) => SERVER_WORDS.reduce((words, [from, to]) => words.replace(from, to), String(text || ""));
const unfinishedWords = (before, issues) => `${before}: ${issues.map((issue, at) => (at ? asSentence(issue) : issue)).join(" ")}`;
function reasonOf(error, before = "Before turning this on") {
  const issues = error?.data?.validation_errors;
  return plain(issues?.length ? unfinishedWords(before, issues) : error?.message || error);
}

// Ready-made names arrive as "Salon · Rebook after service".
const TEMPLATE_NAMES = {
  "Customer Re-engagement (7-day)": "Check in after a quiet week",
  "No-show Follow-up": "Follow up after a missed booking",
  "New Customer Welcome (3-touch)": "Welcome a new client",
  "Day-before appointment reminder": "Day-before booking reminder",
  "Post-appointment review": "Ask how the visit went",
  "Post-visit review": "Ask how the visit went",
};
function templateName(template) {
  const [group, name] = String(template?.name || "Automation").split(" · ");
  const own = name || group;
  return { group: name ? group : "", name: TEMPLATE_NAMES[own] || own };
}

/* -------------------- HELPERS -------------------- */
// A new automation has its id before it is first saved, so saving it again never makes a second one.
const newFlowId = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : `flow_${Date.now()}_${Math.random().toString(36).slice(2)}`);

function normalizeFlow(flow, userEmail) {
  return {
    id: flow?.id || newFlowId(),
    owner: (flow?.owner || userEmail || "").toLowerCase(),
    name: flow?.name || "Untitled Automation",
    enabled: !!flow?.enabled,
    trigger: flow?.trigger || { type: "" },
    steps: Array.isArray(flow?.steps) ? flow.steps : [],
    caps: {
      per_lead_per_day: Number(flow?.caps?.per_lead_per_day ?? 1),
      respect_quiet_hours: flow?.caps?.respect_quiet_hours !== false,
    },
    auto_stop_on_reply: flow?.auto_stop_on_reply !== false,
  };
}

function buildEmptyFlow(userEmail) {
  return normalizeFlow(
    {
      id: undefined,
      owner: userEmail,
      name: "Untitled Automation",
      enabled: false,
      trigger: { type: "" },
      steps: [],
      caps: { per_lead_per_day: 1, respect_quiet_hours: true },
      auto_stop_on_reply: true,
    },
    userEmail
  );
}

const WA_DEFAULT_PARAM_TOKENS = [
  "{{lead.first_name}}",
  "{{business_name}}",
  "{{booking_link}}",
  "{{last_ai_text}}",
];

const WA_PARAM_TOKEN_OPTIONS = [
  { label: "First name", value: "{{lead.first_name}}" },
  { label: "Full name", value: "{{lead.full_name}}" },
  { label: "Business", value: "{{business_name}}" },
  { label: "Booking link", value: "{{booking_link}}" },
  { label: "AI message", value: "{{last_ai_text}}" },
];

function splitParams(value) {
  if (Array.isArray(value)) {
    return value.map((item) => (item == null ? "" : String(item).trim()));
  }
  if (!value) return [];
  return String(value)
    .split(",")
    .map((item) => item.trim());
}

function resizeParamValues(value, count, useDefaults = false) {
  const next = splitParams(value).slice(0, count);
  while (next.length < count) {
    const index = next.length;
    next.push(useDefaults ? WA_DEFAULT_PARAM_TOKENS[index] || "" : "");
  }
  return next;
}

function normalizeWATemplates(raw) {
  if (!Array.isArray(raw)) return [];
  const byName = {};

  const addLanguage = (name, source = {}) => {
    const code =
      source.code ||
      source.normalized_language ||
      source.language ||
      "";
    if (!name || !code) return;

    byName[name] = byName[name] || { name, languages: [] };

    const metadata = {
      code,
      status: String(source.status || "APPROVED").toUpperCase(),
      category: source.category || "",
      body_params: Number(
        source.body_param_count ?? source.body_params ?? 0
      ),
      body_text: source.body_text || "",
      body_param_keys: Array.isArray(source.body_param_keys)
        ? source.body_param_keys.map(String)
        : [],
      body_example_params: Array.isArray(source.body_example_params)
        ? source.body_example_params.map((item) => String(item))
        : [],
      parameter_format: source.parameter_format || "POSITIONAL",
      supported_by_automations: source.supported_by_automations !== false,
      unsupported_reason: source.unsupported_reason || "",
    };

    const existingIndex = byName[name].languages.findIndex(
      (language) => language.code === code
    );
    if (existingIndex >= 0) {
      byName[name].languages[existingIndex] = metadata;
    } else {
      byName[name].languages.push(metadata);
    }
  };

  raw.forEach((item) => {
    if (typeof item === "string") {
      byName[item] = byName[item] || { name: item, languages: [] };
      return;
    }

    const name = item?.name || "";
    if (!name) return;

    if (Array.isArray(item.languages)) {
      item.languages.forEach((language) => addLanguage(name, language));
    } else {
      addLanguage(name, item);
    }
  });

  Object.values(byName).forEach((template) => {
    template.languages.sort((a, b) => {
      if (a.supported_by_automations !== b.supported_by_automations) {
        return a.supported_by_automations ? -1 : 1;
      }
      if (a.status !== b.status) return a.status === "APPROVED" ? -1 : 1;
      return a.code.localeCompare(b.code);
    });
  });

  return Object.values(byName).sort((a, b) => a.name.localeCompare(b.name));
}

function collectWhatsAppTemplateIssues(flow, whatsApp) {
  const templates = normalizeWATemplates(whatsApp.items);
  const issues = [];

  // Numbered as in the builder: the first step inside step 2 is step 2.1.
  const inspectSteps = (steps, path = "") => {
    (Array.isArray(steps) ? steps : []).forEach((step, index) => {
      const label = `step ${path}${index + 1}`;

      if (step?.type === "send_email" && !step.body?.trim() && (step.body !== undefined || !step.html?.trim())) {
        issues.push(`${label}: write the email message.`);
      }

      if (step?.type === "send_whatsapp") {
        const config = step.template || {};
        if (!config.name) {
          issues.push(`${label}: select an approved WhatsApp template fallback.`);
        } else if (whatsApp.state === "failed") {
          issues.push(`${label}: your WhatsApp templates could not be checked. Try again shortly.`);
        } else if (whatsApp.state === "ready") {
          const template = templates.find((item) => item.name === config.name);
          const language =
            template?.languages.find((item) => item.code === config.language) ||
            template?.languages[0];

          if (!template || !language) {
            issues.push(`${label}: template “${config.name}” is no longer available.`);
          } else if (!language.supported_by_automations) {
            issues.push(
              `${label}: template “${config.name}” needs ${
                language.unsupported_reason || "unsupported dynamic components"
              }.`
            );
          } else {
            const values = resizeParamValues(config.params, language.body_params);
            if (values.length !== language.body_params) {
              issues.push(
                `${label}: template “${config.name}” expects ${language.body_params} parameter(s).`
              );
            } else if (values.some((value) => !String(value || "").trim())) {
              issues.push(`${label}: complete every template parameter mapping.`);
            }
          }
        }
      }

      if (Array.isArray(step?.then)) {
        inspectSteps(step.then, `${path}${index + 1}.`);
      }
    });
  };

  inspectSteps(flow?.steps || []);
  return issues;
}

// `drafted` says whether an AI draft exists by the time this step runs.
function buildDefaultStep(type, drafted) {
  switch (type) {
    case "ai_draft":
      return { type: "ai_draft" };
    case "send_whatsapp":
      return {
        type: "send_whatsapp",
        text: drafted ? "{{last_ai_text}}" : "Hi {{lead.first_name}}, would you like help choosing a time for your next visit? {{booking_link}}",
      };
    case "send_email":
      return {
        type: "send_email",
        subject: "Checking in from {{business_name}}",
        body:
          "Hi {{lead.first_name}},\n\nI wanted to see whether you have any questions or would like help with your next visit. You can choose a time here: {{booking_link}}\n\nBest,\n{{business_name}}",
      };
    case "wait":
      return { type: "wait", hours: 24 };
    case "if_no_reply":
      return { type: "if_no_reply", within_days: 2, then: [] };
    case "if_no_booking":
      return { type: "if_no_booking", within_days: 2, then: [] };
    case "push_owner":
      return { type: "push_owner", title: "Client follow-up", message: "This client may benefit from a personal call." };
    case "add_tag":
      return { type: "add_tag", tag: "Needs Attention" };
    default:
      return { type };
  }
}

const STEP_ACTION_LABELS = {
  wait: "Wait",
  ai_draft: "Draft with AI",
  send_email: "Send email",
  send_whatsapp: "Send WhatsApp",
  if_no_reply: "Check for no reply",
  if_no_booking: "Check for no booking",
  push_owner: "Notify owner",
  add_tag: "Add tag",
};

const STEP_DESCRIPTIONS = {
  send_email: "Write a message for the client.",
  send_whatsapp: "Send a message or an approved template.",
  wait: "Leave time before the next action.",
  ai_draft: "Prepare a draft for a later message step.",
  if_no_reply: "Add actions that run if there is still no reply.",
  if_no_booking: "Add actions that run if nothing is booked.",
  push_owner: "Send the owner a reminder to follow up.",
  add_tag: "Mark the client's record so you can find it.",
};

/** The server does not send a message that needs the booking link while there is none. */
const BookingLink = createContext({ missing: false, add: null });
const WANTS_LINK = /booking link in Automations, under Settings/i;
/** Nor an email while the business has no mailing address. `add` opens the place to write it. */
const MailingAddress = createContext({ missing: false, add: null });
const WANTS_ADDRESS = /business mailing address in Settings/i;
// An AI draft includes the booking link, except after these triggers.
const DRAFTS_WITHOUT_LINK = ["new_lead", "appointment_completed"];

function needsLink(step, path, { steps = [], trigger }) {
  if (step?.type !== "send_email" && step?.type !== "send_whatsapp") return false;
  const words = JSON.stringify([step.subject, step.body || step.html, step.text, step.template]);
  if (words.includes("{{booking_link}}")) return true;
  // A WhatsApp message left empty sends the draft.
  const sendsDraft = words.includes("{{last_ai_text}}") || (step.type === "send_whatsapp" && !step.text?.trim());
  return sendsDraft && Boolean(trigger?.type) && !DRAFTS_WITHOUT_LINK.includes(trigger.type) && draftedBefore(steps, path);
}

const stepsWhere = (flow, wanted, steps = flow.steps || [], inside = "") => steps.flatMap((step, index) => {
  const path = `${inside}${index + 1}`;
  return [...(wanted(step, path, flow) ? [path] : []), ...stepsWhere(flow, wanted, step?.then || [], `${path}.`)];
});
const stepsNeedingLink = (flow) => stepsWhere(flow, needsLink);
const emailSteps = (flow) => stepsWhere(flow, (step) => step?.type === "send_email");
const stepsNamed = (places) => `Step${places.length > 1 ? "s" : ""} ${listed(places)}`;

function AddLink({ className = "ui-link" }) {
  const { add } = useContext(BookingLink);
  return add ? <button type="button" className={className} onClick={() => add()}>Add booking link</button> : null;
}

function AddAddress({ className = "ui-link" }) {
  const { add } = useContext(MailingAddress);
  return add ? <button type="button" className={className} onClick={() => add()}>Add mailing address</button> : null;
}

function publicationIssues(flow, whatsApp, bookingLink, noAddress) {
  const issues = [];
  if (!flow.name?.trim()) issues.push("Give this automation a name.");
  if (!flow.trigger?.type) issues.push("Choose a trigger.");
  if (!flow.steps?.length) issues.push("Add at least one step.");
  const unsigned = noAddress ? emailSteps(flow) : [];
  if (unsigned.length) issues.push(`add your business mailing address in Settings, under Profile. ${stepsNamed(unsigned)} cannot be sent without it.`);
  const unlinked = bookingLink ? [] : stepsNeedingLink(flow);
  if (unlinked.length) issues.push(`add your booking link in Automations, under Settings. ${stepsNamed(unlinked)} cannot be sent without it.`);
  return [...issues, ...collectWhatsAppTemplateIssues(flow, whatsApp)];
}

function cloneTemplateToFlow(template, userEmail) {
  const f = JSON.parse(JSON.stringify(template || {}));
  delete f.id;
  f.enabled = false;
  f.owner = userEmail;
  f.name = templateName(template).name;
  return normalizeFlow(f, userEmail);
}

function emailText(html) {
  if (!html) return "";
  const template = document.createElement("template");
  template.innerHTML = html;
  const content = template.content;
  content.querySelectorAll("style,script").forEach((node) => node.remove());
  content.querySelectorAll("a[href]").forEach((link) => link.append(" " + link.getAttribute("href")));
  content.querySelectorAll("br,p,div,li").forEach((node) => node.after(node.tagName === "P" ? "\n\n" : "\n"));
  return content.textContent.trim();
}

/* -------------------- STEP FIELDS -------------------- */
const INSERTS = [
  ["First name", "{{lead.first_name}}"],
  ["Business name", "{{business_name}}"],
  ["Booking link", "{{booking_link}}"],
  ["AI draft", "{{last_ai_text}}"],
];

/** The builder around a step: every step in order, and what to do when a nested one goes. */
const Sequence = createContext({ steps: [], onRemoved: () => {} });

// Is there a draft for this message to use? Steps run from the top, and a
// check runs the steps inside it before the next one.
function draftedBefore(steps, path) {
  const order = [];
  const walk = (items, prefix) => items.forEach((item, index) => {
    order.push([`${prefix}${index + 1}`, item.type]);
    walk(item.then || [], `${prefix}${index + 1}.`);
  });
  walk(steps, "");
  const at = order.findIndex(([place]) => place === path);
  return order.slice(0, at < 0 ? order.length : at).some(([, type]) => type === "ai_draft");
}

function Inserts({ onInsert, booking }) {
  return (
    <div className="au-inserts" role="group" aria-label="Insert into the message">
      <span aria-hidden="true">Insert</span>
      {(booking ? [...INSERTS, ["Booking time", "{{appointment_time}}"]] : INSERTS).map(([name, token]) => (
        <button key={token} type="button" className="product-button quiet" onClick={() => onInsert(token)}>{name}</button>
      ))}
    </div>
  );
}

/** What fills one numbered gap in an approved template. */
function TemplateGap({ name, example, value, onChange }) {
  const known = WA_PARAM_TOKEN_OPTIONS.some((option) => option.value === value);
  const [own, setOwn] = useState(Boolean(value) && !known);
  const writing = own && !known;
  return (
    <div className="au-gap">
      <Field label={`Fill {{${name}}} with`} hint={example ? `Example: ${example}` : ""}>
        <select
          className="product-input"
          value={writing ? "own" : value}
          onChange={(event) => {
            const next = event.target.value;
            setOwn(next === "own");
            onChange(next === "own" ? "" : next);
          }}
        >
          <option value="">Choose…</option>
          {WA_PARAM_TOKEN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          <option value="own">Other text</option>
        </select>
      </Field>
      {writing ? (
        <Field label={`Text for {{${name}}}`}>
          <input className="product-input" value={readable(value)} onChange={(event) => onChange(coded(event.target.value))} />
        </Field>
      ) : null}
    </div>
  );
}

/** "en_US" as "American English", in this browser's language. */
function languageName(code) {
  try {
    return new Intl.DisplayNames(undefined, { type: "language" }).of(code.replace("_", "-")) || code;
  } catch {
    return code;
  }
}

function WhatsAppTemplate({ step, set, whatsApp, unlinked }) {
  const templates = useMemo(() => normalizeWATemplates(whatsApp.items), [whatsApp.items]);
  const waTpl = step.template || {};
  const setTpl = (patch) => set({ template: { ...waTpl, ...patch } });

  const selectedTpl = templates.find((item) => item.name === waTpl.name) || null;
  const language = selectedTpl
    ? selectedTpl.languages.find((item) => item.code === waTpl.language) || selectedTpl.languages[0] || null
    : null;
  const gaps = Number(language?.body_params || 0);
  const values = resizeParamValues(waTpl.params, gaps);
  const filled = values.filter((value) => String(value || "").trim()).length;
  const supported = language?.supported_by_automations !== false;

  const selectTemplate = (name) => {
    if (!name) {
      set({ template: undefined });
      return;
    }
    const template = templates.find((item) => item.name === name);
    const best = template?.languages.find((item) => item.supported_by_automations) || template?.languages[0] || null;
    setTpl({
      name,
      language: best?.code || "en_US",
      params: resizeParamValues([], Number(best?.body_params || 0), true),
    });
  };
  const selectLanguage = (code) => {
    const next = selectedTpl?.languages.find((item) => item.code === code);
    setTpl({ language: code, params: resizeParamValues(waTpl.params, Number(next?.body_params || 0), true) });
  };

  return (
    <div className="au-template">
      <h4>Approved template</h4>
      <p className="ui-hint">
        WhatsApp only delivers a template that Meta has approved when the client has not messaged you in the last 24 hours.
        Choose one before you turn this automation on.
      </p>

      {whatsApp.state === "loading" ? <p className="ui-hint">Checking your approved templates…</p> : null}
      {whatsApp.state === "failed" ? (
        <div className="ui-notice bad">
          <span>Your WhatsApp templates could not be loaded. Check the WhatsApp connection in Settings, Integrations.</span>
          <button type="button" className="product-button" onClick={whatsApp.retry}>Try again</button>
        </div>
      ) : null}
      {whatsApp.state === "ready" && !templates.length ? (
        <p className="ui-notice bad">
          No approved WhatsApp templates were found. Check the WhatsApp connection in Settings, Integrations, and that your templates are approved in Meta.
        </p>
      ) : null}

      {templates.length || waTpl.name ? (
        <div className="au-pair">
          <Field label="Template">
            <select className="product-input" value={waTpl.name || ""} onChange={(event) => selectTemplate(event.target.value)}>
              <option value="">Select an approved template…</option>
              {waTpl.name && !selectedTpl ? <option value={waTpl.name}>{waTpl.name} (not found)</option> : null}
              {templates.map((template) => <option key={template.name} value={template.name}>{template.name}</option>)}
            </select>
          </Field>
          {selectedTpl ? (
            <Field label="Language">
              <select className="product-input" value={language?.code || ""} onChange={(event) => selectLanguage(event.target.value)}>
                {selectedTpl.languages.map((item) => (
                  <option key={item.code} value={item.code}>
                    {languageName(item.code)}{item.supported_by_automations ? "" : " (needs advanced setup)"}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
      ) : null}

      {language ? (
        <>
          {!supported ? (
            <p className="ui-notice bad">
              This template needs {language.unsupported_reason || "advanced header or button parameters"}. Choose a template with text only.
            </p>
          ) : null}
          <figure className="au-approved">
            <figcaption>Approved wording{language.category ? <span>Approved by Meta as {language.category.toLowerCase()}</span> : null}</figcaption>
            <blockquote>{language.body_text || "This template has no preview."}</blockquote>
          </figure>
          {values.map((value, index) => (
            <TemplateGap
              key={`${waTpl.name}_${language.code}_${index}`}
              name={language.body_param_keys?.[index] || String(index + 1)}
              example={language.body_example_params?.[index] || ""}
              value={value}
              onChange={(text) => setTpl({ params: values.map((current, at) => (at === index ? text : current)) })}
            />
          ))}
          <p className={`au-ready${supported && filled === gaps && !unlinked ? " is-ready" : ""}`}>
            {!supported ? "Choose another template before you turn this automation on."
              : filled === gaps ? `${gaps ? `All ${count(gaps, "gap")} filled in.` : "Nothing to fill in."}${unlinked ? "" : " This step is ready."}`
                : `${filled} of ${gaps} filled in. Finish them before you turn this automation on.`}
            {supported && filled < gaps ? (
              <button type="button" className="ui-link" onClick={() => setTpl({ params: resizeParamValues([], gaps, true) })}>Use the usual details</button>
            ) : null}
          </p>
        </>
      ) : null}
    </div>
  );
}

function StepFields({ step, onChange, path, trigger, whatsApp }) {
  const message = useRef(null);
  const { steps } = useContext(Sequence);
  const unlinked = useContext(BookingLink).missing && needsLink(step, path, { steps, trigger });
  const unsigned = useContext(MailingAddress).missing && step.type === "send_email";
  const set = (patch) => {
    const next = edited(step, patch);
    if (step.type === "send_email" && "body" in patch) delete next.html;
    onChange(next);
  };
  const insert = (token, key) => {
    const box = message.current;
    if (!box) return;
    const words = READABLE[token];
    const [start, end] = [box.selectionStart ?? box.value.length, box.selectionEnd ?? box.value.length];
    set({ [key]: coded(box.value.slice(0, start) + words + box.value.slice(end)) });
    // Put the cursor after what was inserted, once React has written it.
    window.requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(start + words.length, start + words.length);
    });
  };
  const noDraft = (text) => (String(text || "").includes("{{last_ai_text}}") && !draftedBefore(steps, path) ? (
    <p className="au-problem">[AI draft] is empty here: no “Draft with AI” step comes before this one.</p>
  ) : null);
  const noLink = (
    <>
      {unsigned ? <p className="au-problem">Emails to clients must show your business mailing address, and none is saved yet. <AddAddress /></p> : null}
      {unlinked ? <p className="au-problem">This message needs your booking link, and you have not added one yet. <AddLink /></p> : null}
    </>
  );
  const inserts = (key) => <Inserts onInsert={(token) => insert(token, key)} booking={trigger?.type === "appointment_reminder"} />;

  if (step.type === "wait") {
    return (
      <div className="au-times">
        <NumberField fractions label="Days" min={0} value={step.days || 0} onChange={(days) => set({ days })} />
        <NumberField fractions label="Hours" min={0} value={step.hours || 0} onChange={(hours) => set({ hours })} />
        <NumberField fractions label="Minutes" min={0} value={step.minutes || 0} onChange={(minutes) => set({ minutes })} />
      </div>
    );
  }

  if (step.type === "ai_draft") {
    return (
      <p className="au-text">
        RetainAI writes a message for this client. To send it, put “AI draft” in a later message step.
        It goes out as written, without you reading it first.
      </p>
    );
  }

  if (step.type === "send_email") {
    return (
      <>
        <Field label="Email subject">
          <input className="product-input" value={readable(step.subject)} onChange={(event) => set({ subject: coded(event.target.value) })} />
        </Field>
        <Field label="Email body">
          <textarea
            ref={message}
            className="product-input"
            rows={7}
            value={readable(step.body ?? emailText(step.html))}
            onChange={(event) => set({ body: coded(event.target.value) })}
          />
        </Field>
        {inserts("body")}
        {noDraft(step.body ?? step.html)}
        {noLink}
        <p className="ui-hint">Only sent to clients whose permission to email is on record.</p>
      </>
    );
  }

  if (step.type === "send_whatsapp") {
    return (
      <>
        <Field label="WhatsApp message" hint="Sent when the client has messaged you in the last 24 hours.">
          <textarea ref={message} className="product-input" rows={4} value={readable(step.text)} onChange={(event) => set({ text: coded(event.target.value) })} />
        </Field>
        {inserts("text")}
        {noDraft(step.text)}
        {noLink}
        <WhatsAppTemplate step={step} set={set} whatsApp={whatsApp} unlinked={unlinked} />
      </>
    );
  }

  if (isCheck(step)) {
    return (
      <>
        <NumberField
          label="Look back how many days?"
          hint={`This check does not wait. To give the client time to ${step.type === "if_no_reply" ? "reply" : "book"}, put a Wait step before it.`}
          value={step.within_days || 2}
          onChange={(within_days) => set({ within_days })}
        />
        <h4>{step.type === "if_no_reply" ? "If there was no reply" : "If nothing was booked"}</h4>
        <BranchSteps steps={step.then || []} onChange={(then) => set({ then })} path={path} trigger={trigger} whatsApp={whatsApp} />
      </>
    );
  }

  if (step.type === "push_owner") {
    return (
      <>
        <Field label="Notification title">
          <input className="product-input" value={step.title ?? "Give them a quick call"} onChange={(event) => set({ title: event.target.value })} />
        </Field>
        <Field label="Notification message">
          <input className="product-input" value={step.message ?? "This client may benefit from a personal call."} onChange={(event) => set({ message: event.target.value })} />
        </Field>
      </>
    );
  }

  if (step.type === "add_tag") {
    return (
      <Field label="Tag to add">
        <input className="product-input" value={step.tag ?? "Needs Attention"} onChange={(event) => set({ tag: event.target.value })} />
      </Field>
    );
  }

  return null;
}

/* -------------------- THE SEQUENCE -------------------- */
let made = 0;
const newKey = () => `s${(made += 1)}`;

/** Which step is which. An edit makes a new object and a move gives it a new number, but the key stays. */
const stepKeys = new WeakMap();
const keyOf = (step) => {
  if (!stepKeys.has(step)) stepKeys.set(step, newKey());
  return stepKeys.get(step);
};
const edited = (step, patch) => {
  const next = { ...step, ...patch };
  stepKeys.set(next, keyOf(step));
  return next;
};

/** The way down to a step as it is now, as [2, 0] for the first step inside the third, or undefined once it is gone. */
function placeOf(steps, key) {
  for (const [index, step] of steps.entries()) {
    if (keyOf(step) === key) return [index];
    const deeper = placeOf(step.then || [], key);
    if (deeper) return [index, ...deeper];
  }
  return undefined;
}

/** One step on the line: a sentence that opens its fields in place. */
function StepRow({ id, number, name, step, open, onToggle, children }) {
  const panel = useId();
  const detail = open ? "" : stepDetail(step);
  return (
    <li className={`au-step${open ? " is-open" : ""}`} data-flip={id}>
      <span className="au-mark ui-num" aria-hidden="true">{number}</span>
      <h3 className="au-head">
        <button type="button" data-focus={id} aria-expanded={open} aria-controls={open ? panel : undefined} onClick={onToggle}>
          <span className="ui-sr">Edit {name}:</span>{" "}
          <span className="au-says">{stepTitle(step)}</span>{" "}
          <LuChevronDown aria-hidden="true" />
          {detail ? <span className="au-detail">{detail}</span> : null}
        </button>
      </h3>
      {open ? <div className="au-panel" id={panel} role="group" aria-label={asSentence(name)}>{children}</div> : null}
    </li>
  );
}

/** The steps inside a check. They follow the same line, one level in. */
function BranchSteps({ steps, onChange, path, trigger, whatsApp }) {
  const keys = steps.map(keyOf);
  const [open, setOpen] = useState("");
  const scope = useRef(null);
  const focusNext = useRef("");
  const { steps: all, onRemoved } = useContext(Sequence);

  useLayoutEffect(() => {
    if (!focusNext.current) return;
    scope.current?.querySelector(`[data-focus="${focusNext.current}"]`)?.focus();
    focusNext.current = "";
  }, [steps]);

  const add = (type) => {
    const step = buildDefaultStep(type, draftedBefore(all, path) || steps.some((item) => item.type === "ai_draft"));
    focusNext.current = keyOf(step);
    setOpen(keyOf(step));
    onChange([...steps, step]);
  };
  const remove = (index) => {
    focusNext.current = keys[index + 1] || keys[index - 1] || "branch-add";
    setOpen("");
    onChange(steps.filter((_, at) => at !== index));
    onRemoved(`${path}.${index + 1}`, steps[index]);
  };

  return (
    <div className="au-branch" ref={scope}>
      {steps.length ? (
        <ol className="au-steps">
          {steps.map((step, index) => (
            <StepRow
              key={keys[index]}
              id={keys[index]}
              number={`${path}.${index + 1}`}
              name={`step ${path}.${index + 1}`}
              step={step}
              open={open === keys[index]}
              onToggle={() => setOpen(open === keys[index] ? "" : keys[index])}
            >
              <StepFields
                step={step}
                path={`${path}.${index + 1}`}
                trigger={trigger}
                whatsApp={whatsApp}
                onChange={(next) => onChange(steps.map((current, at) => (at === index ? next : current)))}
              />
              <div className="au-panel-actions">
                <button type="button" className="product-button quiet" onClick={() => remove(index)}>Remove</button>
              </div>
            </StepRow>
          ))}
        </ol>
      ) : null}
      <div className="au-branch-add">
        {["send_email", "send_whatsapp", "wait"].map((type, index) => (
          <button key={type} type="button" className="product-button" data-focus={index ? undefined : "branch-add"} onClick={() => add(type)}>
            <LuPlus aria-hidden="true" /> {STEP_ACTION_LABELS[type]}
          </button>
        ))}
      </div>
    </div>
  );
}

function TriggerFields({ trigger, onChange }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="When it starts">
      {TRIGGERS.map((item) => {
        const chosen = trigger.type === item.type;
        const { field } = item;
        return (
          <div className="au-option" key={item.type}>
            <label>
              <input
                type="radio"
                name={name}
                checked={chosen}
                onChange={() => onChange(field ? { type: item.type, [field.key]: trigger[field.key] || field.value } : { type: item.type })}
              />
              {item.label}
            </label>
            {chosen && (field || item.note) ? (
              <div className="au-option-more">
                {field ? (
                  <NumberField
                    label={field.label}
                    hint={item.note}
                    max={field.max}
                    value={trigger[field.key] || field.value}
                    onChange={(value) => onChange({ ...trigger, [field.key]: value })}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function SendingRules({ flow, onChange, profile }) {
  const id = useId();
  const { quiet_hours_start: from, quiet_hours_end: until } = profile;
  return (
    <section className="au-aside-part" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Sending rules</h3>
      <div className="au-rule">
        <div>
          <strong>Stop if the client replies</strong>
          <p className="ui-hint" id={`${id}-reply`}>No more follow-ups once the conversation is active again.</p>
        </div>
        <Switch
          label="Stop if the client replies"
          describedBy={`${id}-reply`}
          checked={flow.auto_stop_on_reply}
          onChange={(auto_stop_on_reply) => onChange({ ...flow, auto_stop_on_reply })}
        />
      </div>
      <div className="au-rule">
        <div>
          <strong>Respect quiet hours</strong>
          <p className="ui-hint" id={`${id}-quiet`}>
            {from && until ? `Messages wait from ${clock(from)} to ${clock(until)}.` : "Messages wait during quiet hours. You have not set any yet. Add them in Automations, under Settings."}
          </p>
        </div>
        <Switch
          label="Respect quiet hours"
          describedBy={`${id}-quiet`}
          checked={flow.caps?.respect_quiet_hours !== false}
          onChange={(respect_quiet_hours) => onChange({ ...flow, caps: { ...flow.caps, respect_quiet_hours } })}
        />
      </div>
      <NumberField
        label="Maximum sends per client each day"
        hint="Counts email and WhatsApp across all automations, except booking reminders. Resets at midnight in your workspace time zone."
        value={flow.caps?.per_lead_per_day ?? 1}
        onChange={(per_lead_per_day) => onChange({ ...flow, caps: { ...flow.caps, per_lead_per_day } })}
      />
    </section>
  );
}

// How the server prints a shared detail that has not been added.
const NOT_ADDED = /\[missing\] add your (booking link|business name) in Automations (?:> S|s)ettings/g;
const DID = { sent: "sent", blocked: "not sent", completed: "done", skipped_for_test: "skipped for this test", would_run: "", would_wait: "", would_send: "", would_push: "", would_add: "", branch_check: "" };

function Outcomes({ title, actions, empty, live }) {
  const bookingLink = useContext(BookingLink);
  if (!actions.length) return <p className="au-text">{empty}</p>;
  return (
    <>
      <h4>{title}</h4>
      <ol className="au-outcomes">
        {actions.map((action, index) => {
          const info = action.info || {};
          const status = live ? DID[action.status] ?? String(action.status || "unknown").replaceAll("_", " ") : "";
          const says = [
            info.subject,
            info.text,
            info.html && emailText(info.html),
            action.type === "push_owner" && info.title,
            info.message,
            plain(info.reason),
            info.template?.name && `Approved template: ${info.template.name}${info.template.language ? ` (${info.template.language})` : ""}`,
          ].filter(Boolean);
          const without = [...new Set([...says.join("\n").matchAll(NOT_ADDED)].map(([, detail]) => detail))];
          return (
            <li key={index}>
              <strong>{stepTitle({ type: action.type, ...info })}{status ? `: ${status}` : ""}</strong>
              {says.map((text, at) => <span key={at}>{text.replace(NOT_ADDED, "[$1]")}</span>)}
              {without.length && action.type !== "ai_draft" ? <span className="au-problem">Not sent until you add your {listed(without)} in Automations, under Settings.</span> : null}
              {bookingLink.missing && action.type !== "ai_draft" && (without.includes("booking link") || says.some((text) => WANTS_LINK.test(text))) ? <AddLink /> : null}
            </li>
          );
        })}
      </ol>
    </>
  );
}

function TestIt({ userEmail, flow, onAsk }) {
  const [leadEmail, setLeadEmail] = useState("");
  const [would, setWould] = useState(null);
  const [did, setDid] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const title = useId();
  const running = useRef(false);

  const run = async (kind, request, show) => {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    setError("");
    setWould(null);
    setDid(null);
    try {
      show(await request());
    } catch (err) {
      setError(reasonOf(err, "Before you test this"));
    } finally {
      running.current = false;
      setBusy("");
    }
  };
  const preview = () => run("preview", () => api.dryRun(userEmail, flow, { lead_email: leadEmail }),
    (data) => setWould(Array.isArray(data?.would) ? data.would : []));
  const live = () => run("live", () => api.executeNow(userEmail, flow, {
    lead_email: leadEmail,
    ignore_waits: true,
    ignore_quiet_hours: true,
    bypass_rate_limits: true,
  }), (data) => setDid(Array.isArray(data?.did) ? data.did : []));

  return (
    <section className="au-aside-part" aria-labelledby={title}>
      <h3 id={title}>Test this automation</h3>
      <p className="ui-hint">Preview shows every step for one client and sends nothing. A live test does the steps now and may contact them.</p>
      {/* Enter runs the preview, which never sends. */}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          preview();
        }}
      >
        <Field label="Client's email">
          <input
            className="product-input"
            type="email"
            autoComplete="off"
            value={leadEmail}
            onChange={(event) => setLeadEmail(event.target.value)}
          />
        </Field>
        <div className="au-test-actions">
          {/* While one runs, both wait without dropping the keyboard's place. */}
          <button type="submit" className="product-button" disabled={!leadEmail} aria-disabled={Boolean(busy) || undefined}>
            {busy === "preview" ? "Checking…" : "Preview"}
          </button>
          <button
            type="button"
            className="product-button"
            disabled={!leadEmail}
            aria-disabled={Boolean(busy) || undefined}
            onClick={() => !busy && onAsk({
              title: "Send a live test?",
              text: `Send this test to ${leadEmail}? Wait steps, quiet hours and the daily maximum are bypassed for this one test.`,
              yes: "Send it now",
              run: live,
            })}
          >
            {busy === "live" ? "Sending…" : "Send live test"}
          </button>
        </div>
      </form>
      {error ? <p className="ui-notice bad" role="alert">{error}</p> : null}
      <div aria-live="polite">
        {would ? <Outcomes title="What it would do" actions={would} empty="No actions would run." /> : null}
        {did ? <Outcomes live title="What it did" actions={did} empty="Nothing ran." /> : null}
      </div>
    </section>
  );
}

function Builder({ flow, setFlow, startAt, saved, dirty, busy, saving, error, whatsApp, profile, userEmail, onBack, onSave, onTurnOff, onDelete, onAsk, onAddLink }) {
  const notify = useNotify();
  const steps = flow.steps || [];
  const stepsNow = useRef(steps);
  stepsNow.current = steps;
  const trigger = flow.trigger || {};
  const [keys, setKeys] = useState(() => steps.map(newKey));
  // Nothing is open on a finished sequence, so it reads as sentences first.
  const [open, setOpen] = useState(keys[startAt] || (trigger.type ? "" : "trigger"));
  const scope = useRef(null);
  const heading = useRef(null);
  const alive = useRef(true);
  const hold = useRef(null);
  const resumed = useRef(Boolean(keys[startAt]));
  const focusNext = useRef(resumed.current ? open : "");
  const [moved, setMoved] = useState("");

  useEffect(() => {
    alive.current = true;
    const root = document.getElementById("root");
    if (!resumed.current) {
      if (root) root.scrollTop = 0;
      heading.current?.focus({ preventScroll: true });
    }
    return () => { alive.current = false; };
  }, []);

  useLayoutEffect(() => {
    // A panel that closes above the pressed row must not move it.
    if (hold.current) {
      const { element, top } = hold.current;
      hold.current = null;
      const root = document.getElementById("root");
      if (root && element.isConnected) root.scrollTop += element.getBoundingClientRect().top - top;
    }
    if (!focusNext.current) return;
    const target = scope.current?.querySelector(`[data-focus="${focusNext.current}"]`);
    focusNext.current = "";
    target?.focus({ preventScroll: true });
    const item = target?.closest("li");
    // Something taller than the screen starts at its heading.
    const tall = item?.offsetHeight > window.innerHeight / 2;
    item?.scrollIntoView?.({ block: tall ? "start" : "nearest", behavior: prefersCalm() ? "auto" : "smooth" });
  }, [open, keys]);

  // The buttons are off while it saves, which drops the keyboard's place.
  const pressed = useRef(null);
  useEffect(() => {
    if (!busy && document.activeElement === document.body) pressed.current?.focus({ preventScroll: true });
  }, [busy, error]);

  const toggle = (key) => (event) => {
    hold.current = { element: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
    setOpen(open === key ? "" : key);
  };
  const addStep = (type) => {
    const key = newKey();
    focusNext.current = key;
    setKeys([...keys, key]);
    setOpen(key);
    setFlow({ ...flow, steps: [...steps, buildDefaultStep(type, draftedBefore(steps, ""))] });
  };
  const removeStep = (index) => {
    const [key, step] = [keys[index], steps[index]];
    focusNext.current = keys[index + 1] || keys[index - 1] || "add";
    setKeys(keys.filter((_, at) => at !== index));
    setOpen("");
    setFlow({ ...flow, steps: steps.filter((_, at) => at !== index) });
    onRemoved(String(index + 1), step, key);
  };
  // "3.1" is the first step inside step 3.
  const onRemoved = (path, step, key) => {
    const place = path.split(".").map((part) => part - 1);
    const at = place.pop();
    const putBack = (items, [index, ...deeper]) => (index === undefined
      ? [...items.slice(0, at), step, ...items.slice(at)]
      : items.map((item, here) => (here === index ? edited(item, { then: putBack(item.then || [], deeper) }) : item)));
    const row = keys[place[0]];
    // The check it was in, which can move before Undo is pressed.
    const check = place.length ? keyOf(place.reduce((inside, index) => inside.then[index], { then: steps })) : "";
    notify(`Step ${path} removed.`, {
      undo: async () => {
        if (!alive.current) throw new Error("That automation is no longer open.");
        const inside = check ? placeOf(stepsNow.current, check) : [];
        if (!inside) throw new Error(`Step ${path} could not be put back. The check it was in has been removed.`);
        // Undo goes away once pressed. The keyboard goes to what came back.
        if (key) {
          focusNext.current = key;
          setKeys((current) => [...current.slice(0, at), key, ...current.slice(at)]);
        } else scope.current?.querySelector(`[data-focus="${row}"]`)?.focus();
        setFlow((current) => ({ ...current, steps: putBack(current.steps, inside) }));
      },
    });
  };
  const stopAdding = () => {
    focusNext.current = "add";
    setOpen("");
  };
  const moveStep = (index, by) => {
    if (!steps[index + by]) return;
    const swap = (items) => {
      const next = [...items];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    };
    setKeys(swap(keys));
    setFlow({ ...flow, steps: swap(steps) });
    setMoved(`Now step ${index + by + 1} of ${steps.length}.`);
  };

  const bookingLink = { missing: !profile.booking_link, add: () => onAddLink(keys.indexOf(open)) };
  const noAddress = useContext(MailingAddress).missing;

  const view = (
    <div className="au-builder" ref={scope}>
      <button type="button" className="product-button quiet au-back" disabled={busy} onClick={onBack}>
        <LuArrowLeft aria-hidden="true" /> All automations
      </button>
      <h2 ref={heading} tabIndex={-1}>{saved ? <>Edit automation<span className="ui-sr">: {saved.name}</span></> : "New automation"}</h2>
      <p className="au-lead">
        {flow.enabled
          ? "This is on. Your edits start to apply when you save."
          : "This is off. Turning it on starts it for the clients it applies to, within your sending rules."}
      </p>

      <fieldset className="au-layout" disabled={busy}>
        <div className="au-main">
          <Field label="Automation name">
            <input
              className="product-input"
              value={flow.name || ""}
              onChange={(event) => setFlow({ ...flow, name: event.target.value })}
              onFocus={(event) => { if (event.target.value === "Untitled Automation") event.target.select(); }}
            />
          </Field>

          <Sequence.Provider value={{ steps, onRemoved }}>
            <FlipScope dep={keys.join()}>
              <ol className="au-steps is-main">
                <li className={`au-step is-trigger${open === "trigger" ? " is-open" : ""}`}>
                  <span className="au-mark" aria-hidden="true"><i /></span>
                  <div className="au-head">
                    <h3>When it starts</h3>
                    <button type="button" aria-expanded={open === "trigger"} onClick={toggle("trigger")}>
                      <span className="ui-sr">Edit when it starts:</span>{" "}
                      <span className="au-detail">{triggerDetail(trigger) || "Choose what starts it"}</span>
                      <LuChevronDown aria-hidden="true" />
                    </button>
                  </div>
                  {open === "trigger" ? (
                    <div className="au-panel"><TriggerFields trigger={trigger} onChange={(next) => setFlow({ ...flow, trigger: next })} /></div>
                  ) : null}
                </li>

                {steps.map((step, index) => (
                  <StepRow
                    key={keys[index]}
                    id={keys[index]}
                    number={index + 1}
                    name={`step ${index + 1}`}
                    step={step}
                    open={open === keys[index]}
                    onToggle={toggle(keys[index])}
                  >
                    <StepFields
                      step={step}
                      path={String(index + 1)}
                      trigger={trigger}
                      whatsApp={whatsApp}
                      onChange={(next) => setFlow({ ...flow, steps: steps.map((current, at) => (at === index ? next : current)) })}
                    />
                    <div className="au-panel-actions">
                      <button type="button" className="product-button quiet" aria-disabled={index === 0 || undefined} onClick={() => moveStep(index, -1)}>Move up</button>
                      <button type="button" className="product-button quiet" aria-disabled={index === steps.length - 1 || undefined} onClick={() => moveStep(index, 1)}>Move down</button>
                      <button type="button" className="product-button quiet" onClick={() => removeStep(index)}>Remove</button>
                    </div>
                  </StepRow>
                ))}

                <li
                  className={`au-step is-add${open === "add" ? " is-open" : ""}`}
                  onKeyDown={(event) => { if (event.key === "Escape" && open === "add") stopAdding(); }}
                >
                  <span className="au-mark" aria-hidden="true"><LuPlus /></span>
                  {open === "add" ? (
                    <>
                      <div className="au-head">
                        <h3 data-focus="adding" tabIndex={-1}>Add a step</h3>
                        <button type="button" className="product-button quiet" onClick={stopAdding}>Cancel</button>
                      </div>
                      <ul className="au-choices">
                        {Object.keys(STEP_DESCRIPTIONS).map((type) => (
                          <li key={type}>
                            <button type="button" onClick={() => addStep(type)}>
                              <strong>{STEP_ACTION_LABELS[type]}</strong> <span>{STEP_DESCRIPTIONS[type]}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <button type="button" className="product-button" data-focus="add" onClick={() => { focusNext.current = "adding"; setOpen("add"); }}>Add step</button>
                  )}
                </li>
              </ol>
            </FlipScope>
          </Sequence.Provider>
          <span className="ui-sr" role="status">{moved}</span>
        </div>

        <div className="au-aside">
          <SendingRules flow={flow} onChange={setFlow} profile={profile} />
          <TestIt userEmail={userEmail} flow={flow} onAsk={onAsk} />
          {saved ? (
            <section className="au-aside-part">
              <button type="button" className="product-button quiet au-delete" onClick={onDelete}>Delete this automation</button>
            </section>
          ) : null}
        </div>
      </fieldset>

      {/* Always in view: the page scrolls behind it. */}
      <div className="au-bar">
        {error ? (
          <div className="ui-notice bad" role="alert">
            <span>{error}</span>
            {noAddress && WANTS_ADDRESS.test(error) ? <AddAddress className="product-button" /> : null}
            {bookingLink.missing && WANTS_LINK.test(error) ? <AddLink className="product-button" /> : null}
          </div>
        ) : null}
        <div className="au-bar-actions" onClickCapture={(event) => { pressed.current = event.target.closest("button"); }}>
          <span>{saved ? (dirty ? "You have unsaved changes." : "Everything is saved.") : "Not saved yet."}</span>
          {flow.enabled ? (
            <button type="button" className="product-button" disabled={busy} onClick={onTurnOff}>Turn off</button>
          ) : (
            <button type="button" className="product-button" disabled={busy} onClick={() => onSave(false)}>
              {saving === "draft" ? "Saving…" : "Save draft"}
            </button>
          )}
          {/* An automation that is on, with nothing changed, has nothing to save. */}
          <button type="button" className="product-button primary" disabled={busy || (flow.enabled && saved && !dirty)} onClick={() => onSave(true)}>
            {saving === "on" ? "Saving…" : flow.enabled ? "Save" : "Turn on"}
          </button>
        </div>
      </div>
    </div>
  );
  return <BookingLink.Provider value={bookingLink}>{view}</BookingLink.Provider>;
}

/* -------------------- LISTS -------------------- */
function FlowRow({ flow, on, busy, canManage, issues, runs, runsKnown, paused, error, onEdit, onToggle, onRuns }) {
  const latest = runs.find((run) => run.last_run);
  const trouble = runs.filter((run) => run.status === "failed" || run.status === "held").length;
  const { missing } = useContext(BookingLink);
  const unlinked = missing ? stepsNeedingLink(flow) : [];
  const noAddress = useContext(MailingAddress).missing;
  const unsigned = noAddress ? emailSteps(flow) : [];
  return (
    <li className="au-row" data-flip={flow.id}>
      <h3 className="au-name">{flow.name}</h3>
      <p className="au-does">{flowSentence(flow)}</p>
      <p className="au-next">
        {latest ? <span>Last ran <time dateTime={latest.last_run}>{when(latest.last_run)}</time>{latest.lead_name ? ` for ${latest.lead_name}` : ""}.</span> : null}
        {trouble ? (
          <span>
            <b>{trouble === 1 ? "1 run needs a look." : `${trouble} runs need a look.`}</b>{" "}
            <button type="button" className="ui-link" aria-label={`See what happened with ${flow.name}`} onClick={onRuns}>See what happened</button>
          </span>
        ) : on ? (!latest && runsKnown && !paused && !unlinked.length && !unsigned.length ? <span>Waiting for the first client it applies to.</span> : null)
          : error ? null : issues.length ? <span>Not ready to turn on. {issues.map(asSentence).join(" ")} {unsigned.length ? <AddAddress /> : null} {unlinked.length ? <AddLink /> : null}</span>
            : <span>Ready to turn on.</span>}
        {on && unsigned.length ? <span><b>{stepsNamed(unsigned)} {unsigned.length > 1 ? "are" : "is"} not sent until you add your business mailing address.</b> <AddAddress /></span> : null}
        {on && unlinked.length ? <span><b>{stepsNamed(unlinked)} {unlinked.length > 1 ? "are" : "is"} not sent until you add your booking link.</b> <AddLink /></span> : null}
      </p>
      {error ? <Problem>{error} {noAddress && WANTS_ADDRESS.test(error) ? <AddAddress /> : null} {missing && WANTS_LINK.test(error) ? <AddLink /> : null}</Problem> : null}
      {canManage ? (
        <>
          <Switch label={flow.name} checked={on} busy={busy} onChange={onToggle} />
          <button type="button" className="product-button au-edit" data-edit={flow.id} aria-label={`Edit ${flow.name}`} onClick={onEdit}>Edit</button>
        </>
      ) : <span className="au-state">{on ? "On" : "Off"}</span>}
    </li>
  );
}

function TemplateList({ templates, salonFirst, onUse, onShowAll }) {
  const groups = new Map([[salonFirst ? "Salon" : "", []]]);
  templates.forEach((template) => {
    const { group, name } = templateName(template);
    groups.set(group, [...(groups.get(group) || []), { template, name }]);
  });
  const all = [...groups].filter(([, items]) => items.length);
  // Under an empty list the first two groups are enough to start from.
  const shown = onShowAll ? all.slice(0, 2) : all;
  const lists = shown.map(([group, items]) => (
    <section key={group} className="au-group" aria-label={group || "Any business"}>
      <h3>{group || "Any business"}</h3>
      <ul className="au-list">
        {items.map(({ template, name }, index) => {
          const says = firstMessage(template.steps);
          return (
            <li className="au-row is-template" key={template.id || index}>
              <h4 className="au-name">{name}</h4>
              <p className="au-does">{flowSentence(template)}</p>
              {says && says !== READABLE["{{last_ai_text}}"] ? <p className="au-next">“{says}”</p> : null}
              {onUse ? (
                <button type="button" className="product-button au-edit" aria-label={`Use template: ${name}`} onClick={() => onUse(template)}>
                  <span>Use<span className="au-wide"> template</span></span>
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  ));
  return (
    <>
      {lists}
      {shown.length < all.length ? (
        <button type="button" className="product-button au-more" onClick={onShowAll}>See all {templates.length} templates</button>
      ) : null}
    </>
  );
}

/* -------------------- RUN HISTORY -------------------- */
const RUN_STATUS = {
  running: ["Running", "healthy"],
  completed: ["Completed", "inactive"],
  failed: ["Failed", "risk"],
  held: ["Held", "risk"],
};
const EVENT_WORDS = {
  entered: "Started for this client",
  reply: "Stopped because the client replied",
  completed: "Finished",
  retry: "Set to try again",
};
const ACTION_WORDS = {
  send_email: "Email",
  send_whatsapp: "WhatsApp message",
  ai_draft: "AI draft",
  push_owner: "Owner notification",
  add_tag: "Tag",
};
const ACTION_DONE = { ai_draft: "written", push_owner: "sent", add_tag: "added" };

/** One line of what happened. The server writes "Send Email skipped. Customer has no email address." */
function eventWords(event) {
  const label = String(event.label || "");
  const [, kind = "", ended = "", rest = ""] = label.match(/^(Send Email|Send Whatsapp|Ai Draft|Push Owner|Add Tag) (\w+)(?:\. (.+))?$/) || [];
  const action = event.action || kind.toLowerCase().replace(" ", "_");
  const thing = ACTION_WORDS[action];
  const info = event.info || {};
  const said = info.reason || event.reason || rest;
  if (thing) {
    // "failed" wins: WhatsApp can give a message back after it was sent.
    const end = event.type === "failed" ? "failed" : ended || event.type;
    const how = end === "completed" ? ACTION_DONE[action] || "done" : { blocked: "not sent", waiting: "waiting to go out" }[end] || String(end);
    const what = info.subject || info.title || info.tag;
    const why = plain(said || (end === "failed" && !kind && label !== "Step failed" ? label : ""));
    return `${thing}${what ? ` “${what}”` : ""} ${how}${why ? `. ${why}` : ""}`;
  }
  if (label === "Wait completed") return "Wait over";
  if (/^If No (Reply|Booking) completed$/.test(label)) return `Checked for a ${label.split(" ")[2].toLowerCase()}`;
  const words = EVENT_WORDS[event.type] || plain(label) || asSentence(String(event.type || "").replaceAll("_", " "));
  return said ? `${words}. ${plain(said)}` : words;
}

// "10 completed" stays on one line.
const together = (counts) => counts.join(", ").replace(/(\d) /g, "$1\u00a0");
const messageCounts = (from) => [["sent", "sent"], ["skipped", "skipped"], ["held", "held"], ["failed", "failed"]]
  .filter(([key]) => Number(from[`messages_${key}`]) > 0)
  .map(([key, word]) => `${from[`messages_${key}`]} ${word}`);

function Run({ run, canManage, busy, onRetry }) {
  const [open, setOpen] = useState(false);
  const events = useId();
  const [status, tone] = RUN_STATUS[run.status] || [asSentence(String(run.status || "unknown")), "inactive"];
  const outcomes = messageCounts(run);
  const who = run.lead_name || "Unknown client";
  return (
    <li className="au-run">
      <div className="au-run-who">
        <strong>{who}</strong>
        <span className={`health-pill ${tone}`}>{status}</span>
      </div>
      {run.flow_name ? <p>{run.flow_name}{run.status === "running" ? `, at step ${Number(run.current_step || 0) + 1}` : ""}</p> : null}
      <p className="au-run-counts ui-num">
        {run.last_run ? <time dateTime={run.last_run}>{when(run.last_run)}</time> : null}
        {outcomes.map((words) => <span key={words}>{words}</span>)}
        {run.replies_received ? <span>{run.replies_received} {Number(run.replies_received) === 1 ? "reply" : "replies"}</span> : null}
      </p>
      {run.failure_reason ? <p className="au-run-why">{plain(run.failure_reason)}</p> : null}
      {run.delivery_held && run.attempted_at ? (
        <p className="au-run-counts">Attempted {when(run.attempted_at)}{run.provider_id ? `, reference ${run.provider_id}` : ""}</p>
      ) : null}
      <div className="au-run-actions">
        {canManage && run.status === "failed" && !run.delivery_held && !run.delivery_failed ? (
          <button type="button" className="product-button" aria-disabled={busy || undefined} onClick={() => !busy && onRetry()}>{busy ? "Queueing…" : "Retry run"}</button>
        ) : null}
        <button type="button" className="product-button quiet" data-run={run.id} aria-expanded={open} aria-controls={open ? events : undefined} onClick={() => setOpen(!open)}>
          {open ? "Hide what happened" : "What happened"}<span className="ui-sr"> with {who}</span>
        </button>
      </div>
      {open ? (
        <ol className="au-events" id={events}>
          {(run.events || []).map((event, index) => (
            <li key={`${event.at}-${index}`}>
              <time dateTime={event.at || undefined}>{event.at ? when(event.at) : ""}</time>
              <span>{eventWords(event)}</span>
            </li>
          ))}
          {!run.events?.length ? <li>Nothing has been recorded yet.</li> : null}
        </ol>
      ) : null}
    </li>
  );
}

function RunHistory({ userEmail, canManage, history, historyError, loadHistory, loadSummary, only, onShowAll }) {
  const notify = useNotify();
  const list = useRef(null);
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // Both endpoints take the same nonblocking run-state lock.
      await loadHistory();
      const dashboard = await loadSummary();
      setSummary(dashboard?.summary || {});
    } catch (err) {
      setError(reasonOf(err) || "Could not load run history.");
    } finally {
      setLoading(false);
    }
  }, [loadHistory, loadSummary]);
  useEffect(() => { load(); }, [load]);

  // A queued run loses its retry button, but not its row.
  const retried = useRef("");
  useEffect(() => {
    if (loading || busy || !retried.current) return;
    if (document.activeElement === document.body) {
      [...(list.current?.querySelectorAll("[data-run]") || [])].find((item) => item.dataset.run === retried.current)?.focus();
    }
    retried.current = "";
  }, [history, loading, busy]);

  const retry = async (run) => {
    setBusy(run.id);
    setError("");
    try {
      await api.retryRun(userEmail, run.flow_id, run.run_key || run.lead_id);
      notify(`Set to try again${run.lead_name ? ` for ${run.lead_name}` : ""}.`);
      retried.current = String(run.id);
      await load();
    } catch (err) {
      setError(reasonOf(err));
    } finally {
      setBusy("");
    }
  };

  const runs = (history || []).filter((run) => !only || run.flow_id === only.id);
  const figures = summary || {};
  const problem = error || historyError;
  return (
    <section aria-labelledby="au-history">
      <div className="au-top">
        <div>
          <h2 id="au-history">{only ? only.name : "Recent runs"}</h2>
          {only ? <button type="button" className="ui-link" onClick={onShowAll}>Show runs of every automation</button> : null}
        </div>
        <button type="button" className="product-button" aria-disabled={loading || undefined} onClick={() => !loading && load()}>Refresh</button>
      </div>
      {problem ? <p className="ui-notice bad" role="alert">{problem}</p> : null}
      {!only && history?.length ? (
        <dl className="au-figures">
          <div>
            <dt>Runs started</dt>
            <dd>{figures.leads_entered || 0}</dd>
            <dd className="au-figure-note">
              {together([["running", "running"], ["completed", "completed"], ["failed", "failed"], ["messages_held", "held"]]
                .filter(([key]) => figures[key]).map(([key, word]) => `${figures[key]} ${word}`))}
            </dd>
          </div>
          <div>
            <dt>Messages sent</dt>
            <dd>{figures.messages_sent || 0}</dd>
            <dd className="au-figure-note">{together(messageCounts({ ...figures, messages_sent: 0 }))}</dd>
          </div>
          <div>
            <dt>Replies</dt>
            <dd>{figures.replies || 0}</dd>
          </div>
        </dl>
      ) : null}
      {runs.length ? (
        <ul className="au-list" ref={list}>
          {runs.map((run) => <Run key={run.id} run={run} canManage={canManage} busy={busy === run.id} onRetry={() => retry(run)} />)}
        </ul>
      ) : loading ? <p className="ui-loading" role="status">Loading run history…</p>
        : problem ? null : (
          <p className="au-empty">Nothing has run yet. Once an automation is on, every client it applies to is listed here with what was sent.</p>
        )}
    </section>
  );
}

/* -------------------- SETTINGS -------------------- */
const ZONES = [
  ["America/Toronto", "Eastern (Toronto)"],
  ["America/Winnipeg", "Central (Winnipeg)"],
  ["America/Edmonton", "Mountain (Edmonton)"],
  ["America/Vancouver", "Pacific (Vancouver)"],
  ["UTC", "UTC"],
];

// `form` lives with the page, so a look at another tab does not lose what was typed.
function SharedSettings({ userEmail, form, setForm, onSaved, atLink, backTo, onBack }) {
  const [state, setState] = useState("");
  const [error, setError] = useState("");
  const settle = useRef(0);
  const link = useRef(null);
  useEffect(() => () => clearTimeout(settle.current), []);
  useEffect(() => {
    if (!atLink) return;
    const root = document.getElementById("root");
    if (root) root.scrollTop = 0;
    link.current?.focus();
  }, [atLink]);

  const field = (key) => ({
    className: "product-input",
    value: form[key] || "",
    onChange: (event) => {
      setState("");
      setForm({ ...form, [key]: event.target.value });
    },
  });
  const save = async (event) => {
    event.preventDefault();
    if (state === "saving") return;
    clearTimeout(settle.current);
    setState("saving");
    setError("");
    try {
      const result = await api.saveProfile(userEmail, form);
      const next = { ...form, ...(result?.profile || {}) };
      onSaved(next);
      setState("saved");
      settle.current = setTimeout(() => setState(""), 2400);
    } catch (err) {
      setState("");
      const message = reasonOf(err);
      setError(message.includes("booking_link") ? "Enter the whole booking link, starting with https://." : message);
    }
  };
  const zone = form.timezone || "America/Toronto";

  return (
    <section aria-labelledby="au-settings">
      {backTo ? (
        <button type="button" className="product-button quiet au-back" onClick={onBack}>
          <LuArrowLeft aria-hidden="true" /> Back to “{backTo}”
        </button>
      ) : null}
      <div className="au-top">
        <div>
          <h2 id="au-settings">Settings for every automation</h2>
          <p>[business name] and [booking link] in your messages are filled in from here.</p>
        </div>
      </div>
      <form className="au-settings" onSubmit={save} noValidate>
        <Field
          label="Business name"
          hint={form.workspace_business_name ? `Leave this empty to use “${form.workspace_business_name}”, your business name in Settings, under Profile.` : ""}
        >
          <input {...field("business_name")} autoComplete="organization" />
        </Field>
        <Field label="Booking link"><input {...field("booking_link")} ref={link} type="url" inputMode="url" placeholder="https://" /></Field>
        <div className="au-quiet">
          <Field label="Quiet hours start"><input {...field("quiet_hours_start")} type="time" /></Field>
          <Field label="Quiet hours end"><input {...field("quiet_hours_end")} type="time" /></Field>
          <p className="ui-hint">Messages wait during quiet hours. Leave both empty for none.</p>
        </div>
        <Field label="Time zone">
          <select {...field("timezone")} value={zone}>
            {ZONES.some(([value]) => value === zone) ? null : <option value={zone}>{zone.replaceAll("_", " ")}</option>}
            {ZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <div className="au-settings-save">
          <button type="submit" className="product-button primary" aria-disabled={state === "saving" || undefined}>
            {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Save"}
          </button>
          <span className="ui-sr" role="status">{state === "saved" ? "Settings saved." : ""}</span>
          {error ? <Problem>{error}</Problem> : null}
        </div>
      </form>
    </section>
  );
}

/** Whether anything can run at all. The good news is one quiet line; the rest is a notice. */
function Scheduler({ health }) {
  if (!health || health.ok) return null;
  // "unavailable" is our own answer when the check itself failed: that says
  // nothing about whether sending is paused.
  if (health.status === "scheduler_status_unknown" || health.status === "unavailable") {
    return (
      <p className="ui-notice au-health">
        <span><strong>Scheduler status is unavailable.</strong> We could not verify automatic scheduling. Refresh to check again, or contact owner@retainai.ca for help.</span>
      </p>
    );
  }
  if (health.status === "scheduler_waiting") {
    return (
      <p className="ui-notice au-health">
        <span><strong>Automatic scheduling is starting.</strong> Refresh shortly to check its status.</span>
      </p>
    );
  }
  return (
    <p className={`ui-notice au-health${health.scheduler_enabled ? " bad" : ""}`}>
      <span>
        <strong>{health.scheduler_enabled ? "Automatic scheduling needs attention." : "Automatic sending is paused."}</strong>{" "}
        {health.scheduler_enabled
          ? "We could not confirm an active scheduler. Contact owner@retainai.ca for help."
          : "Active automations will not run until the service is enabled. Contact owner@retainai.ca for help."}
      </span>
    </p>
  );
}

/* -------------------- MAIN -------------------- */
// A save goes on when the page is left. Opened again, the page first waits for
// its answer, so what comes back is the saved automation or a draft that is not
// saved. One that never answers does not keep the page shut.
let lastSave = null;
const SAVE_PATIENCE = 10000;
const draftText = (userEmail, flow, opened) => JSON.stringify({ userEmail, flow, opened });

export default function Automations({ user, onOpenBusinessSettings }) {
  const userEmail = (user?.org_id || user?.email || "").toLowerCase();
  const role = String(user?.role || (userEmail === user?.email?.toLowerCase() ? "owner" : "member")).toLowerCase();
  const canManage = role === "owner" || role === "manager";
  // "" is an address that is not filled in; undefined is one that is not known.
  const noAddress = user?.mailingAddress === "";
  const mayAddAddress = Boolean(user?.canEditBusiness !== false && onOpenBusinessSettings);
  const address = useMemo(() => ({ missing: noAddress, add: mayAddAddress ? onOpenBusinessSettings : null }), [noAddress, mayAddAddress, onOpenBusinessSettings]);
  const notify = useNotify();

  const [tab, setTab] = useState("flows");
  const [templates, setTemplates] = useState([]);
  const [flows, setFlows] = useState([]);
  const flowsNow = useRef([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [playbookError, setPlaybookError] = useState("");
  const [health, setHealth] = useState(null);
  const [profile, setProfile] = useState({
    business_name: "",
    booking_link: "",
    quiet_hours_start: "",
    quiet_hours_end: "",
    timezone: "America/Toronto",
  });

  // WhatsApp templates come from Meta and can take seconds, so the page does
  // not wait for them. Turning an automation on does.
  const [templatesNow, setWhatsApp] = useState({ state: "loading", items: [] });
  const whatsAppNow = useRef(templatesNow);
  const whatsAppReady = useRef(null);
  const mounted = useRef(true);
  const loadWhatsApp = useCallback(() => {
    const show = (next) => {
      whatsAppNow.current = next;
      if (mounted.current) setWhatsApp(next);
    };
    show({ state: "loading", items: [] });
    whatsAppReady.current = api.getWATemplates(userEmail)
      .then((wa) => show({ state: "ready", items: Array.isArray(wa?.templates) ? wa.templates : [] }))
      .catch(() => show({ state: "failed", items: [] }));
  }, [userEmail]);
  const whatsApp = useMemo(() => ({ ...templatesNow, retry: loadWhatsApp }), [templatesNow, loadWhatsApp]);

  const [editing, setEditing] = useState(null);
  const editingNow = useRef(null);
  editingNow.current = editing;
  // Set while the owner adds the booking link in Settings. An automation that
  // was open waits, and opens again at the same step.
  const [errand, setErrand] = useState(null);
  const opened = useRef("");
  const [saving, setSaving] = useState("");
  const [saveError, setSaveError] = useState("");
  const [turning, setTurning] = useState(null);
  const [rowError, setRowError] = useState(null);
  const flowMutation = useRef(false);
  const busy = Boolean(saving || turning);
  const returnTo = useRef("");
  const page = useRef(null);

  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [runsOf, setRunsOf] = useState(null);
  const [settingsDraft, setSettingsDraft] = useState(null);
  const historyRequest = useRef(null);
  const summaryRequest = useRef(null);

  const [ask, setAsk] = useState(null);
  const [asking, setAsking] = useState(false);
  const askFirst = (question) => {
    setAsk(question);
    setAsking(true);
  };

  const showFlows = (next) => {
    flowsNow.current = next;
    setFlows(next);
    // The setup checklist's "Activate your first playbook" step is done only
    // while a saved automation is actually active, not when one was opened.
    try {
      if (next.some((flow) => flow.enabled)) localStorage.setItem("retainai:onboarding-playbook", "1");
      else localStorage.removeItem("retainai:onboarding-playbook");
    } catch {}
  };
  const recordSavedFlow = (saved) => {
    const current = flowsNow.current;
    showFlows(current.some((flow) => flow.id === saved.id)
      ? current.map((flow) => (flow.id === saved.id ? saved : flow))
      : [...current, saved]);
  };
  const refreshFlows = async () => {
    const d = await api.listFlows(userEmail);
    const items = Array.isArray(d?.flows) ? d.flows : [];
    showFlows(items.map((f) => normalizeFlow(f, userEmail)));
  };

  // The list and Run history share one request: the server lets only one
  // reader or writer at the run state, and refuses the others.
  const loadHistory = useCallback(() => {
    if (!historyRequest.current) {
      historyRequest.current = api.getHistory(userEmail)
        .then((data) => {
          setHistory(Array.isArray(data?.history) ? data.history : []);
          setHistoryError("");
        })
        .catch((err) => setHistoryError(reasonOf(err) || "Could not load run history."))
        .finally(() => { historyRequest.current = null; });
    }
    return historyRequest.current;
  }, [userEmail]);
  const loadSummary = useCallback(() => {
    summaryRequest.current = api.getDashboard(userEmail).finally(() => { summaryRequest.current = null; });
    return summaryRequest.current;
  }, [userEmail]);

  const openBuilder = (flow) => {
    opened.current = JSON.stringify({ ...flow, enabled: null });
    setSaveError("");
    setRowError(null);
    setErrand(null);
    setEditing(flow);
  };
  const closeBuilder = (flowId) => {
    returnTo.current = flowId || "new";
    setErrand(null);
    setEditing(null);
    setTab("flows");
  };
  const edit = (next) => {
    setSaveError("");
    setEditing(next);
  };
  const dirty = Boolean(editing) && JSON.stringify({ ...editing, enabled: null }) !== opened.current;

  // Edits outlive a trip to another section, or a reload, until they are saved
  // or discarded. They stay in this tab. Asked for by `id`, only that one opens.
  useEffect(() => {
    if (loading || loadError) return;
    try {
      if (dirty) sessionStorage.setItem(AUTOMATION_DRAFT, draftText(userEmail, editing, opened.current));
      else sessionStorage.removeItem(AUTOMATION_DRAFT);
    } catch {}
  }, [editing, dirty, loading, loadError, userEmail]);
  const reopenDraft = (id) => {
    let left = null;
    try { left = JSON.parse(sessionStorage.getItem(AUTOMATION_DRAFT)); } catch {}
    if (!left?.flow || left.userEmail !== userEmail || (id && left.flow.id !== id)) return;
    const saved = flowsNow.current.find((flow) => flow.id === left.flow.id);
    opened.current = left.opened;
    setEditing(normalizeFlow({ ...left.flow, enabled: saved?.enabled }, userEmail));
    notify(`Your unsaved changes to “${left.flow.name || "this automation"}” are still here.`);
  };

  // Back in the list, the keyboard is where it left off.
  useEffect(() => {
    if (editing || loading || !returnTo.current) return undefined;
    let frame = 0;
    const land = () => {
      // A dialog that is still leaving would take the focus somewhere else.
      if (document.querySelector(".ui-dialog")) {
        frame = window.requestAnimationFrame(land);
        return;
      }
      const row = page.current?.querySelector(`[data-edit="${returnTo.current}"]`) || page.current?.querySelector('[data-edit="new"]');
      returnTo.current = "";
      row?.focus();
    };
    land();
    return () => window.cancelAnimationFrame(frame);
  }, [editing, loading, flows]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let current = true;

    loadWhatsApp();
    api.getHealth(userEmail)
      .catch(() => ({ ok: false, status: "unavailable" }))
      .then((next) => { if (current) setHealth(next); });

    (async () => {
      try {
        setLoading(true);
        setLoadError("");

        const [t, p] = await Promise.all([api.getTemplates(), api.getProfile(userEmail)]);

        if (!current) return;

        const templateItems = Array.isArray(t?.templates) ? t.templates : [];
        setTemplates(templateItems);
        setProfile({
          business_name: p?.profile?.business_name || "",
          workspace_business_name: p?.profile?.workspace_business_name || "",
          booking_link: p?.profile?.booking_link || "",
          quiet_hours_start: p?.profile?.quiet_hours_start ?? "",
          quiet_hours_end: p?.profile?.quiet_hours_end ?? "",
          timezone: p?.profile?.timezone || "America/Toronto",
        });

        await Promise.race([lastSave, new Promise((resolve) => setTimeout(resolve, SAVE_PATIENCE))]);
        if (!current) return;
        await refreshFlows();
        if (!current) return;

        // The template to start from, or the saved automation to open.
        let requested = "";
        try {
          requested = localStorage.getItem("retainai:selected-playbook") || "";
          const match = templateItems.find((template) => template.id === requested);
          const saved = flowsNow.current.find((flow) => flow.id === requested);
          if (saved) {
            if (canManage) openBuilder(saved);
          } else if (requested && match && canManage) {
            openBuilder(cloneTemplateToFlow(match, userEmail));
          } else if (requested) {
            if (match) setTemplates([match]);
            else setPlaybookError("This playbook is unavailable. Choose another template.");
            setTab("templates");
          }
          localStorage.removeItem("retainai:selected-playbook");
        } catch {}

        if (canManage) reopenDraft(requested);
        loadHistory();
      } catch (e) {
        if (current) setLoadError(reasonOf(e));
      } finally {
        if (current) setLoading(false);
      }
    })();

    return () => {
      current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail, attempt]);

  const applyTemplate = (t) => openBuilder(cloneTemplateToFlow(t, userEmail));

  // Turning on something that sends WhatsApp needs the approved templates. If
  // they could not be loaded before, this asks again.
  const readyToWrite = async (needsTemplates) => {
    if (needsTemplates && whatsAppNow.current.state === "failed") loadWhatsApp();
    if (needsTemplates) await whatsAppReady.current;
    if (historyRequest.current) await historyRequest.current;
    if (summaryRequest.current) await summaryRequest.current.catch(() => {});
  };
  const mustWait = (needsTemplates) => Boolean(historyRequest.current || summaryRequest.current) || (needsTemplates && whatsAppNow.current.state !== "ready");
  const sendsWhatsApp = (steps) => (steps || []).some((step) => step.type === "send_whatsapp" || sendsWhatsApp(step.then));
  const notYet = (flow) => (flow.enabled ? "Before you save" : "Before turning this on");
  const stopUnfinished = (flow) => {
    const issues = publicationIssues(flow, whatsAppNow.current, profile.booking_link, noAddress);
    if (issues.length) throw new Error(unfinishedWords(notYet(flow), issues));
  };
  // Only about a pair that is not on already.
  const askedAbout = (flow, run) => {
    const before = flowsNow.current.find((item) => item.id === flow.id && item.enabled);
    const known = before ? twinsOn(before, flowsNow.current) : [];
    const twins = twinsOn(flow, flowsNow.current).filter((twin) => !known.includes(twin));
    if (twins.length) askFirst(twinQuestion(flow, twins, run));
    return twins.length > 0;
  };

  // What goes wrong is shown beside the automation. Once this page has been
  // left it is said on the page that is open. `asked` without a status means no
  // answer came, so it can have been stored all the same.
  const tellIfLeft = (words) => { if (!mounted.current) notify(words, { tone: "bad" }); };

  const saveFlow = async (enabled, sure = false) => {
    if (!editing || flowMutation.current) return;
    flowMutation.current = true;
    let answered;
    let asked = false;
    lastSave = new Promise((resolve) => { answered = resolve; });

    try {
      setSaving(enabled ? "on" : "draft");
      setSaveError("");

      const needsTemplates = enabled && sendsWhatsApp(editing.steps);
      if (mustWait(needsTemplates)) await readyToWrite(needsTemplates);
      if (enabled) stopUnfinished(editing);
      if (enabled && !sure && askedAbout(editing, () => saveFlow(true, true))) return;
      const payload = normalizeFlow({ ...editing, enabled }, userEmail);
      const isUpdate = flowsNow.current.some((x) => x.id === payload.id);
      asked = true;
      const result = isUpdate
        ? await api.updateFlow(userEmail, payload.id, payload)
        : await api.createFlow(userEmail, payload);
      // Kept past here, leaving before the list reloads would bring it back as unsaved.
      // Anything written since is not in this save.
      try {
        const sent = draftText(userEmail, editing, opened.current);
        if (sessionStorage.getItem(AUTOMATION_DRAFT) === sent) sessionStorage.removeItem(AUTOMATION_DRAFT);
        // A step put back while this was saving looked saved when the page was left.
        if (!mounted.current && mayHoldDrafts() && editingNow.current && editingNow.current.steps !== editing.steps) {
          sessionStorage.setItem(AUTOMATION_DRAFT, draftText(userEmail, editingNow.current, JSON.stringify({ ...editing, enabled: null })));
        }
      } catch {}
      answered();
      const saved = normalizeFlow(result?.flow || payload, userEmail);
      recordSavedFlow(saved);
      // The write has succeeded. A failed list refresh must not leave a new
      // workflow looking unsaved and cause another create on retry.
      let said = !enabled ? "Draft saved. It will not run until you turn it on."
        : editing.enabled ? `“${saved.name}” is saved and still on.` : `“${saved.name}” is on.`;
      // The server reads the list for one page at a time, and a page opened since reads its own.
      try { if (mounted.current) await refreshFlows(); }
      catch { said = "Automation saved. The list could not refresh, so reload to check the latest status."; }
      // Undo works while this saves, and what it puts back is not saved yet.
      const putBack = editingNow.current?.steps !== editing.steps;
      if (putBack) said += " The step you put back is not saved yet.";
      notify(said);
      if (putBack) {
        opened.current = JSON.stringify({ ...editing, enabled: null });
        setEditing((current) => current && { ...current, enabled: saved.enabled });
      } else closeBuilder(saved.id);
    } catch (e) {
      // Someone else's version is there: it is shown as saved, and only a second press replaces it.
      const theirs = e?.data?.code === "automation_changed" && e.data.flow && normalizeFlow(e.data.flow, userEmail);
      if (theirs) {
        recordSavedFlow(theirs);
        setEditing((current) => current && { ...current, enabled: theirs.enabled });
      }
      const text = reasonOf(e, notYet(editing));
      setSaveError(`${text}${theirs ? " Save again to replace the other version, or close this to keep it." : ""}`);
      let kept = false;
      try { kept = Boolean(sessionStorage.getItem(AUTOMATION_DRAFT)); } catch {}
      const name = `“${editing.name || "Your automation"}”`;
      tellIfLeft(`${asked && !e?.status ? `${name} may not be saved.` : `${name} was not saved.`} ${ended(text)}${kept ? " Your changes are still in Automations." : ""}`);
    } finally {
      answered();
      flowMutation.current = false;
      setSaving("");
    }
  };

  const changePublishedState = async (flow, enabled, inBuilder = false, sure = false) => {
    if (flowMutation.current) return;
    flowMutation.current = true;
    setTurning({ id: flow.id, enabled });
    setSaveError("");
    setRowError(null);
    let asked = false;
    try {
      const needsTemplates = enabled && sendsWhatsApp(flow.steps);
      if (mustWait(needsTemplates)) await readyToWrite(needsTemplates);
      if (enabled) stopUnfinished(flow);
      if (enabled && !sure && askedAbout(flow, () => changePublishedState(flow, true, inBuilder, true))) return;
      // Only change the saved enabled flag. Pausing must not publish edits
      // that are still open in the builder.
      asked = true;
      const result = await api.enableFlow(userEmail, flow.id, enabled);
      const saved = normalizeFlow(result?.flow || { ...flow, enabled }, userEmail);
      recordSavedFlow(saved);
      setEditing((current) => current?.id === flow.id ? { ...current, enabled } : current);
      let said = `“${saved.name}” is ${enabled ? "on" : "off"}.`;
      if (inBuilder && dirty) said += " Your edits are not saved yet.";
      try { await refreshFlows(); }
      catch { said = "Status saved. The list could not refresh, so reload to check the latest status."; }
      notify(said, inBuilder ? {} : {
        undo: async () => {
          const back = await api.enableFlow(userEmail, flow.id, !enabled)
            .catch((err) => { throw new Error(reasonOf(err)); });
          recordSavedFlow(normalizeFlow(back?.flow || { ...saved, enabled: !enabled }, userEmail));
          if (document.activeElement === document.body) page.current?.querySelector(`[data-flip="${flow.id}"] [role="switch"]`)?.focus();
          setEditing((current) => current?.id === flow.id ? { ...current, enabled: !enabled } : current);
        },
      });
    } catch (err) {
      const text = reasonOf(err);
      if (inBuilder) setSaveError(text);
      else setRowError({ id: flow.id, text });
      tellIfLeft(`“${flow.name}” ${asked && !err?.status ? "may still be" : "is still"} ${enabled ? "off" : "on"}. ${ended(text)}`);
    } finally {
      flowMutation.current = false;
      setTurning(null);
    }
  };

  const deleteFlow = async (flow) => {
    if (flowMutation.current) return;
    flowMutation.current = true;
    const before = flowsNow.current;
    closeBuilder();
    showFlows(before.filter((item) => item.id !== flow.id));
    try {
      if (mustWait(false)) await readyToWrite(false);
      await api.deleteFlow(userEmail, flow.id);
      notify(`“${flow.name}” deleted.`);
      await refreshFlows().catch(() => {});
    } catch (err) {
      showFlows(before);
      setRowError({ id: flow.id, text: `This could not be deleted. ${reasonOf(err)}` });
      tellIfLeft(`“${flow.name}” was not deleted. ${ended(reasonOf(err))}`);
    } finally {
      flowMutation.current = false;
    }
  };

  const goBack = () => {
    if (!dirty) {
      closeBuilder(editing.id);
      return;
    }
    askFirst({
      title: "Leave without saving?",
      text: `Your changes to “${editing.name || "this automation"}” will be lost.`,
      yes: "Discard changes",
      no: "Keep editing",
      danger: true,
      run: () => closeBuilder(editing.id),
    });
  };

  const away = Boolean(editing && errand?.away);
  const addLink = (at = -1) => {
    setSaveError("");
    setErrand({ away: true, at });
    setTab("settings");
  };
  const paused = Boolean(health && !health.ok && health.scheduler_enabled === false);
  const runsKnown = Boolean(history) && history.length < 100;
  const tabs = [["flows", "Automations"], ["templates", "Templates"], ["history", "History"], ...(canManage ? [["settings", "Settings"]] : [])];
  const templateList = (onShowAll) => (
    <TemplateList
      templates={templates}
      salonFirst={user?.setup_preset === "salon_barber"}
      onUse={canManage ? applyTemplate : null}
      onShowAll={onShowAll}
    />
  );

  const view = (
    <div className="au-page" ref={page}>
      {editing && !loading ? null : (
        <div className="product-tabs au-tabs" role="group" aria-label="Automations">
          <TabMarker active={tab} />
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`product-tab${tab === key ? " active" : ""}`}
              aria-pressed={tab === key}
              onClick={() => {
                setRunsOf(null);
                setPlaybookError("");
                setErrand(null);
                setTab(key);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <Scheduler health={health} />
      {loadError ? (
        <div className="ui-notice bad" role="alert">
          <span>Automations could not load. {loadError}</span>
          <button type="button" className="product-button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : null}
      {playbookError ? <p className="ui-notice bad" role="alert">{playbookError}</p> : null}

      {loading ? <p className="ui-loading" role="status">Loading automations…</p> : null}

      {!loading && editing && !away ? (
        <Builder
          key={editing.id}
          flow={editing}
          setFlow={edit}
          startAt={errand?.at ?? -1}
          onAddLink={addLink}
          saved={flows.find((flow) => flow.id === editing.id)}
          dirty={dirty}
          busy={busy}
          saving={saving}
          error={saveError}
          whatsApp={whatsApp}
          profile={profile}
          userEmail={userEmail}
          onBack={goBack}
          onSave={saveFlow}
          onTurnOff={() => changePublishedState(editing, false, true)}
          onAsk={askFirst}
          onDelete={() => askFirst({
            title: "Delete this automation?",
            text: "It stops now, and its run history is deleted with it. This cannot be undone.",
            yes: "Delete",
            danger: true,
            run: () => deleteFlow(editing),
          })}
        />
      ) : null}

      {!loading && !editing && tab === "flows" && !loadError ? (
        <section aria-labelledby="au-yours">
          <div className="au-top">
            <div>
              <h2 id="au-yours">{flows.length ? howManyOn(flows) : "No automations yet"}</h2>
              {!canManage ? <p>Only owners and managers can change automations.</p> : null}
              {health?.ok ? (
                <p><strong>Automatic sending is on.</strong> RetainAI checks every {health.evaluation_interval_minutes || 10} minutes.</p>
              ) : null}
              {!flows.length && canManage ? <p>Start from one below, or build your own. Nothing runs until you turn it on.</p> : null}
            </div>
            {canManage ? (
              <button type="button" className="product-button primary" data-edit="new" onClick={() => openBuilder(buildEmptyFlow(userEmail))}>
                New automation
              </button>
            ) : null}
          </div>
          {flows.length ? (
            <FlipScope dep={flows.map((flow) => flow.id).join()}>
              <ul className="au-list">
                {flows.map((flow) => (
                  <FlowRow
                    key={flow.id}
                    flow={flow}
                    on={turning?.id === flow.id ? turning.enabled : flow.enabled}
                    busy={busy}
                    canManage={canManage}
                    issues={flow.enabled ? [] : publicationIssues(flow, whatsApp, profile.booking_link, noAddress)}
                    runs={(history || []).filter((run) => run.flow_id === flow.id)}
                    runsKnown={runsKnown}
                    paused={paused}
                    error={rowError?.id === flow.id ? rowError.text : ""}
                    onEdit={() => openBuilder(normalizeFlow(flow, userEmail))}
                    onToggle={(enabled) => changePublishedState(flow, enabled)}
                    onRuns={() => {
                      setRunsOf(flow);
                      setTab("history");
                    }}
                  />
                ))}
              </ul>
            </FlipScope>
          ) : canManage ? templateList(() => setTab("templates")) : null}
        </section>
      ) : null}

      {!loading && !editing && tab === "templates" ? (
        <section aria-labelledby="au-templates">
          <div className="au-top">
            <div>
              <h2 id="au-templates">Start from a template</h2>
              <p>{canManage ? "Each one opens as a draft you can change. Nothing runs until you turn it on." : "Only owners and managers can use a template."}</p>
            </div>
          </div>
          {templates.length ? templateList() : <p className="au-empty">No templates are available right now. You can still build your own.</p>}
        </section>
      ) : null}

      {!loading && !editing && tab === "history" ? (
        <RunHistory
          userEmail={userEmail}
          canManage={canManage}
          history={history}
          historyError={historyError}
          loadHistory={loadHistory}
          loadSummary={loadSummary}
          only={runsOf}
          onShowAll={() => setRunsOf(null)}
        />
      ) : null}

      {!loading && (away || !editing) && canManage && tab === "settings" ? (
        <SharedSettings
          userEmail={userEmail}
          form={settingsDraft || profile}
          setForm={setSettingsDraft}
          atLink={Boolean(errand?.away)}
          backTo={away ? editing.name || "this automation" : ""}
          onBack={() => setErrand({ at: errand.at })}
          onSaved={(next) => {
            setProfile(next);
            // The time zone every page shows comes with the bookings.
            window.dispatchEvent(new Event("appointments:changed"));
            setSettingsDraft(null);
            setRowError(null);
            if (!away) return;
            setErrand({ at: errand.at });
            notify("Settings saved.");
          }}
        />
      ) : null}

      <Confirm open={asking} ask={ask} onClose={() => setAsking(false)} />
    </div>
  );
  return (
    <MailingAddress.Provider value={address}>
      <BookingLink.Provider value={{ missing: !profile.booking_link, add: canManage ? addLink : null }}>{view}</BookingLink.Provider>
    </MailingAddress.Provider>
  );
}

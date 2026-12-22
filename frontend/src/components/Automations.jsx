// src/components/Automations.jsx
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuArrowLeft, LuChevronDown, LuPlus } from "react-icons/lu";
import { prefersCalm } from "../motion";
import api from "./AutomationsService";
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

/** A whole number that can be cleared and typed again without snapping back. */
function NumberField({ label, hint, value, min = 1, max, onChange }) {
  const [typed, setTyped] = useState(null);
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        inputMode="numeric"
        className="product-input au-number"
        min={min}
        max={max}
        value={typed ?? value}
        onChange={(event) => {
          const text = event.target.value;
          setTyped(text);
          if (text !== "" && Number(text) >= min) onChange(Number(text));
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
    <Dialog open={open} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel">
          <div className="ui-dialog-head">
            <DialogTitle as="h2">{ask?.title}</DialogTitle>
          </div>
          <p className="au-ask">{ask?.text}</p>
          <div className="ui-actions">
            <button
              type="button"
              className={`product-button ${ask?.danger ? "danger" : "primary"}`}
              onClick={() => {
                onClose();
                ask.run();
              }}
            >
              {ask?.yes}
            </button>
            <button type="button" className="product-button" data-autofocus onClick={onClose}>{ask?.no || "Cancel"}</button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}

/* -------------------- WORDS -------------------- */
const count = (n, word) => `${n} ${word}${Number(n) === 1 ? "" : "s"}`;
const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const asSentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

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

const isCheck = (step) => step?.type === "if_no_reply" || step?.type === "if_no_booking";
const checkedFor = (step) => (step.type === "if_no_reply" ? "reply" : "booking");

// One step as part of a sentence: "wait 2 days", "send an email if there is no reply in 2 days".
function stepWords(step) {
  if (isCheck(step)) {
    const then = (step.then || []).map(stepWords);
    const days = count(step.within_days || 2, "day");
    return then.length
      ? `${listed(then)} if there is no ${checkedFor(step)} in ${days}`
      : `check for a ${checkedFor(step)} after ${days}`;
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
  ? `If no ${checkedFor(step)} in ${count(step.within_days || 2, "day")}`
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

function howManyOn(flows) {
  const on = flows.filter((flow) => flow.enabled).length;
  if (flows.length === 1) return on ? "Your automation is on" : "Your automation is off";
  if (!on) return `None of your ${flows.length} automations are on`;
  return on === flows.length ? `All ${on} automations are on` : `${on} of ${flows.length} automations are on`;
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
function normalizeFlow(flow, userEmail) {
  return {
    id: flow?.id,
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

function buildDefaultStep(type) {
  switch (type) {
    case "ai_draft":
      return { type: "ai_draft" };
    case "send_whatsapp":
      return { type: "send_whatsapp", text: "{{last_ai_text}}" };
    case "send_email":
      return {
        type: "send_email",
        subject: "Checking in from {{business_name}}",
        body:
          "Hi {{lead.first_name}},\n\nI wanted to see whether you have any questions or would like help with your next appointment. You can choose a time here: {{booking_link}}\n\nBest,\n{{business_name}}",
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

function publicationIssues(flow, whatsApp) {
  const issues = [];
  if (!flow.name?.trim()) issues.push("Give this automation a name.");
  if (!flow.trigger?.type) issues.push("Choose a trigger.");
  if (!flow.steps?.length) issues.push("Add at least one step.");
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
          <input className="product-input" value={value} onChange={(event) => onChange(event.target.value)} />
        </Field>
      ) : null}
    </div>
  );
}

function WhatsAppTemplate({ step, set, whatsApp }) {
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
        <p className="ui-notice bad">
          Your WhatsApp templates could not be loaded. Check the WhatsApp connection in Settings, Integrations, then open Automations again.
        </p>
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
                    {item.code}{item.supported_by_automations ? "" : " (needs advanced setup)"}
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
            <figcaption>Approved wording{language.category ? `, ${language.category.toLowerCase()}` : ""}</figcaption>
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
          <p className={`au-ready${supported && filled === gaps ? " is-ready" : ""}`}>
            {!supported ? "Choose another template before you turn this automation on."
              : filled === gaps ? (gaps ? `All ${count(gaps, "gap")} filled in. This step is ready.` : "Nothing to fill in. This step is ready.")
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
  const set = (patch) => {
    const next = { ...step, ...patch };
    if (step.type === "send_email" && "body" in patch) delete next.html;
    onChange(next);
  };
  const insert = (token, key) => {
    const box = message.current;
    if (!box) return;
    const [start, end] = [box.selectionStart ?? box.value.length, box.selectionEnd ?? box.value.length];
    set({ [key]: box.value.slice(0, start) + token + box.value.slice(end) });
    // Put the cursor after what was inserted, once React has written it.
    window.requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const inserts = (key) => <Inserts onInsert={(token) => insert(token, key)} booking={trigger?.type === "appointment_reminder"} />;

  if (step.type === "wait") {
    return (
      <div className="au-times">
        <NumberField label="Days" min={0} value={step.days || 0} onChange={(days) => set({ days })} />
        <NumberField label="Hours" min={0} value={step.hours || 0} onChange={(hours) => set({ hours })} />
        <NumberField label="Minutes" min={0} value={step.minutes || 0} onChange={(minutes) => set({ minutes })} />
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
          <input className="product-input" value={step.subject || ""} onChange={(event) => set({ subject: event.target.value })} />
        </Field>
        <Field label="Email body">
          <textarea
            ref={message}
            className="product-input"
            rows={7}
            value={step.body ?? emailText(step.html)}
            onChange={(event) => set({ body: event.target.value })}
          />
        </Field>
        {inserts("body")}
        <p className="ui-hint">Only sent to clients whose permission to email is on record.</p>
      </>
    );
  }

  if (step.type === "send_whatsapp") {
    return (
      <>
        <Field label="WhatsApp message" hint="Sent when the client has messaged you in the last 24 hours.">
          <textarea ref={message} className="product-input" rows={4} value={step.text || ""} onChange={(event) => set({ text: event.target.value })} />
        </Field>
        {inserts("text")}
        <WhatsAppTemplate step={step} set={set} whatsApp={whatsApp} />
      </>
    );
  }

  if (isCheck(step)) {
    return (
      <>
        <NumberField label="Check after how many days?" value={step.within_days || 2} onChange={(within_days) => set({ within_days })} />
        <h4>{step.type === "if_no_reply" ? "If there is still no reply" : "If nothing is booked"}</h4>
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
  const [keys, setKeys] = useState(() => steps.map(newKey));
  const [open, setOpen] = useState("");
  const scope = useRef(null);
  const focusNext = useRef("");

  useLayoutEffect(() => {
    if (!focusNext.current) return;
    scope.current?.querySelector(`[data-focus="${focusNext.current}"]`)?.focus();
    focusNext.current = "";
  }, [keys]);

  const add = (type) => {
    const key = newKey();
    focusNext.current = key;
    setKeys([...keys, key]);
    setOpen(key);
    onChange([...steps, buildDefaultStep(type)]);
  };
  const remove = (index) => {
    focusNext.current = keys[index + 1] || keys[index - 1] || "branch-add";
    setKeys(keys.filter((_, at) => at !== index));
    onChange(steps.filter((_, at) => at !== index));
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
            Holds a message that would go out too late or too early.{" "}
            {from && until ? `Quiet from ${clock(from)} to ${clock(until)}.` : "You have not set quiet hours yet. Add them in Automations, under Settings."}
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

const DID = { sent: "sent", completed: "done", skipped_for_test: "skipped for this test", would_run: "", would_wait: "", would_send: "", would_push: "", would_add: "", branch_check: "" };

function Outcomes({ title, actions, empty, live }) {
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
            info.reason,
            info.template?.name && `Approved template: ${info.template.name}${info.template.language ? ` (${info.template.language})` : ""}`,
          ].filter(Boolean);
          return (
            <li key={index}>
              <strong>{stepTitle({ type: action.type, ...info })}{status ? `: ${status}` : ""}</strong>
              {says.map((text, at) => <span key={at}>{text}</span>)}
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

  const run = async (kind, request, show) => {
    setBusy(kind);
    setError("");
    setWould(null);
    setDid(null);
    try {
      show(await request());
    } catch (err) {
      setError(String(err.message || err));
    } finally {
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
    <section className="au-aside-part" aria-label="Test this automation">
      <h3>Test this automation</h3>
      <p className="ui-hint">Preview shows every step for one client and sends nothing. A live test does the steps now and may contact them.</p>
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
        <button type="button" className="product-button" disabled={!leadEmail || Boolean(busy)} onClick={preview}>
          {busy === "preview" ? "Checking…" : "Preview"}
        </button>
        <button
          type="button"
          className="product-button"
          disabled={!leadEmail || Boolean(busy)}
          onClick={() => onAsk({
            title: "Send a live test?",
            text: `Send this test to ${leadEmail}? Wait steps, quiet hours and the daily maximum are bypassed for this one test.`,
            yes: "Send it now",
            run: live,
          })}
        >
          {busy === "live" ? "Sending…" : "Send live test"}
        </button>
      </div>
      {error ? <p className="ui-notice bad" role="alert">{error}</p> : null}
      <div aria-live="polite">
        {would ? <Outcomes title="What it would do" actions={would} empty="No actions would run." /> : null}
        {did ? <Outcomes live title="What it did" actions={did} empty="Nothing ran." /> : null}
      </div>
    </section>
  );
}

function Builder({ flow, setFlow, saved, dirty, busy, saving, error, whatsApp, profile, userEmail, onBack, onSave, onTurnOff, onDelete, onAsk }) {
  const notify = useNotify();
  const steps = flow.steps || [];
  const trigger = flow.trigger || {};
  const [keys, setKeys] = useState(() => steps.map(newKey));
  // Nothing is open on a finished sequence, so it reads as sentences first.
  const [open, setOpen] = useState(trigger.type ? "" : "trigger");
  const scope = useRef(null);
  const heading = useRef(null);
  const alive = useRef(true);
  const hold = useRef(null);
  const focusNext = useRef("");

  useEffect(() => {
    alive.current = true;
    const root = document.getElementById("root");
    if (root) root.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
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

  // The buttons were off while it tried to save, which drops the keyboard's place.
  useEffect(() => {
    if (error && document.activeElement === document.body) scope.current?.querySelector(".au-bar .primary")?.focus();
  }, [error]);

  const toggle = (key) => (event) => {
    hold.current = { element: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
    setOpen(open === key ? "" : key);
  };
  const addStep = (type) => {
    const key = newKey();
    focusNext.current = key;
    setKeys([...keys, key]);
    setOpen(key);
    setFlow({ ...flow, steps: [...steps, buildDefaultStep(type)] });
  };
  const removeStep = (index) => {
    const [key, step] = [keys[index], steps[index]];
    focusNext.current = keys[index + 1] || keys[index - 1] || "add";
    setKeys(keys.filter((_, at) => at !== index));
    setOpen("");
    setFlow({ ...flow, steps: steps.filter((_, at) => at !== index) });
    const putBack = (items, item) => [...items.slice(0, index), item, ...items.slice(index)];
    notify(`Step ${index + 1} removed.`, {
      undo: async () => {
        if (!alive.current) throw new Error("That automation is no longer open.");
        setKeys((current) => putBack(current, key));
        setFlow((current) => ({ ...current, steps: putBack(current.steps, step) }));
      },
    });
  };
  const moveStep = (index, by) => {
    const swap = (items) => {
      const next = [...items];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    };
    setKeys(swap(keys));
    setFlow({ ...flow, steps: swap(steps) });
  };

  return (
    <div className="au-builder" ref={scope}>
      <button type="button" className="product-button quiet au-back" disabled={busy} onClick={onBack}>
        <LuArrowLeft aria-hidden="true" /> All automations
      </button>
      <h2 ref={heading} tabIndex={-1}>{saved ? saved.name : "New automation"}</h2>
      <p className="au-lead">
        {flow.enabled
          ? "This is on. Your edits start to apply when you save."
          : "This is off. Turning it on starts it for clients it applies to, with your sending rules."}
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

          <FlipScope dep={keys.join()}>
            <ol className="au-steps is-main">
              <li className={`au-step is-trigger${open === "trigger" ? " is-open" : ""}`}>
                <span className="au-mark" aria-hidden="true"><i /></span>
                <div className="au-head">
                  <h3>When it starts</h3>
                  <button type="button" aria-expanded={open === "trigger"} onClick={toggle("trigger")}>
                    <span className="ui-sr">Edit when it starts:</span>{" "}
                    <span className="au-detail">{triggerSentence(trigger) || "Choose what starts it"}</span>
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
                    <button type="button" className="product-button quiet" disabled={index === 0} onClick={() => moveStep(index, -1)}>Move up</button>
                    <button type="button" className="product-button quiet" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}>Move down</button>
                    <button type="button" className="product-button quiet" onClick={() => removeStep(index)}>Remove</button>
                  </div>
                </StepRow>
              ))}

              <li className={`au-step is-add${open === "add" ? " is-open" : ""}`}>
                <span className="au-mark" aria-hidden="true"><LuPlus /></span>
                {open === "add" ? (
                  <>
                    <div className="au-head">
                      <h3 data-focus="adding" tabIndex={-1}>Add a step</h3>
                      <button type="button" className="product-button quiet" onClick={() => { focusNext.current = "add"; setOpen(""); }}>Cancel</button>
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
        {error ? <p className="ui-notice bad" role="alert">{error}</p> : null}
        <div className="au-bar-actions">
          <span>{saved ? (dirty ? "You have unsaved changes." : "Everything is saved.") : "Not saved yet."}</span>
          {flow.enabled ? (
            <button type="button" className="product-button" disabled={busy} onClick={onTurnOff}>Turn off</button>
          ) : (
            <button type="button" className="product-button" disabled={busy} onClick={() => onSave(false)}>
              {saving === "draft" ? "Saving…" : "Save draft"}
            </button>
          )}
          <button type="button" className="product-button primary" disabled={busy} onClick={() => onSave(true)}>
            {saving === "on" ? "Saving…" : flow.enabled ? "Save" : "Turn on"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------- LISTS -------------------- */
function FlowRow({ flow, on, busy, canManage, issues, runs, runsKnown, paused, error, onEdit, onToggle, onRuns }) {
  const latest = runs.find((run) => run.last_run);
  const trouble = runs.filter((run) => run.status === "failed" || run.status === "held").length;
  return (
    <li className="au-row" data-flip={flow.id}>
      <h3 className="au-name">{flow.name}</h3>
      <p className="au-does">{flowSentence(flow)}</p>
      <p className="au-next">
        {latest ? <span>Last ran <time dateTime={latest.last_run}>{when(latest.last_run)}</time>{latest.lead_name ? ` for ${latest.lead_name}` : ""}.</span> : null}
        {trouble ? (
          <span>
            <b>{trouble === 1 ? "1 run needs a look." : `${trouble} runs need a look.`}</b>{" "}
            <button type="button" className="ui-link" onClick={onRuns}>See what happened</button>
          </span>
        ) : on && paused ? <span>It will not run while automatic sending is paused.</span>
          : on ? (!latest && runsKnown ? <span>Waiting for the first client it applies to.</span> : null)
            : error ? null : issues.length ? <span>Not ready to turn on. {issues.map(asSentence).join(" ")}</span>
              : <span>Ready to turn on.</span>}
      </p>
      {error ? <Problem>{error}</Problem> : null}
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
  entered: "Client entered the automation",
  reply: "Stopped because the client replied",
  completed: "Finished",
  retry: "Set to try again",
};

function Run({ run, canManage, busy, onRetry }) {
  const [open, setOpen] = useState(false);
  const events = useId();
  const [status, tone] = RUN_STATUS[run.status] || [asSentence(String(run.status || "unknown")), "inactive"];
  const outcomes = [
    [run.messages_sent, "sent"],
    [run.messages_skipped, "skipped"],
    [run.messages_held, "held"],
    [run.messages_failed, "failed"],
  ].filter(([amount]) => Number(amount) > 0);
  return (
    <li className="au-run">
      <div className="au-run-who">
        <strong>{run.lead_name || "Unknown client"}</strong>
        <span className={`health-pill ${tone}`}>{status}</span>
      </div>
      <p>
        {run.flow_name}
        {run.last_run ? <>, last activity <time dateTime={run.last_run}>{when(run.last_run)}</time></> : null}
        {run.status === "running" ? <>, at step {Number(run.current_step || 0) + 1}</> : null}
      </p>
      {outcomes.length || run.replies_received ? (
        <p className="au-run-counts ui-num">
          {outcomes.map(([amount, word]) => <span key={word}>{amount} {word}</span>)}
          {run.replies_received ? <span>{run.replies_received} {Number(run.replies_received) === 1 ? "reply" : "replies"}</span> : null}
        </p>
      ) : null}
      {run.failure_reason ? <p className="au-run-why">{run.failure_reason}</p> : null}
      {run.delivery_held && run.attempted_at ? (
        <p>Attempted {when(run.attempted_at)}{run.provider_id ? `, reference ${run.provider_id}` : ""}</p>
      ) : null}
      <div className="au-run-actions">
        {canManage && run.status === "failed" && !run.delivery_held && !run.delivery_failed ? (
          <button type="button" className="product-button" disabled={busy} onClick={onRetry}>{busy ? "Queueing…" : "Retry run"}</button>
        ) : null}
        <button type="button" className="product-button quiet" aria-expanded={open} aria-controls={open ? events : undefined} onClick={() => setOpen(!open)}>
          {open ? "Hide what happened" : "What happened"}
        </button>
      </div>
      {open ? (
        <ol className="au-events" id={events}>
          {(run.events || []).map((event, index) => (
            <li key={`${event.at}-${index}`}>
              <time dateTime={event.at || undefined}>{event.at ? when(event.at) : ""}</time>
              <span>{EVENT_WORDS[event.type] || event.label || event.type}</span>
            </li>
          ))}
          {!run.events?.length ? <li>Nothing has been recorded yet.</li> : null}
        </ol>
      ) : null}
    </li>
  );
}

function RunHistory({ userEmail, canManage, history, historyError, loadHistory, loadSummary, only, onShowAll }) {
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
      setError(err.message || "Could not load run history.");
    } finally {
      setLoading(false);
    }
  }, [loadHistory, loadSummary]);
  useEffect(() => { load(); }, [load]);

  const retry = async (run) => {
    setBusy(run.id);
    setError("");
    try {
      await api.retryRun(userEmail, run.flow_id, run.run_key || run.lead_id);
      await load();
    } catch (err) {
      setError(err.message);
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
        <button type="button" className="product-button" disabled={loading} onClick={load}>Refresh</button>
      </div>
      {problem ? <p className="ui-notice bad" role="alert">{problem}</p> : null}
      {!only && history?.length ? (
        <dl className="au-figures">
          <div>
            <dt>Clients entered</dt>
            <dd>{figures.leads_entered || 0}</dd>
            <dd className="au-figure-note">{figures.running || 0} running, {figures.completed || 0} completed, {figures.failed || 0} failed</dd>
          </div>
          <div>
            <dt>Messages sent</dt>
            <dd>{figures.messages_sent || 0}</dd>
            <dd className="au-figure-note">{figures.messages_skipped || 0} skipped, {figures.messages_held || 0} held, {figures.messages_failed || 0} failed</dd>
          </div>
          <div>
            <dt>Replies</dt>
            <dd>{figures.replies || 0}</dd>
          </div>
        </dl>
      ) : null}
      {runs.length ? (
        <ul className="au-list">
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

function SharedSettings({ userEmail, profile, onSaved }) {
  const [form, setForm] = useState(profile);
  const [state, setState] = useState("");
  const [error, setError] = useState("");
  const settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);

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
      setForm(next);
      onSaved(next);
      setState("saved");
      settle.current = setTimeout(() => setState(""), 2400);
    } catch (err) {
      setState("");
      const message = String(err.message || err);
      setError(message.includes("booking_link") ? "Enter the whole booking link, starting with https://." : message);
    }
  };
  const zone = form.timezone || "America/Toronto";

  return (
    <section aria-labelledby="au-settings">
      <div className="au-top">
        <div>
          <h2 id="au-settings">Settings for every automation</h2>
          <p>Your business name and booking link are written into messages. Messages wait during quiet hours, in the time zone you choose. Leave both times empty for none.</p>
        </div>
      </div>
      <form className="au-settings" onSubmit={save} noValidate>
        <Field label="Business name"><input {...field("business_name")} autoComplete="organization" /></Field>
        <Field label="Booking link"><input {...field("booking_link")} type="url" inputMode="url" placeholder="https://" /></Field>
        <Field label="Quiet hours start"><input {...field("quiet_hours_start")} type="time" /></Field>
        <Field label="Quiet hours end"><input {...field("quiet_hours_end")} type="time" /></Field>
        <Field label="Time zone">
          <select {...field("timezone")} value={zone}>
            {ZONES.some(([value]) => value === zone) ? null : <option value={zone}>{zone.replaceAll("_", " ")}</option>}
            {ZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <div className="au-settings-save">
          <button type="submit" className="product-button primary" disabled={state === "saving"}>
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
export default function Automations({ user }) {
  const userEmail = (user?.org_id || user?.email || "").toLowerCase();
  const role = String(user?.role || (userEmail === user?.email?.toLowerCase() ? "owner" : "member")).toLowerCase();
  const canManage = role === "owner" || role === "manager";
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
  const [whatsApp, setWhatsApp] = useState({ state: "loading", items: [] });
  const whatsAppNow = useRef(whatsApp);
  const whatsAppReady = useRef(null);

  const [editing, setEditing] = useState(null);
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
        .catch((err) => setHistoryError(err.message || "Could not load run history."))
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
    setEditing(flow);
  };
  const closeBuilder = (flowId) => {
    returnTo.current = flowId || "new";
    setEditing(null);
    setTab("flows");
  };
  const edit = (next) => {
    setSaveError("");
    setEditing(next);
  };
  const dirty = Boolean(editing) && JSON.stringify({ ...editing, enabled: null }) !== opened.current;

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
    let mounted = true;

    const showWhatsApp = (next) => {
      whatsAppNow.current = next;
      if (mounted) setWhatsApp(next);
    };
    showWhatsApp({ state: "loading", items: [] });
    whatsAppReady.current = api.getWATemplates(userEmail)
      .then((wa) => showWhatsApp({ state: "ready", items: Array.isArray(wa?.templates) ? wa.templates : [] }))
      .catch(() => showWhatsApp({ state: "failed", items: [] }));
    api.getHealth(userEmail)
      .catch(() => ({ ok: false, status: "unavailable" }))
      .then((next) => { if (mounted) setHealth(next); });

    (async () => {
      try {
        setLoading(true);
        setLoadError("");

        const [t, p] = await Promise.all([api.getTemplates(), api.getProfile(userEmail)]);

        if (!mounted) return;

        const templateItems = Array.isArray(t?.templates) ? t.templates : [];
        setTemplates(templateItems);
        setProfile({
          business_name: p?.profile?.business_name || "",
          booking_link: p?.profile?.booking_link || "",
          quiet_hours_start: p?.profile?.quiet_hours_start ?? "",
          quiet_hours_end: p?.profile?.quiet_hours_end ?? "",
          timezone: p?.profile?.timezone || "America/Toronto",
        });

        try {
          const requested = localStorage.getItem("retainai:selected-playbook") || "";
          const match = templateItems.find((template) => template.id === requested);
          if (requested && match && canManage) {
            openBuilder(cloneTemplateToFlow(match, userEmail));
          } else if (requested) {
            if (match) setTemplates([match]);
            else setPlaybookError("This playbook is unavailable. Choose another template.");
            setTab("templates");
          }
          localStorage.removeItem("retainai:selected-playbook");
        } catch {}

        await refreshFlows();
        if (mounted) loadHistory();
      } catch (e) {
        if (mounted) setLoadError(String(e.message || e));
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail, attempt]);

  const applyTemplate = (t) => openBuilder(cloneTemplateToFlow(t, userEmail));

  // Resolves at once when there is nothing to wait for.
  const readyToWrite = async (enabled) => {
    if (enabled && whatsAppNow.current.state === "loading") await whatsAppReady.current;
    if (historyRequest.current) await historyRequest.current;
    if (summaryRequest.current) await summaryRequest.current.catch(() => {});
  };
  const mustWait = (enabled) => Boolean(historyRequest.current || summaryRequest.current) || (enabled && whatsAppNow.current.state === "loading");
  const stopUnfinished = (flow) => {
    const issues = publicationIssues(flow, whatsAppNow.current);
    if (issues.length) throw new Error(`Before turning this on: ${issues.join(" ")}`);
  };

  const saveFlow = async (enabled) => {
    if (!editing || flowMutation.current) return;
    flowMutation.current = true;

    try {
      setSaving(enabled ? "on" : "draft");
      setSaveError("");

      if (mustWait(enabled)) await readyToWrite(enabled);
      if (enabled) stopUnfinished(editing);
      const payload = normalizeFlow({ ...editing, enabled }, userEmail);
      const isUpdate = !!payload.id && flowsNow.current.some((x) => x.id === payload.id);
      const result = isUpdate
        ? await api.updateFlow(userEmail, payload.id, payload)
        : await api.createFlow(userEmail, payload);
      const saved = normalizeFlow(result?.flow || payload, userEmail);
      recordSavedFlow(saved);
      // The write has succeeded. A failed list refresh must not leave a new
      // workflow looking unsaved and cause another create on retry.
      let said = !enabled ? "Draft saved. It will not run until you turn it on."
        : editing.enabled ? `“${saved.name}” is saved and still on.` : `“${saved.name}” is on.`;
      try { await refreshFlows(); }
      catch { said = "Automation saved. The list could not refresh, so reload to check the latest status."; }
      notify(said);
      closeBuilder(saved.id);
    } catch (e) {
      setSaveError(String(e.message || e));
    } finally {
      flowMutation.current = false;
      setSaving("");
    }
  };

  const changePublishedState = async (flow, enabled, inBuilder = false) => {
    if (flowMutation.current) return;
    flowMutation.current = true;
    setTurning({ id: flow.id, enabled });
    setSaveError("");
    setRowError(null);
    try {
      if (mustWait(enabled)) await readyToWrite(enabled);
      if (enabled) stopUnfinished(flow);
      // Only change the saved enabled flag. Pausing must not publish edits
      // that are still open in the builder.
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
          const back = await api.enableFlow(userEmail, flow.id, !enabled);
          recordSavedFlow(normalizeFlow(back?.flow || { ...saved, enabled: !enabled }, userEmail));
          setEditing((current) => current?.id === flow.id ? { ...current, enabled: !enabled } : current);
        },
      });
    } catch (err) {
      const text = String(err.message || err);
      if (inBuilder) setSaveError(text);
      else setRowError({ id: flow.id, text });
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
      setRowError({ id: flow.id, text: `This could not be deleted. ${String(err.message || err)}` });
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

  return (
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

      {!loading && editing ? (
        <Builder
          key={editing.id || "new"}
          flow={editing}
          setFlow={edit}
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
                <p><strong>Automatic sending is on.</strong> Automations that are on are checked every {health.evaluation_interval_minutes || 10} minutes.</p>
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
                    issues={flow.enabled ? [] : publicationIssues(flow, whatsApp)}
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

      {!loading && !editing && canManage && tab === "settings" ? (
        <SharedSettings userEmail={userEmail} profile={profile} onSaved={setProfile} />
      ) : null}

      <Confirm open={asking} ask={ask} onClose={() => setAsking(false)} />
    </div>
  );
}

// src/components/Automations.jsx
import React, { useEffect, useMemo, useRef, useState } from "react";
import api from "./AutomationsService";
import "./Automations.css";

/* -------------------- THEME -------------------- */
const C = {
  bg: "#171819",
  panel: "#1f2022",
  card: "#242628",
  soft: "#202224",
  border: "#2e3134",
  text: "#eef1f3",
  muted: "#aab0b6",
  gold: "#f7cb53",
  green: "#30b46c",
  redBg: "#3a1111",
  redTxt: "#ffbcbc",
};

const shellCard = {
  background: C.card,
  border: `1px solid ${C.border}`,
  borderRadius: 18,
  boxShadow: "0 8px 28px rgba(0,0,0,0.22)",
};

const softCard = {
  background: C.soft,
  border: `1px solid ${C.border}`,
  borderRadius: 16,
};

/* -------------------- UI PRIMITIVES -------------------- */
function Btn({ children, onClick, kind = "solid", disabled, type = "button", style = {}, ...props }) {
  const base = {
    borderRadius: 12,
    padding: "10px 14px",
    minHeight: 44,
    minWidth: 44,
    fontWeight: 800,
    cursor: disabled ? "not-allowed" : "pointer",
    transition: "0.15s ease",
    opacity: disabled ? 0.6 : 1,
    ...style,
  };

  if (kind === "ghost") {
    return (
      <button
        {...props}
        type={type}
        onClick={onClick}
        disabled={disabled}
        style={{
          ...base,
          background: "#2a2a2a",
          color: "#fff",
          border: `1px solid ${C.border}`,
        }}
      >
        {children}
      </button>
    );
  }

  if (kind === "danger") {
    return (
      <button
        {...props}
        type={type}
        onClick={onClick}
        disabled={disabled}
        style={{
          ...base,
          background: C.redBg,
          color: C.redTxt,
          border: "1px solid #4a1515",
        }}
      >
        {children}
      </button>
    );
  }

  if (kind === "outline") {
    return (
      <button
        {...props}
        type={type}
        onClick={onClick}
        disabled={disabled}
        style={{
          ...base,
          background: "transparent",
          color: C.gold,
          border: `1px solid ${C.gold}`,
        }}
      >
        {children}
      </button>
    );
  }

  return (
    <button
      {...props}
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        ...base,
        background: C.gold,
        color: "#111",
        border: "none",
      }}
    >
      {children}
    </button>
  );
}

const Input = React.forwardRef(function Input(props, ref) {
  return (
    <input
      ref={ref}
      {...props}
      style={{
        width: "100%",
        background: "#232323",
        color: "#fff",
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: "10px 12px",
        outline: "none",
        boxSizing: "border-box",
        ...(props.style || {}),
      }}
    />
  );
});

const TextArea = React.forwardRef(function TextArea(props, ref) {
  return (
    <textarea
      ref={ref}
      {...props}
      style={{
        width: "100%",
        background: "#232323",
        color: "#fff",
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: "10px 12px",
        outline: "none",
        resize: "vertical",
        boxSizing: "border-box",
        ...(props.style || {}),
      }}
    />
  );
});

function Select({ children, ...props }) {
  return (
    <select
      {...props}
      style={{
        width: "100%",
        background: "#232323",
        color: "#fff",
        border: `1px solid ${C.border}`,
        borderRadius: 12,
        padding: "10px 12px",
        outline: "none",
        boxSizing: "border-box",
        ...(props.style || {}),
      }}
    >
      {children}
    </select>
  );
}

function Toggle({ checked, onChange, label }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
      <span style={{ fontSize: 13, color: C.muted }}>Off</span>
      <div style={{ position: "relative", width: 50, height: 28 }}>
        <input
          type="checkbox"
          aria-label={label}
          checked={!!checked}
          onChange={onChange}
          style={{ position: "absolute", opacity: 0, inset: 0, cursor: "pointer" }}
        />
        <div
          style={{
            width: 50,
            height: 28,
            borderRadius: 999,
            background: "#2a2a2a",
            border: `1px solid ${C.border}`,
          }}
        />
        <div
          style={{
            position: "absolute",
            top: 3,
            left: checked ? 25 : 3,
            width: 20,
            height: 20,
            borderRadius: 999,
            background: checked ? "#fff" : "#777",
            transition: "0.15s ease",
          }}
        />
      </div>
      <span style={{ fontSize: 13, color: C.muted }}>On</span>
    </label>
  );
}

function Chip({ children, active, onClick, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      disabled={disabled}
      style={{
        borderRadius: 999,
        minHeight: 44,
        minWidth: 44,
        padding: "7px 11px",
        fontSize: 12,
        fontWeight: 800,
        cursor: "pointer",
        background: active ? C.gold : "#242424",
        color: active ? "#111" : "#fff",
        border: `1px solid ${active ? C.gold : C.border}`,
      }}
    >
      {children}
    </button>
  );
}

function SectionTitle({ title, subtitle, right }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 16,
        marginBottom: 14,
        flexWrap: "wrap",
      }}
    >
      <div>
        <div style={{ fontSize: 20, fontWeight: 900, color: C.text }}>{title}</div>
        {subtitle ? <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>{subtitle}</div> : null}
      </div>
      {right}
    </div>
  );
}

function StatCard({ label, value, accent }) {
  return (
    <div
      style={{
        ...softCard,
        padding: 14,
        borderColor: accent ? C.gold : C.border,
      }}
    >
      <div style={{ color: C.muted, fontSize: 12, fontWeight: 800 }}>{label}</div>
      <div style={{ color: C.text, fontSize: 24, fontWeight: 900, marginTop: 6 }}>{value}</div>
    </div>
  );
}

/* -------------------- TOKENS -------------------- */
const TOKENS = ["{{business_name}}", "{{booking_link}}", "{{lead.first_name}}", "{{last_ai_text}}"];

function TokenRow({ onInsert }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {TOKENS.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onInsert?.(t)}
          style={{
            fontSize: 12,
            background: "#242424",
            border: `1px solid ${C.border}`,
            color: "#fff",
            padding: "6px 9px",
            borderRadius: 10,
            cursor: "pointer",
          }}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

/* -------------------- HELPERS -------------------- */
const PRETTY_TRIGGER = {
  no_reply: (t) => `When a customer has not replied for ${t.days || 3} day${Number(t.days || 3) === 1 ? "" : "s"}`,
  new_lead: (t) => `When a new customer is added (within ${t.within_hours || 24} hours)`,
  appointment_reminder: () => "Day before an appointment",
  appointment_no_show: () => "When a customer misses an appointment",
  appointment_completed: (t) => `After a completed appointment (within ${t.within_days || 2} days)`,
};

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

function collectWhatsAppTemplateIssues(flow, rawTemplates) {
  const templates = normalizeWATemplates(rawTemplates);
  const issues = [];

  const inspectSteps = (steps, prefix = "") => {
    (Array.isArray(steps) ? steps : []).forEach((step, index) => {
      const label = `${prefix}step ${index + 1}`;

      if (step?.type === "send_email" && !step.body?.trim() && (step.body !== undefined || !step.html?.trim())) {
        issues.push(`${label}: write the email message.`);
      }

      if (step?.type === "send_whatsapp") {
        const config = step.template || {};
        if (!config.name) {
          issues.push(`${label}: select an approved WhatsApp template fallback.`);
        } else {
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
        inspectSteps(step.then, `${label} → `);
      }
    });
  };

  inspectSteps(flow?.steps || []);
  return issues;
}

function humanStepLabel(step) {
  if (!step?.type) return "Step";

  if (step.type === "wait") {
    const d = Number(step.days || 0);
    const h = Number(step.hours || 0);
    const m = Number(step.minutes || 0);
    const bits = [];
    if (d) bits.push(`${d} day${d === 1 ? "" : "s"}`);
    if (h) bits.push(`${h} hour${h === 1 ? "" : "s"}`);
    if (m) bits.push(`${m} min`);
    return `Wait ${bits.length ? bits.join(", ") : "for a bit"}`;
  }

  if (step.type === "ai_draft") return "Create an AI draft";
  if (step.type === "send_email") return "Send an email";
  if (step.type === "send_whatsapp") {
    return step?.template?.name ? `Send WhatsApp template: ${step.template.name}` : "Send a WhatsApp message";
  }
  if (step.type === "push_owner") return "Notify the owner";
  if (step.type === "add_tag") return `Add tag: ${step.tag || "Needs Attention"}`;
  if (step.type === "if_no_reply") return `If no reply in ${step.within_days || 2} day(s)`;
  if (step.type === "if_no_booking") return `If no booking in ${step.within_days || 2} day(s)`;

  return step.type.replaceAll("_", " ");
}

function flowSummary(flow) {
  const trig = flow?.trigger || {};
  const triggerText = trig.type ? PRETTY_TRIGGER[trig.type]?.(trig) || trig.type : "Choose a trigger";
  const stepCount = Array.isArray(flow?.steps) ? flow.steps.length : 0;
  return `${triggerText}. ${stepCount} step${stepCount === 1 ? "" : "s"} in this automation.`;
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
      return { type: "push_owner", title: "Customer follow-up", message: "This customer may benefit from a personal call." };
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
  send_email: "Write a message for the customer.",
  send_whatsapp: "Send a message or an approved template.",
  wait: "Leave time before the next action.",
  ai_draft: "Prepare a draft for a later message step.",
  if_no_reply: "Add actions that run if there is still no reply.",
  if_no_booking: "Add actions that run if no appointment is booked.",
  push_owner: "Send the owner a reminder to follow up.",
  add_tag: "Keep the customer's record organized.",
};

function publicationIssues(flow, waTemplates) {
  const issues = [];
  if (!flow.name?.trim()) issues.push("Give this automation a name.");
  if (!flow.trigger?.type) issues.push("Choose a trigger.");
  if (!flow.steps?.length) issues.push("Add at least one step.");
  return [...issues, ...collectWhatsAppTemplateIssues(flow, waTemplates)];
}

function cloneTemplateToFlow(template, userEmail) {
  const f = JSON.parse(JSON.stringify(template || {}));
  delete f.id;
  f.enabled = false;
  f.owner = userEmail;
  return normalizeFlow(f, userEmail);
}

function ArrowRight() {
  return (
    <svg width="36" height="16" viewBox="0 0 36 16" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M0 8H30" stroke="#3a3a3a" strokeWidth="2" />
      <path d="M25 3L30 8L25 13" stroke="#3a3a3a" strokeWidth="2" />
    </svg>
  );
}

function FlowNode({ title, subtitle }) {
  return (
    <div
      style={{
        background: C.soft,
        border: `1px solid ${C.border}`,
        borderRadius: 14,
        padding: 12,
        minWidth: 180,
        maxWidth: 240,
        boxShadow: "0 2px 18px rgba(0,0,0,0.18)",
        flex: "0 0 auto",
      }}
    >
      <div style={{ color: C.muted, fontSize: 12 }}>{subtitle}</div>
      <div
        style={{
          color: "#fff",
          fontWeight: 900,
          marginTop: 4,
          lineHeight: 1.3,
          wordBreak: "break-word",
        }}
      >
        {title}
      </div>
    </div>
  );
}

function FlowDiagram({ flow }) {
  const trig = flow?.trigger || {};
  const title =
    trig.type === "no_reply"
      ? `No reply (${trig.days || 3}d)`
      : trig.type === "new_lead"
      ? `New customer (≤ ${trig.within_hours || 24}h)`
      : trig.type === "appointment_reminder"
      ? "Day before an appointment"
      : trig.type === "appointment_no_show"
      ? "Appointment no-show"
      : trig.type === "appointment_completed"
      ? `Appointment completed (≤ ${trig.within_days || 2}d)`
      : "Trigger";

  const steps = flow?.steps || [];

  return (
    <div
      style={{
        overflowX: "auto",
        overflowY: "hidden",
        maxWidth: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          width: "max-content",
          minWidth: "100%",
          paddingBottom: 4,
        }}
      >
        <FlowNode subtitle="Trigger" title={title} />
        {steps.map((s, i) => (
          <React.Fragment key={i}>
            <ArrowRight />
            <FlowNode subtitle="Step" title={humanStepLabel(s)} />
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

/* -------------------- FIELD -------------------- */
function Field({ label, children }) {
  return (
    <label style={{ display: "block" }}>
      <div style={{ fontSize: 12, color: C.muted, marginBottom: 6, fontWeight: 800 }}>{label}</div>
      {children}
    </label>
  );
}

/* -------------------- STEP EDITOR -------------------- */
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

function StepCard({ step, onChange, onRemove, waTemplates }) {
  const set = (patch) => {
    const next = { ...step, ...patch };
    if (step.type === "send_email" && "body" in patch) delete next.html;
    onChange(next);
  };
  const emailBodyRef = useRef(null);
  const waBodyRef = useRef(null);

  const insertToken = (ref, tok, key) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart || 0;
    const end = el.selectionEnd || 0;
    const next = el.value.slice(0, start) + tok + el.value.slice(end);
    el.value = next;
    el.selectionStart = el.selectionEnd = start + tok.length;
    el.focus();
    set({ [key]: next });
  };

  const normalizedTemplates = useMemo(() => normalizeWATemplates(waTemplates || []), [waTemplates]);

  const waTpl = step.template || {};
  const setTpl = (patch) => set({ template: { ...(step.template || {}), ...patch } });

  const selectedTpl = useMemo(
    () => normalizedTemplates.find((t) => t.name === waTpl.name) || null,
    [normalizedTemplates, waTpl.name]
  );

  const selectedLangMeta = useMemo(() => {
    if (!selectedTpl) return null;
    const code = waTpl.language || selectedTpl.languages[0]?.code;
    return selectedTpl.languages.find((l) => l.code === code) || selectedTpl.languages[0] || null;
  }, [selectedTpl, waTpl.language]);

  const paramCount = Number(selectedLangMeta?.body_params || 0);
  const paramsArray = useMemo(
    () => resizeParamValues(waTpl.params, paramCount),
    [waTpl.params, paramCount]
  );
  const filledParamCount = paramsArray.filter((value) =>
    String(value || "").trim()
  ).length;
  const templateSupported = selectedLangMeta?.supported_by_automations !== false;
  const templateReady =
    !!waTpl.name &&
    !!selectedLangMeta &&
    templateSupported &&
    filledParamCount === paramCount;

  const fillCommonParams = () => {
    setTpl({ params: resizeParamValues([], paramCount, true) });
  };

  const selectTemplate = (name) => {
    const template = normalizedTemplates.find((item) => item.name === name);
    const language =
      template?.languages.find((item) => item.supported_by_automations) ||
      template?.languages[0] ||
      null;
    const count = Number(language?.body_params || 0);
    setTpl({
      name,
      language: language?.code || "en_US",
      params: resizeParamValues([], count, true),
    });
  };

  const selectLanguage = (code) => {
    const language = selectedTpl?.languages.find((item) => item.code === code);
    const count = Number(language?.body_params || 0);
    setTpl({
      language: code,
      params: resizeParamValues(waTpl.params, count, true),
    });
  };

  return (
    <div style={{ ...softCard, padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", marginBottom: 12 }}>
        <div>
          <div style={{ color: C.text, fontSize: 16, fontWeight: 900 }}>{humanStepLabel(step)}</div>
          <div style={{ color: C.muted, fontSize: 12, marginTop: 3 }}>{step.type.replaceAll("_", " ")}</div>
        </div>
        <Btn kind="danger" onClick={onRemove}>
          Remove
        </Btn>
      </div>

      {step.type === "wait" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 10 }}>
          <Field label="Days">
            <Input type="number" value={step.days || 0} onChange={(e) => set({ days: +e.target.value })} />
          </Field>
          <Field label="Hours">
            <Input type="number" value={step.hours || 0} onChange={(e) => set({ hours: +e.target.value })} />
          </Field>
          <Field label="Minutes">
            <Input type="number" value={step.minutes || 0} onChange={(e) => set({ minutes: +e.target.value })} />
          </Field>
        </div>
      )}

      {step.type === "ai_draft" && (
        <div style={{ color: C.muted, fontSize: 13 }}>
          RetainAI will draft the message first so the next message step can use <b>{"{{last_ai_text}}"}</b>.
        </div>
      )}

      {step.type === "send_email" && (
        <div style={{ display: "grid", gap: 12 }}>
          <Field label="Email subject">
            <Input
              value={step.subject || ""}
              onChange={(e) => set({ subject: e.target.value })}
              placeholder="Quick check-in from {{business_name}}"
            />
          </Field>

          <Field label="Email body">
            <TextArea
              ref={emailBodyRef}
              rows={5}
              value={step.body ?? emailText(step.html)}
              onChange={(e) => set({ body: e.target.value })}
              placeholder={"Hi {{lead.first_name}},\n\nJust checking in. Book here: {{booking_link}}\n\nThanks,\n{{business_name}}"}
            />
          </Field>

          <TokenRow onInsert={(t) => insertToken(emailBodyRef, t, "body")} />
        </div>
      )}

      {step.type === "send_whatsapp" && (
        <div style={{ display: "grid", gap: 14 }}>
          <div
            style={{
              ...softCard,
              padding: 14,
              background: "#1c1e20",
              display: "grid",
              gap: 12,
            }}
          >
            <div>
              <div style={{ color: C.text, fontWeight: 900 }}>Message inside the 24-hour window</div>
              <div style={{ color: C.muted, fontSize: 12, marginTop: 4, lineHeight: 1.5 }}>
                RetainAI sends this regular message when the customer has contacted you within the last 24 hours.
              </div>
            </div>

            <Field label="WhatsApp message">
              <TextArea
                ref={waBodyRef}
                rows={4}
                value={step.text || ""}
                onChange={(e) => set({ text: e.target.value })}
                placeholder="Use {{last_ai_text}} or write a message with your business and booking link."
              />
            </Field>

            <TokenRow onInsert={(token) => insertToken(waBodyRef, token, "text")} />
          </div>

          <div
            style={{
              ...softCard,
              padding: 16,
              background: "#191b1d",
              borderColor: waTpl.name
                ? templateReady
                  ? "rgba(48,180,108,0.55)"
                  : "rgba(247,203,83,0.48)"
                : C.border,
              display: "grid",
              gap: 14,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 14,
                flexWrap: "wrap",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ color: C.text, fontWeight: 900, fontSize: 16 }}>
                  Approved template fallback
                </div>
                <div style={{ color: C.muted, fontSize: 12, marginTop: 4, lineHeight: 1.5 }}>
                  Required when the 24-hour customer-service window is closed. The parameter count must exactly match Meta's approved template.
                </div>
              </div>

              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  color: C.muted,
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={!!waTpl.name}
                  onChange={(e) => {
                    if (e.target.checked) {
                      const first = normalizedTemplates.find((template) =>
                        template.languages.some((language) => language.supported_by_automations)
                      ) || normalizedTemplates[0];
                      selectTemplate(first?.name || "");
                    } else {
                      set({ template: undefined });
                    }
                  }}
                />
                Enabled
              </label>
            </div>

            {!normalizedTemplates.length ? (
              <div
                style={{
                  border: "1px solid rgba(255,188,188,0.25)",
                  background: "rgba(58,17,17,0.5)",
                  color: C.redTxt,
                  borderRadius: 12,
                  padding: 12,
                  fontSize: 13,
                  lineHeight: 1.5,
                }}
              >
                No approved WhatsApp templates were returned. Check the Connected Accounts page and confirm the WABA ID, access token, and approved templates in Meta.
              </div>
            ) : null}

            {waTpl.name ? (
              <div style={{ display: "grid", gap: 14 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                    gap: 10,
                  }}
                >
                  <Field label="Template">
                    <Select value={waTpl.name || ""} onChange={(e) => selectTemplate(e.target.value)}>
                      <option value="">Select an approved template…</option>
                      {normalizedTemplates.map((template) => (
                        <option key={template.name} value={template.name}>
                          {template.name}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field label="Language">
                    <Select
                      value={waTpl.language || selectedTpl?.languages?.[0]?.code || "en_US"}
                      onChange={(e) => selectLanguage(e.target.value)}
                    >
                      {(selectedTpl?.languages || []).map((language) => (
                        <option key={language.code} value={language.code}>
                          {language.code}
                          {language.supported_by_automations ? "" : " — needs advanced setup"}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>

                {selectedLangMeta ? (
                  <>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <span
                        style={{
                          borderRadius: 999,
                          padding: "5px 9px",
                          background: "rgba(48,180,108,0.13)",
                          border: "1px solid rgba(48,180,108,0.35)",
                          color: C.green,
                          fontSize: 11,
                          fontWeight: 900,
                        }}
                      >
                        Approved
                      </span>
                      <span
                        style={{
                          borderRadius: 999,
                          padding: "5px 9px",
                          background: "rgba(247,203,83,0.1)",
                          border: "1px solid rgba(247,203,83,0.28)",
                          color: C.gold,
                          fontSize: 11,
                          fontWeight: 900,
                        }}
                      >
                        {paramCount} body variable{paramCount === 1 ? "" : "s"}
                      </span>
                      {selectedLangMeta.category ? (
                        <span
                          style={{
                            borderRadius: 999,
                            padding: "5px 9px",
                            background: "rgba(170,176,182,0.08)",
                            border: `1px solid ${C.border}`,
                            color: C.muted,
                            fontSize: 11,
                            fontWeight: 900,
                          }}
                        >
                          {selectedLangMeta.category}
                        </span>
                      ) : null}
                    </div>

                    {!templateSupported ? (
                      <div
                        style={{
                          border: "1px solid rgba(255,188,188,0.3)",
                          background: "rgba(58,17,17,0.5)",
                          color: C.redTxt,
                          borderRadius: 12,
                          padding: 12,
                          fontSize: 13,
                          lineHeight: 1.5,
                        }}
                      >
                        This template needs {selectedLangMeta.unsupported_reason || "advanced header or button parameters"}. Choose a text-body template for this automation.
                      </div>
                    ) : null}

                    <div
                      style={{
                        border: `1px solid ${C.border}`,
                        background: "#202224",
                        borderRadius: 14,
                        padding: 14,
                      }}
                    >
                      <div style={{ color: C.muted, fontSize: 11, fontWeight: 900, marginBottom: 8 }}>
                        APPROVED BODY PREVIEW
                      </div>
                      <div
                        style={{
                          color: C.text,
                          whiteSpace: "pre-wrap",
                          lineHeight: 1.55,
                          fontSize: 13,
                          wordBreak: "break-word",
                        }}
                      >
                        {selectedLangMeta.body_text || "This template has no body preview."}
                      </div>
                    </div>

                    {paramCount > 0 ? (
                      <div style={{ display: "grid", gap: 10 }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                            flexWrap: "wrap",
                          }}
                        >
                          <div>
                            <div style={{ color: C.text, fontWeight: 900 }}>Map every template variable</div>
                            <div style={{ color: C.muted, fontSize: 12, marginTop: 3 }}>
                              {filledParamCount} of {paramCount} complete. Values are rendered separately and sent to Meta in the approved order.
                            </div>
                          </div>
                          <Btn kind="ghost" onClick={fillCommonParams}>
                            Use recommended mapping
                          </Btn>
                        </div>

                        {paramsArray.map((value, index) => {
                          const key = selectedLangMeta.body_param_keys?.[index] || String(index + 1);
                          const example = selectedLangMeta.body_example_params?.[index] || "";
                          return (
                            <div
                              key={`${waTpl.name}_${waTpl.language}_${index}`}
                              style={{
                                ...softCard,
                                padding: 12,
                                background: "#1e2022",
                                display: "grid",
                                gap: 9,
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  gap: 10,
                                  flexWrap: "wrap",
                                }}
                              >
                                <div style={{ color: C.text, fontWeight: 900, fontSize: 13 }}>
                                  {`{{${key}}}`}
                                </div>
                                {example ? (
                                  <div style={{ color: C.muted, fontSize: 11 }}>Example: {example}</div>
                                ) : null}
                              </div>

                              <Input
                                value={value}
                                onChange={(e) => {
                                  const next = [...paramsArray];
                                  next[index] = e.target.value;
                                  setTpl({ params: next });
                                }}
                                placeholder={WA_DEFAULT_PARAM_TOKENS[index] || "Enter a fixed value or token"}
                              />

                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                {WA_PARAM_TOKEN_OPTIONS.map((option) => (
                                  <button
                                    key={`${index}_${option.value}`}
                                    type="button"
                                    onClick={() => {
                                      const next = [...paramsArray];
                                      next[index] = option.value;
                                      setTpl({ params: next });
                                    }}
                                    style={{
                                      borderRadius: 999,
                                      border: `1px solid ${C.border}`,
                                      background: value === option.value ? C.gold : "#252729",
                                      color: value === option.value ? "#111" : C.text,
                                      padding: "5px 8px",
                                      fontSize: 10,
                                      fontWeight: 900,
                                      cursor: "pointer",
                                    }}
                                  >
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        style={{
                          border: "1px solid rgba(48,180,108,0.28)",
                          background: "rgba(48,180,108,0.08)",
                          color: C.green,
                          borderRadius: 12,
                          padding: 12,
                          fontSize: 13,
                        }}
                      >
                        This approved template has no body variables. No parameter mapping is required.
                      </div>
                    )}

                    <div
                      style={{
                        border: `1px solid ${
                          templateReady ? "rgba(48,180,108,0.35)" : "rgba(247,203,83,0.3)"
                        }`,
                        background: templateReady
                          ? "rgba(48,180,108,0.08)"
                          : "rgba(247,203,83,0.07)",
                        color: templateReady ? C.green : C.gold,
                        borderRadius: 12,
                        padding: 11,
                        fontSize: 12,
                        fontWeight: 800,
                      }}
                    >
                      {templateReady
                        ? `Ready: RetainAI will send exactly ${paramCount} parameter${paramCount === 1 ? "" : "s"}.`
                        : "Complete the template setup before activating this automation."}
                    </div>
                  </>
                ) : null}
              </div>
            ) : (
              <div style={{ color: C.muted, fontSize: 13 }}>
                Enable the fallback and choose an approved template before activating this WhatsApp step.
              </div>
            )}
          </div>
        </div>
      )}

      {(step.type === "if_no_reply" || step.type === "if_no_booking") && (
        <div style={{ display: "grid", gap: 12 }}>
          <Field label="Check after how many days?">
            <Input
              type="number"
              value={step.within_days || 2}
              onChange={(e) => set({ within_days: +e.target.value })}
              style={{ maxWidth: 160 }}
            />
          </Field>

          <div>
            <div style={{ color: C.text, fontWeight: 800, marginBottom: 8 }}>Then do this</div>
            <div style={{ display: "grid", gap: 10 }}>
              {(step.then || []).map((s, i) => (
                <StepCard
                  key={i}
                  step={s}
                  waTemplates={waTemplates}
                  onChange={(patch) => {
                    const arr = [...(step.then || [])];
                    arr[i] = patch;
                    set({ then: arr });
                  }}
                  onRemove={() => {
                    const arr = [...(step.then || [])];
                    arr.splice(i, 1);
                    set({ then: arr });
                  }}
                />
              ))}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              {["send_email", "send_whatsapp", "wait"].map((t) => (
                <Btn
                  key={t}
                  kind="ghost"
                  onClick={() => set({ then: [...(step.then || []), buildDefaultStep(t)] })}
                >
                  + {STEP_ACTION_LABELS[t] || t.replaceAll("_", " ")}
                </Btn>
              ))}
            </div>
          </div>
        </div>
      )}

      {step.type === "push_owner" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 10 }}>
          <Field label="Notification title">
            <Input value={step.title || "Give them a quick call"} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Notification message">
            <Input value={step.message || "This customer may benefit from a personal call."} onChange={(e) => set({ message: e.target.value })} />
          </Field>
        </div>
      )}

      {step.type === "add_tag" && (
        <Field label="Tag to add">
          <Input value={step.tag || "Needs Attention"} onChange={(e) => set({ tag: e.target.value })} />
        </Field>
      )}
    </div>
  );
}

function TemplateCard({ template, onUse }) {
  const previewTrigger = PRETTY_TRIGGER[template?.trigger?.type]?.(template.trigger || {}) || "Ready-to-use automation";
  const stepCount = Array.isArray(template?.steps) ? template.steps.length : 0;

  return (
    <div style={{ ...shellCard, padding: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div>
          <div style={{ color: C.text, fontWeight: 900, fontSize: 18 }}>
            {template?.name || "Automation Template"}
          </div>
          <div style={{ color: C.muted, fontSize: 13, marginTop: 6 }}>{previewTrigger}</div>
        </div>
        <div
          style={{
            background: "rgba(247,203,83,0.12)",
            color: C.gold,
            border: "1px solid rgba(247,203,83,0.3)",
            borderRadius: 999,
            padding: "5px 10px",
            fontSize: 12,
            fontWeight: 900,
          }}
        >
          {stepCount} step{stepCount === 1 ? "" : "s"}
        </div>
      </div>

      <div style={{ marginTop: 14, color: C.text, fontSize: 14, lineHeight: 1.55 }}>
        {flowSummary(template)}
      </div>

      <div style={{ marginTop: 16 }}>
        {onUse && <Btn onClick={onUse}>Use Template</Btn>}
      </div>
    </div>
  );
}

function FlowCard({ flow, onEdit, onDelete, onToggle, busy, canManage }) {
  return (
    <div style={{ ...shellCard, padding: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ color: C.text, fontWeight: 900, fontSize: 18 }}>{flow.name}</div>
            <span
              style={{
                background: flow.enabled ? "rgba(48,180,108,0.13)" : "rgba(170,176,182,0.12)",
                color: flow.enabled ? C.green : C.muted,
                border: `1px solid ${flow.enabled ? "rgba(48,180,108,0.3)" : "rgba(170,176,182,0.25)"}`,
                borderRadius: 999,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 900,
              }}
            >
              {flow.enabled ? "Active" : "Draft"}
            </span>
          </div>

          <div style={{ color: C.muted, fontSize: 13, marginTop: 8 }}>
            {flowSummary(flow)}
          </div>
        </div>

        {canManage && <Btn kind="outline" onClick={onToggle} disabled={busy} aria-label={`${flow.enabled ? "Pause" : "Publish"} ${flow.name}`}>
          {flow.enabled ? "Pause" : "Publish"}
        </Btn>}
      </div>

      <div style={{ marginTop: 14 }}>
        <FlowDiagram flow={flow} />
      </div>

      {canManage && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
        <Btn kind="ghost" onClick={onEdit} disabled={busy}>
          Edit
        </Btn>
        <Btn kind="danger" onClick={onDelete} disabled={busy}>
          Delete
        </Btn>
      </div>}
    </div>
  );
}

function TriggerChooser({ editing, setEditing }) {
  const trig = editing?.trigger || { type: "" };

  const setTriggerType = (type) => {
    setEditing({
      ...editing,
      trigger:
        type === "no_reply"
          ? { type, days: trig.days || 3 }
          : type === "new_lead"
          ? { type, within_hours: trig.within_hours || 24 }
          : type === "appointment_completed"
          ? { type, within_days: trig.within_days || 2 }
          : { type },
    });
  };

  return (
    <div style={{ ...shellCard, padding: 18 }}>
      <SectionTitle
        title="Choose a trigger"
        subtitle="What should start this automation?"
      />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <Chip active={trig.type === "no_reply"} onClick={() => setTriggerType("no_reply")}>
          No reply
        </Chip>
        <Chip active={trig.type === "new_lead"} onClick={() => setTriggerType("new_lead")}>
          New customer
        </Chip>
        <Chip active={trig.type === "appointment_reminder"} onClick={() => setTriggerType("appointment_reminder")}>
          Day before an appointment
        </Chip>
        <Chip active={trig.type === "appointment_no_show"} onClick={() => setTriggerType("appointment_no_show")}>
          Appointment no-show
        </Chip>
        <Chip active={trig.type === "appointment_completed"} onClick={() => setTriggerType("appointment_completed")}>
          Appointment completed
        </Chip>
      </div>

      {trig.type === "no_reply" && (
        <Field label="How many days with no reply?">
          <Input
            type="number"
            value={trig.days || 3}
            onChange={(e) =>
              setEditing({
                ...editing,
                trigger: { ...trig, days: +e.target.value },
              })
            }
            style={{ maxWidth: 180 }}
          />
        </Field>
      )}

      {trig.type === "new_lead" && (
        <Field label="Treat as a new customer for how many hours?">
          <Input
            type="number"
            value={trig.within_hours || 24}
            onChange={(e) =>
              setEditing({
                ...editing,
                trigger: { ...trig, within_hours: +e.target.value },
              })
            }
            style={{ maxWidth: 180 }}
          />
        </Field>
      )}

      {trig.type === "appointment_completed" && (
        <Field label="Run for appointments completed within how many days?">
          <Input
            type="number"
            min="1"
            max="90"
            value={trig.within_days || 2}
            onChange={(e) =>
              setEditing({
                ...editing,
                trigger: { ...trig, within_days: +e.target.value },
              })
            }
            style={{ maxWidth: 180 }}
          />
        </Field>
      )}
    </div>
  );
}

function GuardrailsCard({ editing, setEditing }) {
  return (
    <div style={{ ...shellCard, padding: 18 }}>
      <SectionTitle
        title="Sending rules"
        subtitle="Choose how this automation respects your customers' time."
      />

      <div style={{ display: "grid", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <div style={{ color: C.text, fontWeight: 800 }}>Stop if the customer replies</div>
            <div style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>
              Prevents follow-ups after the conversation becomes active again.
            </div>
          </div>
          <Toggle
            label="Stop if the customer replies"
            checked={editing.auto_stop_on_reply}
            onChange={(e) => setEditing({ ...editing, auto_stop_on_reply: e.target.checked })}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <div style={{ color: C.text, fontWeight: 800 }}>Respect quiet hours</div>
            <div style={{ color: C.muted, fontSize: 12, marginTop: 4 }}>
              Delays sends if the message would go out too late or too early.
            </div>
          </div>
          <Toggle
            label="Respect quiet hours"
            checked={editing.caps?.respect_quiet_hours !== false}
            onChange={(e) =>
              setEditing({
                ...editing,
                caps: { ...(editing.caps || {}), respect_quiet_hours: e.target.checked },
              })
            }
          />
        </div>

        <Field label="Maximum sends per client each day">
          <Input
            type="number"
            min={1}
            value={editing.caps?.per_lead_per_day ?? 1}
            onChange={(e) =>
              setEditing({
                ...editing,
                caps: { ...(editing.caps || {}), per_lead_per_day: +e.target.value },
              })
            }
            style={{ maxWidth: 180 }}
          />
        </Field>
        <small>Counts email and WhatsApp across all automations, except appointment reminders. Resets at midnight in your workspace time zone.</small>
      </div>
    </div>
  );
}

function BranchSummary({ steps }) {
  if (!steps?.length) return null;
  return (
    <ol className="workflow-branch" aria-label="Conditional actions">
      {steps.map((step, index) => (
        <li key={index}>
          <span>{humanStepLabel(step)}</span>
          <BranchSummary steps={step.then} />
        </li>
      ))}
    </ol>
  );
}

function WorkflowBuilder({ editing, setEditing, waTemplates, busy }) {
  const [selection, setSelection] = useState("trigger");
  const editorHeading = useRef(null);
  const steps = editing.steps || [];
  const selectedStep = typeof selection === "number" ? steps[selection] : null;
  const trigger = editing.trigger || {};
  const triggerLabel = PRETTY_TRIGGER[trigger.type]?.(trigger) || "Choose what starts this workflow";

  const select = (next) => {
    setSelection(next);
    // On a narrow screen the editor follows the canvas. Bring the selected
    // controls into view without moving desktop users away from the sequence.
    if (window.matchMedia?.("(max-width: 1100px)").matches) {
      window.requestAnimationFrame(() => editorHeading.current?.focus());
    }
  };
  const addStep = (type) => {
    setEditing({ ...editing, steps: [...steps, buildDefaultStep(type)] });
    select(steps.length);
  };
  const removeStep = () => {
    setEditing({ ...editing, steps: steps.filter((_, index) => index !== selection) });
    select(steps.length > 1 ? Math.min(selection, steps.length - 2) : "trigger");
  };
  const moveStep = (direction) => {
    const next = [...steps];
    const target = selection + direction;
    [next[selection], next[target]] = [next[target], next[selection]];
    setEditing({ ...editing, steps: next });
    select(target);
  };

  return (
    <div className="automation-builder-grid">
      <section className="workflow-canvas" aria-label="Workflow sequence">
        <div className="workflow-canvas-heading">
          <span>YOUR WORKFLOW</span>
          <span>{steps.length} {steps.length === 1 ? "step" : "steps"}</span>
        </div>
        <ol className="workflow-sequence">
          <li className="workflow-sequence-item">
            <button type="button" className={`workflow-node ${selection === "trigger" ? "is-selected" : ""}`}
              onClick={() => select("trigger")} disabled={busy} aria-current={selection === "trigger" ? "step" : undefined}
              aria-controls="workflow-editor" aria-label="Edit trigger">
              <span className="workflow-node-number" aria-hidden="true">↳</span>
              <span className="workflow-node-copy"><span className="workflow-node-kind">Trigger</span><strong>{triggerLabel}</strong></span>
              <span className="workflow-node-edit" aria-hidden="true">Edit</span>
            </button>
          </li>
          {steps.map((step, index) => (
            <li className="workflow-sequence-item" key={index}>
              <button type="button" className={`workflow-node ${selection === index ? "is-selected" : ""}`}
                onClick={() => select(index)} disabled={busy} aria-current={selection === index ? "step" : undefined}
                aria-controls="workflow-editor" aria-label={`Edit step ${index + 1}: ${humanStepLabel(step)}`}>
                <span className="workflow-node-number" aria-hidden="true">{index + 1}</span>
                <span className="workflow-node-copy"><span className="workflow-node-kind">Step {index + 1}</span><strong>{humanStepLabel(step)}</strong></span>
                <span className="workflow-node-edit" aria-hidden="true">Edit</span>
              </button>
              <BranchSummary steps={step.then} />
            </li>
          ))}
          <li className="workflow-sequence-item workflow-sequence-end">
            <button type="button" className={`workflow-add ${selection === "add" ? "is-selected" : ""}`}
              onClick={() => select("add")} disabled={busy} aria-controls="workflow-editor" aria-pressed={selection === "add"}>
              <span aria-hidden="true">＋</span> Add step
            </button>
          </li>
        </ol>
        <button type="button" className={`workflow-rules ${selection === "rules" ? "is-selected" : ""}`}
          onClick={() => select("rules")} disabled={busy} aria-controls="workflow-editor" aria-pressed={selection === "rules"}>
          <strong>Sending rules</strong>
          <span>{editing.auto_stop_on_reply ? "Stops on reply" : "Continues after a reply"} · {editing.caps?.respect_quiet_hours !== false ? "Quiet hours on" : "Quiet hours off"}</span>
        </button>
      </section>

      <section className="workflow-editor" id="workflow-editor" aria-labelledby="workflow-editor-heading">
        <div className="workflow-editor-heading">
          <h2 id="workflow-editor-heading" tabIndex={-1} ref={editorHeading}>
            {selection === "trigger" ? "When it starts" : selection === "rules" ? "Workflow settings" : selection === "add" ? "Add a step" : `Step ${selection + 1}`}
          </h2>
          <p>{selection === "add" ? "Choose the next action in your workflow." : "Select any card to edit its details."}</p>
        </div>
        <fieldset className="workflow-fields" disabled={busy}>
          {selection === "trigger" && <TriggerChooser editing={editing} setEditing={setEditing} />}
          {selection === "rules" && <GuardrailsCard editing={editing} setEditing={setEditing} />}
          {selection === "add" && (
            <div className="workflow-actions">
              {Object.keys(STEP_DESCRIPTIONS).map((type) => (
                <button type="button" key={type} className="workflow-action" onClick={() => addStep(type)}>
                  <strong>{STEP_ACTION_LABELS[type]}</strong><span>{STEP_DESCRIPTIONS[type]}</span>
                </button>
              ))}
            </div>
          )}
          {selectedStep && (
            <>
              <div className="workflow-step-order">
                <Btn kind="ghost" onClick={() => moveStep(-1)} disabled={selection === 0} aria-label="Move step up">↑ Move up</Btn>
                <Btn kind="ghost" onClick={() => moveStep(1)} disabled={selection === steps.length - 1} aria-label="Move step down">↓ Move down</Btn>
              </div>
              <StepCard key={selection} step={selectedStep} waTemplates={waTemplates} onRemove={removeStep}
                onChange={(step) => setEditing({ ...editing, steps: steps.map((current, index) => index === selection ? step : current) })} />
            </>
          )}
        </fieldset>
      </section>
    </div>
  );
}

function Preview({ userEmail, flow }) {
  const [leadEmail, setLeadEmail] = useState("");
  const [list, setList] = useState(null);
  const [did, setDid] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const run = async () => {
    setLoading(true);
    setErr("");
    setList(null);
    setDid(null);
    try {
      const data = await api.dryRun(userEmail, flow, { lead_email: leadEmail });
      setList(Array.isArray(data?.would) ? data.would : []);
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const runNow = async () => {
    if (!window.confirm(
      `Send this test to ${leadEmail}? Wait steps and quiet-hour limits are bypassed for this one test.`
    )) return;
    setLoading(true);
    setErr("");
    setDid(null);
    try {
      const data = await api.executeNow(userEmail, flow, {
        lead_email: leadEmail,
        ignore_waits: true,
        ignore_quiet_hours: true,
        bypass_rate_limits: true,
      });
      setDid(Array.isArray(data?.did) ? data.did : []);
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const renderInfoBits = (a) => {
    const bits = [];
    if (a.info?.subject) bits.push(a.info.subject);
    if (a.info?.text) bits.push(a.info.text);
    if (a.info?.html) bits.push(emailText(a.info.html));
    if (a.info?.template?.name) bits.push(`[tpl:${a.info.template.name}${a.info.template.language ? "/" + a.info.template.language : ""}]`);
    if (a.info?.used_lang) bits.push(`lang=${a.info.used_lang}`);
    if (a.info?.mode) bits.push(`mode=${a.info.mode}`);
    return bits.length ? <span style={{ opacity: 0.75, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}> — {bits.join(" · ")}</span> : null;
  };

  return (
    <div style={{ ...softCard, padding: 16 }}>
      <SectionTitle
        title="Test this automation"
        subtitle="Preview safely first. A live test performs the actions immediately and may contact the selected customer."
      />

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Input
          placeholder="customer@example.com"
          aria-label="Test customer email"
          value={leadEmail}
          onChange={(e) => setLeadEmail(e.target.value)}
          style={{ flex: 1, minWidth: 240 }}
        />
        <Btn kind="ghost" onClick={run} disabled={!leadEmail || loading}>
          {loading ? "Running..." : "Preview"}
        </Btn>
        <Btn onClick={runNow} disabled={!leadEmail || loading}>
          {loading ? "Sending..." : "Send Live Test"}
        </Btn>
      </div>

      {err ? (
        <div
          style={{
            marginTop: 12,
            background: C.redBg,
            color: C.redTxt,
            border: "1px solid #4a1515",
            borderRadius: 12,
            padding: "10px 12px",
            fontSize: 13,
          }}
        >
          {err}
        </div>
      ) : null}

      <div style={{ marginTop: 14, display: "grid", gap: 14 }}>
        <div style={{ ...softCard, padding: 14 }}>
          <div style={{ color: C.text, fontWeight: 900, marginBottom: 8 }}>Would run now</div>
          {list === null ? (
            <div style={{ color: C.muted, fontSize: 13 }}>No preview run yet.</div>
          ) : !list.length ? (
            <div style={{ color: C.muted, fontSize: 13 }}>No actions would run.</div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {list.map((a, i) => (
                <li key={i} style={{ marginBottom: 6 }}>
                  {STEP_ACTION_LABELS[a.type] || String(a.type || "Action").replaceAll("_", " ")}
                  {renderInfoBits(a)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div style={{ ...softCard, padding: 14 }}>
          <div style={{ color: C.text, fontWeight: 900, marginBottom: 8 }}>Executed actions</div>
          {!Array.isArray(did) ? (
            <div style={{ color: C.muted, fontSize: 13 }}>
              No live test has run. Use <b>Send Live Test</b> only when you are ready to perform these actions.
            </div>
          ) : !did.length ? (
            <div style={{ color: C.muted, fontSize: 13 }}>Nothing executed.</div>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {did.map((a, i) => (
                <li key={i} style={{ marginBottom: 6 }}>
                  {STEP_ACTION_LABELS[a.type] || String(a.type || "Action").replaceAll("_", " ")} — {String(a.status || "unknown").replaceAll("_", " ")}
                  {renderInfoBits(a)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function RunHistory({ userEmail, canManage }) {
  const [history, setHistory] = useState([]);
  const [summary, setSummary] = useState({});
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState("");
  const [historyError, setHistoryError] = useState("");
  const load = async () => {
    try {
      // Both endpoints take the same nonblocking run-state lock.
      const historyData = await api.getHistory(userEmail);
      setHistory(historyData.history || []);
      const dashboardData = await api.getDashboard(userEmail);
      setSummary(dashboardData.summary || {}); setHistoryError("");
    } catch (err) { setHistoryError(err.message || "Could not load automation history."); }
  };
  useEffect(() => { load(); }, [userEmail]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = async (row) => {
    setBusy(row.id);
    try { await api.retryRun(userEmail, row.flow_id, row.run_key || row.lead_id); await load(); } catch (err) { setHistoryError(err.message); } finally { setBusy(""); }
  };
  return <div style={{ display: "grid", gap: 16 }}>
    <SectionTitle title="Run history" subtitle="See exactly what ran, what is waiting, and what needs attention." right={<Btn kind="ghost" onClick={load}>Refresh</Btn>} />
    {historyError && <div style={{ ...softCard, padding: 14, color: C.redTxt }}>{historyError}</div>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12 }}>
      <StatCard label="Customers entered" value={summary.leads_entered || 0} /><StatCard label="Running" value={summary.running || 0} accent /><StatCard label="Completed" value={summary.completed || 0} /><StatCard label="Failed" value={summary.failed || 0} /><StatCard label="Messages sent" value={summary.messages_sent || 0} /><StatCard label="Replies" value={summary.replies || 0} />
      <StatCard label="Messages skipped" value={summary.messages_skipped || 0} />
      <StatCard label="Messages held" value={summary.messages_held || 0} />
      <StatCard label="Messages failed" value={summary.messages_failed || 0} />
    </div>
    <div style={{ ...shellCard, overflow: "hidden" }}>
      {history.map((row) => <div key={row.id} style={{ padding: 16, borderBottom: `1px solid ${C.border}`, display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><div><strong>{row.flow_name}</strong><div style={{ color: C.muted, fontSize: 13 }}>{row.lead_name} · Last activity {row.last_run ? new Date(row.last_run).toLocaleString() : "not yet"}</div></div><Chip active={row.status === "running"} onClick={() => setSelected(selected?.id === row.id ? null : row)}>{row.status}</Chip></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", color: C.muted, fontSize: 13 }}><span>Step {row.current_step}</span><span>{row.messages_sent} sent</span><span>{row.messages_skipped || 0} skipped</span><span>{row.messages_held || 0} held</span><span>{row.messages_failed || 0} failed</span><span>· {row.replies_received} replies</span>{row.failure_reason && <span style={{ color: C.redTxt }}>· {row.failure_reason}</span>}</div>
        {row.delivery_held && row.attempted_at && (
          <div style={{ overflowWrap: "anywhere" }}>
            Attempted {new Date(row.attempted_at).toLocaleString()}{row.provider_id && ` · Reference ${row.provider_id}`}
          </div>
        )}
        {canManage && row.status === "failed" && !row.delivery_held && !row.delivery_failed && <div><Btn kind="outline" disabled={busy === row.id} onClick={() => retry(row)}>{busy === row.id ? "Queueing…" : "Retry run"}</Btn></div>}
        {selected?.id === row.id && <div style={{ ...softCard, padding: 14 }}>{(row.events || []).length ? row.events.map((event, index) => <div key={`${event.at}-${index}`} style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 12, padding: "8px 0", borderBottom: `1px solid ${C.border}` }}><small style={{ color: C.muted }}>{event.at ? new Date(event.at).toLocaleString() : ""}</small><span>{event.label || event.type}</span></div>) : <span style={{ color: C.muted }}>No recorded events yet.</span>}</div>}
      </div>)}
      {!history.length && <div style={{ padding: 24, color: C.muted }}>No runs yet. Activate an automation or preview it with one customer.</div>}
    </div>
  </div>;
}

/* -------------------- MAIN -------------------- */
export default function Automations({ user }) {
  const userEmail = (user?.org_id || user?.email || "").toLowerCase();
  const role = String(user?.role || (userEmail === user?.email?.toLowerCase() ? "owner" : "member")).toLowerCase();
  const canManage = role === "owner" || role === "manager";

  const [tab, setTab] = useState("flows");
  const [templates, setTemplates] = useState([]);
  const [flows, setFlows] = useState([]);
  const [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingFlow, setSavingFlow] = useState(false);
  const flowMutation = useRef(false);
  const [changingFlow, setChangingFlow] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [profile, setProfile] = useState({
    business_name: "",
    booking_link: "",
    quiet_hours_start: "",
    quiet_hours_end: "",
    timezone: "America/Toronto",
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [health, setHealth] = useState(null);
  const [waTemplates, setWATemplates] = useState([]);
  const workflowBusy = savingFlow || changingFlow;

  const recordSavedFlow = (saved) => {
    const next = flows.some((flow) => flow.id === saved.id)
      ? flows.map((flow) => flow.id === saved.id ? saved : flow)
      : [...flows, saved];
    setFlows(next);
    try {
      if (next.some((flow) => flow.enabled)) localStorage.setItem("retainai:onboarding-playbook", "1");
      else localStorage.removeItem("retainai:onboarding-playbook");
    } catch {}
  };

  async function refreshFlows() {
    const d = await api.listFlows(userEmail);
    const items = Array.isArray(d?.flows) ? d.flows : [];
    const normalized = items.map((f) => normalizeFlow(f, userEmail));
    setFlows(normalized);
    // The setup checklist's "Activate your first playbook" step is done only
    // while a saved automation is actually active, not when one was opened.
    try {
      if (normalized.some((flow) => flow.enabled)) localStorage.setItem("retainai:onboarding-playbook", "1");
      else localStorage.removeItem("retainai:onboarding-playbook");
    } catch {}
  }

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        setLoading(true);
        setError("");

        const [t, p, wa, automationHealth] = await Promise.all([
          api.getTemplates(),
          api.getProfile(userEmail),
          api.getWATemplates(userEmail).catch(() => ({ templates: [] })),
          api.getHealth(userEmail).catch(() => ({ ok: false, status: "unavailable" })),
        ]);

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
        setHealth(automationHealth);

        const waItems = wa?.templates || [];
        setWATemplates(Array.isArray(waItems) ? waItems : []);

        try {
          const requested = localStorage.getItem("retainai:selected-playbook") || "";
          const match = templateItems.find((template) => template.id === requested);
          if (requested && match && canManage) {
            setEditing(cloneTemplateToFlow(match, userEmail));
            setTab("builder");
          } else if (requested) {
            if (match) setTemplates([match]);
            else setError("This playbook is unavailable. Choose another template.");
            setTab("templates");
          }
          localStorage.removeItem("retainai:selected-playbook");
        } catch {}

        await refreshFlows();
      } catch (e) {
        if (mounted) setError(String(e.message || e));
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userEmail]);

  const applyTemplate = (t) => {
    setError(""); setNotice("");
    setEditing(cloneTemplateToFlow(t, userEmail));
    setTab("builder");
  };

  const saveFlow = async (enabled) => {
    if (!editing || flowMutation.current) return;
    flowMutation.current = true;

    try {
      setSavingFlow(true);
      setError("");
      setNotice("");

      if (enabled) {
        const issues = publicationIssues(editing, waTemplates);
        if (issues.length) {
          throw new Error(`Before publishing: ${issues.join(" ")}`);
        }
      }
      const payload = normalizeFlow({ ...editing, enabled }, userEmail);
      const isUpdate = !!payload.id && flows.some((x) => x.id === payload.id);
      const result = isUpdate
        ? await api.updateFlow(userEmail, payload.id, payload)
        : await api.createFlow(userEmail, payload);
      const saved = normalizeFlow(result?.flow || payload, userEmail);
      recordSavedFlow(saved);
      // The write has succeeded. A failed list refresh must not leave a new
      // workflow looking unsaved and cause another create on retry.
      setNotice(enabled ? "Automation published." : "Draft saved. It will not run until you publish it.");
      try { await refreshFlows(); }
      catch { setNotice("Automation saved. The list could not refresh; reload to check the latest status."); }
      setEditing(null);
      setTab("flows");
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      flowMutation.current = false;
      setSavingFlow(false);
    }
  };

  const changePublishedState = async (flow, enabled) => {
    if (flowMutation.current) return;
    flowMutation.current = true;
    setChangingFlow(true); setError(""); setNotice("");
    try {
      if (enabled) {
        const issues = publicationIssues(flow, waTemplates);
        if (issues.length) throw new Error(`Before publishing: ${issues.join(" ")}`);
      }
      // Only change the saved enabled flag. Pausing must not publish edits
      // that are still open in the builder.
      const result = await api.enableFlow(userEmail, flow.id, enabled);
      recordSavedFlow(normalizeFlow(result?.flow || { ...flow, enabled }, userEmail));
      setEditing((current) => current?.id === flow.id ? { ...current, enabled } : current);
      setNotice(enabled ? "Automation published." : "Automation paused. Any open edits are still unsaved.");
      try { await refreshFlows(); }
      catch { setNotice("Status saved. The list could not refresh; reload to check the latest status."); }
    } catch (err) {
      setError(String(err.message || err));
    } finally {
      flowMutation.current = false; setChangingFlow(false);
    }
  };

  const saveProf = async () => {
    setSavingProfile(true);
    setProfileSaved(false);
    setError("");
    try {
      const result = await api.saveProfile(userEmail, profile);
      setProfile({ ...profile, ...(result?.profile || {}) });
      setProfileSaved(true);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setSavingProfile(false);
    }
  };

  const stats = {
    totalTemplates: templates.length,
    totalFlows: flows.length,
    activeFlows: flows.filter((f) => f.enabled).length,
    draftFlows: flows.filter((f) => !f.enabled).length,
  };

  return (
    <div
      className="automation-page"
      style={{
        width: "100%",
        minHeight: "100vh",
        background: C.bg,
        color: C.text,
      }}
    >
      <div
        className="automation-header"
        style={{
          padding: "22px 22px 16px 22px",
          borderBottom: `1px solid ${C.border}`,
          background: C.panel,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: -0.5 }}>Automation workspace</div>
            <div style={{ color: C.muted, marginTop: 6, fontSize: 14 }}>
      Build reliable customer follow-ups, review every action, and monitor what actually ran.
            </div>
          </div>

          <div className="automation-tabs" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Chip disabled={workflowBusy} active={tab === "templates"} onClick={() => setTab("templates")}>
              Templates
            </Chip>
            <Chip disabled={workflowBusy} active={tab === "flows"} onClick={() => setTab("flows")}>
              My Automations
            </Chip>
            <Chip disabled={workflowBusy} active={tab === "history"} onClick={() => setTab("history")}>
              Run History
            </Chip>
            {canManage && <Chip
              disabled={workflowBusy}
              active={tab === "builder"}
              onClick={() => {
                if (!editing) setEditing(buildEmptyFlow(userEmail));
                setTab("builder");
              }}
            >
              Builder
            </Chip>}
          </div>
        </div>
      </div>

      <div className="automation-content" style={{ padding: 22 }}>
        {error ? (
          <div
            role="alert"
            style={{
              marginBottom: 16,
              background: C.redBg,
              color: C.redTxt,
              border: "1px solid #4a1515",
              borderRadius: 14,
              padding: "12px 14px",
              fontSize: 14,
            }}
          >
            {error}
          </div>
        ) : null}

        {notice && <div className="automation-notice" role="status">{notice}</div>}

        {health?.status === "scheduler_status_unknown" ? (
          <div className="automation-health automation-health--warning">
            <strong>Scheduler status is unavailable.</strong> We could not verify automatic scheduling. Refresh to check again, or contact owner@retainai.ca for help.
          </div>
        ) : health?.status === "scheduler_waiting" ? (
          <div className="automation-health automation-health--warning">
            <strong>Automatic scheduling is starting.</strong> Refresh shortly to check its status.
          </div>
        ) : health && !health.ok ? (
          <div className="automation-health automation-health--warning">
            <strong>{health.scheduler_enabled ? "Automatic scheduling needs attention." : "Automatic sending is paused."}</strong>{" "}
            {health.scheduler_enabled ? "We could not confirm an active scheduler. Contact owner@retainai.ca for help." : "Active automations will not run until the service is enabled. Contact owner@retainai.ca for help."}
          </div>
        ) : health?.ok ? (
          <div className="automation-health automation-health--ok">
            <strong>Automation engine online.</strong> Active automations are checked every {health.evaluation_interval_minutes || 10} minutes.
          </div>
        ) : null}

        {canManage && <details className="automation-workspace-settings">
          <summary>Workspace settings <span>Business details, quiet hours and time zone</span></summary>
        <div
          className="automation-summary-grid"
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0,1.3fr) minmax(340px,1fr)",
            gap: 16,
            marginBottom: 22,
            alignItems: "stretch",
          }}
        >
          <div className="automation-stats-grid" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 12 }}>
            <StatCard label="Templates" value={stats.totalTemplates} />
            <StatCard label="Automations" value={stats.totalFlows} />
            <StatCard label="Active" value={stats.activeFlows} accent />
            <StatCard label="Drafts" value={stats.draftFlows} />
          </div>

          <div style={{ ...shellCard, padding: 16 }}>
            <SectionTitle
              title="Automation Settings"
              subtitle="Shared defaults used by your automations. Quiet hours use the selected time zone."
              right={
                <Btn onClick={saveProf} disabled={savingProfile}>
                  {savingProfile ? "Saving..." : "Save"}
                </Btn>
              }
            />

            <div
              className="automation-settings-grid"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, minmax(0,1fr))",
                gap: 10,
              }}
            >
              <Field label="Business name">
                <Input
                  value={profile.business_name}
                  onChange={(e) => setProfile({ ...profile, business_name: e.target.value })}
                  placeholder="RetainAI"
                />
              </Field>

              <Field label="Booking link">
                <Input
                  value={profile.booking_link}
                  onChange={(e) => setProfile({ ...profile, booking_link: e.target.value })}
                  placeholder="https://..."
                />
              </Field>

              <Field label="Quiet hours start">
                <Input
                  type="time"
                  value={profile.quiet_hours_start}
                  onChange={(e) => setProfile({ ...profile, quiet_hours_start: e.target.value })}
                  placeholder="21:00"
                />
              </Field>

              <Field label="Quiet hours end">
                <Input
                  type="time"
                  value={profile.quiet_hours_end}
                  onChange={(e) => setProfile({ ...profile, quiet_hours_end: e.target.value })}
                  placeholder="08:00"
                />
              </Field>

              <Field label="Time zone">
                <Select
                  value={profile.timezone || "America/Toronto"}
                  onChange={(e) => setProfile({ ...profile, timezone: e.target.value })}
                >
                  <option value="America/Toronto">Eastern (Toronto)</option>
                  <option value="America/Winnipeg">Central (Winnipeg)</option>
                  <option value="America/Edmonton">Mountain (Edmonton)</option>
                  <option value="America/Vancouver">Pacific (Vancouver)</option>
                  <option value="UTC">UTC</option>
                </Select>
              </Field>
            </div>
            {profileSaved ? <div className="automation-save-success">Settings saved.</div> : null}
          </div>
        </div>

        </details>}

        {loading ? (
          <div style={{ ...shellCard, padding: 22, color: C.muted }}>Loading automations...</div>
        ) : null}

        {!loading && tab === "templates" && (
          <div style={{ display: "grid", gap: 18 }}>
            <SectionTitle
              title="Start with a goal"
              subtitle="Pick a ready-made automation and customize it in a minute."
            />

            {templates.length ? (
              <div className="automation-template-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
                {templates.map((t, i) => (
                  <TemplateCard key={t.id || i} template={t} onUse={canManage ? () => applyTemplate(t) : null} />
                ))}
              </div>
            ) : (
              <div style={{ ...shellCard, padding: 18, color: C.muted }}>
                No automation templates were returned by the API right now.
              </div>
            )}
          </div>
        )}

        {!loading && tab === "flows" && (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 18 }}>
            <SectionTitle
              title="My Automations"
              subtitle={canManage ? "Manage active and draft automations in one place." : "Only owners and managers can change automations."}
              right={canManage &&
                <Btn
                  disabled={workflowBusy}
                  onClick={() => {
                    setError(""); setNotice("");
                    setEditing(buildEmptyFlow(userEmail));
                    setTab("builder");
                  }}
                >
                  New Automation
                </Btn>
              }
            />

            {flows.length ? (
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
                {flows.map((f) => (
                  <FlowCard
                    key={f.id}
                    flow={f}
                    canManage={canManage}
                    onEdit={() => {
                      setError(""); setNotice("");
                      setEditing(normalizeFlow(f, userEmail));
                      setTab("builder");
                    }}
                    onDelete={async () => {
                      if (!window.confirm("Delete this automation and its run history?")) return;
                      const prev = [...flows];
                      setFlows((curr) => curr.filter((x) => x.id !== f.id));
                      try {
                        await api.deleteFlow(userEmail, f.id);
                        await refreshFlows();
                      } catch (err) {
                        setFlows(prev);
                        setError(String(err.message || err));
                      }
                    }}
                    busy={workflowBusy}
                    onToggle={() => changePublishedState(f, !f.enabled)}
                  />
                ))}
              </div>
            ) : (
              <div style={{ ...shellCard, padding: 18, color: C.muted }}>
                {canManage ? "No automations yet. Start from a template or create a new one." : "No automations yet."}
              </div>
            )}
          </div>
        )}

        {!loading && tab === "history" && <RunHistory userEmail={userEmail} canManage={canManage} />}

        {!loading && canManage && tab === "builder" && editing && (
          <div className="workflow-builder">
            <div className="workflow-toolbar">
              <div className="workflow-title">
                <span className={`workflow-status ${editing.enabled ? "is-active" : ""}`}>{editing.enabled ? "Active" : "Draft"}</span>
                <Field label="Automation name">
                  <Input value={editing.name || ""} onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                    placeholder="Reconnect with inactive customers" disabled={workflowBusy} />
                </Field>
              </div>
              <div className="workflow-toolbar-actions">
                <Btn kind="ghost" disabled={workflowBusy} onClick={() => { setEditing(null); setTab("flows"); }}>Cancel</Btn>
                {editing.enabled ? (
                  <Btn kind="outline" disabled={workflowBusy} onClick={() => changePublishedState(editing, false)}>Pause</Btn>
                ) : (
                  <Btn kind="outline" disabled={workflowBusy} onClick={() => saveFlow(false)}>Save draft</Btn>
                )}
                <Btn disabled={workflowBusy} onClick={() => saveFlow(true)}>
                  {savingFlow ? "Saving…" : editing.enabled ? "Save and publish" : "Publish"}
                </Btn>
              </div>
              <p className="workflow-publish-note">{editing.enabled
                ? "Your saved workflow is running. Save and publish to apply edits, or pause it without saving your changes."
                : "A draft does not run. Publishing starts this workflow for matching customers, with your sending rules."}</p>
            </div>
            <WorkflowBuilder key={editing.id || "new"} editing={editing} setEditing={setEditing} waTemplates={waTemplates} busy={workflowBusy} />
            <details className="workflow-test">
              <summary>Test this workflow <span>Preview the steps before sending a live test</span></summary>
              <Preview userEmail={userEmail} flow={editing} />
            </details>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { SiWhatsapp } from "react-icons/si";
import { apiUrl } from "../apiBase";
import { AppRow, ConfirmDialog, Fact, Facts, Said, StateButton, useAnswer } from "./SettingsParts";

const EMPTY = { access_token: "", phone_id: "", waba_id: "", business_number: "" };

function formatWhen(value) {
  if (!value) return "Not seen yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** GET something about WhatsApp. `required` answers that fail become errors. */
async function read(path, { required, headers } = {}) {
  const response = await fetch(apiUrl(path), {
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json", ...headers },
  });
  const data = await response.json().catch(() => ({}));
  if (required && !response.ok) throw new Error(data?.error || "WhatsApp could not be checked. Please try again.");
  return response.ok ? data : null;
}

async function write(method, body, fallback) {
  const response = await fetch(apiUrl("integrations/whatsapp"), {
    method,
    credentials: "include",
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || fallback);
}

export default function WhatsAppHealthCard({ user }) {
  const userEmail = String(user?.email || "").trim().toLowerCase();
  const id = useId();
  const [health, setHealth] = useState(null);
  const [inbound, setInbound] = useState(null);
  const [asked, setAsked] = useState(false); // the first answer is in, good or bad
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [said, setSaid] = useState("");
  const [connection, setConnection] = useState(null);
  const [approvedTemplates, setApprovedTemplates] = useState(0);
  const [form, setForm] = useState(EMPTY);
  const [opened, setOpened] = useState(null); // null until someone chooses
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState(null);
  const [checking, answerCheck] = useAnswer();
  const [saving, answerSave] = useAnswer();
  const formRef = useRef(null);
  const change = useRef(null);
  const wasEditing = useRef(false);
  const canManage = user?.role === "owner" || user?.canEditBusiness || user?.platformOwner;

  const refresh = useCallback(async () => {
    try {
      const [healthData, inboundData, connectionData, templatesData] = await Promise.all([
        read("whatsapp/health", { required: true }),
        userEmail
          ? read(`whatsapp/inbound-health?user_email=${encodeURIComponent(userEmail)}&_=${Date.now()}`, { required: true, headers: { "X-User-Email": userEmail } })
          : null,
        read("integrations/whatsapp"),
        read("whatsapp/templates"),
      ]);
      setError("");
      setHealth(healthData);
      setInbound(inboundData);
      if (connectionData) {
        setConnection(connectionData);
        setForm((current) => ({
          ...current,
          phone_id: connectionData.phone_id || "",
          waba_id: connectionData.waba_id || "",
          business_number: connectionData.business_number || "",
        }));
      }
      const rows = templatesData?.data?.data || templatesData?.templates || [];
      setApprovedTemplates(rows.filter((item) => String(item.status || "").toUpperCase() === "APPROVED").length);
    } catch (err) {
      setHealth(null);
      setInbound(null);
      setError(err?.message || "WhatsApp could not be checked. Please try again.");
    } finally {
      setAsked(true);
    }
  }, [userEmail]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The keyboard goes into the form when it opens, and back to the button that
  // opened it when it closes.
  useEffect(() => {
    if (editing) formRef.current?.querySelector("input")?.focus();
    else if (wasEditing.current) change.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const connected = useMemo(
    () => Boolean(health?.has_token && health?.has_phone_id && health?.has_waba_id && health?.graph_ok === true),
    [health]
  );
  const lastEvent = inbound?.webhook_last_seen_at || health?.webhook_last_seen_at;
  const lastReply = inbound?.last_matched_inbound_at || health?.last_matched_inbound_at;
  const webhookSeen = Boolean(lastEvent);
  const unmatchedCount = Number(inbound?.unmatched_count ?? health?.unmatched_inbound_count ?? 0);
  const ready = connected && approvedTemplates > 0 && webhookSeen && unmatchedCount === 0;
  const started = Boolean(health?.has_token || health?.has_phone_id || health?.has_waba_id);

  const state = !asked ? "Checking" : !health ? "Could not check" : ready ? "Connected" : started ? "Check setup" : "Not connected";
  // Something to fix is shown at once. The rest waits to be asked for.
  const open = opened ?? (started && !ready);
  const showForm = canManage && (editing || !started);
  const again = () => {
    setSaid("");
    setError("");
    answerCheck(refresh);
  };

  const saveConnection = async (event) => {
    event.preventDefault();
    if (saving === "busy") return;
    setSaveError("");
    setSaid("");
    try {
      await answerSave(async () => {
        await write("POST", form, "WhatsApp could not be connected. Please try again.");
        await refresh();
      });
      setForm((current) => ({ ...current, access_token: "" }));
      setEditing(false);
      setOpened(true);
      setSaid("Your WhatsApp details are saved.");
    } catch (err) {
      setSaveError(err?.message || "WhatsApp could not be connected. Please try again.");
    }
  };

  const disconnect = async () => {
    await write("DELETE", null, "WhatsApp could not be disconnected. Please try again.");
    setSaid("");
    setEditing(false);
    setOpened(false);
    setForm(EMPTY);
    await refresh();
  };

  const field = (name, label, hint, props = {}) => (
    <div className="ui-field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <input
        id={`${id}-${name}`}
        className="product-input"
        value={form[name]}
        onChange={(event) => setForm({ ...form, [name]: event.target.value })}
        aria-describedby={hint ? `${id}-${name}-hint` : undefined}
        autoComplete="off"
        {...props}
      />
      {hint ? <p id={`${id}-${name}-hint`} className="ui-hint">{hint}</p> : null}
    </div>
  );

  const checks = [
    ["API access token", health?.has_token],
    ["Phone number ID", health?.has_phone_id],
    ["Business account ID", health?.has_waba_id],
    ["Meta API credentials validated", health?.graph_ok === true],
    [`Approved template detected (${approvedTemplates})`, approvedTemplates > 0],
    ["Webhook receiving events", webhookSeen],
    ["Reply matched to a client", Boolean(lastReply)],
  ];

  const details = (
    <>
      <Said text={said} />
      {health?.graph_ok !== true && health?.graph_error ? (
        <p role="alert" className="ui-notice bad">Meta could not validate this connection: {health.graph_error}</p>
      ) : null}
      {unmatchedCount > 0 ? (
        <p role="alert" className="ui-notice bad">
          {unmatchedCount === 1 ? "1 reply came from a number that matches" : `${unmatchedCount} replies came from numbers that match`} no client. Check that your clients' phone numbers include the country code.
        </p>
      ) : null}
      {started ? (
        <>
          <ul className="set-checks">
            {checks.map(([label, done]) => (
              <li key={label} className={done ? "ready" : "missing"}>{label} <span>{done ? "Done" : "To do"}</span></li>
            ))}
          </ul>
          {webhookSeen && !lastReply ? <p className="ui-hint">Messages are reaching RetainAI, but no reply has matched a client yet.</p> : null}
          <Facts>
            <Fact label="Last event from Meta">{formatWhen(lastEvent)}</Fact>
            <Fact label="Last matched reply">{formatWhen(lastReply)}</Fact>
            {health?.default_template ? <Fact label="Default template">{health.default_template}</Fact> : null}
            <Fact label="Set up by">{health?.credential_source === "platform_default" ? "RetainAI" : "This workspace"}</Fact>
          </Facts>
        </>
      ) : null}
      {showForm ? (
        <form ref={formRef} onSubmit={saveConnection} className="set-form">
          <p className="ui-hint">You'll find these in Meta for Developers, under WhatsApp, API Setup.</p>
          {field("access_token", "Meta access token", connection?.has_workspace_token ? "Leave blank to keep the saved token." : "Use a permanent system user token.", { type: "password", autoComplete: "new-password" })}
          {field("phone_id", "Phone number ID", "", { required: true })}
          {field("waba_id", "WhatsApp business account ID", "", { required: true })}
          {field("business_number", "Display phone number", "The number clients see, such as +1 416 555 0123.", { type: "tel" })}
          <Said text={saveError} error />
          <div className="set-actions">
            <StateButton type="submit" className="primary" state={saving} words={["Check and save", "Checking", "Saved"]} />
            <button type="button" className="product-button quiet" onClick={() => { setSaveError(""); if (started) setEditing(false); else setOpened(false); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="set-actions set-foot">
          <StateButton className="quiet" state={checking} words={["Check again", "Checking", "Checked"]} about="with WhatsApp" onClick={again} />
          {canManage ? <button type="button" ref={change} className="product-button quiet" onClick={() => { setSaid(""); setEditing(true); }}>Change details</button> : null}
          <button type="button" className="product-button quiet" onClick={() => window.RetainAI?.openSection?.("messages")}>Send a test message</button>
          {canManage && connection?.source === "workspace" ? (
            <button type="button" className="product-button quiet set-red" onClick={() => setAsk({
              title: "Disconnect WhatsApp?",
              text: "RetainAI stops sending and receiving WhatsApp messages for this workspace, and its saved token is removed. Earlier conversations stay.",
              act: "Disconnect", acting: "Disconnecting", keep: "Stay connected", run: disconnect,
            })}>Disconnect <span className="ui-sr">WhatsApp</span></button>
          ) : null}
        </div>
      )}
    </>
  );

  return (
    <>
      <AppRow
        mark={<SiWhatsapp className="whatsapp" />}
        name="WhatsApp Business"
        state={state}
        tone={ready ? "good" : error || (health && started) ? "bad" : ""}
        account={started ? connection?.business_number : ""}
        action={!asked ? null : !health
          ? <StateButton state={checking} words={["Try again", "Checking"]} about="with WhatsApp" onClick={again} />
          : started || canManage ? (
            <button type="button" className="product-button" aria-expanded={open} onClick={() => { setOpened(!open); setEditing(false); setSaid(""); }}>
              {!started ? "Connect" : open ? "Hide details" : "Manage"} <span className="ui-sr">WhatsApp</span>
            </button>
          ) : null}
        more={error ? <Said text={error} error /> : health && open ? details : null}
      >
        <p>Send approved templates and answer client replies from Messages.</p>
      </AppRow>
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

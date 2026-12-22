import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { apiUrl } from "../apiBase";
import { focusRow, Said, StateButton, Task, useAnswer } from "./SettingsParts";

async function request(path, options = {}) {
  const response = await fetch(apiUrl(`auth/2fa/${path}`), {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || "That did not work. Please try again.");
  return data;
}

export default function TwoFactorSettings() {
  const id = useId();
  const [status, setStatus] = useState(null);
  const [setup, setSetup] = useState(null);
  const [turningOff, setTurningOff] = useState(false);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState([]);
  const [message, setMessage] = useState(null); // { text, error }
  const [unread, setUnread] = useState(false);
  const [starting, answerStart] = useAnswer();
  const [sending, answerSend] = useAnswer();
  const [copied, answerCopy] = useAnswer();
  const field = useRef(null);
  const row = useRef(null);
  const codes = useRef(null);
  const step = useRef("");

  const fail = (error) => setMessage({ text: error.message, error: true });

  const refresh = useCallback(async () => {
    setUnread(false);
    try {
      setStatus(await request("status"));
    } catch {
      setUnread(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The keyboard follows the steps: the code field, the recovery codes, then
  // back to the button in the row.
  const now = setup || turningOff ? "code" : backupCodes.length > 0 ? "saving" : "";
  useEffect(() => {
    if (now === step.current) return;
    step.current = now;
    if (now === "code") field.current?.focus();
    else if (now === "saving") codes.current?.focus();
    else focusRow(row.current);
  }, [now]);

  const leave = () => {
    setSetup(null);
    setTurningOff(false);
    setCode("");
    setMessage(null);
  };

  const begin = async () => {
    setMessage(null);
    try {
      setSetup(await answerStart(() => request("setup", { method: "POST", body: "{}" })));
    } catch (error) {
      fail(error);
    }
  };

  const send = async (event) => {
    event.preventDefault();
    if (sending === "busy") return;
    if (!code.trim()) {
      setMessage({ text: "Enter the code first.", error: true });
      field.current?.focus();
      return;
    }
    const path = setup ? "confirm" : "disable";
    setMessage(null);
    try {
      const data = await answerSend(() => request(path, { method: "POST", body: JSON.stringify({ code }) }));
      leave();
      const codesNow = data.backupCodes || [];
      setBackupCodes(codesNow);
      setStatus((current) => ({ ...current, enabled: path === "confirm", backupCodesRemaining: codesNow.length }));
      setMessage({ text: path === "confirm" ? "Two-step sign-in is on." : "Two-step sign-in is off." });
      await refresh();
    } catch (error) {
      fail(error);
      field.current?.select();
    }
  };

  const copyCodes = () => answerCopy(() => navigator.clipboard.writeText(backupCodes.join("\n")))
    .catch(() => setMessage({ text: "The codes could not be copied. Select them and copy by hand.", error: true }));

  const enabled = Boolean(status?.enabled);
  const left = status?.backupCodesRemaining;
  const asking = setup || turningOff;

  const action = !status
    ? unread ? <button type="button" className="product-button" onClick={refresh}>Try again</button> : null
    : asking ? null
    : !enabled ? <StateButton state={starting} words={["Set up", "Setting up"]} about="two-step sign-in" onClick={begin} />
    : status.required ? null
    : <button type="button" className="product-button danger" onClick={() => { setMessage(null); setBackupCodes([]); setTurningOff(true); }}>Turn off <span className="ui-sr">two-step sign-in</span></button>;

  return (
    <Task
      ref={row}
      title="Two-step sign-in"
      action={action}
      below={asking || backupCodes.length > 0 || message ? (
        <div className="set-form">
          {asking ? (
            <form className="set-form" onSubmit={send} noValidate>
              {setup ? (
                <div className="two-factor-setup">
                  <div className="two-factor-qr"><QRCodeSVG value={setup.uri} size={176} level="M" title="Code to scan with your authenticator app" /></div>
                  <div>
                    <strong>Scan this with your authenticator app</strong>
                    <p>Can't scan it? Type this key into the app:</p>
                    <code>{setup.secret}</code>
                  </div>
                </div>
              ) : null}
              <div className="ui-field">
                <label htmlFor={id}>{setup ? "Six-digit code from the app" : "Code from your app, or a recovery code"}</label>
                <input
                  id={id}
                  ref={field}
                  className="product-input"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  autoComplete="one-time-code"
                  inputMode={setup ? "numeric" : undefined}
                  aria-invalid={message?.error ? true : undefined}
                />
              </div>
              <Said {...message} />
              <div className="set-actions">
                {setup
                  ? <StateButton type="submit" className="primary" state={sending} words={["Turn on", "Checking"]} />
                  : <StateButton type="submit" className="danger" state={sending} words={["Turn off", "Checking"]} />}
                <button type="button" className="product-button quiet" onClick={leave}>Cancel</button>
              </div>
            </form>
          ) : <Said {...message} />}
          {backupCodes.length > 0 ? (
            <div className="backup-code-panel" ref={codes} tabIndex={-1} role="group" aria-label="Recovery codes">
              <strong>Save these recovery codes now</strong>
              <p>Each one works once if you lose your phone. They won't be shown again.</p>
              <div className="backup-code-grid">
                {backupCodes.map((value) => <code key={value}>{value}</code>)}
              </div>
              <div className="ui-actions">
                <StateButton state={copied} words={["Copy codes", "Copying", "Copied"]} onClick={copyCodes} />
                <button type="button" className="product-button quiet" onClick={() => setBackupCodes([])}>I saved them</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    >
      <p className={enabled ? "set-state good" : "set-state"}>
        {!status ? (unread ? "We could not check this just now." : "Checking")
          : enabled ? `On, with ${left} recovery ${left === 1 ? "code" : "codes"} left`
          : status.required ? "Off. Required for platform owners." : "Off"}
      </p>
      <p>Ask for a code from an app on your phone as well as your password. Google Authenticator, Microsoft Authenticator, 1Password and Authy all work.</p>
    </Task>
  );
}

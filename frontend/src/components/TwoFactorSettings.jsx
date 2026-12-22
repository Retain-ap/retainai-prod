import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { apiUrl } from "../apiBase";
import { Heard, Said, StateButton, Task, useAnswer } from "./SettingsParts";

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
  const [problem, setProblem] = useState("");
  const [heard, setHeard] = useState(""); // what the row already shows, said aloud
  const [unread, setUnread] = useState(false);
  const [checking, answerCheck] = useAnswer();
  const [starting, answerStart] = useAnswer();
  const [sending, answerSend] = useAnswer();
  const [copied, answerCopy] = useAnswer();
  const field = useRef(null);
  const codes = useRef(null);

  const fail = (error) => setProblem(error.message);

  const refresh = useCallback(async () => {
    try {
      setStatus(await request("status"));
      setUnread(false);
    } catch {
      setUnread(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The keyboard follows the steps: the code field, then the recovery codes.
  // After the last one the row takes it back.
  const now = setup || turningOff ? "code" : backupCodes.length > 0 ? "saving" : "";
  useEffect(() => {
    if (now === "code") field.current?.focus();
    else if (now === "saving") codes.current?.focus();
  }, [now]);

  const leave = () => {
    setSetup(null);
    setTurningOff(false);
    setCode("");
    setProblem("");
    setHeard("");
  };

  const begin = async () => {
    setProblem("");
    setHeard("");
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
      setProblem("Enter the code first.");
      field.current?.focus();
      return;
    }
    const path = setup ? "confirm" : "disable";
    setProblem("");
    try {
      const data = await answerSend(() => request(path, { method: "POST", body: JSON.stringify({ code }) }));
      leave();
      const codesNow = data.backupCodes || [];
      setBackupCodes(codesNow);
      setStatus((current) => ({ ...current, enabled: path === "confirm", backupCodesRemaining: codesNow.length }));
      setHeard(path === "confirm" ? "Two-step sign-in is on." : "Two-step sign-in is off.");
      await refresh();
    } catch (error) {
      fail(error);
      field.current?.select();
    }
  };

  const copyCodes = () => answerCopy(() => navigator.clipboard.writeText(backupCodes.join("\n")))
    .catch(() => setProblem("The codes could not be copied. Select them and copy by hand."));

  const enabled = Boolean(status?.enabled);
  const left = status?.backupCodesRemaining;
  const asking = setup || turningOff;

  const action = !status
    ? unread ? <StateButton state={checking} words={["Try again", "Checking"]} about="with two-step sign-in" onClick={() => answerCheck(refresh)} /> : null
    : asking ? null
    : !enabled ? <StateButton state={starting} words={["Set up", "Setting up"]} about="two-step sign-in" onClick={begin} />
    : status.required ? null
    : <button type="button" className="product-button danger" onClick={() => { leave(); setBackupCodes([]); setTurningOff(true); }}>Turn off <span className="ui-sr">two-step sign-in</span></button>;

  return (
    <Task
      title="Two-step sign-in"
      action={action}
      below={asking || backupCodes.length > 0 || problem ? (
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
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? `${id}-problem` : undefined}
                />
              </div>
              <Said id={`${id}-problem`} text={problem} error />
              <div className="set-actions">
                {setup
                  ? <StateButton type="submit" className="primary" state={sending} words={["Turn on", "Checking"]} />
                  : <StateButton type="submit" className="danger" state={sending} words={["Turn off", "Checking"]} />}
                <button type="button" className="product-button quiet" onClick={leave}>Cancel</button>
              </div>
            </form>
          ) : <Said text={problem} error />}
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
      <p>RetainAI asks for a code from an app on your phone as well as your password. Google Authenticator, Microsoft Authenticator, 1Password and Authy all work.</p>
      <Heard text={heard} />
    </Task>
  );
}

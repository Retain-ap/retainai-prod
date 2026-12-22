import React, { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { apiUrl } from "../apiBase";
import { readLocal, removeLocal, writeLocal } from "../browserStorage";
import { dropHeldDrafts } from "../businessProfile";
import { clearClientCache } from "../clientCache";
import AuthPage, { useKeepPlace } from "./AuthPage";
import { LateText } from "./WorkspaceFrame";

const key = "retainai:sign-out-pending";
let memoryLock = false;
let request;

function locked() {
  if (memoryLock || readLocal(key)) return true;
  try { return Boolean(sessionStorage.getItem(key)); } catch { return false; }
}

function retry() {
  if (!locked()) return Promise.resolve(true);
  if (!request) {
    request = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(apiUrl("logout"), {
          method: "POST", credentials: "include", signal: controller.signal,
        });
        if (!response.ok) return false;
        memoryLock = false;
        removeLocal(key);
        try { sessionStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
        return true;
      } catch {
        return false;
      } finally {
        clearTimeout(timeout);
      }
    })().finally(() => { request = null; });
  }
  return request;
}

export function startSignOut() {
  clearClientCache();
  dropHeldDrafts();
  if (!writeLocal(key, "1")) {
    memoryLock = true;
    try { sessionStorage.setItem(key, "1"); } catch { /* Keep the in-memory lock. */ }
  }
  return retry();
}

// Block both restoring the cookie and starting a new login while logout is pending.
export default function SignOutGate({ children, workspace = false }) {
  const [pending, setPending] = useState(locked);
  const [finished, setFinished] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [trying, setTrying] = useState(false);
  useKeepPlace(trying);

  useEffect(() => {
    function changed(event) {
      if (event.key !== key) return;
      clearClientCache();
      if (event.newValue) dropHeldDrafts();
      if (event.newValue) { setFinished(false); setFailed(false); setPending(true); }
      else setFinished(true);
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);

  useEffect(() => {
    if (!pending || finished) return;
    let active = true;
    const run = () => retry().then(ok => {
      if (!active) return;
      setTrying(false);
      if (ok) setFinished(true);
      else setFailed(true);
    });
    run();
    window.addEventListener("online", run);
    return () => {
      active = false;
      window.removeEventListener("online", run);
    };
  }, [attempt, pending, finished]);

  if (finished && workspace) return <Navigate to="/login" replace />;
  if (!pending || finished) return children;
  // Both states use the log in page, because that is where this leads.
  if (!failed) return <AuthPage><LateText>Signing you out…</LateText></AuthPage>;
  return (
    <AuthPage>
      <div role="alert">
        <h1>Signed out on this device</h1>
        <p className="auth-lead">We still need to confirm sign-out with RetainAI. We’ll retry when you’re back online.</p>
      </div>
      <button type="button" className="product-button primary" disabled={trying}
        onClick={() => { setTrying(true); setAttempt(value => value + 1); }}>{trying ? "Trying again…" : "Try again"}</button>
    </AuthPage>
  );
}

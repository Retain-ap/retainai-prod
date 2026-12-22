import React from "react";
import { Wordmark } from "./BrandMark";
import { readLocal } from "../browserStorage";
import "./auth.css";

/**
 * The workspace before it has anything to show: the sidebar's column on a
 * laptop, the header and bottom bar on a phone, each exactly where the real one
 * will stand, so the app fills in instead of replacing a waiting screen.
 */
export default function WorkspaceFrame({ children }) {
  const rail = readLocal("retainai:sidebar-collapsed") === "1"; // as CrmDashboard writes it
  return (
    <div className="auth-frame">
      <div className={`auth-frame-side${rail ? " is-rail" : ""}`} aria-hidden="true"><Wordmark size={22} /></div>
      <div className="auth-frame-top" aria-hidden="true"><Wordmark size={20} /></div>
      <main className={`auth-frame-main${rail ? " is-rail" : ""}`}>{children}</main>
      <div className="auth-frame-bar" aria-hidden="true" />
    </div>
  );
}

/**
 * What is being waited for, in words. It stays out of sight for the first
 * moment, so a quick start shows only the frame. `since` is when the wait began,
 * for a wait that continues on another screen.
 */
export function LateText({ since = 0, children }) {
  const waited = since ? Math.max(0, Date.now() - since) : 0;
  return <p className="auth-late" role="status" style={waited ? { "--waited": `${waited}ms` } : undefined}>{children}</p>;
}

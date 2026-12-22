import { workspaceRequest } from "../workspaceRequest";
import { readLocal, writeLocal } from "../browserStorage";
import { getWorkspaceCapabilities, getWorkspaceEmail } from "../workspaceIdentity";
import React, { useEffect, useState } from "react";
import { apiUrl } from "../apiBase";
import { focusRow } from "./FlipScope";
import { dayKeyNow, getBrowserTimeZone, isValidTimeZone } from "./appointmentDateTime";
import { plural } from "../visitState";

/** `timeZone` is the workspace's, and empty until the bookings have loaded. */
export default function TrialCommandBar({ user, timeZone = getBrowserTimeZone() }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(() =>
    new URLSearchParams(window.location.search).get("billing") === "canceled"
      ? "Checkout was cancelled. You haven't been charged." : "");
  const days = Number(user?.trialDaysRemaining || 0);
  const key = "retainai:trial-dismissed:" + getWorkspaceEmail(user);
  // The zone from the last visit gives the same day from the start of this one.
  const zoneKey = "retainai:trial-zone:" + getWorkspaceEmail(user);
  const known = [timeZone, user?.timezone].find(isValidTimeZone);
  const [lastZone] = useState(() => readLocal(zoneKey));
  const zone = [known, lastZone].find(isValidTimeZone);
  useEffect(() => { if (known) writeLocal(zoneKey, known); }, [known, zoneKey]);
  const today = dayKeyNow(zone || getBrowserTimeZone());
  const [hidden, setHidden] = useState(() => readLocal(key));
  // Stripe is still retrying the card, so the workspace stays open for now.
  const paymentProblem = Boolean(user?.paymentProblem);
  const dismissible = user?.trialActive && !paymentProblem && !user.billingRequired && days > 3;
  if (user?.platformOwner || !getWorkspaceCapabilities(user).isWorkspaceOwner ||
      !(user?.trialActive || user?.billingRequired || paymentProblem) || (dismissible && hidden && (!zone || hidden === today))) return null;

  const manage = Boolean(user.hasBillingProfile);
  const end = new Date(user.trialEndsAt || NaN);
  const date = zone && Number.isFinite(end.getTime())
    ? end.toLocaleDateString("en-CA", { month:"short", day:"numeric", timeZone:zone }) : "";
  const until = date ? "until " + date : "for " + plural(days, "more day");
  const text = paymentProblem ? "Your last payment didn't go through. Update your card to keep your workspace open." :
    user.billingRequired ? "Reactivate your workspace" :
    user.cancelAtPeriodEnd ? "Your trial ends " + (date ? "on " + date : "in " + plural(days, "day")) + " and won't renew." :
    "Free trial " + until + "." + (manage ? " Then C$20 a month plus tax." : "");
  const short = paymentProblem ? "Payment didn't go through" :
    user.billingRequired ? "Plan required" :
    user.cancelAtPeriodEnd ? "Ends " + (date || "in " + plural(days, "day")) + " · No renewal" :
    "Free " + (date ? "until " + date : "for " + plural(days, "day")) + (manage ? " · C$20/mo + tax" : "");

  const openBilling = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await workspaceRequest(apiUrl(manage ? "billing/portal" : "billing/checkout"), {
        method: "POST",
        credentials: "include",
      });
      const data = response.data;
      if (!response.ok || !data.url) {
        throw new Error(data.error || "Could not open billing.");
      }
      window.location.assign(data.url);
    } catch {
      setMessage("Could not open billing. Please try again.");
      setBusy(false);
    }
  };

  return (
    <aside className={`trial-command-bar ${paymentProblem || days <= 3 ? "urgent" : ""}`}>
      <strong className="trial-full">{text}</strong>
      <strong className="trial-short" aria-label={text}>{short}</strong>
      <button type="button" onClick={openBilling} aria-disabled={busy || undefined}>
        {busy ? "Opening…" : paymentProblem ? "Update card" : manage ? "Manage plan" : "Choose plan"}
      </button>
      {dismissible && <button type="button" aria-label="Dismiss for today" onClick={() => {
        writeLocal(key, today);
        setHidden(today);
        focusRow();
      }}>×</button>}
      {message && <small role="alert">{message}</small>}
    </aside>
  );
}

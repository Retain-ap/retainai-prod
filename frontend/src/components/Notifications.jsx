// src/components/Notifications.jsx
import React, { useEffect, useState } from "react";
import { apiUrl } from "../apiBase";
import { workspaceRequest } from "../workspaceRequest";
import { namedNotifications } from "./notificationClients";
import { useNotify } from "./Notices";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./settings.css";

const FILTERS = [["all", "All"], ["reminder", "Reminders"], ["ai", "AI"]];

function formatTimeAgo(ts) {
  const seconds = Math.floor((Date.now() - new Date(ts)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  const ago = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return ago(Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return ago(Math.floor(seconds / 3600), "hour");
  return new Date(ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** The older address for notifications, /app?section=notification-send. */
export default function Notifications({ user, leads = [], setSection, afterSend }) {
  const [notifs, setNotifs] = useState([]);
  const [filter, setFilter] = useState("all");
  const [state, setState] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const notify = useNotify();
  const userEmail = user?.email;

  useEffect(() => {
    if (!userEmail) return;
    const controller = new AbortController();
    setState("loading");
    workspaceRequest(apiUrl(`notifications/${encodeURIComponent(userEmail)}`), {
      credentials: "include", cache: "no-store", signal: controller.signal,
    }).then(({ ok, data }) => {
      if (controller.signal.aborted) return;
      if (!ok || !Array.isArray(data?.notifications)) throw new Error();
      setNotifs(data.notifications);
      setState("ready");
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [userEmail, attempt]);

  // Read at once on screen, and unread again if the server did not take it. The
  // button goes, so the keyboard moves on to the next one.
  async function markAsRead(id, event) {
    const button = event.currentTarget;
    const buttons = [...button.closest(".product-page").querySelectorAll(".note-actions > .quiet")];
    const at = buttons.indexOf(button);
    (buttons[at + 1] || buttons[at - 1] || button.closest(".product-page").querySelector(".product-tab.active"))
      ?.focus({ preventScroll: event.detail > 0 });
    const set = (read) => setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, read } : n)));
    set(true);
    try {
      const response = await fetch(apiUrl(`notifications/${encodeURIComponent(userEmail)}/read`), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error();
    } catch {
      set(false);
      notify("That could not be marked as read. Please try again.", { tone: "bad" });
    }
  }

  function openLead(id) {
    setSection?.("dashboard");
    afterSend?.(id);
  }

  const shown = filter === "all" ? notifs : notifs.filter((n) => n.type === filter);

  return (
    <div className="product-page">
      {/* The workspace shell writes this page's own h1. */}
      <h2 className="ui-sr">Notifications</h2>
      <div className="product-tabs" role="group" aria-label="Show">
        <TabMarker active={filter} />
        {FILTERS.map(([key, label]) => (
          <button key={key} type="button" className={`product-tab${filter === key ? " active" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>

      {state === "error" ? (
        <div role="alert" className="ui-notice bad">
          <span>Your notifications could not be loaded.</span>
          <button type="button" className="product-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
        </div>
      ) : state === "loading" && !notifs.length ? (
        <p role="status" className="ui-loading">Loading notifications…</p>
      ) : !shown.length ? (
        <div className="insight-row">
          <span>{filter === "all" ? "Client replies and appointment reminders will appear here." : "Nothing of this kind yet."}</span>
          {filter === "all"
            ? <button type="button" className="product-button" onClick={() => setSection?.("myday")}>Open Today</button>
            : <button type="button" className="product-button" onClick={() => setFilter("all")}>Show all</button>}
        </div>
      ) : (
        <div className="insight-list">
          {namedNotifications(shown, leads).map((notif) => {
            const client = notif.lead_name || notif.lead_email || notif.leadEmail || notif.email;
            return (
              <div className="insight-row" key={notif.id}>
                <div className="insight-row-main">
                  <strong>{notif.title || notif.subject}</strong>
                  {client ? <small>Client {client}</small> : null}
                  <small>{formatTimeAgo(notif.timestamp)}{notif.read ? ", read" : ""}</small>
                </div>
                <div className="rebook-actions note-actions">
                  {notif.read ? null : <button type="button" className="product-button quiet" onClick={(event) => markAsRead(notif.id, event)}>Mark as read</button>}
                  {notif.leadId ? <button type="button" className="product-button" onClick={() => openLead(notif.leadId)}>Open client</button> : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

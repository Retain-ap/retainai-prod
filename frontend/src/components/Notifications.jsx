import React, { useEffect, useState } from "react";
import { apiUrl } from "../apiBase";
import { workspaceRequest } from "../workspaceRequest";
import { getBrowserTimeZone } from "./appointmentDateTime";
import { namedNotifications } from "./notificationClients";
import { clientOf, groupNews, isUpcoming, newsLine, newsTime, normalizeNotification, upcomingLine } from "./notificationNews";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./NotificationsCenter.css";

const FILTERS = [["all", "All"], ["reminder", "Reminders"], ["ai", "AI"]];

function NotificationCard({ notif, line, when, failed, onMarkRead, onOpenLead }) {
  const client = clientOf(notif);
  const about = client ? <>{" "}<span className="ui-sr">({client})</span></> : null;
  return (
    <li className={`news-row${notif.read ? "" : " is-unread"}`}>
      {notif.read ? null : <span className="news-dot"><span className="ui-sr">Unread</span></span>}
      <div className="news-body">
        <p className="news-line">
          {line.who ? <><span>{line.who}</span>{line.said && line.what === notif.subject ? ": " : " "}</> : null}
          <span>{line.what}</span>
        </p>
        {line.said ? <p className="news-said">{line.said}</p> : null}
      </div>
      {when ? <time className="news-time" dateTime={notif.at.toISOString()}>{when}</time> : null}
      <div className="news-actions">
        {notif.leadId ? (
          <button type="button" className="product-button quiet" onClick={() => onOpenLead(notif.leadId)}>Open client{about}</button>
        ) : null}
        {notif.read ? null : (
          <button type="button" className="product-button quiet" onClick={(event) => onMarkRead(notif.id, event)}>Mark as read{about}</button>
        )}
      </div>
      {failed ? <p className="news-error" role="alert">This was not marked as read. Please try again.</p> : null}
    </li>
  );
}

/** The earlier notifications page, still reachable at its old address. */
export default function Notifications({ user, leads = [], setSection, afterSend }) {
  const [notifs, setNotifs] = useState([]);
  const [filter, setFilter] = useState("all");
  const [state, setState] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const [failedId, setFailedId] = useState(null);
  const userEmail = user?.email;
  const timeZone = user?.timezone || getBrowserTimeZone();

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

  const setRead = (id, read) => setNotifs((prev) => prev.map((n) => n.id === id ? { ...n, read } : n));

  // The row changes at once and changes back only if it could not be saved. The
  // button goes, so the keyboard moves on to the next one.
  function markAsRead(id, event) {
    const button = event.currentTarget;
    const page = button.closest(".news");
    const buttons = [...page.querySelectorAll(".news-row.is-unread .news-actions > :last-child")];
    const at = buttons.indexOf(button);
    (buttons[at + 1] || buttons[at - 1] || page.querySelector(".product-tab.active"))?.focus({ preventScroll: event.detail > 0 });
    setFailedId(null);
    setRead(id, true);
    fetch(apiUrl(`notifications/${encodeURIComponent(userEmail)}/read`), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    })
      .then((r) => { if (!r.ok) throw new Error(); })
      .catch(() => { setRead(id, false); setFailedId(id); });
  }

  function openLead(id) {
    setSection && setSection("dashboard");
    afterSend && afterSend(id);
  }

  const shown = filter === "all" ? notifs : notifs.filter((n) => n.type === filter);
  const now = new Date();
  const items = namedNotifications(shown, leads).map(normalizeNotification);
  const groups = [
    ...groupNews(items.filter((notif) => !isUpcoming(notif)), timeZone, now),
    { key: "upcoming", title: "Coming up", rows: items.filter(isUpcoming).sort((a, b) => (a.at || 0) - (b.at || 0)) },
  ].filter((group) => group.rows.length);

  return (
    <div className="news">
      {state === "ready" && !notifs.length ? null : <div className="news-tools">
        <div className="product-tabs" role="group" aria-label="Show">
          <TabMarker active={filter} />
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" className={`product-tab${filter === key ? " active" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
      </div>}

      {shown.length ? groups.map((group) => (
        <section key={group.key} className="news-group" aria-labelledby={`news-${group.key}`}>
          <h2 id={`news-${group.key}`}>{group.title}</h2>
          <ul>
            {group.rows.map((notif) => (
              <NotificationCard key={notif._id} notif={notif}
                line={group.key === "upcoming" ? { what: upcomingLine(notif, timeZone, now) } : newsLine(notif)}
                when={group.key === "upcoming" ? "" : newsTime(notif, group.key, timeZone, now)} failed={failedId !== null && failedId === notif.id} onMarkRead={markAsRead} onOpenLead={openLead} />
            ))}
          </ul>
        </section>
      )) : state === "loading" ? <p className="ui-loading" role="status">Loading notifications</p> : state === "error" ? (
        <div className="ui-notice bad">
          <span role="alert">Notifications could not be loaded.</span>
          <button type="button" className="product-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
        </div>
      ) : filter !== "all" ? (
        <div className="news-empty">
          <p>No notifications of this kind.</p>
          <button type="button" className="product-button" onClick={() => setFilter("all")}>Show all</button>
        </div>
      ) : (
        <div className="news-empty">
          <h2>No news yet</h2>
          <p>Client replies and booking reminders will appear here.</p>
          <button type="button" className="product-button primary" onClick={() => setSection("myday")}>Open Today</button>
        </div>
      )}
    </div>
  );
}

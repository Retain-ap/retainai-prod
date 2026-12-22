import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuCheck, LuSearch } from "react-icons/lu";
import { API_BASE } from "../config";
import { getWorkspaceEmail } from "../workspaceIdentity";
import { workspaceRequest } from "../workspaceRequest";
import { getBrowserTimeZone } from "./appointmentDateTime";
import FlipScope from "./FlipScope";
import { namedNotifications } from "./notificationClients";
import { actionForNotification, groupNews, isUpcoming, newsLine, newsTime, normalizeNotification, safeStr, upcomingLine } from "./notificationNews";
import TabMarker from "./TabMarker";
import "./product-system.css";
import "./NotificationsCenter.css";

const PAGE_SIZE = 12;
const FILTERS = [["all", "All"], ["unread", "Unread"], ["read", "Read"]];

function NotificationRow({ notif, line, when, error, onRead, api }) {
  const [reply, setReply] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = actionForNotification(notif);
  const inline = Boolean(notif.reply_id) && notif.channel === "email";

  const toggleReply = async () => {
    if (busy) return;
    if (reply) {
      setReply(null);
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`${api}/api/email/replies/${encodeURIComponent(notif.reply_id)}`,
        { credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error();
      setReply(await res.json());
      if (!notif.read) onRead(notif);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  // Opening the news is reading it.
  const open = () => {
    if (!notif.read) onRead(notif);
    window.RetainAI?.openSection?.(action.section);
  };

  return (
    <li className={`news-row${notif.read ? "" : " is-unread"}`} data-flip={notif._id}>
      {notif.read ? null : <span className="news-dot"><span className="ui-sr">Unread</span></span>}
      <div className="news-body">
        <p className="news-line">
          {line.who ? <><span>{line.who}</span>{line.said && line.what === notif.subject ? ": " : " "}</> : null}
          <span>{line.what}</span>
        </p>
        {line.said && !reply ? <p className="news-said">{line.said}</p> : null}
      </div>
      {when ? <time className="news-time" dateTime={notif.at.toISOString()}>{when}</time> : null}
      <div className="news-actions">
        {inline ? (
          <button type="button" className="product-button quiet" aria-expanded={Boolean(reply)} aria-disabled={busy || undefined} onClick={toggleReply}>
            {busy ? "Opening" : reply ? "Hide full reply" : action.label}
          </button>
        ) : (
          <button type="button" className="product-button quiet" onClick={open}>{action.label}</button>
        )}
        {notif.read ? null : (
          <button type="button" className="product-button quiet news-read" onClick={(event) => onRead(notif, event.currentTarget)}>
            <LuCheck aria-hidden="true" /><span>Mark as read</span>
          </button>
        )}
      </div>
      {reply ? (
        <div className="news-reply">
          {reply.subject ? <strong>{reply.subject}</strong> : null}
          <p>{reply.text}</p>
        </div>
      ) : null}
      {failed ? <p className="news-error" role="alert">We couldn’t open this reply. Please try again.</p> : null}
      {error ? <p className="news-error" role="alert">{error}</p> : null}
    </li>
  );
}

export default function NotificationsCenter({ user, leads = [], onMyDay }) {
  const API = (() => {
    const env = (v) => (v && v.trim()) || "";
    const fromEnv = env(process.env.REACT_APP_API_URL) || env(process.env.REACT_APP_API_BASE);
    if (fromEnv) return fromEnv.replace(/\/$/, "");
    return API_BASE;
  })();

  const [notifications, setNotifications] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [error, setError] = useState(null); // { text, retry }
  const [rowErrors, setRowErrors] = useState({});
  const saving = useRef(new Set());
  const requestRef = useRef(0);
  const workspaceEmail = getWorkspaceEmail(user);
  const timeZone = user?.timezone || getBrowserTimeZone();

  // The list on screen stays while a newer one is fetched.
  const load = useCallback(async () => {
    if (!workspaceEmail) return;
    const requestId = ++requestRef.current;
    setError(null);

    try {
      const res = await workspaceRequest(`${API}/api/notifications/${encodeURIComponent(workspaceEmail)}`, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (requestId !== requestRef.current) return;
      const data = res.data;
      if (!res.ok) {
        throw new Error(data?.error || `Notifications are unavailable (HTTP ${res.status}).`);
      }
      const rows = Array.isArray(data?.notifications) ? data.notifications : [];
      setNotifications(rows.map((n, idx) => {
        const next = normalizeNotification(n, idx);
        return saving.current.has(next._id) ? { ...next, read: true } : next;
      }));
      setLoaded(true);
    } catch (loadError) {
      if (requestId === requestRef.current) setError({ text: loadError?.message || "Notifications could not be loaded. Please try again." });
    }
  }, [API, workspaceEmail]);

  useEffect(() => {
    setNotifications([]);
    setLoaded(false);
    setRowErrors({});
  }, [workspaceEmail]);

  useEffect(() => {
    load();
    const onChanged = () => load();
    window.addEventListener("notifications:changed", onChanged);
    return () => window.removeEventListener("notifications:changed", onChanged);
  }, [load]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filter, query]);

  const setRead = (ids, read) => setNotifications((ns) => ns.map((n) => (ids.has(n._id) ? { ...n, read } : n)));

  const saveRead = async (notif) => {
    const idParam = notif.id ?? notif._id ?? notif.uuid ?? notif._idx;
    try {
      const response = await fetch(
        `${API}/api/notifications/${encodeURIComponent(workspaceEmail)}/${encodeURIComponent(idParam)}/mark_read`,
        { method: "POST", credentials: "include", headers: { Accept: "application/json" } }
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || `Could not update this notification (HTTP ${response.status}).`);
      }
      return "";
    } catch (updateError) {
      return updateError?.message || "The notification was not updated. Please try again.";
    } finally {
      saving.current.delete(notif._id);
    }
  };

  const markAsRead = async (notif, button) => {
    const row = button?.closest("li");
    const next = filter === "unread" ? row?.nextElementSibling || row?.previousElementSibling : row;
    saving.current.add(notif._id);
    setRead(new Set([notif._id]), true);
    setRowErrors(({ [notif._id]: _cleared, ...rest }) => rest);
    // The pressed button is gone; keep the keyboard where the reader was.
    if (next) requestAnimationFrame(() => {
      if (document.activeElement === document.body) next.querySelector("button")?.focus({ preventScroll: true });
    });
    const failure = await saveRead(notif);
    if (!failure) return;
    setRead(new Set([notif._id]), false);
    setRowErrors((current) => ({ ...current, [notif._id]: failure }));
  };

  // Every row changes at once; the saving goes on behind it, and only the rows
  // that could not be saved change back.
  const markAllAsRead = async (items) => {
    const unread = items.filter((n) => !n.read);
    const ids = new Set(unread.map((n) => n._id));
    ids.forEach((id) => saving.current.add(id));
    setRead(ids, true);
    setError(null);
    setRowErrors({});
    const failed = new Set();
    for (const notif of unread) {
      // One at a time: they are all written to the same record.
      // eslint-disable-next-line no-await-in-loop
      if (await saveRead(notif)) failed.add(notif._id);
    }
    if (!failed.size) return;
    setRead(failed, false);
    setError({
      text: `${failed.size} notification${failed.size === 1 ? "" : "s"} could not be marked as read. Please try again.`,
      retry: () => markAllAsRead(unread.filter((n) => failed.has(n._id))),
    });
  };

  const named = useMemo(() => namedNotifications(notifications, leads), [notifications, leads]);

  const filtered = useMemo(() => {
    let list = filter === "all" ? named : named.filter((n) => (filter === "unread" ? !n.read : n.read));
    const q = safeStr(query).trim().toLowerCase();
    if (q) {
      list = list.filter((n) =>
        [n.subject, n.message, n.lead_name, n.lead_email, n.channel].join(" ").toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => (b.at?.getTime() || 0) - (a.at?.getTime() || 0));
  }, [named, filter, query]);

  if (!workspaceEmail) {
    return <p className="news-note">Please log in to view notifications.</p>;
  }

  const now = new Date();
  const news = filtered.filter((n) => !isUpcoming(n));
  const upcoming = filtered.filter(isUpcoming).reverse();
  const groups = groupNews(news.slice(0, visibleCount), timeZone, now);
  const unreadCount = notifications.filter((n) => !n.read).length;
  const unreadShown = filtered.some((n) => !n.read);
  const order = filtered.map((n) => n._id).join("|");

  const row = (notif, line, when) => (
    <NotificationRow
      key={workspaceEmail + notif._id}
      api={API}
      notif={notif}
      line={line}
      when={when}
      error={rowErrors[notif._id]}
      onRead={markAsRead}
    />
  );

  return (
    <div className="news">
      {loaded && !notifications.length ? null : <div className="news-tools">
        <div className="product-tabs" role="group" aria-label="Show">
          <TabMarker active={filter} />
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" className={`product-tab${filter === key ? " active" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {label}{key === "unread" && unreadCount ? <span className="ui-num"> {unreadCount}</span> : null}
            </button>
          ))}
        </div>
        <label className="news-search">
          <span className="ui-sr">Search notifications</span>
          <LuSearch aria-hidden="true" />
          <input className="product-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" />
        </label>
        <button type="button" className="product-button" disabled={!unreadShown} onClick={() => markAllAsRead(filtered)}>
          {query.trim() ? "Mark these as read" : "Mark all as read"}
        </button>
      </div>}

      {error ? (
        <div className="ui-notice bad">
          <span role="alert">{error.text}</span>
          <button type="button" className="product-button" onClick={error.retry || load}>Try again</button>
        </div>
      ) : null}
      {!loaded && !error ? <p className="ui-loading" role="status">Loading notifications</p> : null}

      {loaded && !filtered.length ? (
        query.trim() ? (
          <div className="news-empty">
            <p>No matching notifications.</p>
            <button type="button" className="product-button" onClick={() => { setQuery(""); setFilter("all"); }}>Clear search</button>
          </div>
        ) : notifications.length ? (
          <div className="news-empty">
            <p>{filter === "unread" ? "You have read everything." : "Nothing here has been read yet."}</p>
            <button type="button" className="product-button" onClick={() => setFilter("all")}>Show all</button>
          </div>
        ) : (
          <div className="news-empty">
            <h2>No news yet</h2>
            <p>Client replies and appointment reminders will appear here.</p>
            <button type="button" className="product-button primary" onClick={onMyDay}>Open Today</button>
          </div>
        )
      ) : null}

      <FlipScope dep={order}>
        {groups.map((group) => (
          <section key={group.key} className="news-group" aria-labelledby={`news-${group.key}`}>
            <h2 id={`news-${group.key}`}>{group.title}</h2>
            <ul>{group.rows.map((notif) => row(notif, newsLine(notif), newsTime(notif, group.key, timeZone, now)))}</ul>
          </section>
        ))}
        {visibleCount < news.length ? (
          <button type="button" className="product-button news-more" onClick={() => setVisibleCount((v) => v + PAGE_SIZE)}>Show more</button>
        ) : null}
        {upcoming.length ? (
          <section className="news-group" aria-labelledby="news-upcoming">
            <h2 id="news-upcoming">Coming up</h2>
            <ul>{upcoming.map((notif) => row(notif, { what: upcomingLine(notif, timeZone, now) }, ""))}</ul>
          </section>
        ) : null}
      </FlipScope>
    </div>
  );
}

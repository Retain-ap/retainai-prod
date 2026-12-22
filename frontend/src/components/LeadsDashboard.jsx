import React, { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LuDownload, LuPlus, LuSearch } from "react-icons/lu";
import { plural, lastInWords } from "../visitState";
import { dayKeyNow, getBrowserTimeZone } from "./appointmentDateTime";
import { clientActivity } from "./clientActivity";
import { onSchedule } from "./clientHealth";
import { fold, formatPhone } from "./clientText";
import { clientGroup, clientVisits, namesakes } from "./clientVisits";
import ClientDrawer from "./ClientDrawer";
import { importSourcePath } from "./contactImportSources";
import { mayDraft } from "./emailPermission";
import FeedNotice, { unavailable } from "./FeedNotice";
import FlipScope, { focusInPlace } from "./FlipScope";
import { followUpContext } from "./followUpContext";
import ImportSourceChooser from "./ImportSourceChooser";
import TabMarker from "./TabMarker";
import usePressOnce from "./usePressOnce";
import { VisitAxis, VisitRow } from "./VisitLine";
import "./product-system.css";
import "./LeadsDashboard.css";

const NO_VISITS = [];
// Rows drawn at once, more than fill any screen. The rest follow in small
// batches that give way to typing and pressing.
const FIRST_ROWS = 40;
const MORE_ROWS = 60;

// The groups in the order they are listed. The first four are people to act
// on, ordered by date; everyone after them is in order of name.
const GROUPS = [
  { key: "due", title: "Past due", none: "No one is past due." },
  { key: "quiet", title: "Gone quiet", none: "No one has gone quiet. Clients are listed here once they are well past two of their usual gaps." },
  { key: "soon", title: "Due this week", none: "No one is due in the next 7 days." },
  { key: "waiting", title: "Waiting to book", none: "No one is waiting to book. Clients stay here for 7 days after you mark them as contacted." },
];
const TABS = [
  { key: "", title: "All" },
  ...GROUPS,
  { key: "booked", title: "Booked", none: "No one has a visit booked." },
];
const RANK = { due: 0, quiet: 1, soon: 2, waiting: 3 };
const rank = (group) => RANK[group] ?? 4;

const nameOf = (lead) => String(lead.name || lead.email || formatPhone(lead.phone) || "Unnamed client");
const keyOf = (lead) => String(lead.id || lead.email || "");
// The name a row goes by on the page, the same one Today gives it.
const rowId = (key) => `c-${key}`;
const digits = (value) => String(value || "").replace(/\D/g, "");

function contactWords({ last, days } = {}) {
  if (!last) return "No contact yet";
  return days < 1 ? "Last contact today" : `Last contact ${plural(days, "day")} ago`;
}

function byGroup(a, b) {
  const order = rank(a.group) - rank(b.group);
  if (order) return order;
  if (a.group === "waiting") return b.item.contactedOn.localeCompare(a.item.contactedOn) || a.item.daysUntilDue - b.item.daysUntilDue;
  if (rank(a.group) < 4) return a.item.daysUntilDue - b.item.daysUntilDue || a.name.localeCompare(b.name);
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}
const bySoonest = (a, b) => a.item.bookedFor.localeCompare(b.item.bookedFor);

/** A client's row. Drawn again only when something in it changed, so a list of hundreds stays quick. */
const ClientRow = memo(function ClientRow({ row, today, attention, lines, onOpen, onDraft, onContacted }) {
  const act = attention || row.group === "due" || row.group === "quiet";
  return (
    <VisitRow
      id={rowId(row.key)}
      name={row.name}
      which={row.which}
      detail={attention ? row.contact : row.detail}
      item={row.item}
      today={today}
      label={lines}
      words={row.words}
      onOpen={() => onOpen(row.key)}
      actions={act ? (
        <>
          {row.draft ? (
            <button type="button" className="product-button" aria-label={`Draft follow-up ${row.name}`} onClick={() => onDraft(row.key)}>Draft follow-up</button>
          ) : row.phone ? (
            <a className="product-button" aria-label={`Call ${row.name}`} href={`tel:${row.phone}`}>Call</a>
          ) : null}
          <button type="button" className="product-button quiet" aria-label={`Mark as contacted ${row.name}`} onClick={() => onContacted(row.key)}>Mark as contacted</button>
        </>
      ) : null}
    />
  );
}, (a, b) => a.row.sign === b.row.sign && a.today === b.today && a.attention === b.attention && a.lines === b.lines
  && a.onOpen === b.onOpen && a.onDraft === b.onDraft && a.onContacted === b.onContacted);

/**
 * Clients: everyone on one shared scale of time, the people past their own
 * usual gap first. `filter` comes from the address (?filter=due) and is
 * changed through onFilter.
 */
export default function LeadsDashboard({
  leads, appointments = NO_VISITS, user, clientFeed, appointmentFeed, loading, startSearch = "", onSearchStarted,
  filter = "", onFilter, attentionOnly, onAttention, onShowAll,
  drawerLead, setDrawerLead,
  onAddLead, onEditLead, onDeleteLead, onUpdateLead, onImportLeads,
  onEmailPermissionChange, onContactedLead, onDraftFollowUp, onAddBooking, onOpenAppointments,
}) {
  const [search, setSearch] = useState(startSearch);
  const [tag, setTag] = useState("");
  // Words typed in quick search, which can also be opened from this page.
  useEffect(() => {
    if (!startSearch) return;
    setSearch(startSearch);
    setTag("");
    onSearchStarted?.();
  }, [startSearch, onSearchStarted]);
  const [choosingImportSource, setChoosingImportSource] = useState(false);

  const zone = appointmentFeed?.timezone || user?.timezone || getBrowserTimeZone();
  const today = dayKeyNow(zone);
  // Without the bookings no one's line is known, so nothing is said about it.
  const visitsKnown = !unavailable(appointmentFeed);
  // The first time, wait for them too: names drawn before their lines would
  // all change places a moment later. If they fail, or someone is already
  // being looked for, the names come alone.
  const [namesAlone, setNamesAlone] = useState(false);
  if ((appointmentFeed?.error || search.trim() || tag) && !namesAlone) setNamesAlone(true);
  const waiting = Boolean(loading || unavailable(clientFeed) || (!visitsKnown && !namesAlone));

  // Pressing "Mark as contacted" moves the row at once. Each entry lives only
  // until the dashboard's own data says the same, or says it failed.
  const [contacted, setContacted] = useState({});
  const shownLeads = useMemo(
    () => (Object.keys(contacted).length
      ? leads.map((lead) => (contacted[keyOf(lead)] ? { ...lead, last_outreach_at: contacted[keyOf(lead)] } : lead))
      : leads),
    [leads, contacted]
  );

  const canDraft = Boolean(onDraftFollowUp);
  const rows = useMemo(() => {
    const visits = visitsKnown ? clientVisits({ leads: shownLeads, appointments, user, today, timeZone: zone }) : new Map();
    const activity = clientActivity(shownLeads, appointments, zone);
    const which = namesakes(shownLeads);
    return shownLeads.map((lead) => {
      const item = visits.get(lead) || null;
      const reached = activity.get(lead);
      const row = {
        key: keyOf(lead),
        lead,
        item,
        group: clientGroup(item),
        name: nameOf(lead),
        which: which(lead),
        detail: item ? (item.completedVisits ? lastInWords(item, today) : "First visit")
          : which(lead) ? "" : lead.email || formatPhone(lead.phone) || "",
        words: item || !visitsKnown ? "" : "No completed visits",
        contact: contactWords(reached),
        days: reached.days,
        needsAttention: reached.status !== "active" && !onSchedule(lead, item),
        draft: canDraft && mayDraft(lead),
        phone: lead.phone || lead.whatsapp || "",
        text: fold([lead.name, lead.email, ...(lead.tags || [])].join(" ")),
        digits: digits(lead.phone || lead.whatsapp),
      };
      row.sign = [row.key, row.name, row.which, row.detail, row.words, row.contact, row.group, row.draft, row.phone,
        item?.dueDate, item?.bookedFor, item?.contactedOn, item?.visitDates.join()].join("|");
      return row;
    }).sort(byGroup);
  }, [shownLeads, appointments, user, today, zone, visitsKnown, canDraft]);

  const attention = useMemo(() => rows.filter((row) => row.needsAttention).sort((a, b) =>
    (b.days ?? -1) - (a.days ?? -1) || a.name.localeCompare(b.name)), [rows]);
  const tags = useMemo(() => [...new Set(leads.flatMap((lead) => lead.tags || []))]
    .filter(Boolean).sort((a, b) => String(a).localeCompare(String(b))), [leads]);
  const chosenTag = tags.includes(tag) ? tag : "";

  // Typing stays quick on a long list: the rows catch up with the words.
  const query = useDeferredValue(fold(search.trim()));
  const matches = useCallback((row) => {
    if (chosenTag && !(row.lead.tags || []).includes(chosenTag)) return false;
    if (!query) return true;
    const number = digits(query);
    return row.text.includes(query) || (number.length >= 3 && number.length === query.replace(/[\s()+.-]/g, "").length && row.digits.includes(number));
  }, [chosenTag, query]);
  const found = useMemo(() => rows.filter(matches), [rows, matches]);
  const counts = useMemo(() => found.reduce((sum, row) => ({ ...sum, [row.group]: (sum[row.group] || 0) + 1 }), { "": found.length }), [found]);

  // None of the lists can be told apart without the bookings: then everyone is shown.
  const current = !visitsKnown ? "" : attentionOnly ? "attention" : TABS.some((tab) => tab.key === filter) ? filter : "";
  const listed = useMemo(() => {
    if (current === "attention") return attention.filter(matches);
    if (!current) return found;
    const group = found.filter((row) => row.group === current);
    return current === "booked" ? group.sort(bySoonest) : group;
  }, [current, attention, found, matches]);
  // Everyone is listed under headings that say why they are in that order.
  const sections = useMemo(() => {
    if (current) return [{ key: current, title: current === "attention" ? "Needs attention" : TABS.find((tab) => tab.key === current).title, rows: listed, quiet: true }];
    const parts = [...GROUPS, { key: "rest", title: "Everyone else" }]
      .map((group) => ({ ...group, rows: listed.filter((row) => (group.key === "rest" ? rank(row.group) === 4 : row.group === group.key)) }))
      .filter((group) => group.rows.length);
    return parts.length === 1 && parts[0].key === "rest" ? [{ ...parts[0], title: "All clients", quiet: true }] : parts;
  }, [current, listed]);

  const view = `${current}|${chosenTag}|${query}`;
  const [drawn, setDrawn] = useState({ view, count: FIRST_ROWS });
  if (drawn.view !== view) setDrawn({ view, count: FIRST_ROWS });
  const unfinished = drawn.count < listed.length;
  useEffect(() => {
    if (!unfinished) return undefined;
    const timer = setTimeout(() => startTransition(() => {
      setDrawn((now) => (now.view === view ? { view, count: now.count + MORE_ROWS } : now));
    }), 30);
    return () => clearTimeout(timer);
  }, [unfinished, drawn, view]);
  const visible = useMemo(() => {
    let room = drawn.count;
    return sections.map((section) => {
      const some = section.rows.slice(0, room);
      room -= some.length;
      return { ...section, count: section.rows.length, rows: some };
    }).filter((section) => section.rows.length);
  }, [sections, drawn.count]);

  const list = useRef(null);
  const once = usePressOnce();
  const nextFocus = useRef("");
  const latest = useRef({});
  useLayoutEffect(() => { latest.current = { rows, listed, drawerLead, onContactedLead, onDraftFollowUp, setDrawerLead }; });

  // The rows keep these for their whole life; what they need is looked up when pressed.
  const find = (key) => latest.current.rows.find((row) => row.key === key);
  const open = useCallback((key) => {
    const row = find(key);
    if (row) latest.current.setDrawerLead?.(row.lead);
  }, []);
  const draft = useCallback((key) => {
    const row = find(key);
    if (row) latest.current.onDraftFollowUp?.(row.lead, row.item?.completedVisits ? followUpContext(row.item) : "");
  }, []);
  const markContacted = useCallback(async (key) => {
    const row = find(key);
    if (!row) return;
    const shown = latest.current.listed;
    const at = shown.findIndex((item) => item.key === key);
    const next = shown[at + 1] || shown[at - 1];
    nextFocus.current = next ? rowId(next.key) : "list";
    setContacted((now) => ({ ...now, [key]: new Date().toISOString() }));
    try {
      await latest.current.onContactedLead?.(row.lead);
    } finally {
      setContacted(({ [key]: _done, ...rest }) => rest);
    }
  }, []);

  // A row that leaves takes the keyboard's place with it: hand it to the next.
  useEffect(() => {
    if (!nextFocus.current) return;
    const row = [...(list.current?.querySelectorAll("[data-flip]") || [])].find((item) => item.dataset.flip === nextFocus.current);
    nextFocus.current = "";
    if (document.activeElement && document.activeElement !== document.body) return;
    (row?.querySelector(".va-name") || list.current)?.focus({ preventScroll: true });
  });

  const remove = async (id) => {
    const at = listed.findIndex((row) => String(row.lead.id) === String(id));
    const next = listed[at + 1] || listed[at - 1];
    const gone = await onDeleteLead?.(id);
    // The drawer hands the keyboard back once it has left. Its row is gone, so give it to the next.
    const settle = () => {
      if (document.querySelector('[role="dialog"]')) { setTimeout(settle, 40); return; }
      const row = [...(list.current?.querySelectorAll("[data-flip]") || [])].find((item) => next && item.dataset.flip === rowId(next.key));
      requestAnimationFrame(() => focusInPlace(row?.querySelector(".va-name") || list.current));
    };
    // Not once someone else has been opened: that hands the keyboard back to their own row.
    if (gone && String(latest.current.drawerLead?.id) === String(id)) settle();
    return gone;
  };

  // Only a client changing group makes the rows travel, not a search or a filter.
  const order = useMemo(() => rows.map((row) => `${row.group}${row.key}`).join(), [rows]);

  // On a phone the filters scroll sideways: bring the chosen one into view.
  const tabs = useRef(null);
  useEffect(() => {
    const strip = tabs.current;
    const chosen = strip?.querySelector('[aria-pressed="true"]');
    if (!chosen || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2;
  }, [current, waiting]);

  const handleImportSource = (source) => {
    setChoosingImportSource(false);
    if (typeof onImportLeads === "function") {
      onImportLeads(source);
      return;
    }
    // Without the dashboard's handler, still open the contact importer
    // rather than starting any provider authorization.
    window.location.assign(importSourcePath(source));
  };

  const showAll = () => {
    if (onShowAll) onShowAll();
    else onFilter?.("");
  };
  const clear = () => {
    setSearch("");
    setTag("");
  };

  const empty = !waiting && leads.length === 0;
  const importButton = (
    <button
      type="button"
      className="product-button"
      onClick={() => setChoosingImportSource(true)}
      aria-haspopup="dialog"
      aria-expanded={choosingImportSource}
    >
      <LuDownload aria-hidden="true" /> <span>Import <span className="clients-word">clients</span></span>
    </button>
  );
  const addButton = (
    <button type="button" className="product-button primary" onClick={onAddLead}>
      <LuPlus aria-hidden="true" /> {empty ? "Add your first client" : "Add client"}
    </button>
  );

  return (
    <div className="clients">
      <header className="app-section-hero clients-head">
        <div>
          <h1>Clients</h1>
          <p>Everyone you look after, and when each one was last in.</p>
        </div>
        {empty ? null : <div className="clients-actions">{importButton}{addButton}</div>}
      </header>
      <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />

      {empty ? (
        <section className="clients-empty">
          <h2>No clients yet</h2>
          <p>
            Add a client, or bring your list in from your phone, a spreadsheet or another app. As you complete bookings,
            RetainAI learns how often each person comes in and shows you who is past due.
          </p>
          <div className="clients-empty-actions">{addButton}{importButton}</div>
        </section>
      ) : (
        <>
          <div className="clients-bar">
            <div className="clients-find">
              <label className="clients-search">
                <span className="ui-sr">Search clients</span>
                <LuSearch aria-hidden="true" />
                <input
                  className="product-input"
                  placeholder="Name, phone or tag"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  autoComplete="off"
                  enterKeyHint="search"
                />
              </label>
              {tags.length ? (
                <label className="clients-tag">
                  <span className="ui-sr">Show clients with the tag</span>
                  <select className="product-input" value={chosenTag} onChange={(event) => setTag(event.target.value)}>
                    <option value="">All tags</option>
                    {tags.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>
              ) : null}
            </div>
          </div>

          {!waiting ? (
            <div className="clients-filters">
              {visitsKnown ? (
                <div className="product-tabs" role="group" aria-label="Show" ref={tabs}>
                  <TabMarker active={current} />
                  {TABS.map(({ key, title }) => (
                    <button
                      key={key || "all"}
                      type="button"
                      className={`product-tab${current === key ? " active" : ""}`}
                      aria-pressed={current === key}
                      onClick={() => (key ? onFilter?.(key) : showAll())}
                    >
                      {title} <span className="clients-count">{counts[key] || 0}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {visitsKnown ? (
                <button
                  type="button"
                  className="product-button quiet clients-attention"
                  aria-pressed={Boolean(attentionOnly)}
                  onClick={() => {
                    clear();
                    if (attentionOnly) showAll();
                    else onAttention?.();
                  }}
                >
                  {attentionOnly ? "Show all clients" : `Needs attention (${attention.length})`}
                </button>
              ) : null}
            </div>
          ) : null}

          {!waiting && current === "attention" && listed.length ? (
            <p className="clients-why">
              <strong>Needs attention.</strong> {plural(listed.length, "client")} with no contact or completed visit in the last 7 days. Anyone who is booked, not due yet, or newly added and not past due is left out.
            </p>
          ) : null}
        </>
      )}

      {loading ? <p role="status" className="ui-loading">Loading clients…</p> : null}

      {!waiting && !empty ? (
        <div ref={list} tabIndex={-1} className={`clients-list${current ? "" : " is-everyone"}`} role="region" aria-label="Client list">
          {listed.length ? (
            <FlipScope dep={order} onClickCapture={once}>
              <VisitAxis today={today} ruler={visitsKnown} className={`is-list${visitsKnown ? "" : " is-plain"}`}>
                {visible.map((section) => (
                  <section key={section.key} className="va-section" aria-labelledby={`clients-${section.key}`}>
                    <div className={section.quiet ? "ui-sr" : "va-head"} data-flip={`head-${section.key}`}>
                      <h2 id={`clients-${section.key}`}>{section.title}</h2>
                      {section.quiet ? null : <span className="va-count">{section.count}</span>}
                    </div>
                    <ul>
                      {section.rows.map((row) => (
                        <ClientRow
                          key={row.key}
                          row={row}
                          today={today}
                          lines={visitsKnown}
                          attention={current === "attention"}
                          onOpen={open}
                          onDraft={draft}
                          onContacted={markContacted}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </VisitAxis>
            </FlipScope>
          ) : (
            <div className="clients-none">
              <p>
                {query || chosenTag
                  ? `No matching clients${current ? " in this list" : ""}.`
                  : current === "attention"
                    ? "No clients need attention. Everyone has been in touch in the last 7 days, is booked, or is not due yet."
                    : TABS.find((tab) => tab.key === current)?.none}
              </p>
              {query || chosenTag ? <button type="button" className="product-button" onClick={clear}>Clear search</button> : null}
              {current && current !== "attention" ? <button type="button" className="product-button" onClick={showAll}>Show all clients</button> : null}
            </div>
          )}
          <p className="ui-sr" role="status">
            {!query && !chosenTag ? "" : listed.length ? `${plural(listed.length, "client")} found.` : "No matching clients."}
          </p>
        </div>
      ) : null}

      <ImportSourceChooser open={choosingImportSource} onClose={() => setChoosingImportSource(false)} onSelect={handleImportSource} />

      <ClientDrawer
        lead={drawerLead}
        setLead={setDrawerLead}
        leads={leads}
        appointments={appointments}
        timeZone={zone}
        visitsKnown={visitsKnown}
        user={user}
        onEditLead={onEditLead}
        onDeleteLead={remove}
        onContactedLead={(lead) => markContacted(keyOf(lead))}
        onUpdateLead={onUpdateLead}
        onEmailPermissionChange={onEmailPermissionChange}
        onDraftFollowUp={onDraftFollowUp}
        onAddBooking={onAddBooking}
        onOpenAppointments={onOpenAppointments}
      />
    </div>
  );
}

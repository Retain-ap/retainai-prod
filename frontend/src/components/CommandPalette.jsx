import React, { useEffect, useMemo, useRef, useState } from "react";
import { FocusTrap, FocusTrapFeatures } from "@headlessui/react";
import {
  LuBell, LuCalendarDays, LuChartNoAxesColumn, LuFileText, LuLayoutDashboard, LuMessageSquare,
  LuPenLine, LuRepeat, LuSearch, LuSettings, LuSun, LuUsers, LuWorkflow,
} from "react-icons/lu";
import "./product-system.css";

export default function CommandPalette({ setSection, isOwner, canManageBilling = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useRef(null);
  const [selected, setSelected] = useState(0);
  const reset = () => {
    setQuery("");
    setSelected(0);
    search.current?.focus();
  };
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // A dialog that is already open keeps the page behind it, and this, out of reach.
        if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.command-panel)')) return;
        setQuery("");
        setSelected(0);
        setOpen((value) => !value);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const actions = useMemo(
    () => [
      ["myday", "Today", "Bookings and who is past due", LuSun],
      ["dashboard", "Clients", "Everyone you look after", LuUsers],
      ["calendar", "Calendar", "Bookings by month and as a list", LuCalendarDays],
      ["messages", "Messages", "WhatsApp conversations", LuMessageSquare],
      ["overview", "Overview", "How your regulars are doing", LuRepeat],
      ["analytics", "Insights", "Who came back, month by month", LuChartNoAxesColumn],
      ...(canManageBilling ? [["invoices", "Invoices", "What clients owe and have paid", LuFileText]] : []),
      ["ai-prompts", "AI Studio", "Draft a message with AI", LuPenLine],
      ["automations", "Automations", "Messages that go out on their own", LuWorkflow],
      ["notifications", "Notifications", "Activity and reminders", LuBell],
      ["settings", "Settings", "Account, team and connections", LuSettings],
      ...(isOwner ? [["owner", "Owner console", "Platform", LuLayoutDashboard]] : []),
    ],
    [canManageBilling, isOwner]
  );
  const filtered = actions.filter((item) => `${item[1]} ${item[2]}`.toLowerCase().includes(query.toLowerCase()));
  if (!open) return null;
  const choose = section => {
    setSection(section);
    setOpen(false);
  };
  const navigate = event => {
    if (event.isComposing || !filtered.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = (selected + (event.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length;
      event.currentTarget.querySelectorAll(".command-result")[index]?.focus();
    } else if (event.key === "Enter" && (event.target === search.current || event.target.closest(".command-result"))) {
      event.preventDefault();
      choose(filtered[selected][0]);
    }
  };
  return (
    <div className="command-overlay" onMouseDown={() => setOpen(false)}>
      <FocusTrap as="div" role="dialog" aria-modal="true" aria-label="Command palette" initialFocus={search}
        features={FocusTrapFeatures.InitialFocus | FocusTrapFeatures.TabLock | FocusTrapFeatures.RestoreFocus}
        onKeyDown={navigate} className="command-panel" onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-search">
          <LuSearch aria-hidden="true" />
          <input ref={search} type="search" aria-label="Search pages" className="product-input" value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); }} placeholder="Jump to a page" />
        </div>
        {/* Always here: a live region that arrives with its words is not read. */}
        <p className="command-none" role="status">
          {filtered.length ? "" : `No page matches “${query.trim()}”. To find a client, search in Clients.`}
        </p>
        {filtered.length ? (
          <div className="command-results">
            {filtered.map(([section, label, group, Icon], index) => (
              <button type="button" className="command-result" key={section} aria-current={index === selected}
                onFocus={() => setSelected(index)} onClick={() => choose(section)}>
                <Icon aria-hidden="true" /><strong>{label}</strong><small>{group}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="ui-actions command-none-actions">
            <button type="button" className="product-button" onClick={() => choose("dashboard")}>Open Clients</button>
            <button type="button" className="product-button" onClick={reset}>Clear search</button>
          </div>
        )}
      </FocusTrap>
    </div>
  );
}

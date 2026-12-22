import React, { useEffect, useMemo, useRef, useState } from "react";
import { FocusTrap, FocusTrapFeatures } from "@headlessui/react";
import {
  LuBell, LuCalendarDays, LuChartNoAxesColumn, LuFileText, LuLayoutDashboard, LuMessageSquare,
  LuPenLine, LuRepeat, LuSearch, LuSettings, LuSun, LuUser, LuUsers, LuWorkflow,
} from "react-icons/lu";
import { fold, formatPhone } from "./clientText";
import useBackToClose from "./useBackToClose";
import "./product-system.css";
import "./CommandPalette.css";

const CLIENTS_SHOWN = 5;
const NO_CLIENTS = [];

const hasWord = (text, start) => ` ${text}`.includes(` ${start}`);

/** Clients with these words in their name or email, or these digits in their number. Names with a word that starts so come first. */
function findClients(people, words) {
  if (!words) return [];
  // A caller's number may come with a 1 that was not saved.
  const number = words.replace(/[\s()+.-]/g, "").replace(/^1(?=\d{10}$)/, "");
  const isNumber = /^\d{3,}$/.test(number);
  const order = (person) => (hasWord(person.name, words) ? 0 : 1);
  return people
    .filter((person) => person.text.includes(words) || (isNumber && person.digits.includes(number)))
    .sort((one, two) => order(one) - order(two) || one.name.localeCompare(two.name));
}

/**
 * Quick search. It finds pages, and clients when it is given them.
 * `onSearchClients` opens Clients with what was typed already in its search field.
 */
export default function CommandPalette({ setSection, clients = NO_CLIENTS, onOpenClient, onSearchClients, isOwner, canManageBilling = false }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const search = useRef(null);
  useBackToClose(open, () => setOpen(false));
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
  const people = useMemo(() => (open ? clients : NO_CLIENTS).map((client) => ({
    client,
    name: fold(client.name || client.email || client.phone),
    text: fold(`${client.name || ""} ${client.email || ""}`),
    digits: String(client.phone || client.whatsapp || "").replace(/\D/g, ""),
  })), [clients, open]);
  if (!open) return null;

  const typed = query.trim();
  const words = fold(typed);
  const searchClients = () => (onSearchClients ? onSearchClients(typed) : setSection("dashboard"));
  const found = findClients(people, words);
  const pages = actions.filter((item) => fold(`${item[1]} ${item[2]}`).includes(words))
    .map(([section, label, detail, Icon]) => ({ key: section, label, detail, Icon, go: () => setSection(section) }));
  const named = ({ label }) => hasWord(fold(label), words);
  const filtered = [
    ...pages.filter(named),
    ...found.slice(0, CLIENTS_SHOWN).map(({ client }) => {
      const phone = formatPhone(client.phone || client.whatsapp);
      const label = client.name || client.email || phone;
      const detail = [phone, client.email].find((item) => item && item !== label);
      return { key: `c-${client.id || client.email}`, label, detail, Icon: LuUser, isClient: true, go: () => onOpenClient(client) };
    }),
    ...(found.length > CLIENTS_SHOWN
      ? [{ key: "every-client", label: "All matching clients", detail: "Open in Clients", Icon: LuUsers, go: searchClients }]
      : []),
    // "Tom" is a client before it is a part of Automations.
    ...pages.filter((page) => !named(page)),
  ];
  const choose = (go) => {
    setOpen(false);
    go();
  };
  const navigate = event => {
    if (event.isComposing) return;
    if (!filtered.length) {
      if (event.key === "Enter" && event.target === search.current) {
        event.preventDefault();
        choose(searchClients);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = (selected + (event.key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length;
      event.currentTarget.querySelectorAll(".command-result")[index]?.focus();
    } else if (event.key === "Enter" && (event.target === search.current || event.target.closest(".command-result"))) {
      event.preventDefault();
      choose((filtered[selected] || filtered[0]).go);
    }
  };
  return (
    <div className="command-overlay" onMouseDown={() => setOpen(false)}>
      <FocusTrap as="div" role="dialog" aria-modal="true" aria-label="Command palette" initialFocus={search}
        features={FocusTrapFeatures.InitialFocus | FocusTrapFeatures.TabLock | FocusTrapFeatures.RestoreFocus}
        onKeyDown={navigate} className="command-panel" onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-search">
          <LuSearch aria-hidden="true" />
          <input ref={search} type="search" aria-label={onOpenClient ? "Search pages and clients" : "Search pages"} className="product-input" value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); }} placeholder={onOpenClient ? "Find a page or a client" : "Jump to a page"} />
        </div>
        {/* Always here: a live region that arrives with its words is not read. */}
        <p className="command-none" role="status">
          {filtered.length ? "" : people.length ? `No page or client matches “${typed}”.` : `No page matches “${typed}”. To find a client, search in Clients.`}
        </p>
        {filtered.length ? (
          <div className="command-results">
            {filtered.map(({ key, label, detail, Icon, isClient, go }, index) => (
              <button type="button" className={`command-result${isClient ? " is-client" : ""}`} key={key} aria-current={index === selected}
                onFocus={() => setSelected(index)} onClick={() => choose(go)}>
                <Icon aria-hidden="true" /><strong>{label}</strong><small>{detail}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="ui-actions command-none-actions">
            <button type="button" className="product-button" onClick={() => choose(searchClients)}>Open Clients</button>
            <button type="button" className="product-button" onClick={reset}>Clear search</button>
          </div>
        )}
      </FocusTrap>
    </div>
  );
}

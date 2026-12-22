import React, { useEffect, useMemo, useRef, useState } from "react";
import { FocusTrap } from "@headlessui/react";
import { FaSearch } from "react-icons/fa";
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
      ["overview", "Open retention briefing", "Overview"],
      ["dashboard", "Open clients", "Clients"],
      ["messages", "Open messages", "Communication"],
      ["ai-prompts", "Open AI prompts and message studio", "Communication"],
      ["calendar", "Open calendar", "Scheduling"],
      ["automations", "Open automation playbooks", "Growth"],
      ["analytics", "Open analytics", "Insights"],
      ...(canManageBilling ? [["invoices", "Open invoices", "Billing"]] : []),
      ["settings", "Open settings", "Account"],
      ...(isOwner ? [["owner", "Open owner command centre", "Platform"]] : []),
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
      <FocusTrap as="div" role="dialog" aria-modal="true" aria-label="Command palette" initialFocus={search} onKeyDown={navigate} className="command-panel" onMouseDown={(event) => event.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <FaSearch style={{ color: "var(--ra-gold)" }} />
          <input ref={search} type="search" aria-label="Search pages" className="product-input" value={query} onChange={(event) => { setQuery(event.target.value); setSelected(0); }} placeholder="Search RetainAI or jump to a page…" />
        </div>
        <div className="command-results">
          {!filtered.length && <button className="product-button" onClick={reset}>Clear search</button>}
          {filtered.map(([section, label, group], index) => (
            <button className="command-result" key={section} aria-current={index === selected}
              onFocus={() => setSelected(index)} onClick={() => choose(section)}>
              <strong>{label}</strong><small>{group}</small>
            </button>
          ))}
        </div>
      </FocusTrap>
    </div>
  );
}

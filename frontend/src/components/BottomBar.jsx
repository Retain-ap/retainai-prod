import React from "react";
import { LuCalendarDays, LuEllipsis, LuMessageSquare, LuSun, LuUsers } from "react-icons/lu";
import TabMarker from "./TabMarker";

const PLACES = [
  ["myday", "Today", LuSun],
  ["dashboard", "Clients", LuUsers],
  ["calendar", "Calendar", LuCalendarDays],
  ["messages", "Messages", LuMessageSquare],
];

/**
 * The phone and iPad portrait bar: the four places an owner works in all day,
 * one tap away, and More for everything else. More opens the same drawer as
 * the sidebar, so it takes focus back when the drawer closes.
 */
export default function BottomBar({ section, setSection, moreRef, menuOpen, onMore }) {
  const known = PLACES.some(([key]) => key === section);
  return (
    <nav className="crm-bottom-bar" aria-label="Main sections">
      <TabMarker active={`${section}-${known}`} />
      {PLACES.map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          className={section === key ? "active" : ""}
          aria-current={section === key ? "page" : undefined}
          onClick={() => setSection(key)}
        >
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
      <button
        type="button"
        ref={moreRef}
        className={`crm-mobile-menu-btn${known ? "" : " active"}`}
        aria-label="More: Open navigation"
        aria-expanded={menuOpen}
        aria-controls="workspace-sidebar"
        onClick={onMore}
      >
        <LuEllipsis aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}

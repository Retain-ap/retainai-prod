// src/components/Sidebar.jsx
import React, { useEffect, useState, useCallback, useRef } from "react";
import { FocusTrap, FocusTrapFeatures } from "@headlessui/react";
import "./Sidebar.css";
import {
  LuBell,
  LuCalendarDays,
  LuChartNoAxesColumn,
  LuChevronsUpDown,
  LuCrown,
  LuFileText,
  LuLogOut,
  LuMessageSquare,
  LuMonitorDown,
  LuPanelLeftClose,
  LuPanelLeftOpen,
  LuPenLine,
  LuRepeat,
  LuSearch,
  LuSettings,
  LuSun,
  LuUserPlus,
  LuUsers,
  LuWorkflow,
  LuX,
} from "react-icons/lu";
import TabMarker from "./TabMarker";
import { Wordmark } from "./BrandMark";
import { promptInstall, canPromptInstall } from "../pwaInstall";
import { getWorkspaceCapabilities } from "../workspaceIdentity";

// The four places an owner works in all day come first and are also in the
// phone's bottom bar (BottomBar.jsx).
const NAV_GROUPS = [
  [
    ["myday", "Today", LuSun],
    ["dashboard", "Clients", LuUsers],
    ["calendar", "Calendar", LuCalendarDays],
    ["messages", "Messages", LuMessageSquare],
  ],
  [
    ["overview", "Overview", LuRepeat],
    ["analytics", "Insights", LuChartNoAxesColumn],
    ["invoices", "Invoices", LuFileText],
  ],
  [
    ["ai-prompts", "AI Studio", LuPenLine],
    ["automations", "Automations", LuWorkflow],
    ["notifications", "Notifications", LuBell],
  ],
];

export default function Sidebar({
  onLogout,
  user,
  setSection,
  section,
  collapsed,
  setCollapsed,
  onInviteTeam,
  onImportLeads,
  isMobile = false,
  mobileOpen = false,
  onMobileClose,
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const closeButton = useRef(null);
  const drawerOpen = isMobile && mobileOpen;
  const capabilities = getWorkspaceCapabilities(user);

  // Detect PWA state & listen for install-available event from index.js
  const [installReady, setInstallReady] = useState(canPromptInstall());
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true;
  const isiOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const onAvail = () => setInstallReady(true);
    const onInstalled = () => setInstallReady(false);
    window.addEventListener("pwa-install-available", onAvail);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("pwa-install-available", onAvail);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) setProfileOpen(false);
  }, [mobileOpen]);

  // The account menu takes the keyboard when it opens. It closes on Escape, on
  // a press anywhere else, and when the keyboard leaves it.
  const account = useRef(null);
  const accountCard = useRef(null);
  useEffect(() => {
    if (!profileOpen) return undefined;
    // The card itself: its first button may be Log out.
    accountCard.current?.focus({ preventScroll: true });
    const onPress = (event) => {
      if (!account.current?.contains(event.target)) setProfileOpen(false);
    };
    document.addEventListener("pointerdown", onPress);
    return () => document.removeEventListener("pointerdown", onPress);
  }, [profileOpen, collapsed]);

  const handleAddToDesktop = useCallback(
    async (e) => {
      e.stopPropagation();

      if (isStandalone) {
        alert("RetainAI is already installed.");
        return;
      }
      if (isiOS) {
        alert("On iOS: open in Safari, then Share → Add to Home Screen.");
        return;
      }
      if (!canPromptInstall()) {
        alert("Install prompt isn’t available yet. Refresh once, then try again.");
        return;
      }
      try {
        const { outcome } = await promptInstall(); // "accepted" | "dismissed"
        if (outcome === "accepted") {
          // optional toast/log
        }
      } catch (err) {
        console.warn("[PWA] install prompt error:", err);
      }
    },
    [isStandalone, isiOS]
  );

  const userLogo = user?.logo || "";
  const initials = user?.name
    ? user.name
        .split(" ")
        .filter(Boolean)
        .map((w) => w[0])
        .join("")
        .toUpperCase()
    : user?.email
    ? user.email[0].toUpperCase()
    : "U";

  const displayName =
    user?.name && user.name.trim() !== "" ? user.name : user?.email;

  // Icon-only buttons in the collapsed rail need a name and a hover hint.
  const railLabel = (text) => (collapsed ? { "aria-label": text, title: text } : {});
  const toggleProfile = () => {
    if (collapsed) {
      setCollapsed(false);
      setProfileOpen(true);
    } else {
      setProfileOpen((o) => !o);
    }
  };

  const goTo = useCallback(
    (nextSection) => {
      setProfileOpen(false);
      setSection(nextSection);
      if (isMobile && typeof onMobileClose === "function") onMobileClose();
    },
    [setSection, isMobile, onMobileClose]
  );

  const brand =
    user?.business || user?.businessName || user?.lineOfBusiness || "Your Business";
  const businessType = (user?.businessType || "").trim();

  // If user.role is set, use it. Otherwise:
  // - Owner if not invited (first/solo account)
  // - Team member if invited_by/created_by exists
  const role =
    (user?.role && String(user.role)) ||
    (user?.invited_by || user?.invitedBy || user?.created_by ? "Team member" : "Owner");

  return (
    <FocusTrap as="aside"
      id="workspace-sidebar"
      inert={isMobile && !mobileOpen}
      features={drawerOpen ? FocusTrapFeatures.InitialFocus | FocusTrapFeatures.TabLock : FocusTrapFeatures.None}
      initialFocus={closeButton}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen || undefined}
      aria-label={drawerOpen ? "Workspace navigation" : undefined}
      onKeyDown={event => {
        if (drawerOpen && event.key === "Escape") {
          event.stopPropagation();
          onMobileClose?.();
        }
      }}
      className={`sidebar${collapsed ? " collapsed" : ""}${
        isMobile ? " mobile" : ""
      }${mobileOpen ? " mobile-open" : ""}`}
    >
      <div className="sidebar-top">
        <button type="button" className="sidebar-brand" onClick={() => goTo("myday")} aria-label="RetainAI, go to Today">
          <Wordmark size={22} />
        </button>
        {isMobile ? (
          <button
            type="button"
            ref={closeButton}
            className="sidebar-mobile-close"
            onClick={onMobileClose}
            aria-label="Close navigation"
          >
            <LuX aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <LuPanelLeftOpen aria-hidden="true" /> : <LuPanelLeftClose aria-hidden="true" />}
          </button>
        )}
      </div>

      <button
        type="button"
        className="sidebar-quick-search-btn"
        onClick={() => {
          if (drawerOpen) onMobileClose?.();
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "k", ctrlKey: true })
          );
        }}
        aria-label="Quick search: find a page or a client"
        title="Find a page or a client (Ctrl+K)"
      >
        <LuSearch aria-hidden="true" />
        {!collapsed && <span>Quick search</span>}
        {!collapsed && <kbd aria-hidden="true">Ctrl K</kbd>}
      </button>

      <nav className="sidebar-nav" aria-label="Main navigation">
        <TabMarker active={`${section}-${collapsed}`} axis="y" />
        {user?.platformOwner && (
          <button
            type="button"
            className={`sidebar-owner-console-btn${section === "owner" ? " active" : ""}`}
            aria-current={section === "owner" ? "page" : undefined}
            onClick={() => goTo("owner")}
            {...railLabel("Owner console")}
          >
            <LuCrown aria-hidden="true" /> {!collapsed && "Owner console"}
          </button>
        )}
        {NAV_GROUPS.map((group, index) => (
          <div className="sidebar-nav-group" key={index}>
            {group
              .filter(([key]) => key !== "invoices" || capabilities.canManageBilling)
              .map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  className={section === key ? "active" : ""}
                  aria-current={section === key ? "page" : undefined}
                  onClick={() => goTo(key)}
                  {...railLabel(label)}
                >
                  <Icon aria-hidden="true" /> {!collapsed && label}
                </button>
              ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <TabMarker active={`${section}-${collapsed}`} axis="y" />
        {capabilities.canInviteTeam && (
          <button
            type="button"
            className="sidebar-invite-btn"
            onClick={() => {
              if (typeof onInviteTeam === "function") onInviteTeam();
              else goTo("settings");
              if (isMobile && typeof onMobileClose === "function") onMobileClose();
            }}
            aria-label="Invite team members"
            title="Invite team members"
          >
            <LuUserPlus aria-hidden="true" />
            {!collapsed && "Invite team"}
          </button>
        )}

        <button
          type="button"
          className={`sidebar-settings-btn${section === "settings" ? " active" : ""}`}
          aria-current={section === "settings" ? "page" : undefined}
          onClick={() => goTo("settings")}
          {...railLabel("Settings")}
        >
          <LuSettings aria-hidden="true" />
          {!collapsed && "Settings"}
        </button>

        <div className="sidebar-account" ref={account} onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setProfileOpen(false);
        }} onKeyDown={(event) => {
          if (event.key === "Escape" && profileOpen) {
            event.stopPropagation();
            setProfileOpen(false);
            account.current?.querySelector(".sidebar-profile")?.focus();
          }
        }}>
          {profileOpen && !collapsed && (
            <div ref={accountCard} tabIndex={-1} className="sidebar-dropdown-card" role="dialog" aria-label="Account">
              <dl>
                <div>
                  <dt>Business</dt>
                  <dd>{brand}{businessType && businessType !== brand ? `, ${businessType}` : ""}</dd>
                </div>
                <div>
                  <dt>Role</dt>
                  <dd>{role}</dd>
                </div>
              </dl>
              <button
                type="button"
                className="dropdown-btn"
                onClick={handleAddToDesktop}
                disabled={!installReady && !isiOS && !isStandalone}
                title={
                  isStandalone
                    ? "Already installed"
                    : isiOS
                    ? "iOS: Share → Add to Home Screen"
                    : installReady
                    ? "Install RetainAI"
                    : "Prompt not ready yet"
                }
              >
                <LuMonitorDown aria-hidden="true" />
                {isStandalone ? "Installed" : "Add to desktop"}
              </button>

              <button type="button" className="dropdown-btn logout" onClick={onLogout}>
                <LuLogOut aria-hidden="true" />
                Log out
              </button>
            </div>
          )}
          <button
            type="button"
            className="sidebar-profile"
            aria-haspopup="dialog"
            aria-expanded={profileOpen && !collapsed}
            title={collapsed ? displayName : undefined}
            onClick={toggleProfile}
          >
            {userLogo ? (
              <img src={userLogo} alt="" className="sidebar-avatar" />
            ) : (
              <span className="sidebar-avatar-initials" aria-hidden="true">
                {initials.slice(0, 2)}
              </span>
            )}
            {!collapsed && (
              <span className="sidebar-profile-info">
                <span className="sidebar-profile-name">{displayName}</span>
                {user?.platformOwner ? (
                  <span className="sidebar-profile-email">Platform owner</span>
                ) : user?.name && user.name.trim() !== "" ? (
                  <span className="sidebar-profile-email">{user?.email}</span>
                ) : null}
              </span>
            )}
            <span className="ui-sr"> Account menu, including Log out</span>
            {!collapsed && <LuChevronsUpDown aria-hidden="true" className="sidebar-profile-caret" />}
          </button>
        </div>
      </div>
    </FocusTrap>
  );
}

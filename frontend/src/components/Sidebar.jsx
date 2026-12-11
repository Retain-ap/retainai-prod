// src/components/Sidebar.jsx
import React, { useEffect, useState, useCallback, useRef } from "react";
import { FocusTrap, FocusTrapFeatures } from "@headlessui/react";
import "./Sidebar.css";
import {
  FaCalendarAlt,
  FaEnvelopeOpenText,
  FaBell,
  FaChartBar,
  FaChevronLeft,
  FaChevronRight,
  FaRobot,
  FaDesktop,
  FaCog,
  FaFileInvoiceDollar,
  FaUserPlus,
  FaTimes,
  FaHome,
  FaAddressBook,
  FaCrown,
  FaSearch,
} from "react-icons/fa";
import defaultAvatar from "../assets/default-avatar.svg";
import { promptInstall, canPromptInstall } from "../pwaInstall";
import { getWorkspaceCapabilities } from "../workspaceIdentity";

export default function Sidebar({
  logo,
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

  const userLogo = user?.logo || logo || defaultAvatar;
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

  // ----- NEW: brand, type, and role logic -----
  const brand =
    user?.business || user?.businessName || user?.lineOfBusiness || "Your Business";
  const businessType = (user?.businessType || "").trim();

  // If user.role is set, use it. Otherwise:
  // - Owner if not invited (first/solo account)
  // - Team member if invited_by/created_by exists
  const role =
    (user?.role && String(user.role)) ||
    (user?.invited_by || user?.invitedBy || user?.created_by ? "Team member" : "Owner");
  // --------------------------------------------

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
      {isMobile && (
        <button
          type="button"
          ref={closeButton}
          className="sidebar-mobile-close"
          onClick={onMobileClose}
          aria-label="Close navigation"
        >
          <FaTimes />
        </button>
      )}
      <div
        className="sidebar-profile"
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={profileOpen}
        aria-label="Account menu, including Log out"
        title={collapsed ? displayName : undefined}
        onClick={toggleProfile}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            toggleProfile();
          }
        }}
      >
        {userLogo ? (
          <img src={userLogo} alt="Profile" className="sidebar-avatar" />
        ) : (
          <div className="sidebar-avatar-initials" aria-hidden>
            {initials}
          </div>
        )}
        {!collapsed && (
          <div className="sidebar-profile-info">
            <div className="sidebar-profile-name">{displayName}</div>
            {user?.platformOwner && <div className="sidebar-owner-badge">Platform owner</div>}
            {user?.name && user.name.trim() !== "" && (
              <div className="sidebar-profile-email">{user?.email}</div>
            )}
          </div>
        )}

        {profileOpen && !collapsed && (
          <div
            className="sidebar-dropdown-card"
            role="dialog"
            onClick={(e) => e.stopPropagation()} // keep it open while clicking inside
          >
            <div className="dropdown-header">
              <div className="dropdown-title">{displayName}</div>
              <div className="dropdown-email">{user?.email}</div>
              {/* Brand + type shown in header for quick context */}
              <div className="dropdown-brand">
                {brand}
                {businessType ? ` — ${businessType}` : ""}
              </div>
            </div>

            <div className="dropdown-row">
              <span className="dropdown-label">Role</span>
              <span className="dropdown-value">{role}</span>
            </div>
            <div className="dropdown-row">
              <span className="dropdown-label">Business</span>
              <span className="dropdown-value">
                {businessType || "Not set"}
              </span>
            </div>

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
              <FaDesktop style={{ marginRight: 7, fontSize: 17 }} />
              {isStandalone ? "Installed" : "Add to desktop"}
            </button>

            <button type="button" className="dropdown-btn logout" onClick={onLogout}>
              Log out
            </button>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="sidebar-nav" aria-label="Main navigation">
        {user?.platformOwner && (
          <>
            {!collapsed && <div className="sidebar-nav-label sidebar-owner-label">Platform</div>}
            <button
              type="button"
              className={`sidebar-owner-console-btn${section === "owner" ? " active" : ""}`}
              onClick={() => goTo("owner")}
            {...railLabel("Owner Console")}
            >
              <FaCrown /> {!collapsed && "Owner Console"}
            </button>
          </>
        )}
        {!collapsed && <div className="sidebar-nav-label">Today</div>}
        <button
          type="button"
          className={section === "overview" ? "active" : ""}
          onClick={() => goTo("overview")}
        {...railLabel("Overview")}
        >
          <FaHome /> {!collapsed && "Overview"}
        </button>
        <button
          type="button"
          className={section === "dashboard" ? "active" : ""}
          onClick={() => goTo("dashboard")}
        {...railLabel("Contacts")}
        >
          <FaAddressBook /> {!collapsed && "Contacts"}
        </button>
        <button
          type="button"
          className={section === "calendar" ? "active" : ""}
          onClick={() => goTo("calendar")}
        {...railLabel("Calendar")}
        >
          <FaCalendarAlt /> {!collapsed && "Calendar"}
        </button>
        <button
          type="button"
          className={section === "messages" ? "active" : ""}
          onClick={() => goTo("messages")}
        {...railLabel("Messages")}
        >
          <FaEnvelopeOpenText /> {!collapsed && "Messages"}
        </button>
        {!collapsed && <div className="sidebar-nav-label">Grow</div>}
        <button
          type="button"
          className={section === "analytics" ? "active" : ""}
          onClick={() => goTo("analytics")}
        {...railLabel("Insights")}
        >
          <FaChartBar /> {!collapsed && "Insights"}
        </button>
        <button
          type="button"
          className={section === "ai-prompts" ? "active" : ""}
          onClick={() => goTo("ai-prompts")}
        {...railLabel("AI Studio")}
        >
          <FaRobot /> {!collapsed && "AI Studio"}
        </button>
        <button
          type="button"
          className={section === "notifications" ? "active" : ""}
          onClick={() => goTo("notifications")}
        {...railLabel("Notifications")}
        >
          <FaBell /> {!collapsed && "Notifications"}
        </button>
        <button
          type="button"
          className={section === "automations" ? "active" : ""}
          onClick={() => goTo("automations")}
        {...railLabel("Automations")}
        >
          <FaRobot /> {!collapsed && "Automations"}
        </button>
        {!collapsed && capabilities.canManageBilling && (
          <div className="sidebar-nav-label">Business</div>
        )}
        {capabilities.canManageBilling && (
          <button
            type="button"
            className={section === "invoices" ? "active" : ""}
            onClick={() => goTo("invoices")}
          {...railLabel("Invoices")}
          >
            <FaFileInvoiceDollar /> {!collapsed && "Invoices"}
          </button>
        )}
      </nav>

      <button
        type="button"
        className="sidebar-quick-search-btn"
        onClick={() => {
          if (drawerOpen) onMobileClose?.();
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "k", ctrlKey: true })
          );
        }}
        aria-label="Search or jump to a page"
        title="Search RetainAI (Ctrl+K)"
      >
        <FaSearch style={{ fontSize: 16 }} />
        {!collapsed && "Quick search"}
      </button>

      {/* Invite Team */}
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
          <FaUserPlus style={{ fontSize: 18 }} />
          {!collapsed && "Invite Team"}
        </button>
      )}

      {/* Settings */}
      <button
        type="button"
        className="sidebar-settings-btn"
        onClick={() => goTo("settings")}
        {...railLabel("Settings")}
      >
        <FaCog style={{ fontSize: 18 }} />
        {!collapsed && "Settings"}
      </button>

      <button
        type="button"
        className="sidebar-toggle"
        onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? "Open sidebar" : "Close sidebar"}
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        {collapsed ? <FaChevronRight /> : <FaChevronLeft />}
        {!collapsed && <span>Collapse</span>}
      </button>
    </FocusTrap>
  );
}

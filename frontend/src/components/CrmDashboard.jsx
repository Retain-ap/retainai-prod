import { workspaceRequest } from "../workspaceRequest";
// File: src/components/CrmDashboard.jsx
import { withoutPlaceholder } from "./contactEmail";
import { appointmentStatus, bookingConfirmationWarning, clashes } from "./appointmentStatus";
import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import Sidebar from "./Sidebar";
import BottomBar from "./BottomBar";
import { Wordmark } from "./BrandMark";
import TabMarker from "./TabMarker";
import QuickAddForm from "./QuickAddForm";
import LeadsDashboard from "./LeadsDashboard";
import { importSourcePath } from "./contactImportSources";
import LeadModal from "./LeadModal";
import SameClientDialog from "./SameClientDialog";
import { sameContact } from "./clientText";
import Calendar from "./Calendar";
import Appointments from "./Appointments";
import Messages from "./Messages";
import NotificationsCenter from "./NotificationsCenter";
import Notifications from "./Notifications";
import AiPromptsDashboard from "./AiPromptsDashboard";
import sendAiEmail from "./aiEmail";
import Settings from "./Settings";
import Insights from "./Insights";
import Invoices from "./Invoices";
import { useNavigate, useLocation, useNavigationType } from "react-router";
import { useSettings } from "./SettingsContext";
import Automations from "./Automations";
import InviteTeamModal from "./InviteTeamModal";
import { apiUrl } from "../apiBase";
import { applyLeadChanges, conflictMessage, createLeadsApi, diffLeads, hasChanges, leadKey, leadPatchChanges, lostOnLogoutWords, notSavedWords, rebaseOnReload, sameValue, savedWords, saveLeadChanges } from "../leadSync";
import { LuRefreshCw, LuSearch, LuX } from "react-icons/lu";
import RetentionCommandCenter from "./RetentionCommandCenter";
import MyDay from "./MyDay.jsx";
import ClientDrawer from "./ClientDrawer";
import { unavailable } from "./FeedNotice";
import { NoticeProvider, useNotify } from "./Notices";
import { focusPlaceLeft, focusRow, onScreen, rowNamed } from "./FlipScope";
import { clockTime, noAddressWords, savedBookingWords } from "./BookingParts";
import OwnerConsole from "./OwnerConsole";
import CommandPalette from "./CommandPalette";
import TrialCommandBar from "./TrialCommandBar";
import useBackToClose from "./useBackToClose";
import "./AppSectionShell.css";
import { getWorkspaceCapabilities, getWorkspaceEmail } from "../workspaceIdentity";
import useAppointmentFeed from "./useAppointmentFeed";
import useLeaveGuard from "./useLeaveGuard";
import { startSignOut } from "./SignOutGate";
import { readLocal, writeLocal } from "../browserStorage";
import { clientsByEmail } from "../rebooking";
import { shortDay } from "../visitState";
import { BUSINESS_SETTINGS_PATH } from "../businessProfile";
import {
  appointmentDateKey,
  appointmentDateTimeParts,
  buildAppointmentTimestamp,
  dateKeyFromParts,
  dayKeyNow,
  formatDateKey,
  getBrowserTimeZone,
  parseAppointmentDateTime,
  timeKeyFromParts,
} from "./appointmentDateTime";

const SECTION_LABELS = {
  overview: "Overview",
  myday: "Today",
  dashboard: "Clients",
  analytics: "Insights",
  calendar: "Calendar",
  messages: "Messages",
  notifications: "Notifications",
  "notification-send": "Notifications",
  automations: "Automations",
  "ai-prompts": "AI Studio",
  invoices: "Invoices",
  settings: "Settings",
  owner: "Owner console",
};

// The title and one line at the top of a section. Today, Clients, Overview,
// Insights, Settings and the owner console write their own.
const SECTION_META = {
  calendar: ["Calendar", "Your bookings by month, or as a list."],
  messages: ["Messages", "Your WhatsApp conversations. AI can suggest a reply; you decide what is sent."],
  notifications: ["Notifications", "Client activity, reminders and automation results."],
  "notification-send": ["Notifications", "Client replies, reminders and what your automations did."],
  "ai-prompts": ["AI Studio", "Draft a message to one client from what you know about them, then edit it before it goes."],
  invoices: ["Invoices", "Create invoices, see what has been paid and follow up on the rest."],
  automations: ["Automations", "Messages and reminders that go out on their own, such as after a missed booking."],
};

const SIDEBAR_KEY = "retainai:sidebar-collapsed";
// Where someone lands: today's work, or the console for the platform owner.
const homeSection = (capabilities) => (capabilities.platformOwner ? "owner" : "myday");

const DEFAULT_TAGS = [
  "VIP",
  "New",
  "Repeat",
  "Upsell",
  "Needs Attention",
  "Appointment Set",
  "Waiting on Reply",
  "Invoice Sent",
  "Birthday",
  "Long Term",
  "Happy",
  "Upset",
  "Closed",
  "Won",
];

function normEmail(v) {
  return String(v || "").trim().toLowerCase();
}

function getEffectiveEmail(u) {
  const org = normEmail(u?.org_id);
  const email = normEmail(u?.email);
  return org || email;
}

function leadsKey(email) {
  return `retainai_leads_${normEmail(email)}`;
}
function tagsKey(email) {
  return `retainai_userTags_${normEmail(email)}`;
}

function safeParseJSON(s, fallback) {
  try {
    const v = JSON.parse(s);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function getAppointmentsFromLeads(leads) {
  const out = [];
  (leads || []).forEach((lead) => {
    (Array.isArray(lead.appointments) ? lead.appointments : []).forEach((app) => {
      out.push({ ...app, type: "appointment", lead, checked: !!app.done });
    });
  });
  return out;
}

function appointmentSignature(appointment) {
  const lead = appointment?.lead || {};
  const appointmentTime = String(
    appointment?.date
      ? `${appointment.date}T${appointment?.time || "00:00"}:00`
      : appointment?.appointment_time || ""
  ).slice(0, 16);
  return [
    String(appointment?.lead_id || lead?.id || lead?.email || appointment?.lead_email || "")
      .trim()
      .toLowerCase(),
    appointmentTime,
    String(appointment?.title || "Appointment").trim().toLowerCase(),
  ].join("|");
}

function normalizeBackendAppointment(appointment, leads, byEmail) {
  const parsed = parseAppointmentDateTime(appointment?.appointment_time || "");
  const parts = appointmentDateTimeParts(
    appointment?.appointment_time,
    appointment?.timezone || ""
  );
  if (!parsed || !parts) return null;
  const lead =
    (appointment?.lead_id
      ? (leads || []).find((candidate) => String(candidate?.id || "") === String(appointment.lead_id))
      : byEmail.get(normEmail(appointment?.lead_email))) || {
      id: appointment?.lead_id || "",
      name:
        appointment?.lead_full_name ||
        [appointment?.lead_first_name, appointment?.lead_last_name].filter(Boolean).join(" ") ||
        appointment?.lead_email ||
        "Client",
      email: appointment?.lead_email || "",
    };
  return {
    ...appointment,
    type: "appointment",
    date: dateKeyFromParts(parts),
    time: timeKeyFromParts(parts),
    timezone: appointment?.timezone || "",
    sortKey: parsed.getTime(),
    checked: !!(appointment?.done ?? appointment?.completed ?? appointment?.is_done),
    done: !!(appointment?.done ?? appointment?.completed ?? appointment?.is_done),
    lead,
    _backend: appointment,
  };
}

function extractTags(leads, userTags) {
  const tagSet = new Set([...DEFAULT_TAGS, ...(userTags || [])]);
  (leads || []).forEach((lead) => (lead.tags || []).forEach((tag) => tagSet.add(tag)));
  return Array.from(tagSet);
}

// Said when no answer came: the change can have been stored all the same.
const MAYBE_SAVED = "RetainAI could not be reached. This may already be saved, so check before trying again.";

// One small write to the server. What it changes is read again when no answer comes.
async function sendJson(path, method, body) {
  let response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    window.dispatchEvent(new Event(path.startsWith("leads/") ? "leads:changed" : "appointments:changed"));
    throw new Error(MAYBE_SAVED);
  }
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
}

// The keyboard is nowhere useful: what had it is gone. A dialog may then hand
// it to the skip link, if that is all that is left of where it has been.
const lostPlace = () => !document.activeElement || document.activeElement.matches("body, .crm-skip");

// Once the last dialog has left it has also handed the keyboard back, or lost it.
function afterDialogs(then, triesLeft = 90) {
  if (triesLeft && document.querySelector(".ui-dialog")) requestAnimationFrame(() => afterDialogs(then, triesLeft - 1));
  else setTimeout(then, 0);
}

function makeId() {
  // Backend expects string IDs. Use UUID when possible.
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {}
  return `lead_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function CrmDashboard({ authenticatedUser }) {
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useNotify();
  // Clients, showing one group: attention, due, quiet, booked or waiting.
  const openClients = useCallback(
    (filter) => navigate(`/app?section=dashboard${filter ? `&filter=${encodeURIComponent(filter)}` : ""}`),
    [navigate]
  );
  const openAttention = () => openClients("attention");
  const { settings, setUser } = useSettings();
  const sessionCapabilities = useMemo(
    () => getWorkspaceCapabilities(authenticatedUser),
    [authenticatedUser]
  );
  const canOpenSection = useCallback(
    (nextSection) => {
      if (nextSection === "owner") return sessionCapabilities.platformOwner;
      if (nextSection === "invoices") return sessionCapabilities.canManageBilling;
      return true;
    },
    [sessionCapabilities.canManageBilling, sessionCapabilities.platformOwner]
  );

  // When routed to /app/import, auto-open Settings → Imports
  const [settingsTab, setSettingsTab] = useState(null);
  const home = homeSection(sessionCapabilities);
  const [section, setSection] = useState(home);
  const [calendarView, setCalendarView] = useState("calendar");

  // Every entry point uses the same URL so reload and browser history match
  // the visible screen, including command-palette and onboarding shortcuts.
  const openSection = useCallback(
    (nextSection) => {
      if (!Object.prototype.hasOwnProperty.call(SECTION_LABELS, nextSection) || !canOpenSection(nextSection)) return;
      // A phone starts on the list of settings; there is no room for it beside a page.
      const firstTab = window.matchMedia?.("(max-width: 900px)").matches ? "menu" : "profile";
      const href = nextSection === "settings"
        ? `/app?tab=${firstTab}`
        : nextSection === home
          ? "/app"
          : `/app?section=${encodeURIComponent(nextSection)}`;
      setSettingsTab(nextSection === "settings" ? firstTab : null);
      setSection(nextSection);
      if (nextSection === "calendar") setCalendarView("calendar");
      if (`${location.pathname}${location.search}` !== href) navigate(href);
    },
    [canOpenSection, home, location.pathname, location.search, navigate]
  );

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const requestedSection = params.get("section");
    if (
      requestedSection &&
      Object.prototype.hasOwnProperty.call(SECTION_LABELS, requestedSection) &&
      canOpenSection(requestedSection)
    ) {
      setSection(requestedSection);
      setSettingsTab(null);
      if (requestedSection === "calendar") {
        setCalendarView(params.get("view") === "appointments" ? "appointments" : "calendar");
      }
      return;
    }
    const requestedSettingsTab = params.get("tab");
    if (requestedSettingsTab) {
      setSettingsTab(requestedSettingsTab);
      setSection("settings");
      return;
    }
    if (location.pathname === "/app/import" || params.get("open") === "imports") {
      setSettingsTab("imports");
      setSection("settings");
      return;
    }
    setSettingsTab(null);
    setSection(home);
  }, [canOpenSection, home, location.pathname, location.search]);

  // #root is the page's scroller. A new section starts at its top; Back returns
  // to where that page was left. The address and the section change in separate
  // renders, and a long list is drawn in parts, so the wanted place is kept
  // until the right page is up and long enough, or the person scrolls. The
  // keyboard returns with it, to the row it was in if that was still in view.
  const navigationType = useNavigationType();
  const places = useRef(new Map());
  const pageKey = useRef(location.key);
  const wantedPlace = useRef(null);
  const lastFocus = useRef(null);
  const goingBack = useRef(false);
  useEffect(() => {
    const scroller = document.getElementById("root");
    if (!scroller) return undefined;
    // The browser is already at the next address while the old page is on
    // screen, and a shorter page moves the scroller by itself.
    const onThisPage = () => (window.history.state?.key ?? "default") === pageKey.current;
    const remember = () => {
      if (!onThisPage() || wantedPlace.current !== null) return;
      const at = lastFocus.current;
      const row = at && onScreen(at) ? at.closest("[data-flip]") : null;
      places.current.set(pageKey.current, { top: scroller.scrollTop, row: row?.dataset.flip, y: row?.getBoundingClientRect().top });
    };
    // A drawer or dialog lies over the page: its row is still the one that was left.
    const rememberRow = ({ target }) => {
      if (!target.closest(".crm-main-content")) return;
      lastFocus.current = target;
      remember();
    };
    const takeOver = ({ type }) => {
      // Tab goes on from what is in view, also while the row is still awaited.
      if (type === "keydown" && goingBack.current && lostPlace()) focusPlaceLeft();
      wantedPlace.current = null;
      goingBack.current = false;
    };
    const hands = ["wheel", "touchmove", "pointerdown", "keydown"];
    scroller.addEventListener("scroll", remember, { passive: true });
    scroller.addEventListener("focusin", rememberRow);
    hands.forEach((name) => window.addEventListener(name, takeOver, { passive: true, capture: true }));
    return () => {
      scroller.removeEventListener("scroll", remember);
      scroller.removeEventListener("focusin", rememberRow);
      hands.forEach((name) => window.removeEventListener(name, takeOver, { capture: true }));
    };
  }, []);
  useLayoutEffect(() => {
    const scroller = document.getElementById("root");
    if (!scroller) return undefined;
    if (pageKey.current !== location.key) {
      pageKey.current = location.key;
      if (navigationType === "REPLACE") places.current.set(location.key, { top: scroller.scrollTop });
      else wantedPlace.current = navigationType === "POP" ? places.current.get(location.key)?.top || 0 : 0;
      goingBack.current = navigationType === "POP";
    }
    if (wantedPlace.current === null) return undefined;
    scroller.scrollTop = wantedPlace.current;
    const until = performance.now() + 1500;
    const { row, y } = (goingBack.current && places.current.get(location.key)) || {};
    let frame;
    let last;
    const settle = () => {
      if (wantedPlace.current === null) return;
      // A long list only guesses the height of rows it has not drawn, so the
      // row goes back to where it was on screen, until it no longer moves.
      const left = rowNamed(row);
      const now = left?.getBoundingClientRect().top;
      scroller.scrollTop = left ? scroller.scrollTop + now - y : wantedPlace.current;
      const there = left ? now === last : !row && scroller.scrollHeight - scroller.clientHeight >= wantedPlace.current;
      last = left?.getBoundingClientRect().top;
      if (!there && performance.now() < until) {
        frame = requestAnimationFrame(settle);
        return;
      }
      wantedPlace.current = null;
      const at = document.activeElement;
      if (goingBack.current && (lostPlace() || (at.closest(".crm-main-content") && !onScreen(at)))) focusPlaceLeft(row);
      goingBack.current = false;
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [location.key, navigationType, section]);

  // The tab says which page this is. When the control that opened it has gone
  // with the old page, the keyboard starts at the new page's title.
  const openedSection = useRef(section);
  useEffect(() => {
    document.title = `${SECTION_LABELS[section] || "Today"} | RetainAI`;
  }, [section, location.pathname]);
  useEffect(() => {
    if (openedSection.current === section) return undefined;
    openedSection.current = section;
    const frame = requestAnimationFrame(() => {
      if (goingBack.current || !lostPlace()) return;
      const heading = document.querySelector(".crm-main-content h1");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [section]);

  useEffect(() => {
    const handleNavigate = (event) => {
      const nextSection = String(event?.detail || "");
      if (
        Object.prototype.hasOwnProperty.call(SECTION_LABELS, nextSection) &&
        canOpenSection(nextSection)
      ) {
        openSection(nextSection);
      }
    };
    window.addEventListener("retainai:navigate", handleNavigate);
    return () => window.removeEventListener("retainai:navigate", handleNavigate);
  }, [canOpenSection, openSection]);

  useEffect(() => {
    if (!canOpenSection(section)) setSection(home);
  }, [canOpenSection, home, section]);

  // user state (single source of truth)
  const [user, setUserState] = useState(() => {
    if (authenticatedUser?.email) return authenticatedUser;
    const stored = safeParseJSON(readLocal("user"), null);
    if (stored && typeof stored === "object") {
      return {
        ...stored,
        lineOfBusiness: stored.lineOfBusiness || stored.businessType || stored.business || "",
        name: stored.name || "",
        logo: stored.logo || "",
        email: stored.email || "",
      };
    }
    return null;
  });

  // The signed server session is the only authority for account identity.
  // Local storage and SettingsContext may contain profile data, but can never
  // switch the active account behind the session.
  useEffect(() => {
    if (!authenticatedUser?.email) return;
    setUserState({
      ...authenticatedUser,
      lineOfBusiness:
        authenticatedUser.lineOfBusiness ||
        authenticatedUser.businessType ||
        authenticatedUser.business ||
        "",
    });
    setUser?.(authenticatedUser);
    writeLocal("user", JSON.stringify(authenticatedUser));
  }, [authenticatedUser, setUser]);

  // Sync from SettingsContext if it changes
  useEffect(() => {
    if (settings?.user && settings.user.email && !authenticatedUser?.email) {
      const next = settings.user;
      if (!user || normEmail(next.email) !== normEmail(user.email)) {
        setUserState({
          ...next,
          lineOfBusiness: next.lineOfBusiness || next.businessType || next.business || "",
          name: next.name || "",
          logo: next.logo || "",
          email: next.email || "",
        });
      }
    }
    // eslint-disable-next-line
  }, [settings?.user]);

  // Sync across tabs/windows (storage event)
  useEffect(() => {
    function onStorage(e) {
      if (e.key === "user" && !authenticatedUser?.email) {
        const next = safeParseJSON(readLocal("user"), null);
        setUserState(next);
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [authenticatedUser?.email]);

  const effectiveEmail = useMemo(() => getEffectiveEmail(user), [user]);
  const profileRequests = useRef(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    profileRequests.current = controller;
    return () => controller.abort();
  }, [authenticatedUser?.email, effectiveEmail]);

  const [leads, setLeads] = useState([]);
  const leadsRef = useRef([]);
  const appointmentWorkspace = getWorkspaceEmail(user);
  const appointmentFeed = useAppointmentFeed(appointmentWorkspace, section === "calendar" && calendarView === "calendar");
  const { appointments: backendAppointments, timezone: appointmentsTimezone } = appointmentFeed;
  const workspaceTimeZone = appointmentsTimezone || user?.timezone || getBrowserTimeZone();
  const [userTags, setUserTags] = useState([]);
  const [tags, setTags] = useState([]);

  const [showLeadModal, setShowLeadModal] = useState(false);
  const [editLead, setEditLead] = useState(null);
  // Someone who already has the email address or phone number of a client being added.
  const [alreadyHere, setAlreadyHere] = useState(null);
  // What was typed in quick search, for the search field in Clients to start with.
  const [clientSearch, setClientSearch] = useState("");
  const clearClientSearch = useCallback(() => setClientSearch(""), []);
  // A customer to open in AI Studio from the rebooking list (nothing is sent until reviewed).
  const [studioFocus, setStudioFocus] = useState(null);
  // Stable, so AI Studio's focus effect does not re-run on every dashboard render.
  const clearStudioFocus = useCallback(() => setStudioFocus(null), []);
  const [loadState, setLoadState] = useState({ loading: true });
  const [leadPersistenceError, setLeadPersistenceError] = useState("");
  const [deletingLeadId, setDeletingLeadId] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readLocal(SIDEBAR_KEY) === "1");
  const collapseSidebar = (collapsed) => {
    setSidebarCollapsed(collapsed);
    writeLocal(SIDEBAR_KEY, collapsed ? "1" : "");
  };
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileMenuButton = useRef(null);
  function dismissMobileNavigation() {
    setMobileNavOpen(false);
    mobileMenuButton.current?.focus({ preventScroll: true });
  }
  useBackToClose(mobileNavOpen, dismissMobileNavigation);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const sync = () => {
      setIsMobile(media.matches);
      if (!media.matches) setMobileNavOpen(false);
    };
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);

  const [drawerLead, setDrawerLead] = useState(null);
  // Goes up when the page or the open client changes: whoever asked for a save
  // before that is no longer on screen to say that it failed.
  const placesLeft = useRef(0);
  const openClientKey = drawerLead ? leadKey(drawerLead) : "";
  useLayoutEffect(() => () => { placesLeft.current += 1; }, [openClientKey, section]);
  // Edit closes the drawer it was pressed in, so the form may have nothing left
  // to give the keyboard back to.
  const editedClient = useRef("");
  const openEditor = useCallback((lead) => {
    editedClient.current = lead?.id || "";
    setEditLead(lead);
    setShowLeadModal(true);
  }, []);
  useEffect(() => {
    if (showLeadModal || !editedClient.current) return;
    const row = `c-${editedClient.current}`;
    editedClient.current = "";
    afterDialogs(() => { if (lostPlace()) focusRow(row); });
  }, [showLeadModal]);
  useEffect(() => {
    setMobileNavOpen(false);
    setBookedUnsent(null);
    setDrawerLead(null);
    // This message has done its job on the page it was about. One with something to retry stays.
    setLeadPersistenceError("");
  }, [section]);

  // Google Calendar bits
  const [googleEvents, setGoogleEvents] = useState([]);
  const [gcalStatus, setGcalStatus] = useState("");
  const [gcalConnected, setGcalConnected] = useState(false);

  const [selectedDate, setSelectedDate] = useState(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickAddDate, setQuickAddDate] = useState(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  // A booking just saved from the month, whose client was not emailed although they could be.
  const [bookedUnsent, setBookedUnsent] = useState(null);

  // ---- Lead persistence strategy (fixes your issue) ----
  // 1) Load local cache immediately (fast UI)
  // 2) Fetch authoritative from backend: GET /api/leads with X-User-Email
  // 3) Save to backend: POST /api/leads with the confirmed list's base_revision
  //    plus the user's own changes (see leadSync.js); stale saves get 409.
  const saveTimerRef = useRef(null);
  const leadSaveQueueRef = useRef(Promise.resolve());
  const lastSavedJsonRef = useRef("");
  // The last contact list the server confirmed, with its revision. Every save
  // is built from it plus the user's own changes, and a stale save is refused
  // by the server instead of overwriting an import or another tab's edits.
  const serverLeadsRef = useRef({ email: "", revision: "", leads: [] });
  // The list the debounced save's pending edits are measured from. A reload
  // re-bases it on the fresh list so pending edits are re-applied, not lost.
  const pendingBaseRef = useRef(null);
  // Change sets whose save failed. Only this page has them. They are shown on top
  // of reloads of the list, and are sent first with the next save or a retry.
  const unsavedChangesRef = useRef([]);
  const [notSaved, setNotSaved] = useState("");
  const [retrying, setRetrying] = useState(false);
  const askBeforeLeaving = useLeaveGuard();
  const sendingRef = useRef([]);
  const guardUnsaved = useCallback(
    () => askBeforeLeaving(Boolean(sendingRef.current.length || pendingBaseRef.current || unsavedChangesRef.current.length)),
    [askBeforeLeaving]
  );
  // What to say once the changes on their way have been stored.
  const sayWhenSaved = useRef([]);
  const sayStored = useCallback((words) => { if (words.length) notify(words.join(" ")); }, [notify]);
  // The notice stays at the top of the page, which may be out of sight or
  // behind a dialog, so it is also said where it can be seen.
  const tellNotSaved = useCallback((words) => {
    setLeadPersistenceError(words);
    if (words) notify(words, { tone: "bad" });
  }, [notify]);
  // The same for changes that are kept to try again: their notice comes with a button.
  const tellKept = useCallback((error) => {
    setLeadPersistenceError("");
    const words = notSavedWords(unsavedChangesRef.current, error?.message);
    if (words) notify(words, { tone: "bad" });
  }, [notify]);
  const [leadsReloadToken, setLeadsReloadToken] = useState(0);

  const clientFeed = {
    ...(loadState.workspace === effectiveEmail ? loadState : { loading: true }),
    reload: () => setLeadsReloadToken(value => value + 1),
  };

  useEffect(() => {
    const reload = (event) => {
      const workspace = event.detail?.workspaceEmail;
      if (workspace && workspace !== effectiveEmail) return;
      setLeadsReloadToken((value) => value + 1);
    };
    window.addEventListener("leads:changed", reload);
    return () => window.removeEventListener("leads:changed", reload);
  }, [effectiveEmail]);

  useEffect(() => {
    leadsRef.current = leads;
  }, [leads]);

  // Load per-user local cache immediately when user changes
  useEffect(() => {
    serverLeadsRef.current = { email: effectiveEmail || "", revision: "", leads: [] };
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    pendingBaseRef.current = null;
    unsavedChangesRef.current = [];
    sayWhenSaved.current = [];
    setNotSaved("");
    guardUnsaved();
    if (!effectiveEmail) {
      setLeads([]);
      setUserTags([]);
      setTags([...DEFAULT_TAGS]);
      return;
    }

    const cachedLeads = safeParseJSON(readLocal(leadsKey(effectiveEmail)), []);
    const cachedTags = safeParseJSON(readLocal(tagsKey(effectiveEmail)), []);

    const lsLeads = Array.isArray(cachedLeads) ? cachedLeads.map(withoutPlaceholder) : [];
    const lsTags = Array.isArray(cachedTags) ? cachedTags : [];

    setLoadState({ workspace: effectiveEmail, loading: true, cached: lsLeads.length > 0,
      updated: lsLeads.length ? Number(readLocal(leadsKey(effectiveEmail) + "_updated")) : 0 });
    setLeads(lsLeads);
    setUserTags(lsTags);
    setTags(extractTags(lsLeads, lsTags));
  }, [effectiveEmail, guardUnsaved]);

  const fetchServerLeads = useCallback((email) => createLeadsApi(email).load(), []);

  // Fetch leads from backend (authoritative); again after an import.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!effectiveEmail) return;

      setLoadState(previous => ({ ...previous, loading: true }));
      try {
        // A list read while a save was on its way may be older than what is on
        // screen, and would take the saved change away again: read it once more.
        let fresh;
        let saves;
        do {
          saves = leadSaveQueueRef.current;
          await saves;
          if (cancelled) return;
          fresh = await fetchServerLeads(effectiveEmail);
          if (cancelled) return;
        } while (saves !== leadSaveQueueRef.current);

        serverLeadsRef.current = { email: effectiveEmail, ...fresh };
        // Show the fresh list with this device's unsaved and pending edits on
        // top. Pending edits are re-based so the timer saves exactly them.
        const rebased = rebaseOnReload({
          serverLeads: fresh.leads,
          unsaved: unsavedChangesRef.current,
          pendingBase: pendingBaseRef.current,
          shown: leadsRef.current,
        });
        pendingBaseRef.current = rebased.pendingBase;
        if (rebased.conflicts.length) alert(conflictMessage(rebased.conflicts));
        const shownLeads = rebased.shown;
        leadsRef.current = shownLeads;
        const updated = Date.now();
        setLoadState({ workspace: effectiveEmail, updated });
        writeLocal(leadsKey(effectiveEmail) + "_updated", String(updated));
        setLeads(shownLeads);
        setTags(extractTags(shownLeads, userTags));

        try {
          localStorage.setItem(leadsKey(effectiveEmail), JSON.stringify(shownLeads));
        } catch {}

        // reset save-deduper
        try {
          lastSavedJsonRef.current = `${effectiveEmail}\n${JSON.stringify(shownLeads)}`;
        } catch {
          lastSavedJsonRef.current = "";
        }
      } catch {
        if (!cancelled) setLoadState(previous => ({ ...previous, loading: false, error: true }));
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line
  }, [effectiveEmail, leadsReloadToken]);

  // Save the unsaved change sets plus `changeSets`. On failure the given sets
  // (and earlier unsaved ones) stay queued in this page.
  const postLeadChanges = useCallback(
    async (email, changeSets, keepOnFailure = changeSets) => {
      if (serverLeadsRef.current.email !== email) {
        serverLeadsRef.current = { email, revision: "", leads: [] };
      }
      const earlier = unsavedChangesRef.current;
      const words = sayWhenSaved.current;
      sayWhenSaved.current = [];
      sendingRef.current = [...earlier, ...changeSets];
      guardUnsaved();
      try {
        const result = await saveLeadChanges({
          server: serverLeadsRef.current,
          changeSets: sendingRef.current,
          load: () => fetchServerLeads(email),
          send: createLeadsApi(email).send,
        });
        unsavedChangesRef.current = unsavedChangesRef.current.filter((set) => !earlier.includes(set));
        setNotSaved(notSavedWords(unsavedChangesRef.current));
        if (!result.conflicts.length) sayStored(earlier.length ? [savedWords(sendingRef.current)] : words);
        return result;
      } catch (error) {
        sayWhenSaved.current = [...words, ...sayWhenSaved.current];
        // Decided here, before the next save in line starts, so that one sends them too.
        const keep = typeof keepOnFailure === "function" ? keepOnFailure() : keepOnFailure;
        unsavedChangesRef.current = [...earlier, ...keep].filter(hasChanges);
        setNotSaved(notSavedWords(unsavedChangesRef.current, error?.message));
        throw error;
      } finally {
        sendingRef.current = [];
        guardUnsaved();
      }
    },
    [fetchServerLeads, guardUnsaved, sayStored]
  );

  // After a save, show the stored list (an import, another tab, a kept
  // unsubscribe) unless newer local edits are already on their way.
  const showSavedLeads = useCallback(
    (email, shownAtSend, result) => {
      if (leadsRef.current !== shownAtSend || pendingBaseRef.current || unsavedChangesRef.current.length) return;
      let json = "";
      try {
        json = JSON.stringify(result.leads);
      } catch {}
      lastSavedJsonRef.current = json ? `${email}\n${json}` : "";
      if (sameValue(result.leads, shownAtSend)) return;
      leadsRef.current = result.leads;
      setLeads(result.leads);
      setTags(extractTags(result.leads, userTags));
      try {
        localStorage.setItem(leadsKey(email), json);
      } catch {}
    },
    [userTags]
  );

  // Debounced backend save
  const saveLeadsToBackend = useCallback(
    (newLeads, previousLeads = leadsRef.current) => {
      const email = effectiveEmail;
      if (!email) return;

      // local cache first (resilient)
      try {
        localStorage.setItem(leadsKey(email), JSON.stringify(newLeads));
      } catch {}

      setTags(extractTags(newLeads, userTags));

      // dedupe identical saves
      let json = "";
      try {
        json = JSON.stringify(newLeads);
      } catch {}
      const saveSignature = json ? `${email}\n${json}` : "";
      if (saveSignature && saveSignature === lastSavedJsonRef.current) {
        sayStored(sayWhenSaved.current.splice(0));
        return;
      }

      if (!pendingBaseRef.current) pendingBaseRef.current = previousLeads;
      guardUnsaved();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        // Measure against what is on screen now: a reload may have re-based it.
        const shown = leadsRef.current;
        const changes = diffLeads(pendingBaseRef.current || previousLeads, shown);
        pendingBaseRef.current = null;
        if (!hasChanges(changes) && !unsavedChangesRef.current.length) {
          guardUnsaved();
          sayStored(sayWhenSaved.current.splice(0));
          return;
        }
        const operation = leadSaveQueueRef.current.then(async () => {
          try {
            const result = await postLeadChanges(email, [changes]);
            showSavedLeads(email, shown, result);
            tellNotSaved(conflictMessage(result.conflicts));
          } catch (error) {
            tellKept(error);
          }
        });
        leadSaveQueueRef.current = operation.catch(() => {});
      }, 450);
    },
    [effectiveEmail, guardUnsaved, userTags, postLeadChanges, sayStored, showSavedLeads, tellKept, tellNotSaved]
  );

  const retryUnsavedLeads = useCallback(() => {
    const email = effectiveEmail;
    if (!email || retrying || !unsavedChangesRef.current.length) return;
    const shown = leadsRef.current;
    setRetrying(true);
    const operation = leadSaveQueueRef.current.then(async () => {
      try {
        const result = await postLeadChanges(email, []);
        showSavedLeads(email, shown, result);
        tellNotSaved(conflictMessage(result.conflicts));
      } catch (error) {
        tellKept(error);
      } finally {
        setRetrying(false);
      }
    });
    leadSaveQueueRef.current = operation.catch(() => {});
  }, [effectiveEmail, postLeadChanges, retrying, showSavedLeads, tellKept, tellNotSaved]);

  // Take the debounced save's pending edits out of the timer so an immediate
  // save sends them too (and keeps them if it fails).
  const takePendingChanges = (previousLeads) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingBaseRef.current ? diffLeads(pendingBaseRef.current, previousLeads) : null;
    pendingBaseRef.current = null;
    return pending && hasChanges(pending) ? [pending] : [];
  };

  const persistLeadsImmediately = useCallback(
    async (newLeads, previousLeads = leadsRef.current, keepAction = () => false, action = diffLeads(previousLeads, newLeads)) => {
      const email = effectiveEmail;
      if (!email) throw new Error("Missing workspace email");

      const carried = takePendingChanges(previousLeads);

      try {
        localStorage.setItem(leadsKey(email), JSON.stringify(newLeads));
      } catch {}
      setTags(extractTags(newLeads, userTags));

      // On failure the caller rolls back `action`, unless it asks to keep it;
      // carried edits stay queued.
      const operation = leadSaveQueueRef.current.then(async () => {
        const result = await postLeadChanges(email, [...carried, action], () => (keepAction() ? [...carried, action] : carried));
        showSavedLeads(email, newLeads, result);
        return result;
      });

      leadSaveQueueRef.current = operation.catch(() => {});
      return operation;
    },
    // eslint-disable-next-line
    [effectiveEmail, userTags, postLeadChanges, showSavedLeads]
  );

  // For other screens (appointments): show `next` at once, save only its
  // changes through the shared path, and roll back if the save fails. With
  // `change`, it is made again on the list as it is now: a screen that has been
  // left holds an older one, and that must not take back what was saved since.
  const saveLeadList = useCallback(
    async (asked, askedFrom = leadsRef.current, change, onlyWith) => {
      const previous = change ? leadsRef.current : askedFrom;
      const next = change ? change(previous) : asked;
      leadsRef.current = next;
      setLeads(next);
      try {
        const result = await persistLeadsImmediately(next, previous, undefined, diffLeads(previous, next, onlyWith));
        tellNotSaved(conflictMessage(result?.conflicts));
        return result;
      } catch (error) {
        if (leadsRef.current === next) {
          leadsRef.current = previous;
          setLeads(previous);
          try {
            localStorage.setItem(leadsKey(effectiveEmail), JSON.stringify(previous));
          } catch {}
        }
        throw error;
      }
    },
    [effectiveEmail, persistLeadsImmediately, tellNotSaved]
  );

  const handleEmailPermissionChange = useCallback((contact, permission) => {
    if (serverLeadsRef.current.email !== effectiveEmail) return;
    const address = String(contact.email || "").trim().toLowerCase();
    const update = row => row && String(row.email || "").trim().toLowerCase() === address ? { ...row, ...permission } : row;
    const next = leadsRef.current.map(update);
    leadsRef.current = next;
    setLeads(next);
    setDrawerLead(update);
  }, [effectiveEmail]);

  const handleUpdateLead = useCallback(
    async (updated, patch = updated) => {
      if (!updated) throw new Error("Missing client update");

      const previous = leadsRef.current;
      const match = (a, b) => String(a?.id ?? a?.email) === String(b?.id ?? b?.email);
      // Deleted on another device while it was open here: saving would bring it back.
      const before = previous.find((lead) => match(lead, updated));
      if (!before) {
        throw new Error("This client is no longer in your client list, so this was not saved.");
      }
      const next = previous.map((lead) => (match(lead, updated) ? { ...lead, ...patch } : lead));
      const place = placesLeft.current;
      // Whoever asked may be gone, and with it what was written. Then it is kept
      // here to try again, and `kept` tells the asker not to offer it as well.
      let kept = false;

      leadsRef.current = next;
      setLeads(next);

      setDrawerLead((prev) => {
        if (!prev) return prev;
        const same = String(prev?.id ?? prev?.email) === String(updated?.id ?? updated?.email);
        return same ? { ...prev, ...patch } : prev;
      });

      try {
        const result = await persistLeadsImmediately(next, previous, () => (kept = place !== placesLeft.current), leadPatchChanges(before, patch));
        tellNotSaved(conflictMessage(result?.conflicts));
        const gone = result?.conflicts.find((item) => item.reason === "missing" && item.key === leadKey(before));
        if (gone) {
          setDrawerLead((prev) => (prev && match(prev, updated) ? before : prev));
          throw new Error(conflictMessage([gone]));
        }
        // As it was stored: a change someone else made first may have been kept instead.
        return result?.leads?.find((lead) => match(lead, updated)) || updated;
      } catch (error) {
        if (kept) {
          tellKept(error);
          throw Object.assign(new Error(error?.message), { kept: true });
        }
        if (leadsRef.current === next) {
          leadsRef.current = previous;
          setLeads(previous);
          try {
            localStorage.setItem(leadsKey(effectiveEmail), JSON.stringify(previous));
          } catch {}
        }
        // Said where the change was made; nothing is left to retry from here.
        throw error;
      }
    },
    [effectiveEmail, persistLeadsImmediately, tellKept, tellNotSaved]
  );

  const persistUserTags = useCallback(
    (nextTags) => {
      const email = effectiveEmail;
      setUserTags(nextTags);
      if (email) {
        try {
          localStorage.setItem(tagsKey(email), JSON.stringify(nextTags));
        } catch {}
      }
      setTags(extractTags(leads, nextTags));
    },
    [effectiveEmail, leads]
  );

  // `anyway` adds a client although another one has the same email address or phone number.
  const handleSaveLead = (lead, anyway = false) => {
    const same = lead.id || anyway ? null : sameContact(leads, lead);
    if (same) {
      setAlreadyHere({ ...same, typed: lead });
      return;
    }
    let newLeads;
    const said = `${lead.name || lead.email || lead.phone || "Client"} ${lead.id ? "saved" : "added"}.`;

    if (lead.id) {
      // A reload while the editor was open may have changed the list.
      // Measure this edit against the contact the user actually opened.
      const result = applyLeadChanges(leads, diffLeads([editLead], [lead]));
      if (result.conflicts.length) alert(conflictMessage(result.conflicts));
      newLeads = result.leads;
    } else {
      const now = new Date().toISOString();
      lead.id = makeId(); // ✅ string id
      lead.createdAt = now;
      newLeads = [lead, ...leads];
    }

    setLeads(newLeads);
    sayWhenSaved.current = [...new Set([...sayWhenSaved.current, said])];
    saveLeadsToBackend(newLeads, leads);

    setShowLeadModal(false);
    setEditLead(null);

    // merge tags into userTags (per-user)
    if (lead.tags && Array.isArray(lead.tags)) {
      const toAdd = lead.tags.filter((t) => t && !DEFAULT_TAGS.includes(t) && !userTags.includes(t));
      if (toAdd.length) {
        persistUserTags([...userTags, ...toAdd]);
      }
    }
  };

  const handleDeleteLead = async (id) => {
    const leadIndex = leads.findIndex((lead) => String(lead?.id) === String(id));
    if (leadIndex < 0 || deletingLeadId !== null) return false;

    const leadToDelete = leads[leadIndex];
    const leadLabel = leadToDelete?.name || leadToDelete?.email || "this client";
    const booked = crmAppointments.filter((item) => item._backend && String(item.lead?.id) === String(id)
      && appointmentStatus(item) === "scheduled" && item.sortKey > Date.now()).length;
    const staying = !booked ? "" : booked === 1 ? " Their upcoming booking stays in your calendar." : ` Their ${booked} upcoming bookings stay in your calendar.`;
    if (!window.confirm(`Delete ${leadLabel}? This permanently removes the client from this workspace.${staying}`)) {
      return false;
    }

    const email = effectiveEmail;
    if (!email) {
      tellNotSaved("This client could not be deleted because the workspace is unavailable.");
      return false;
    }

    // The keyboard goes to the client beside this one in the list it was opened from.
    const rows = [...document.querySelectorAll('.crm-main-content [data-flip^="c-"]')].map((row) => row.dataset.flip);
    const at = rows.indexOf(`c-${id}`);
    const place = placesLeft.current;

    const newLeads = leads.filter((lead) => String(lead?.id) !== String(id));
    const carried = takePendingChanges(leads);
    const action = diffLeads(leads, newLeads);

    setDeletingLeadId(String(id));
    setLeadPersistenceError("");
    setLeads(newLeads);
    setTags(extractTags(newLeads, userTags));

    try {
      const operation = leadSaveQueueRef.current.then(() => postLeadChanges(email, [...carried, action], carried));
      leadSaveQueueRef.current = operation.then(() => undefined, () => undefined);
      const result = await operation;
      showSavedLeads(email, newLeads, result);
      tellNotSaved(conflictMessage(result.conflicts));
      try {
        localStorage.setItem(leadsKey(email), JSON.stringify(leadsRef.current));
      } catch {}
      // Not deleted when someone changed the contact at the same time.
      const gone = !result.leads.some((lead) => String(lead?.id) === String(id));
      if (gone && !result.conflicts.length) notify(`${leadToDelete?.name || leadToDelete?.email || leadToDelete?.phone || "Client"} deleted.${staying}`);
      // Another client opened since hands the keyboard back to their own row.
      const stayed = place === placesLeft.current;
      // Closing this one's own panel left it at the title of the same page.
      const atTitle = () => openedSection.current === section && document.activeElement.matches(".crm-main-content h1");
      if (gone && at >= 0) afterDialogs(() => { if (stayed || lostPlace() || atTitle()) focusRow(rows[at + 1] || rows[at - 1]); });
      return gone;
    } catch (error) {
      if (normEmail(effectiveEmail) === normEmail(email)) {
        setLeads((current) => {
          if (current.some((lead) => String(lead?.id) === String(id))) return current;
          const restored = [...current];
          restored.splice(Math.min(leadIndex, restored.length), 0, leadToDelete);
          return restored;
        });
        setTags((current) => extractTags([leadToDelete], current));
        const who = leadToDelete?.name || leadToDelete?.email || "This client";
        // No answer came, so they can be gone all the same: the list is read again.
        if (error?.lost) window.dispatchEvent(new Event("leads:changed"));
        tellNotSaved(error?.lost
          ? `RetainAI could not be reached. ${who} may already be deleted, so check before trying again.`
          : `${who} was not deleted. ${error?.message || "Please try again."}`);
      }
      return false;
    } finally {
      setDeletingLeadId(null);
    }
  };

  const handleLogout = () => {
    const pending = pendingBaseRef.current ? [diffLeads(pendingBaseRef.current, leadsRef.current)] : [];
    const unsaved = [...sendingRef.current, ...unsavedChangesRef.current, ...pending].filter(hasChanges);
    if (unsaved.length && !window.confirm(lostOnLogoutWords(unsaved))) return;
    clearTimeout(saveTimerRef.current);
    profileRequests.current?.abort();
    startSignOut();
    setUser(null);
    setUserState(null);
    setSection("myday");
    navigate("/login", { replace: true });
  };

  // Send AI prompt email through the authenticated POST endpoint only.
  async function handleSendAIPromptEmail(
    lead,
    aiResponse,
    aiSubject = "Message from RetainAI",
    promptType = ""
  ) {
    if (!lead || !lead.email || !aiResponse) {
      throw new Error("Missing recipient or message.");
    }

    await sendAiEmail(user, {
      leadId: lead.id,
      leadEmail: lead.email,
      message: aiResponse,
      subject: aiSubject,
      promptType: promptType || "",
    });
    // The server recorded the contact time; reload so rebooking and health reflect it.
    window.dispatchEvent(new Event("leads:changed"));
    return true;
  }

  // Rebooking: open AI Studio on this client with factual visit context. The
  // owner reviews and edits the draft; nothing is sent until they press Send.
  const handleDraftFollowUp = useCallback(
    (lead, context) => {
      setStudioFocus({ leadId: String(lead?.id || ""), playbook: "followup", context: String(context || "") });
      openSection("ai-prompts");
    },
    [openSection]
  );

  // Show what was recorded on one contact at once. Waiting for a reload put the
  // client back in the list they had just left, for a moment. `recorded` is the
  // server's contact, or a few fields of it.
  const showContact = useCallback((id, recorded, whole = false) => {
    const fields = ["last_outreach_at", "last_contacted", "last_activity_at", "updated_at", "status"];
    const update = (item) => {
      if (!item || !recorded || String(item.id) !== String(id)) return item;
      const next = { ...item };
      fields.forEach((field) => {
        if (recorded[field] !== undefined) next[field] = recorded[field];
        else if (field in recorded || (whole && field !== "updated_at")) delete next[field];
      });
      return next;
    };
    const apply = (list) => list.map(update);
    if (pendingBaseRef.current) pendingBaseRef.current = apply(pendingBaseRef.current);
    leadsRef.current = apply(leadsRef.current);
    setLeads(leadsRef.current);
    setDrawerLead(update);
  }, []);
  const showRecordedContact = useCallback((id, recorded) => {
    showContact(id, recorded, Boolean(recorded?.id));
    window.dispatchEvent(new Event("leads:changed"));
  }, [showContact]);

  // Records that the owner reached this client (on the server, one contact
  // only), and offers to take it back while it is still the latest thing recorded.
  const handleMarkContacted = useCallback(async (lead) => {
    const name = lead?.name || lead?.email || "This client";
    const { ok, status, data } = await sendJson("leads/contacted", "POST", { leadId: lead?.id });
    if (!ok || data?.ok !== true) {
      throw new Error(
        data?.error === "lead_not_found"
          ? "This client is no longer in your client list. Reload and try again."
          : `The contact could not be recorded (HTTP ${status}).`
      );
    }
    showRecordedContact(lead?.id, data.lead);
    const undo = data.previous && data.lead?.last_outreach_at
      ? async () => {
        const back = await sendJson("leads/contacted/undo", "POST", {
          leadId: lead?.id, at: data.lead.last_outreach_at, previous: data.previous,
        });
        if (!back.ok || back.data?.ok !== true) {
          throw new Error(back.data?.error === "contact_changed"
            ? `Something newer is recorded for ${name}, so this was left as it is.`
            : `${name} is still marked as contacted. Undo did not go through.`);
        }
        showRecordedContact(lead?.id, back.data.lead);
        // Someone may have reached them before this press. That is what is back now.
        const earlier = back.data.lead?.last_outreach_at;
        if (!earlier) return `${name} is no longer marked as contacted.`;
        const zone = appointmentsTimezone || user?.timezone || getBrowserTimeZone();
        const [day, today] = [appointmentDateKey(earlier, zone), dayKeyNow(zone)];
        return `Undone. ${name} is still recorded as contacted ${day === today ? "today" : `on ${shortDay(day, today)}`}.`;
      }
      : undefined;
    notify(`${lead?.name || lead?.email || "Client"} marked as contacted.`, { undo, row: `c-${lead?.id}` });
    return data.lead;
  }, [appointmentsTimezone, notify, showRecordedContact, user?.timezone]);

  // From a client's details or the client list: shown at once, and put back if
  // the server says no.
  const markContactedHere = useCallback(async (lead) => {
    const before = leadsRef.current.find((item) => String(item.id) === String(lead?.id));
    showContact(lead?.id, { last_outreach_at: new Date().toISOString() });
    try {
      await handleMarkContacted(lead);
    } catch (error) {
      if (before) showContact(lead?.id, { last_outreach_at: before.last_outreach_at });
      notify(error?.message || "The contact could not be recorded.", { tone: "bad" });
    }
  }, [handleMarkContacted, notify, showContact]);

  // Refresh user (best-effort; backend may not support this)
  const handleRefreshUser = useCallback(async () => {
    const email = effectiveEmail;
    const signal = profileRequests.current?.signal;
    if (!email || !signal || signal.aborted) return;

    try {
      const res = await workspaceRequest(apiUrl(`user/${encodeURIComponent(email)}`), {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });

      if (res.ok) {
        const data = res.data;
        if (signal.aborted) return;

        const next = {
          ...(user || {}),
          ...data,
          lineOfBusiness:
            data.lineOfBusiness ||
            data.businessType ||
            data.business ||
            user?.lineOfBusiness ||
            user?.businessType ||
            user?.business ||
            "",
        };

        setUserState(next);
        setUser(next);
        localStorage.setItem("user", JSON.stringify(next));
      }
    } catch {}
  }, [effectiveEmail, user, setUser]);

  // A late save must never refresh or close another workspace’s form.
  const appointmentsMounted = useRef(false);
  const appointmentsLifetime = useRef(0);
  useEffect(() => {
    appointmentsMounted.current = true;
    return () => {
      appointmentsMounted.current = false;
      appointmentsLifetime.current += 1;
    };
  }, [appointmentWorkspace]);

  const crmAppointments = useMemo(() => {
    const byEmail = clientsByEmail(leads);
    const backend = (backendAppointments || [])
      .map((appointment) => normalizeBackendAppointment(appointment, leads, byEmail))
      .filter(Boolean);
    const backendSignatures = new Set(backend.map(appointmentSignature));
    const unmatchedLegacy = getAppointmentsFromLeads(leads).filter(
      (appointment) => !backendSignatures.has(appointmentSignature(appointment))
    );
    return [...backend, ...unmatchedLegacy];
  }, [backendAppointments, leads]);

  // Records how one booking ended, from Today. The calendar's list keeps its own
  // controls for everything else about a booking.
  const { replace: showBooking } = appointmentFeed;
  const handleBookingOutcome = useCallback(async (appointment, status) => {
    const id = appointment?._backend?.id;
    if (!appointmentWorkspace || !id) throw new Error("Open this booking in Calendar to change it.");
    const name = appointment.lead?.name || appointment.lead?.email || "This client";
    const path = `appointments/${encodeURIComponent(appointmentWorkspace)}/${encodeURIComponent(String(id))}`;
    // `seen` is the booking this page shows. A newer one that differs elsewhere keeps that, and gets the outcome too.
    const put = async (body, seen) => {
      const { ok, status: code, data } = await sendJson(path, "PUT", body);
      const newer = code === 409 ? data?.appointment : null;
      if (seen && newer && !clashes(seen, newer, body)) return put({ ...body, if_updated_at: newer.updated_at || "" });
      if (code === 409 || code === 404) {
        window.dispatchEvent(new Event("appointments:changed"));
        throw new Error(code === 404 ? `${name}'s booking has been deleted, so this was not saved.`
          : `Something newer is recorded for ${name}'s booking, so it was left as it is.`);
      }
      if (!ok) throw new Error(data?.error || `The booking could not be updated (HTTP ${code}).`);
      showBooking(data?.appointment);
      // Also read again by the bookings page, which may be open by the time of an undo.
      window.dispatchEvent(new Event("appointments:changed"));
      return data?.appointment;
    };
    const saved = await put({ status, if_updated_at: appointment._backend.updated_at || "" }, appointment._backend);
    notify(status === "completed" ? `${name}'s visit is complete.` : `${name} marked as a no-show.`, {
      row: `b-${id}`,
      undo: async () => {
        await put({ status: appointment._backend.status || "scheduled", if_updated_at: saved?.updated_at });
        return `${name}'s booking is open again.`;
      },
    });
  }, [appointmentWorkspace, notify, showBooking]);

  // Google connection
  const checkGoogleConnection = useCallback(async () => {
    const email = effectiveEmail;
    if (!email) return false;

    try {
      const res = await workspaceRequest(apiUrl(`google/status/${encodeURIComponent(email)}`), {
        credentials: "include",
        headers: { Accept: "application/json" },
      });

      if (!res.ok) {
        setGcalConnected(false);
        setGcalStatus("unavailable");
        return false;
      }

      const data = res.data;
      const connected = !!data.connected;
      setGcalConnected(connected);
      setGcalStatus(connected ? "ok" : "disconnected");
      return connected;
    } catch {
      setGcalConnected(false);
      setGcalStatus("unavailable");
      return false;
    }
  }, [effectiveEmail]);

  // The contact importer: files from iPhone/Mac/iCloud, Google, Outlook, CRMs or
  // spreadsheets, plus Google Contacts. Opens at the file importer.
  const openImports = useCallback((source) => {
    setSettingsTab("imports");
    setSection("settings");
    navigate(importSourcePath(source));
  }, [navigate]);

  // The bookings list. Same route as the Calendar page's Bookings tab.
  const openAppointments = useCallback(() => {
    navigate("/app?section=calendar&view=appointments");
  }, [navigate]);

  // Every "Add booking" button: the bookings list, which opens its form for this
  // client. Without a client's id (or as a plain click handler) nobody is chosen yet.
  const addBooking = useCallback((clientId) => {
    const known = typeof clientId === "string" || typeof clientId === "number" ? String(clientId) : "";
    navigate(`/app?section=calendar&view=appointments&book=${encodeURIComponent(known || "new")}`);
  }, [navigate]);

  // The first-client step offered by Messages and Write a message.
  const addFirstClient = useCallback(() => {
    openSection("dashboard");
    setEditLead(null);
    setShowLeadModal(true);
  }, [openSection]);

  // Google Calendar prompts open Settings > Integrations, where the Google
  // Calendar connection lives (calendar scopes). The Contacts importer's Google
  // card only requests contacts access, so it can't connect a calendar. Opening
  // the tab authorizes nothing; connecting still needs the owner's click there.
  const openCalendarSettings = useCallback(() => {
    setSettingsTab("integrations");
    setSection("settings");
    navigate("/app?tab=integrations");
  }, [navigate]);

  // Customer drafts and sends need a business name; it lives in Settings > Profile.
  const openBusinessSettings = useCallback(() => {
    setSettingsTab("profile");
    setSection("settings");
    navigate(BUSINESS_SETTINGS_PATH);
  }, [navigate]);

  // Fetch Google events
  const getGoogleEvents = useCallback(async () => {
    const email = effectiveEmail;
    if (!email) return;

    try {
      let calendarId = "";
      try {
        calendarId = localStorage.getItem(`retainai_selected_calendar_${email}`) || "";
      } catch {}
      const query = calendarId ? `?calendarId=${encodeURIComponent(calendarId)}` : "";
      const res = await workspaceRequest(apiUrl(`google/events/${encodeURIComponent(email)}${query}`), {
        credentials: "include",
        headers: { Accept: "application/json" },
      });

      if (!res.ok) {
        if (res.status === 401) {
          setGcalStatus("unauthorized");
          setGoogleEvents([]);
          return;
        }
        setGcalStatus(`error: ${res.status}`);
        setGoogleEvents([]);
        return;
      }

      const data = res.data;
      setGoogleEvents(Array.isArray(data.items) ? data.items : []);
      setGcalStatus("ok");
    } catch {
      setGcalStatus("unavailable");
      setGoogleEvents([]);
    }
  }, [effectiveEmail]);

  useEffect(() => {
    const refreshSelectedCalendar = () => {
      if (section === "calendar") getGoogleEvents();
    };
    window.addEventListener("google-calendar:changed", refreshSelectedCalendar);
    return () =>
      window.removeEventListener("google-calendar:changed", refreshSelectedCalendar);
  }, [getGoogleEvents, section]);

  // Only try to fetch events when in calendar/appointments AND connected.
  useEffect(() => {
    (async () => {
      if (!effectiveEmail) return;

      if (section === "calendar" || section === "appointments") {
        const connected = await checkGoogleConnection();
        if (connected) {
          await getGoogleEvents();
        } else {
          setGoogleEvents([]);
        }
      } else {
        setGoogleEvents([]);
      }
    })();
  }, [section, effectiveEmail, checkGoogleConnection, getGoogleEvents]);

  function handleQuickAdd(day) {
    setQuickAddDate(day);
    setShowQuickAdd(true);
  }

  async function handleQuickAddSave({ leadId, title, time, date, duration }) {
    if (!leadId || !title || !date) return;
    const lifetime = appointmentsLifetime.current;
    const stillCurrent = () => appointmentsMounted.current && lifetime === appointmentsLifetime.current;
    try {
      const appointmentTime = buildAppointmentTimestamp(date, time);
      if (!appointmentTime) throw new Error("Choose a valid day and time.");
      const response = await fetch(
        apiUrl(`appointments/${encodeURIComponent(appointmentWorkspace)}`),
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            lead_id: leadId,
            // As the form said it, also when it is empty: a changed address may still be on its way.
            lead_email: leads.find((lead) => String(lead.id) === String(leadId))?.email || "",
            title: title.trim(),
            appointment_time: appointmentTime,
            // Without one the server uses the workspace's own.
            timezone: appointmentsTimezone || undefined,
            duration,
            status: "scheduled",
          }),
        }
      ).catch(() => {
        if (stillCurrent()) window.dispatchEvent(new Event("appointments:changed"));
        throw new Error(MAYBE_SAVED);
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "The booking could not be saved. Please try again.");
      if (!stillCurrent()) return;
      window.dispatchEvent(new Event("appointments:changed"));
      setShowQuickAdd(false);
      const name = leads.find((lead) => String(lead.id) === String(leadId))?.name || "The client";
      const reason = payload?.confirmation_reason;
      const unsent = reason === "visit_in_past" ? "" : bookingConfirmationWarning(payload).replace(/^(Appointment|Booking) saved\.\s*/, "");
      const when = `${formatDateKey(date, { weekday: "long", month: "long", day: "numeric" })} at ${clockTime(time)}`;
      notify(savedBookingWords(name, when, payload, unsent));
      // The form has already said when a client has no address; the other reasons are news.
      setBookedUnsent(unsent && reason !== "client_email_missing" ? {
        name,
        words: reason === "sender_address_required" && user?.canEditBusiness === false ? noAddressWords(user) : unsent,
        needsAddress: reason === "sender_address_required" && user?.canEditBusiness !== false,
      } : null);
    } catch (error) {
      // The form shows the reason and keeps what was written.
      if (stillCurrent()) throw error;
    }
  }

  useEffect(() => {
    window.RetainAI = window.RetainAI || {};
    window.RetainAI.openImports = openImports;
    window.RetainAI.openSection = openSection;
    window.RetainAI.openTeam = () => {
      setSettingsTab("team");
      setSection("settings");
      navigate("/app?tab=team");
    };
  }, [navigate, openImports, openSection]);

  if (!user) return null;

  return (
    <div className="crm-root">
      {/* Not followed as a link: a new address would send the page back to its top. */}
      <a className="crm-skip" href="#main" onClick={(event) => { event.preventDefault(); focusRow(); }}>Skip to content</a>
      <CommandPalette
        setSection={openSection}
        clients={leads}
        onOpenClient={setDrawerLead}
        onSearchClients={(words) => {
          setClientSearch(words);
          openSection("dashboard");
        }}
        isOwner={sessionCapabilities.platformOwner}
        canManageBilling={sessionCapabilities.canManageBilling}
      />
      <header className="crm-mobile-header">
        <button type="button" className="crm-mobile-brand" onClick={() => openSection("myday")} aria-label="RetainAI, go to Today">
          <Wordmark size={20} />
        </button>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}
          aria-label="Quick search: find a page or a client"
        >
          <LuSearch aria-hidden="true" />
        </button>
      </header>

      {/* Always here, so it can fade with the drawer. Escape and the drawer's
          own close button do the same job for keyboards and screen readers. */}
      <div
        className={`crm-sidebar-overlay${mobileNavOpen ? " is-open" : ""}`}
        aria-hidden="true"
        onClick={dismissMobileNavigation}
      />

      <Sidebar
        onLogout={handleLogout}
        user={user}
        setSection={openSection}
        section={section}
        collapsed={isMobile ? false : sidebarCollapsed}
        setCollapsed={collapseSidebar}
        isMobile={isMobile}
        mobileOpen={mobileNavOpen}
        onMobileClose={dismissMobileNavigation}
        onInviteTeam={() => setShowInviteModal(true)}
        onImportLeads={openImports}
      />

      {isMobile && (
        <BottomBar
          section={section}
          setSection={openSection}
          moreRef={mobileMenuButton}
          menuOpen={mobileNavOpen}
          onMore={() => setMobileNavOpen(true)}
        />
      )}

      <main id="main" className={`crm-main-content crm-section-${section}${sidebarCollapsed ? " is-wide" : ""}`}>
        {/* In the page flow, not floating: a fixed bar covered every page title on laptops. */}
        <TrialCommandBar key={"trial-" + effectiveEmail} user={user} timeZone={appointmentsTimezone} />
        {/* A client can be changed from any page, so a failed save is said on all of them.
            Not an alert: tellNotSaved or tellKept has announced it. */}
        {(leadPersistenceError || notSaved) && (
          <div className="ui-notice bad app-save-error">
            <span>{[leadPersistenceError, notSaved].filter(Boolean).join(" ")}</span>
            {notSaved && (
              <button type="button" className="product-button" aria-disabled={retrying || undefined} onClick={retryUnsavedLeads}>
                {retrying ? "Saving" : "Retry saving"}
              </button>
            )}
          </div>
        )}
        {SECTION_META[section] && (
          <header className="app-section-hero">
            <div>
              <h1>{SECTION_META[section][0]}</h1>
              <p>{SECTION_META[section][1]}</p>
            </div>
          </header>
        )}

        {section === "overview" && (
          <RetentionCommandCenter
            clientFeed={clientFeed} appointmentFeed={appointmentFeed}
            onSettings={tab => navigate("/app?tab=" + tab)}
            onAttention={openAttention}
            leads={leads}
            appointments={crmAppointments}
            user={user}
            onUpdateLead={handleUpdateLead}
            clientNow={(lead) => leadsRef.current.find((item) => leadKey(item) === leadKey(lead))}
            onOpenClient={setDrawerLead}
            onOpenImports={openImports}
            onOpenAppointments={openAppointments}
            onAddBooking={addBooking}
            onOpenMessages={() => openSection("messages")}
            onDraftFollowUp={handleDraftFollowUp}
            onMarkContacted={handleMarkContacted}
            onOpenAutomations={(playbook) => {
              try {
                localStorage.setItem("retainai:selected-playbook", playbook || "");
              } catch {}
              openSection("automations");
            }}
          />
        )}

        {section === "myday" && (
          <MyDay
            clientFeed={clientFeed} appointmentFeed={appointmentFeed}
            key={effectiveEmail}
            user={user}
            leads={leads}
            appointments={crmAppointments}
            timeZone={appointmentsTimezone || getBrowserTimeZone()}
            onUpdateLead={handleUpdateLead}
            onOpenSection={openSection}
            onOpenAppointments={openAppointments}
            onAddBooking={addBooking}
            onOpenClient={setDrawerLead}
            onOpenClients={openClients}
            onOpenImports={openImports}
            onSettings={(tab) => navigate("/app?tab=" + tab)}
            onDraftFollowUp={handleDraftFollowUp}
            onMarkContacted={handleMarkContacted}
            onBookingOutcome={handleBookingOutcome}
          />
        )}

        {section === "dashboard" && (
          <>
            <LeadsDashboard
              appointments={crmAppointments}
              onAttention={openAttention}
              attentionOnly={new URLSearchParams(location.search).get("filter") === "attention"}
              filter={new URLSearchParams(location.search).get("filter") || ""}
              onFilter={openClients}
              onShowAll={() => openSection("dashboard")}
              startSearch={clientSearch}
              onSearchStarted={clearClientSearch}
              leads={leads}
              clientFeed={clientFeed} appointmentFeed={appointmentFeed}
              user={user}
              onAddLead={() => {
                setEditLead(null);
                setShowLeadModal(true);
              }}
              onEditLead={openEditor}
              onDeleteLead={handleDeleteLead}
              drawerLead={drawerLead}
              setDrawerLead={setDrawerLead}
              onEmailPermissionChange={handleEmailPermissionChange}
              onContactedLead={markContactedHere}
              onDraftFollowUp={handleDraftFollowUp}
              onOpenAppointments={openAppointments}
              onAddBooking={addBooking}
              onImportLeads={openImports}
              onUpdateLead={handleUpdateLead}
            />
          </>
        )}

        {section === "calendar" && calendarView === "calendar" && bookedUnsent && (
          <div className="ui-notice">
            <span><strong>{bookedUnsent.name} is booked.</strong> {bookedUnsent.words}</span>
            {bookedUnsent.needsAddress && (
              <button type="button" className="product-button" onClick={openBusinessSettings}>Open Settings</button>
            )}
            <button type="button" className="ui-close" aria-label="Close this message" onClick={() => { setBookedUnsent(null); focusRow(); }}><LuX aria-hidden="true" /></button>
          </div>
        )}
        {section === "calendar" && (
          <div>
            <div className="calendar-views">
              <div className="product-tabs" role="group" aria-label="Calendar view">
                <TabMarker active={calendarView} />
                <button
                  type="button"
                  className={`product-tab${calendarView === "calendar" ? " active" : ""}`}
                  aria-pressed={calendarView === "calendar"}
                  onClick={() => openSection("calendar")}
                >
                  Calendar
                </button>
                <button
                  type="button"
                  className={`product-tab${calendarView === "appointments" ? " active" : ""}`}
                  aria-pressed={calendarView === "appointments"}
                  onClick={() => {
                    if (calendarView !== "appointments") navigate("/app?section=calendar&view=appointments");
                  }}
                >
                  Bookings
                </button>
              </div>

              {gcalConnected && gcalStatus !== "unauthorized" && (
                <button
                  type="button"
                  className="product-button quiet"
                  onClick={async () => {
                    const connected = await checkGoogleConnection();
                    if (connected) {
                      await getGoogleEvents();
                    } else {
                      setGcalStatus("disconnected");
                      setGoogleEvents([]);
                      openCalendarSettings();
                    }
                  }}
                >
                  <LuRefreshCw aria-hidden="true" /> Refresh Google events
                </button>
              )}
            </div>

            {gcalStatus && gcalStatus !== "ok" && (
              <div className="ui-notice">
                <span>
                  Google Calendar:{" "}
                  {gcalStatus === "disconnected" && "not connected"}
                  {gcalStatus === "unauthorized" && "please reconnect"}
                  {gcalStatus.startsWith("error:") && "events could not be loaded"}
                  {gcalStatus === "unavailable" && "service unavailable"}
                </span>
                <button type="button" className="product-button" onClick={openCalendarSettings}>
                  Connect calendar
                </button>
              </div>
            )}

            {calendarView === "calendar" ? (
              <Calendar
                onClients={() => openSection("dashboard")}
                clientFeed={clientFeed}
                user={user}
                leads={leads}
                setLeads={setLeads}
                saveLeads={saveLeadList}
                appointmentFeed={appointmentFeed}
                googleEvents={googleEvents}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                onDayClick={handleQuickAdd}
                onAddBooking={addBooking}
              />
            ) : (
              <Appointments
                user={user}
                leads={leads}
                clientFeed={clientFeed}
                setLeads={setLeads}
                saveLeads={saveLeadList}
                appointmentFeed={appointmentFeed}
                onOpenBusinessSettings={openBusinessSettings}
              />
            )}

            <QuickAddForm
              full
              open={showQuickAdd}
              day={quickAddDate}
              leads={leads}
              timeZone={appointmentsTimezone}
              user={user}
              onSave={handleQuickAddSave}
              onCancel={() => setShowQuickAdd(false)}
            />
          </div>
        )}

        {section === "settings" && (
          <Settings
            googleEvents={googleEvents}
            setGoogleEvents={setGoogleEvents}
            gcalStatus={gcalStatus}
            setGcalStatus={setGcalStatus}
            user={user}
            refreshUser={handleRefreshUser}
            initialTab={settingsTab}
            timeZone={appointmentsTimezone}
          />
        )}

        {section === "messages" && (
          <Messages leads={leads} clientFeed={clientFeed} user={user}
            onOpenClient={setDrawerLead} onDraftFollowUp={handleDraftFollowUp} onOpenBusinessSettings={openBusinessSettings}
            onOpenIntegrations={openCalendarSettings}
            onAddClient={addFirstClient} />
        )}

        {section === "notifications" && <NotificationsCenter leads={leads} onMyDay={() => openSection("myday")} user={user} timeZone={workspaceTimeZone} />}

        {section === "notification-send" && (
          <Notifications
            user={user}
            timeZone={workspaceTimeZone}
            leads={leads}
            setSection={openSection}
            afterSend={(leadId) => setDrawerLead(leads.find((lead) => String(lead.id) === String(leadId)) || null)}
          />
        )}

        {section === "ai-prompts" && (
          <AiPromptsDashboard clientFeed={clientFeed} onClients={() => openSection("dashboard")} onAddClient={addFirstClient}
            leads={leads}
            user={user}
            onSendAIPromptEmail={handleSendAIPromptEmail}
            onOpenBusinessSettings={openBusinessSettings}
            initialFocus={studioFocus}
            onFocusApplied={clearStudioFocus}
            appointments={crmAppointments}
            appointmentFeed={appointmentFeed}
            timeZone={appointmentsTimezone || getBrowserTimeZone()}
            onOpenClient={setDrawerLead}
          />
        )}

        {section === "analytics" && <Insights onOpenClient={setDrawerLead} onOpenClients={openClients} onClients={() => openSection("dashboard")} clientFeed={clientFeed} appointmentFeed={appointmentFeed} onAttention={openAttention} leads={leads} events={crmAppointments} user={user} />}

        {section === "invoices" && sessionCapabilities.canManageBilling && (
          <Invoices user={user} leads={leads} timeZone={workspaceTimeZone} refreshUser={handleRefreshUser} />
        )}

        {section === "automations" && <Automations user={user} onOpenBusinessSettings={openBusinessSettings} />}

        {section === "owner" && user?.platformOwner && <OwnerConsole />}
      </main>

      {/* Clients has its own copy, which moves its rows as well. */}
      {section !== "dashboard" && (
        <ClientDrawer
          lead={drawerLead}
          setLead={setDrawerLead}
          leads={leads}
          appointments={crmAppointments}
          timeZone={workspaceTimeZone}
          visitsKnown={!unavailable(appointmentFeed)}
          user={user}
          onEditLead={openEditor}
          onDeleteLead={handleDeleteLead}
          onContactedLead={markContactedHere}
          onUpdateLead={handleUpdateLead}
          onEmailPermissionChange={handleEmailPermissionChange}
          onDraftFollowUp={handleDraftFollowUp}
          onOpenAppointments={openAppointments}
          onAddBooking={addBooking}
        />
      )}

      <LeadModal
        open={showLeadModal}
        lead={editLead}
        tags={tags}
        onClose={() => {
          setShowLeadModal(false);
          setEditLead(null);
        }}
        onSave={(lead) => handleSaveLead(lead)}
      />
      <SameClientDialog
        match={alreadyHere}
        onClose={() => setAlreadyHere(null)}
        onAdd={(typed) => {
          setAlreadyHere(null);
          handleSaveLead(typed, true);
        }}
        onOpenClient={(client) => {
          setAlreadyHere(null);
          setShowLeadModal(false);
          setEditLead(null);
          setDrawerLead(client);
        }}
      />

      <InviteTeamModal open={showInviteModal} user={user} onClose={() => setShowInviteModal(false)} />
    </div>
  );
}

export default function CrmDashboardWithNotices(props) {
  return (
    <NoticeProvider>
      <CrmDashboard {...props} />
    </NoticeProvider>
  );
}

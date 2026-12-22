import { workspaceRequest } from "../workspaceRequest";
// File: src/components/CrmDashboard.jsx
import { withoutPlaceholder } from "./contactEmail";
import { bookingConfirmationWarning } from "./appointmentStatus";
import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import Sidebar from "./Sidebar";
import LeadsDashboard from "./LeadsDashboard";
import { importSourcePath } from "./contactImportSources";
import LeadModal from "./LeadModal";
import Calendar from "./Calendar";
import Appointments from "./Appointments";
import Messages from "./Messages";
import NotificationsCenter from "./NotificationsCenter";
import Notifications from "./Notifications";
import AiPromptsDashboard from "./AiPromptsDashboard";
import Settings from "./Settings";
import logo from "../assets/logo.png";
import Insights from "./Insights";
import Invoices from "./Invoices";
import { useNavigate, useLocation } from "react-router";
import { useSettings } from "./SettingsContext";
import Automations from "./Automations";
import InviteTeamModal from "./InviteTeamModal";
import { apiUrl } from "../apiBase";
import { applyLeadChanges, conflictMessage, createLeadsApi, diffLeads, hasChanges, rebaseOnReload, sameValue, saveLeadChanges } from "../leadSync";
import { FaBars } from "react-icons/fa";
import RetentionCommandCenter from "./RetentionCommandCenter";
import MyDay from "./MyDay.jsx";
import OwnerConsole from "./OwnerConsole";
import CommandPalette from "./CommandPalette";
import TrialCommandBar from "./TrialCommandBar";
import "./AppSectionShell.css";
import { getWorkspaceCapabilities, getWorkspaceEmail } from "../workspaceIdentity";
import useAppointmentFeed from "./useAppointmentFeed";
import { startSignOut } from "./SignOutGate";
import { readLocal, writeLocal } from "../browserStorage";
import { BUSINESS_SETTINGS_PATH } from "../businessProfile";
import {
  appointmentDateTimeParts,
  buildAppointmentTimestamp,
  dateKeyFromParts,
  getBrowserTimeZone,
  localDateKey,
  parseAppointmentDateTime,
  timeKeyFromParts,
} from "./appointmentDateTime";

const SECTION_LABELS = {
  overview: "Overview",
  myday: "My day",
  dashboard: "Clients",
  analytics: "Insights",
  calendar: "Calendar",
  messages: "Messages",
  notifications: "Notifications",
  "notification-send": "Send notification",
  automations: "Automations",
  "ai-prompts": "AI Studio",
  invoices: "Invoices",
  settings: "Settings",
  owner: "Owner Console",
};

const SECTION_META = {
  dashboard: ["Client workspace", "Clients", "Search, organize, and act on every client relationship."],
  calendar: ["Schedule", "Calendar", "Keep appointments, availability, and client follow-ups aligned."],
  messages: ["Conversations", "Messages", "Manage WhatsApp conversations and thoughtful AI-assisted replies."],
  notifications: ["Activity centre", "Notifications", "Review client activity, reminders, and workflow updates."],
  "notification-send": ["Client outreach", "Send notification", "Send a clear, targeted update to the right clients."],
  "ai-prompts": ["Message intelligence", "AI Studio", "Create thoughtful client outreach using relationship context and your brand voice."],
  invoices: ["Revenue", "Invoices", "Create invoices, track payment status, and follow up without losing context."],
  automations: ["Playbooks", "Automations", "Build reliable client journeys with visible triggers and outcomes."],
};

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

function normalizeBackendAppointment(appointment, leads) {
  const parsed = parseAppointmentDateTime(appointment?.appointment_time || "");
  const parts = appointmentDateTimeParts(
    appointment?.appointment_time,
    appointment?.timezone || ""
  );
  if (!parsed || !parts) return null;
  const lead =
    (leads || []).find(
      (candidate) => String(candidate?.id || "") === String(appointment?.lead_id || "")
    ) || {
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
  const openAttention = () => navigate("/app?section=dashboard&filter=attention");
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
  const [section, setSection] = useState(
    authenticatedUser?.platformOwner ? "owner" : "overview"
  );
  const [calendarView, setCalendarView] = useState("calendar");

  // Every entry point uses the same URL so reload and browser history match
  // the visible screen, including command-palette and onboarding shortcuts.
  const openSection = useCallback(
    (nextSection) => {
      if (!Object.prototype.hasOwnProperty.call(SECTION_LABELS, nextSection) || !canOpenSection(nextSection)) return;
      const href = nextSection === "settings"
        ? "/app?tab=profile"
        : nextSection === "overview" && !sessionCapabilities.platformOwner
          ? "/app"
          : `/app?section=${encodeURIComponent(nextSection)}`;
      setSettingsTab(nextSection === "settings" ? "profile" : null);
      setSection(nextSection);
      if (nextSection === "calendar") setCalendarView("calendar");
      if (`${location.pathname}${location.search}` !== href) navigate(href);
    },
    [canOpenSection, location.pathname, location.search, navigate, sessionCapabilities.platformOwner]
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
    setSection(sessionCapabilities.platformOwner ? "owner" : "overview");
  }, [canOpenSection, location.pathname, location.search, sessionCapabilities.platformOwner]);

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
    if (!canOpenSection(section)) setSection("overview");
  }, [canOpenSection, section]);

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
  const [userTags, setUserTags] = useState([]);
  const [tags, setTags] = useState([]);

  const [showLeadModal, setShowLeadModal] = useState(false);
  const [editLead, setEditLead] = useState(null);
  const [draftNotification, setDraftNotification] = useState(null);
  const [highlightLeadIds, setHighlightLeadIds] = useState([]);
  // A customer to open in AI Studio from the rebooking list (nothing is sent until reviewed).
  const [studioFocus, setStudioFocus] = useState(null);
  // Stable, so AI Studio's focus effect does not re-run on every dashboard render.
  const clearStudioFocus = useCallback(() => setStudioFocus(null), []);
  const [loadState, setLoadState] = useState({ loading: true });
  const [leadPersistenceError, setLeadPersistenceError] = useState("");
  const [deletingLeadId, setDeletingLeadId] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileMenuButton = useRef(null);
  function dismissMobileNavigation() {
    setMobileNavOpen(false);
    mobileMenuButton.current?.focus({ preventScroll: true });
  }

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

  useEffect(() => {
    setMobileNavOpen(false);
  }, [section]);
  const [drawerLead, setDrawerLead] = useState(null);

  // Google Calendar bits
  const [googleEvents, setGoogleEvents] = useState([]);
  const [gcalStatus, setGcalStatus] = useState("");
  const [gcalConnected, setGcalConnected] = useState(false);

  const [selectedDate, setSelectedDate] = useState(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickAddDate, setQuickAddDate] = useState(null);
  const [showInviteModal, setShowInviteModal] = useState(false);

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
  // Change sets whose save failed. They stay on this device, are shown on top
  // of reloads, and are sent first with the next save or a retry.
  const unsavedChangesRef = useRef([]);
  const [hasUnsavedLeads, setHasUnsavedLeads] = useState(false);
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
    pendingBaseRef.current = null;
    unsavedChangesRef.current = [];
    setHasUnsavedLeads(false);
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
  }, [effectiveEmail]);

  const fetchServerLeads = useCallback((email) => createLeadsApi(email).load(), []);

  // Fetch leads from backend (authoritative); again after an import.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!effectiveEmail) return;

      setLoadState(previous => ({ ...previous, loading: true }));
      try {
        const fresh = await fetchServerLeads(effectiveEmail);
        if (cancelled) return;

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
  // (and earlier unsaved ones) stay queued on this device.
  const postLeadChanges = useCallback(
    async (email, changeSets, keepOnFailure = changeSets) => {
      if (serverLeadsRef.current.email !== email) {
        serverLeadsRef.current = { email, revision: "", leads: [] };
      }
      const earlier = unsavedChangesRef.current;
      try {
        const result = await saveLeadChanges({
          server: serverLeadsRef.current,
          changeSets: [...earlier, ...changeSets],
          load: () => fetchServerLeads(email),
          send: createLeadsApi(email).send,
        });
        unsavedChangesRef.current = [];
        setHasUnsavedLeads(false);
        return result;
      } catch (error) {
        unsavedChangesRef.current = [...earlier, ...keepOnFailure].filter(hasChanges);
        setHasUnsavedLeads(unsavedChangesRef.current.length > 0);
        throw error;
      }
    },
    [fetchServerLeads]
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

  const unsavedMessage = (error) =>
    `${error?.message || "Could not save client changes."} Your changes are kept on this device; retry to save them.`;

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
      if (saveSignature && saveSignature === lastSavedJsonRef.current) return;

      if (!pendingBaseRef.current) pendingBaseRef.current = previousLeads;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        // Measure against what is on screen now: a reload may have re-based it.
        const shown = leadsRef.current;
        const changes = diffLeads(pendingBaseRef.current || previousLeads, shown);
        pendingBaseRef.current = null;
        if (!hasChanges(changes) && !unsavedChangesRef.current.length) return;
        const operation = leadSaveQueueRef.current.then(async () => {
          try {
            const result = await postLeadChanges(email, [changes]);
            showSavedLeads(email, shown, result);
            setLeadPersistenceError(conflictMessage(result.conflicts));
          } catch (error) {
            setLeadPersistenceError(unsavedMessage(error));
          }
        });
        leadSaveQueueRef.current = operation.catch(() => {});
      }, 450);
    },
    // eslint-disable-next-line
    [effectiveEmail, userTags, postLeadChanges, showSavedLeads]
  );

  const retryUnsavedLeads = useCallback(() => {
    const email = effectiveEmail;
    if (!email || !unsavedChangesRef.current.length) return;
    const shown = leadsRef.current;
    const operation = leadSaveQueueRef.current.then(async () => {
      try {
        const result = await postLeadChanges(email, []);
        showSavedLeads(email, shown, result);
        setLeadPersistenceError(conflictMessage(result.conflicts));
      } catch (error) {
        setLeadPersistenceError(unsavedMessage(error));
      }
    });
    leadSaveQueueRef.current = operation.catch(() => {});
    // eslint-disable-next-line
  }, [effectiveEmail, postLeadChanges, showSavedLeads]);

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
    async (newLeads, previousLeads = leadsRef.current) => {
      const email = effectiveEmail;
      if (!email) throw new Error("Missing workspace email");

      const carried = takePendingChanges(previousLeads);
      const action = diffLeads(previousLeads, newLeads);

      try {
        localStorage.setItem(leadsKey(email), JSON.stringify(newLeads));
      } catch {}
      setTags(extractTags(newLeads, userTags));

      // On failure the caller rolls back `action`; carried edits stay queued.
      const operation = leadSaveQueueRef.current.then(async () => {
        const result = await postLeadChanges(email, [...carried, action], carried);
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
  // changes through the shared path, and roll back if the save fails.
  const saveLeadList = useCallback(
    async (next, previous = leadsRef.current) => {
      leadsRef.current = next;
      setLeads(next);
      try {
        const result = await persistLeadsImmediately(next, previous);
        setLeadPersistenceError(conflictMessage(result?.conflicts));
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
    [effectiveEmail, persistLeadsImmediately]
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
      const exists = previous.some((lead) => match(lead, updated));
      const next = exists
        ? previous.map((lead) => (match(lead, updated) ? { ...lead, ...patch } : lead))
        : [updated, ...previous];

      leadsRef.current = next;
      setLeads(next);

      setDrawerLead((prev) => {
        if (!prev) return prev;
        const same = String(prev?.id ?? prev?.email) === String(updated?.id ?? updated?.email);
        return same ? { ...prev, ...patch } : prev;
      });

      try {
        const result = await persistLeadsImmediately(next, previous);
        setLeadPersistenceError(conflictMessage(result?.conflicts));
        return updated;
      } catch (error) {
        if (leadsRef.current === next) {
          leadsRef.current = previous;
          setLeads(previous);
          try {
            localStorage.setItem(leadsKey(effectiveEmail), JSON.stringify(previous));
          } catch {}
        }
        setLeadPersistenceError(error?.message || "Could not save client changes.");
        throw error;
      }
    },
    [effectiveEmail, persistLeadsImmediately]
  );

  useEffect(() => {
    if (highlightLeadIds.length > 0) {
      const timer = setTimeout(() => setHighlightLeadIds([]), 3200);
      return () => clearTimeout(timer);
    }
  }, [highlightLeadIds]);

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

  const handleSaveLead = (lead) => {
    let newLeads;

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
    if (!window.confirm(`Delete ${leadLabel}? This permanently removes the client from this workspace.`)) {
      return false;
    }

    const email = effectiveEmail;
    if (!email) {
      setLeadPersistenceError("This client could not be deleted because the workspace is unavailable.");
      return false;
    }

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
      setLeadPersistenceError(conflictMessage(result.conflicts));
      try {
        localStorage.setItem(leadsKey(email), JSON.stringify(leadsRef.current));
      } catch {}
      // Not deleted when someone changed the contact at the same time.
      return !result.leads.some((lead) => String(lead?.id) === String(id));
    } catch (error) {
      if (normEmail(effectiveEmail) === normEmail(email)) {
        setLeads((current) => {
          if (current.some((lead) => String(lead?.id) === String(id))) return current;
          const restored = [...current];
          restored.splice(Math.min(leadIndex, restored.length), 0, leadToDelete);
          return restored;
        });
        setTags((current) => extractTags([leadToDelete], current));
        setLeadPersistenceError(
          error?.message || "This client could not be deleted. No changes were saved."
        );
      }
      return false;
    } finally {
      setDeletingLeadId(null);
    }
  };

  // Lead contacted (backend optional; we ALWAYS update locally + persist)
  const handleLeadContacted = async (lead) => {
    const email = effectiveEmail;
    if (!email || !lead?.id) return;

    const now = new Date().toISOString();

    // instant UI update
    setLeads((prev) => {
      const next = prev.map((l) =>
        String(l.id) === String(lead.id)
          ? {
              ...l,
              last_contacted: now,
              last_activity_at: now,
              updated_at: now,
              status: "active",
            }
          : l
      );

      saveLeadsToBackend(next, prev);
      return next;
    });

    setDrawerLead((prev) => {
      if (!prev || String(prev.id) !== String(lead.id)) return prev;
      return {
        ...prev,
        last_contacted: now,
        last_activity_at: now,
        updated_at: now,
        status: "active",
      };
    });

    // optional backend endpoint if it exists
    try {
      await fetch(apiUrl("leads/contacted"), {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-User-Email": email,
        },
        body: JSON.stringify({ leadId: String(lead.id), at: now }),
      });
    } catch {}
  };

  const handleLogout = () => {
    profileRequests.current?.abort();
    startSignOut();
    setUser(null);
    setUserState(null);
    setSection("overview");
    navigate("/login", { replace: true });
  };

  function handleSendNotification(lead, aiResponse) {
    setDraftNotification({
      subject: `Follow-up with ${lead.name || "Client"}`,
      message: aiResponse,
      leadId: lead.id,
      leadEmail: lead.email,
      userEmail: effectiveEmail || user?.email || "",
    });
    openSection("notification-send");
  }

  function handleAfterSendNotification(leadId) {
    if (leadId) setHighlightLeadIds([leadId]);
    openSection("messages");
  }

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

    const body = {
      leadId: lead.id,
      leadEmail: lead.email,
      message: aiResponse,
      subject: aiSubject,
      promptType: promptType || "",
    };

    const response = await fetch(apiUrl("send-ai-message"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) {
      const error = new Error(data?.error || `Message could not be sent (HTTP ${response.status}).`);
      error.code = data?.code;
      throw error;
    }
    setHighlightLeadIds([lead.id]);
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

  // Records that the owner reached this client (on the server, one contact only).
  const handleMarkContacted = useCallback(async (lead) => {
    const response = await fetch(apiUrl("leads/contacted"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ leadId: lead?.id }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok !== true) {
      throw new Error(
        data?.error === "lead_not_found"
          ? "This client is no longer in your client list. Reload and try again."
          : `The contact could not be recorded (HTTP ${response.status}).`
      );
    }
    window.dispatchEvent(new Event("leads:changed"));
    return data.lead;
  }, []);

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
    const backend = (backendAppointments || [])
      .map((appointment) => normalizeBackendAppointment(appointment, leads))
      .filter(Boolean);
    const backendSignatures = new Set(backend.map(appointmentSignature));
    const unmatchedLegacy = getAppointmentsFromLeads(leads).filter(
      (appointment) => !backendSignatures.has(appointmentSignature(appointment))
    );
    return [...backend, ...unmatchedLegacy];
  }, [backendAppointments, leads]);
  const SIDEBAR_WIDTH = isMobile ? 0 : sidebarCollapsed ? 60 : 245;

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

  // The appointment list, where a RetainAI appointment can be added. Same route
  // as the Calendar page's Appointments tab.
  const openAppointments = useCallback(() => {
    navigate("/app?section=calendar&view=appointments");
  }, [navigate]);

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

  async function handleQuickAddSave({ leadId, title, time }) {
    if (!leadId || !title || !quickAddDate) return;
    const lifetime = appointmentsLifetime.current;
    const stillCurrent = () => appointmentsMounted.current && lifetime === appointmentsLifetime.current;
    try {
      const date = localDateKey(quickAddDate);
      const appointmentTime = buildAppointmentTimestamp(date, time);
      if (!appointmentTime) throw new Error("Choose a valid appointment date and time.");
      const response = await fetch(
        apiUrl(`appointments/${encodeURIComponent(appointmentWorkspace)}`),
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            lead_id: leadId,
            title: title.trim(),
            appointment_time: appointmentTime,
            timezone: appointmentsTimezone || getBrowserTimeZone(),
            duration: 30,
            status: "scheduled",
          }),
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Could not create the appointment.");
      if (!stillCurrent()) return;
      window.dispatchEvent(new Event("appointments:changed"));
      const warning = bookingConfirmationWarning(payload);
      if (warning) alert(warning);
      setShowQuickAdd(false);
      setQuickAddDate(null);
    } catch (error) {
      if (stillCurrent()) alert(error?.message || "Could not create the appointment. Please try again.");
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
    <div
      className="crm-root"
      style={{
        minHeight: "100vh",
        width: "100%",
        overflowX: "hidden",
        background: "#181a1b",
      }}
    >
      <CommandPalette
        setSection={openSection}
        isOwner={sessionCapabilities.platformOwner}
        canManageBilling={sessionCapabilities.canManageBilling}
      />
      <header className="crm-mobile-header">
        <button
          type="button"
          className="crm-mobile-menu-btn"
          ref={mobileMenuButton}
          onClick={() => setMobileNavOpen(true)}
          aria-label="Open navigation"
          aria-expanded={mobileNavOpen}
          aria-controls="workspace-sidebar"
        >
          <FaBars />
        </button>
        <img src={logo} alt="RetainAI" className="crm-mobile-logo" />
        <div className="crm-mobile-title">
          <strong>RetainAI</strong>
          <span>{SECTION_LABELS[section] || "CRM"}</span>
        </div>
      </header>

      {mobileNavOpen && (
        <button
          type="button"
          className="crm-sidebar-overlay"
          tabIndex={-1}
          onClick={dismissMobileNavigation}
          aria-label="Close navigation"
        />
      )}

      <Sidebar
        logo={logo}
        onLogout={handleLogout}
        user={user}
        setSection={openSection}
        section={section}
        collapsed={isMobile ? false : sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
        isMobile={isMobile}
        mobileOpen={mobileNavOpen}
        onMobileClose={dismissMobileNavigation}
        onInviteTeam={() => setShowInviteModal(true)}
        onImportLeads={openImports}
      />

      <div
        className={`crm-main-content crm-section-${section}`}
        style={{
          minHeight: "100vh",
          marginLeft: SIDEBAR_WIDTH,
          transition: "margin-left 0.25s cubic-bezier(.77,.2,.2,1)",
          display: "flex",
          flexDirection: "column",
          width: `calc(100vw - ${SIDEBAR_WIDTH}px)`,
          padding: isMobile
            ? section === "settings"
              ? "64px 0 0"
              : "76px 14px 24px"
            : section === "settings"
            ? "0"
            : "24px",
          boxSizing: "border-box",
        }}
      >
        {/* In the page flow, not floating: a fixed bar covered every page title on laptops. */}
        <TrialCommandBar key={"trial-" + effectiveEmail} user={user} />
        {SECTION_META[section] && (
          <header className="app-section-hero">
            <div>
              <span className="app-section-eyebrow">{SECTION_META[section][0]}</span>
              <h1>{SECTION_META[section][1]}</h1>
              <p>{SECTION_META[section][2]}</p>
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
            onOpenImports={openImports}
            onOpenAppointments={openAppointments}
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
          />
        )}

        {section === "dashboard" && (
          <>
            {leadPersistenceError && (
              <div
                role="alert"
                style={{
                  marginBottom: 12,
                  padding: "11px 13px",
                  border: "1px solid rgba(230,101,101,.55)",
                  borderRadius: 10,
                  background: "rgba(230,101,101,.08)",
                  color: "#ff9b9b",
                  fontSize: 13,
                }}
              >
                {leadPersistenceError}
                {hasUnsavedLeads && (
                  <button
                    type="button"
                    onClick={retryUnsavedLeads}
                    style={{
                      marginLeft: 10,
                      padding: "4px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(255,155,155,.6)",
                      background: "transparent",
                      color: "#ffd0d0",
                      cursor: "pointer",
                    }}
                  >
                    Retry saving
                  </button>
                )}
              </div>
            )}
            <LeadsDashboard
              appointments={crmAppointments}
              onAttention={openAttention}
              attentionOnly={new URLSearchParams(location.search).get("filter") === "attention"}
              onShowAll={() => openSection("dashboard")}
              leads={leads}
              clientFeed={clientFeed} appointmentFeed={appointmentFeed}
              user={user}
              onAddLead={() => {
                setEditLead(null);
                setShowLeadModal(true);
              }}
              onEditLead={(lead) => {
                setEditLead(lead);
                setShowLeadModal(true);
              }}
              onDeleteLead={handleDeleteLead}
              drawerLead={drawerLead}
              setDrawerLead={setDrawerLead}
              onEmailPermissionChange={handleEmailPermissionChange}
              onContactedLead={handleLeadContacted}
              onImportLeads={openImports}
              onUpdateLead={handleUpdateLead}
              onSendNotification={handleSendNotification}
            />

            {showLeadModal && (
              <LeadModal
                lead={editLead}
                tags={tags}
                onClose={() => {
                  setShowLeadModal(false);
                  setEditLead(null);
                }}
                onSave={handleSaveLead}
              />
            )}
          </>
        )}

        {section === "calendar" && (
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <button
                style={{
                  background: calendarView === "calendar" ? "#191919" : "#141414",
                  color: "#f7cb53",
                  border: "1px solid #222",
                  borderRight: "none",
                  borderRadius: "10px 0 0 10px",
                  padding: "10px 18px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
                onClick={() => openSection("calendar")}
              >
                Calendar
              </button>
              <button
                style={{
                  background: calendarView === "appointments" ? "#191919" : "#141414",
                  color: "#f7cb53",
                  border: "1px solid #222",
                  borderRadius: "0 10px 10px 0",
                  padding: "10px 18px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
                onClick={() => {
                  if (calendarView !== "appointments") navigate("/app?section=calendar&view=appointments");
                }}
              >
                Appointments
              </button>

              {gcalConnected && gcalStatus !== "unauthorized" && <button
                style={{
                  marginLeft: 10,
                  background: "#1f6ae0",
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "10px 16px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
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
                Refresh Google events
              </button>}
            </div>

            {gcalStatus && gcalStatus !== "ok" && (
              <div
                style={{
                  marginBottom: 12,
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: "1px solid #444",
                  background: "#232323",
                  color: "#ddd",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <span>
                  Google Calendar:{" "}
                  {gcalStatus === "disconnected" && "not connected"}
                  {gcalStatus === "unauthorized" && "please reconnect"}
                  {gcalStatus.startsWith("error:") && gcalStatus}
                  {gcalStatus === "unavailable" && "service unavailable"}
                </span>
                <button
                  onClick={openCalendarSettings}
                  style={{
                    background: "#f7cb53",
                    color: "#232323",
                    border: "none",
                    borderRadius: 8,
                    padding: "8px 12px",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  Connect Calendar
                </button>
              </div>
            )}

            {calendarView === "calendar" ? (
              <Calendar
                onClients={() => openSection("dashboard")}
                clientFeed={clientFeed}
                user={user}
                leads={leads}
                appointmentFeed={appointmentFeed}
                googleEvents={googleEvents}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                onDayClick={handleQuickAdd}
              />
            ) : (
              <Appointments
                user={user}
                leads={leads}
                setLeads={setLeads}
                saveLeads={saveLeadList}
                events={crmAppointments}
                googleEvents={googleEvents}
              />
            )}

            {showQuickAdd && (
              <QuickAddForm
                day={quickAddDate}
                leads={leads}
                timeZone={appointmentsTimezone || getBrowserTimeZone()}
                onSave={handleQuickAddSave}
                onCancel={() => {
                  setShowQuickAdd(false);
                  setQuickAddDate(null);
                }}
              />
            )}
          </div>
        )}

        {section === "settings" && (
          <Settings
            googleEvents={googleEvents}
            setGoogleEvents={setGoogleEvents}
            gcalStatus={gcalStatus}
            setGcalStatus={setGcalStatus}
            user={user}
            sidebarCollapsed={sidebarCollapsed}
            refreshUser={handleRefreshUser}
            initialTab={settingsTab}
          />
        )}

        {section === "messages" && (
          <Messages leads={leads} highlightLeadIds={highlightLeadIds} user={user} onOpenBusinessSettings={openBusinessSettings}
            onOpenIntegrations={openCalendarSettings}
            onAddClient={() => {
              openSection("dashboard");
              setEditLead(null);
              setShowLeadModal(true);
            }} />
        )}

        {section === "notifications" && <NotificationsCenter leads={leads} onMyDay={() => openSection("myday")} user={user} />}

        {section === "notification-send" && (
          <Notifications
            user={user}
            draft={draftNotification}
            clearDraft={() => setDraftNotification(null)}
            leads={leads}
            setSection={openSection}
            afterSend={handleAfterSendNotification}
          />
        )}

        {section === "ai-prompts" && (
          <AiPromptsDashboard clientFeed={clientFeed} onClients={() => openSection("dashboard")}
            leads={leads}
            user={user}
            onSendAIPromptEmail={handleSendAIPromptEmail}
            onOpenBusinessSettings={openBusinessSettings}
            initialFocus={studioFocus}
            onFocusApplied={clearStudioFocus}
          />
        )}

        {section === "analytics" && <Insights onClients={() => openSection("dashboard")} clientFeed={clientFeed} appointmentFeed={appointmentFeed} onAttention={openAttention} leads={leads} events={crmAppointments} user={user} />}

        {section === "invoices" && sessionCapabilities.canManageBilling && (
          <Invoices user={user} leads={leads} refreshUser={handleRefreshUser} />
        )}

        {section === "automations" && <Automations user={user} />}

        {section === "owner" && user?.platformOwner && <OwnerConsole />}
      </div>

      {showInviteModal && <InviteTeamModal user={user} onClose={() => setShowInviteModal(false)} />}
    </div>
  );
}

// Quick Add Appointment form
function QuickAddForm({ day, leads, onSave, onCancel, timeZone }) {
  const [leadId, setLeadId] = useState("");
  const [title, setTitle] = useState("");
  const [time, setTime] = useState(() => {
    const next = new Date(Date.now() + 30 * 60 * 1000);
    next.setMinutes(Math.ceil(next.getMinutes() / 15) * 15, 0, 0);
    return timeKeyFromParts(appointmentDateTimeParts(next, timeZone)) || "09:00";
  });
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open className="calendar-appointment-dialog" onClose={() => { if (!saving) onCancel(); }}>
      <DialogBackdrop className="calendar-appointment-backdrop" />
      <div className="calendar-appointment-layout">
        <DialogPanel className="calendar-appointment-panel">
          <DialogTitle as="h3" style={{ color: "#f7cb53", fontSize: "1.05rem", margin: "0 0 12px" }}>
            Add Appointment ({day?.toLocaleDateString()})
          </DialogTitle>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (saving) return;
              setSaving(true);
              try {
                await onSave({ leadId, title, time });
              } finally {
                setSaving(false);
              }
            }}
          >
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="quick-appointment-lead" style={{ color: "#fff", fontWeight: 700, display: "block", marginBottom: 6 }}>
                Client
              </label>
              <select id="quick-appointment-lead" data-autofocus
                value={leadId}
                onChange={(e) => setLeadId(e.target.value)}
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#181a1b",
                  color: "#fff",
                  border: "1px solid #444",
                  width: "100%",
                }}
                required
              >
                <option value="">Select client</option>
                {leads.map((lead) => (
                  <option value={lead.id} key={lead.id}>
                    {lead.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label htmlFor="quick-appointment-title" style={{ color: "#fff", fontWeight: 700, display: "block", marginBottom: 6 }}>
                Title
              </label>
              <input
                id="quick-appointment-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Appointment title"
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#181a1b",
                  color: "#fff",
                  border: "1px solid #444",
                  width: "100%",
                }}
                required
              />
            </div>

            <div style={{ marginBottom: 14 }}>
              <label htmlFor="quick-appointment-time" style={{ color: "#fff", fontWeight: 700, display: "block", marginBottom: 6 }}>
                Time
              </label>
              <input
                id="quick-appointment-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#181a1b",
                  color: "#fff",
                  border: "1px solid #444",
                  width: "100%",
                }}
                required
              />
              <div style={{ color: "#9aa3ab", fontSize: 12, marginTop: 6 }}>
                Saved in {String(timeZone || "UTC").replace(/_/g, " ")}.
              </div>
            </div>

            <div className="calendar-appointment-actions">
              <button
                type="submit"
                disabled={saving}
                style={{
                  background: "#f7cb53",
                  color: "#232323",
                  fontWeight: 800,
                  border: "none",
                  borderRadius: 8,
                  padding: "11px 0",
                  cursor: "pointer",
                }}
              >
                {saving ? "Adding…" : "Add"}
              </button>
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                style={{
                  background: "#232323",
                  color: "#fff",
                  fontWeight: 800,
                  border: "1px solid #444",
                  borderRadius: 8,
                  padding: "11px 0",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}

export default CrmDashboard;

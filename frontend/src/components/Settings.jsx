// File: frontend/src/components/Settings.jsx
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import { LuChevronLeft, LuChevronRight, LuImport, LuMail } from "react-icons/lu";
import { readLocal, writeLocal } from "../browserStorage";
import GoogleCalendarEvents from "./GoogleCalendarEvents";
import StripeConnectCard, { stripeState } from "./StripeConnectCard";
import WhatsAppHealthCard from "./WhatsAppHealthCard";
import TwoFactorSettings from "./TwoFactorSettings";
import WorkspaceEmailSettings from "./WorkspaceEmailSettings";
import ImportContacts from "./ImportContacts";
import { isValidTimeZone } from "./appointmentDateTime";
import TeamSettings from "./TeamSettings";
import TabMarker from "./TabMarker";
import { AppRow, ConfirmDialog, Fact, Facts, Heard, Said, SectionHead, StateButton, Task, useAnswer } from "./SettingsParts";
import { fetchJson, postJson, serverError } from "./settingsRequest";
import { leavingPage } from "./useBackToClose";
import "./settings.css";

import { apiUrl } from "../apiBase";
import {
  getVisibleSettingsTabKeys,
  getWorkspaceCapabilities,
} from "../workspaceIdentity";

/* ------------------------------------------------------------
   Settings (PROD-SAFE)
   - Profile loads from:
       1) props.user
       2) backend GET /api/profile?email=...
       3) localStorage fallback
   - Save uses POST /api/profile
   - Auto-refreshes profile/integrations:
       * on load/login
       * every 1 hour while mounted and user is logged in
------------------------------------------------------------ */

const TABS = [
  { key: "profile", label: "Profile", line: "Your name, your business and what clients see in emails" },
  { key: "team", label: "Team", line: "Who can open this workspace" },
  { key: "integrations", label: "Integrations", line: "Google Calendar, Stripe and WhatsApp" },
  { key: "imports", label: "Import contacts", line: "Bring clients in from a file or another app" },
  { key: "billing", label: "Billing", line: "Your plan, payments and usage" },
  { key: "notifications", label: "Notifications", line: "Which emails RetainAI sends" },
  { key: "security", label: "Security", line: "Two-step sign-in and your password" },
  { key: "account", label: "Data & account", line: "Download your data or close the workspace" },
  { key: "help", label: "Help & support", line: "Email us or find the right page" },
];

// Phones and iPad portrait show the list of sections at this address, and one
// section at a time at every other ?tab=.
const MENU = "menu";
const NARROW = "(max-width: 900px)";

const PROFILE_REFRESH_MS = 60 * 60 * 1000; // 1 hour
const SUPPORT_EMAIL = "owner@retainai.ca";
const PRESETS = { general: "General service business", salon_barber: "Salon and barber" };

function safeParse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function normalizeUser(u) {
  if (!u || typeof u !== "object") return null;

  const people =
    u.people !== undefined && u.people !== null && u.people !== ""
      ? u.people
      : u.teamSize ?? "";

  const teamSize =
    u.teamSize !== undefined && u.teamSize !== null && u.teamSize !== ""
      ? u.teamSize
      : u.people ?? "";

  return {
    ...u,
    email: u.email || "",
    name: u.name || "",
    logo: u.logo || "",
    business: u.business || u.businessName || "",
    businessName: u.businessName || u.business || "",
    businessType: u.businessType || u.lineOfBusiness || "",
    lineOfBusiness: u.lineOfBusiness || u.businessType || "",
    location: u.location || "",
    mailingAddress: u.mailingAddress || "",
    businessContact: u.businessContact || "",
    people,
    teamSize,
    stripe_connected: Boolean(u.stripe_connected),
    stripe_status: u.stripe_status,
    stripe_account_id: u.stripe_account_id || "",
    gcal_connected: Boolean(u.gcal_connected),
    gcal_calendars: Array.isArray(u.gcal_calendars) ? u.gcal_calendars : [],
    role: u.role || "",
    orgOwnerEmail: u.orgOwnerEmail || "",
    canInviteTeam: Boolean(u.canInviteTeam),
    canEditBusiness: Boolean(u.canEditBusiness),
    canManageBilling: Boolean(u.canManageBilling),
  };
}

// How the server's complaint about a field starts, and the field it means.
const COMPLAINTS = [
  ["Name", "name"],
  ["Business name", "business"],
  ["Business type", "type"],
  ["Location", "location"],
  ["Mailing address", "mailingAddress"],
  ["Business contact", "businessContact"],
  ["Team size", "teamSize"],
];

/** The saved profile as the form shows it. */
const savedForm = (profile) => ({
  name: profile?.name || "",
  business: profile?.business || profile?.businessName || "",
  type: profile?.businessType || profile?.lineOfBusiness || "",
  location: profile?.location || "",
  mailingAddress: profile?.mailingAddress || "",
  businessContact: profile?.businessContact || "",
  teamSize: String(profile?.people ?? profile?.teamSize ?? ""),
  preset: profile?.setup_preset || "general",
});

// What each field is called when it is saved.
const SENT_AS = {
  name: ["name"],
  business: ["business", "businessName"],
  type: ["businessType", "lineOfBusiness"],
  location: ["location"],
  mailingAddress: ["mailingAddress"],
  businessContact: ["businessContact"],
  teamSize: ["people", "teamSize"],
  preset: ["setup_preset"],
};

/** "past_due" as people say it: "Past due". */
function stateWord(value) {
  const words = String(value || "active").replace(/_/g, " ");
  return words[0].toUpperCase() + words.slice(1);
}

const longDate = (value, timeZone) => new Date(value).toLocaleDateString([], { dateStyle: "long", timeZone });
/** "10 days remain in your trial. It ends on January 1, 2027." */
function trialLine(days, endsAt, timeZone) {
  const left = Number(days) || 0;
  const count = `${left} ${left === 1 ? "day remains" : "days remain"} in your trial.`;
  return endsAt ? `${count} It ends on ${longDate(endsAt, timeZone).replace(/ /g, "\u00a0")}.` : count;
}
const dateAndTime = (value) => new Date(value).toLocaleString([], { dateStyle: "long", timeStyle: "short" });

function useNarrow() {
  const [narrow, setNarrow] = useState(() => Boolean(window.matchMedia?.(NARROW)?.matches));
  useEffect(() => {
    const media = window.matchMedia?.(NARROW);
    if (!media) return undefined;
    const update = () => setNarrow(Boolean(media.matches));
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

export default function Settings({
  user,
  setGoogleEvents,
  setGcalStatus,
  initialTab,
  refreshUser,
  timeZone,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { search } = location;
  const narrow = useNarrow();

  const [tab, setTab] = useState(initialTab || "profile");

  const [profile, setProfile] = useState(() => {
    const fromProps = normalizeUser(user);
    if (fromProps?.email) return fromProps;

    const stored = safeParse(readLocal("user") || "");
    return normalizeUser(stored);
  });
  useEffect(() => {
    if (profile?.email && (!user?.email || profile.email === user.email)) {
      writeLocal("user", JSON.stringify(profile));
    }
  }, [profile, user?.email]);
  const capabilities = useMemo(() => getWorkspaceCapabilities(profile), [profile]);
  const visibleTabKeys = useMemo(() => getVisibleSettingsTabKeys(profile), [profile]);
  const visibleTabs = useMemo(
    () => TABS.filter((candidate) => visibleTabKeys.includes(candidate.key)),
    [visibleTabKeys]
  );

  // Only what has been typed and not saved. A refresh in the background fills
  // in everything else and never touches this.
  const [draft, setDraft] = useState({});
  const saved = useMemo(() => savedForm(profile), [profile]);
  const form = { ...saved, ...draft };
  const dirty = Object.keys(draft).some((key) => draft[key] !== saved[key]);

  const refreshUserRef = useRef(refreshUser);
  const appliedInitialTabRef = useRef(null);
  const [saving, answerSave] = useAnswer();
  const [refused, setRefused] = useState(""); // the field the server would not save
  // What happened, by the control it happened to: { stripe: { text, error } }.
  const [messages, setMessages] = useState({});
  const say = useCallback((place, text, error = false) => {
    setMessages((current) => ({ ...current, [place]: { text, error } }));
  }, []);
  const [deletionDate, setDeletionDate] = useState(null);
  const scheduled = deletionDate ?? profile?.deletion_scheduled_for;
  const [profileBackendOk, setProfileBackendOk] = useState(null);
  const [billingUsage, setBillingUsage] = useState(null);
  const [usageAttempt, setUsageAttempt] = useState(0);
  const [openingBilling, setOpeningBilling] = useState(false);
  const [exporting, answerExport] = useAnswer();
  const [cancelling, answerCancel] = useAnswer();
  const [copied, answerCopy] = useAnswer();
  const [ask, setAsk] = useState(null);

  useEffect(() => {
    refreshUserRef.current = refreshUser;
  }, [refreshUser]);

  useEffect(() => {
    if (
      initialTab &&
      initialTab !== appliedInitialTabRef.current &&
      (initialTab === MENU || visibleTabKeys.includes(initialTab))
    ) {
      appliedInitialTabRef.current = initialTab;
      setTab(initialTab);
      return;
    }

    if (tab !== MENU && !visibleTabKeys.includes(tab)) setTab("profile");
  }, [initialTab, tab, visibleTabKeys]);

  // Beside a list that is always there, the list's own address shows Profile.
  const view = tab === MENU && !narrow ? "profile" : tab;

  // In-page tab changes go through the URL (the dashboard turns ?tab= back into
  // initialTab) so reload and browser history match the visible tab. A tab this
  // role cannot see falls back to Profile, as the effect above would.
  const openTab = useCallback(
    (nextTab) => {
      const target = nextTab === MENU || visibleTabKeys.includes(nextTab) ? nextTab : "profile";
      setTab(target);
      setMessages((current) => (current.profile ? { profile: current.profile } : {}));
      if (new URLSearchParams(search).get("tab") !== target) {
        navigate(`/app?tab=${encodeURIComponent(target)}`, { state: { fromMenu: tab === MENU } });
      }
    },
    [navigate, search, tab, visibleTabKeys]
  );

  // Back to the list goes back in history when that is where it came from, so
  // the browser's own Back button does not have to pass through it twice.
  const openMenu = () => (location.state?.fromMenu ? navigate(-1) : openTab(MENU));

  // The keyboard's place follows the section: to its heading, or back to the
  // row it was opened from.
  const panel = useRef(null);
  const lastView = useRef(view);
  useEffect(() => {
    const from = lastView.current;
    lastView.current = view;
    if (from === view || (document.activeElement && document.activeElement !== document.body)) return;
    const next = view === MENU ? panel.current?.querySelector(`[data-tab="${from}"]`) : panel.current?.querySelector("h1");
    if (!next) return;
    if (next.tagName === "H1") next.tabIndex = -1;
    next.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    if (view !== "billing" || !capabilities.canManageBilling) return;
    fetchJson(apiUrl("billing/usage")).then(setBillingUsage).catch(() => setBillingUsage(false));
  }, [capabilities.canManageBilling, usageAttempt, view]);

  // Back from Stripe with the browser's Back button, the page can be the very
  // one that was left, still saying Opening.
  useEffect(() => {
    const settle = (event) => { if (event.persisted) setOpeningBilling(false); };
    window.addEventListener("pageshow", settle);
    return () => window.removeEventListener("pageshow", settle);
  }, []);

  useEffect(() => {
    const next = normalizeUser(user);
    if (!next?.email) return;

    setProfile((prev) => {
      if (!prev) return next;

      const changed =
        prev.email !== next.email ||
        prev.name !== next.name ||
        prev.logo !== next.logo ||
        prev.business !== next.business ||
        prev.businessType !== next.businessType ||
        prev.setup_preset !== next.setup_preset ||
        prev.location !== next.location ||
        prev.mailingAddress !== next.mailingAddress ||
        prev.businessContact !== next.businessContact ||
        String(prev.people ?? "") !== String(next.people ?? "") ||
        prev.stripe_status !== next.stripe_status ||
        Boolean(prev.stripe_connected) !== Boolean(next.stripe_connected) ||
        String(prev.stripe_account_id || "") !==
          String(next.stripe_account_id || "") ||
        Boolean(prev.gcal_connected) !== Boolean(next.gcal_connected) ||
        String(prev.role || "") !== String(next.role || "") ||
        String(prev.orgOwnerEmail || "") !== String(next.orgOwnerEmail || "");

      return changed ? next : prev;
    });
  }, [user]);

  const stripeCheck = useRef({ version: 0, pending: false });
  const tryFetchProfileFromBackend = useCallback(async (email, checkStripe = false) => {
    if (!email) return null;

    // Background reads started before a Stripe return may still say setup is pending.
    if (!checkStripe && stripeCheck.current.pending) return null;
    if (checkStripe) stripeCheck.current = { version: stripeCheck.current.version + 1, pending: true };
    const version = stripeCheck.current.version;
    const url = apiUrl(`profile?email=${encodeURIComponent(email)}${checkStripe ? "&refresh_stripe=1" : ""}`);

    try {
      const data = await fetchJson(url);
      if (version !== stripeCheck.current.version) return null;
      const maybeProfile =
        data?.profile && typeof data.profile === "object" ? data.profile : data;

      const normalized = normalizeUser(maybeProfile);

      setProfileBackendOk(true);
      return normalized?.email ? normalized : null;
    } catch {
      if (version === stripeCheck.current.version) setProfileBackendOk(false);
      return null;
    } finally {
      if (checkStripe && version === stripeCheck.current.version) stripeCheck.current.pending = false;
    }
  }, []);

  const syncProfileFromBackend = useCallback(
    async (email, checkStripe) => {
      const fromBackend = await tryFetchProfileFromBackend(email, checkStripe);
      if (!fromBackend?.email) return null;

      setProfile(fromBackend);
      return fromBackend;
    },
    [tryFetchProfileFromBackend]
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const email = profile?.email;
      if (!email) return;

      const fromBackend = await tryFetchProfileFromBackend(email);
      if (cancelled) return;

      if (fromBackend?.email) setProfile(fromBackend);
    })();

    return () => {
      cancelled = true;
    };
  }, [profile?.email, tryFetchProfileFromBackend]);

  useEffect(() => {
    if (!profile?.email) return;
    let cancelled = false;

    const runRefresh = async () => {
      try {
        if (typeof refreshUserRef.current === "function") {
          await refreshUserRef.current();
        }
      } catch {}

      if (cancelled) return;
      try {
        await syncProfileFromBackend(profile.email);
      } catch {
        if (!cancelled) {
          setProfileBackendOk(false);
        }
      }
    };

    runRefresh();
    const timer = setInterval(runRefresh, PROFILE_REFRESH_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [profile?.email, syncProfileFromBackend]);

  const refreshStripe = useCallback(async () => {
    const next = await syncProfileFromBackend(profile?.email, true);
    if (!next) {
      say("stripe", "Could not check Stripe. Please try again.", true);
      return;
    }
    say("stripe", next.stripe_connected ? "Stripe is ready for payments."
      : next.stripe_status === "unknown" ? "Could not check Stripe. Please try again."
      : next.stripe_account_id ? "Finish setup in Stripe to accept payments." : "Stripe disconnected.", next.stripe_status === "unknown");
    await refreshUserRef.current?.();
  }, [profile?.email, say, syncProfileFromBackend]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const error = params.get("stripe_error");
    if (params.has("stripe_refresh") || error === "expired") {
      say("stripe", "Your Stripe link expired. Start again for a fresh link.", true);
    } else if (error) {
      say("stripe", error === "refused" ? "You declined the Stripe connection. You can try again."
        : "Stripe could not connect. Please try again.", true);
    } else if (params.has("stripe_connected")) {
      refreshStripe().catch(() => say("stripe", "Could not check Stripe. Please try again.", true));
    } else return;
    navigate("/app?tab=integrations", { replace: true });
  }, [search, refreshStripe, navigate, say]);

  const saveProfile = async (event) => {
    event.preventDefault();
    if (saving === "busy") return;
    say("profile", "");
    setRefused("");
    // Nothing has changed: what is on the page is already what is saved.
    if (!dirty) {
      answerSave(async () => {});
      return;
    }

    // Only what was changed. A field can be blank here because the profile has not
    // been read yet, and saving that blank would erase what the server has.
    const payload = { email: profile.email };
    Object.keys(draft).filter((key) => draft[key] !== saved[key])
      .forEach((key) => SENT_AS[key].forEach((name) => { payload[name] = draft[key]; }));

    try {
      await answerSave(() => postJson("profile", payload));
    } catch (e) {
      console.warn("Profile save failed.", e);
      const said = serverError(e);
      say("profile",
        e?.status === 401 || e?.status === 403
          ? "Your session no longer has permission to save this profile. Sign in again, then retry."
          : e?.status >= 500
          ? "RetainAI could not save your changes because the service is temporarily unavailable. They are still here. Please try again."
          : e?.status
          ? (/\s/.test(said) ? said : "RetainAI could not save these changes. Review the fields and try again.")
          : "RetainAI could not reach the server. Your changes are still here. Check your connection and try again.",
        true);
      const wrong = COMPLAINTS.find(([start]) => said.startsWith(start))?.[1];
      if (wrong) {
        setRefused(wrong);
        document.getElementById(`profile-${wrong}`)?.focus();
      }
      return;
    }

    setProfile((current) => normalizeUser({ ...(current || {}), ...payload }));
    // Anything typed while it was saving is still a draft.
    setDraft((current) => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== form[key])));
    try {
      await refreshUserRef.current?.();
    } catch {}
    await syncProfileFromBackend(profile.email);
  };

  const business = profile?.business || profile?.businessName || "";
  const mailto = (subject, lines) =>
    `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
  const supportMailto = mailto(business ? `RetainAI support request: ${business}` : "RetainAI support request", [
    "Hi RetainAI Support,",
    "",
    "I need help with:",
    "",
    "What I expected to happen:",
    "",
    "What actually happened:",
    "",
    `Account email: ${profile?.email || ""}`,
    `Business: ${business || "Not provided"}`,
    `Account role: ${profile?.role || "Not available"}`,
    "Browser / device:",
    "",
    "I have attached a screenshot if relevant.",
  ]);
  const supportTopicMailto = (topic) => mailto(`RetainAI support: ${topic}`, [
    "Hi RetainAI Support,",
    "",
    `I need help with ${topic.toLowerCase()}:`,
    "",
    "Details:",
    "",
    `Account email: ${profile?.email || ""}`,
    `Business: ${business || "Not provided"}`,
  ]);

  const goToBilling = async () => {
    const endpoint = profile?.hasBillingProfile ? "billing/portal" : "billing/checkout";
    const data = await postJson(endpoint, {});
    if (!data?.url) throw new Error("No address to open");
    leavingPage();
    window.location.assign(data.url);
  };

  const openSubscriptionBilling = async () => {
    if (openingBilling) return;
    setOpeningBilling(true);
    say("billing", "");
    try {
      await goToBilling();
    } catch {
      setOpeningBilling(false);
      say("billing", "Billing is unavailable.", true);
    }
  };

  const askCancelPlan = () => setAsk({
    title: "Cancel your plan?",
    text: "You cancel in Stripe, which opens next. You keep your workspace until the end of the period you have paid for, or of your trial, and nothing is charged after that.",
    act: "Go to Stripe", acting: "Opening", keep: "Keep my plan",
    run: () => goToBilling().catch(() => { throw new Error("Billing is unavailable."); }),
  });

  const downloadWorkspaceData = async () => {
    say("export", "");
    try {
      await answerExport(async () => {
        const response = await fetch(apiUrl("account/export"), { credentials: "include" });
        if (!response.ok) throw new Error("Workspace export is unavailable.");
        const blob = await response.blob();
        const href = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = "retainai-workspace-export.json";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(href);
      });
      say("export", "Workspace export downloaded. Credentials and access tokens were excluded.");
    } catch {
      say("export", "Workspace export is unavailable.", true);
    }
  };

  // A plan goes on renewing while a scheduled deletion waits.
  const renews = profile?.hasBillingProfile && !profile?.cancelAtPeriodEnd;

  const setDeletion = (date) => {
    setDeletionDate(date);
    setProfile((current) => ({ ...current, deletion_scheduled_for: date }));
  };

  const askScheduleDeletion = () => {
    say("deletion", "");
    setAsk({
      title: "Schedule deletion in 14 days?",
      text: `Everything keeps working until then, and you can change your mind at any time before that day.${
        renews ? " Your plan can still renew in the meantime, so cancel it first if you don't want another charge." : ""}`,
      phrase: profile.email,
      mismatch: "Enter your account email to confirm deletion.",
      act: "Schedule deletion", acting: "Scheduling", keep: "Keep my workspace",
      run: async () => {
        let data;
        try {
          data = await postJson("account/deletion", { action: "schedule", confirmation: profile.email });
        } catch {
          throw new Error("Could not schedule account deletion.");
        }
        setDeletion(data.deletion_scheduled_for);
        say("scheduled", `Deletion scheduled for ${dateAndTime(data.deletion_scheduled_for)}.`);
      },
    });
  };

  const cancelAccountDeletion = async () => {
    say("deletion", "");
    say("scheduled", "");
    try {
      await answerCancel(() => postJson("account/deletion", { action: "cancel" }));
      setDeletion("");
      say("deletion", "Scheduled deletion cancelled. Your workspace will remain active.");
    } catch {
      say("deletion", "Could not cancel scheduled deletion.", true);
    }
  };

  const askDeleteNow = () => {
    const phrase = `DELETE ${profile.email}`;
    setAsk({
      title: "Delete this workspace now?",
      text: "This permanently deletes the workspace, team access, clients, messages, bookings, automations and account data. This cannot be undone. Download your data first.",
      phrase,
      mismatch: "The confirmation did not match. Your workspace is unchanged.",
      last: "Final confirmation: permanently delete this RetainAI workspace now?",
      act: "Delete now", acting: "Deleting", keep: "Keep my workspace",
      run: async () => {
        try {
          await postJson("account/deletion", { action: "delete_now", confirmation: phrase });
        } catch (e) {
          throw new Error(serverError(e) === "billing_cancellation_failed"
            ? "Billing could not be cancelled safely. Open billing or contact support before deleting."
            : "The workspace could not be deleted.");
        }
        localStorage.clear();
        leavingPage();
        window.location.assign("/login?account=deleted");
      },
    });
  };

  if (!profile?.email) {
    return (
      <div className="set-layout">
        <div className="set-panel">
          <SectionHead title="Settings">We could not tell which account this is. Log out and log back in to open your settings.</SectionHead>
        </div>
      </div>
    );
  }

  const stripe = stripeState(profile);
  const hintOf = (name, hint) => [hint && `profile-${name}-hint`, refused === name && "profile-problem"].filter(Boolean).join(" ") || undefined;

  const field = (name, label, hint, props = {}) => (
    <div className="set-row">
      <label htmlFor={`profile-${name}`}>{label}</label>
      <div>
        <input
          id={`profile-${name}`}
          className="product-input"
          type="text"
          value={form[name]}
          onChange={(e) => {
            setDraft((current) => ({ ...current, [name]: e.target.value }));
            if (refused === name) setRefused("");
          }}
          aria-invalid={refused === name || undefined}
          aria-describedby={hintOf(name, hint)}
          {...props}
        />
        {hint ? <p id={`profile-${name}-hint`} className="ui-hint">{hint}</p> : null}
      </div>
    </div>
  );
  const written = (label, value) => <Fact label={label}>{value || "Not set"}</Fact>;

  const sections = {
    [MENU]: () => (
      <>
        <h1>Settings</h1>
        <ul className="set-menu">
          {visibleTabs.map(({ key, label, line }) => (
            <li key={key}>
              <button type="button" data-tab={key} aria-label={label} aria-describedby={`menu-${key}`} onClick={() => openTab(key)}>
                <strong>{label}</strong>
                <small id={`menu-${key}`}>{line}</small>
                <LuChevronRight aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </>
    ),

    profile: () => (
      <>
        <SectionHead title="Profile">
          {capabilities.canEditBusiness
            ? "Your details, and what clients see when RetainAI emails them for you."
            : "Only the workspace owner can edit shared business details."}
        </SectionHead>
        {capabilities.canEditBusiness ? (
          <form onSubmit={saveProfile} noValidate>
            <section className="set-group">
              <h2>You</h2>
              <div className="set-fields">
                {field("name", "Name", "", { autoComplete: "name" })}
                <div className="set-row">
                  <span className="set-label">Email</span>
                  <div className="set-value">{profile.email}</div>
                </div>
              </div>
            </section>
            <section className="set-group">
              <h2>Your business</h2>
              <div className="set-fields">
                {profile.logo ? (
                  <div className="set-row">
                    <span className="set-label">Logo</span>
                    <div><img src={profile.logo} alt="Your logo" /></div>
                  </div>
                ) : null}
                {field("business", "Business", "", { autoComplete: "organization" })}
                {field("type", "Type", "Such as salon, clinic or studio.")}
                {field("location", "Location")}
                {field("teamSize", "Team size", "", { inputMode: "numeric", className: "product-input set-short" })}
                <div className="set-row">
                  <label htmlFor="setup-preset">Setup preset</label>
                  <div>
                    <select
                      id="setup-preset"
                      className="product-input"
                      value={form.preset}
                      onChange={(e) => setDraft((current) => ({ ...current, preset: e.target.value }))}
                      aria-describedby="setup-preset-hint"
                    >
                      <option value="general">{PRESETS.general}</option>
                      <option value="salon_barber">{PRESETS.salon_barber}</option>
                    </select>
                    <p id="setup-preset-hint" className="ui-hint">Sets the follow-up messages you start with and the usual time between visits.</p>
                  </div>
                </div>
              </div>
            </section>
            <section className="set-group">
              <h2>Shown in emails to clients</h2>
              <div className="set-fields">
                {field("mailingAddress", "Mailing address", "Canada's anti-spam law requires one, so emails to clients can't be sent without it.", { autoComplete: "street-address" })}
                {field("businessContact", "How clients reach you", `A phone number, email or website. Left blank, emails show ${profile.orgOwnerEmail || profile.email}.`)}
              </div>
            </section>
            <div className={`set-save${dirty || saving !== "idle" ? " is-held" : ""}`}>
              <Said id="profile-problem" {...messages.profile} />
              <StateButton type="submit" className="primary" state={saving} words={["Save", "Saving", "Saved"]} />
              {dirty && saving !== "busy" ? (
                <button type="button" className="product-button quiet" onClick={(e) => { e.currentTarget.form.querySelector("[type=submit]").focus(); setDraft({}); setRefused(""); say("profile", ""); }}>Discard changes</button>
              ) : null}
            </div>
          </form>
        ) : (
          <Facts>
            {written("Name", profile.name)}
            {written("Email", profile.email)}
            {written("Business", saved.business)}
            {written("Type", saved.type)}
            {written("Location", saved.location)}
            {written("Mailing address", saved.mailingAddress)}
            {written("How clients reach you", saved.businessContact)}
            {written("Team size", saved.teamSize)}
          </Facts>
        )}
      </>
    ),

    team: () => <TeamSettings user={profile} />,

    integrations: () => (
      <>
        <SectionHead title="Integrations">The services RetainAI uses for bookings, payments and client messages.</SectionHead>
        <GoogleCalendarEvents
          user={profile}
          onStatus={setGcalStatus}
          onEvents={setGoogleEvents}
          onCalendarChange={() =>
            window.dispatchEvent(new Event("google-calendar:changed"))
          }
        />
        <StripeConnectCard user={profile} refreshUser={refreshStripe} message={messages.stripe} />
        <WhatsAppHealthCard user={profile} />
        <AppRow
          mark={<LuImport />}
          name="Square, Calendly and Google Contacts"
          action={<button type="button" className="product-button" onClick={() => openTab("imports")}>Import</button>}
        >
          <p>Bring clients and bookings in from these under Import contacts.</p>
        </AppRow>
        <p className="set-note">RetainAI never shows the passwords or tokens of a connected account on this page.</p>
      </>
    ),

    imports: () => (
      <ImportContacts user={user} initialSource={new URLSearchParams(search).get("source")} focusGoogle={new URLSearchParams(search).get("source") === "google"} />
    ),

    billing: () => {
      // The same days as the trial bar above this page.
      const zone = [timeZone, user?.timezone].find(isValidTimeZone);
      const usage = billingUsage || {};
      const ending = usage.cancel_at_period_end || profile.cancelAtPeriodEnd;
      const next = usage.next_payment_at ? longDate(Number(usage.next_payment_at) * 1000, zone) : "";
      const reading = billingUsage === null ? "Checking" : "";
      return (
        <>
          <SectionHead title="Billing">Your RetainAI plan. Cards, receipts and cancelling are handled by Stripe.</SectionHead>
          <Facts>
            <Fact label="Account status" tone={profile.paymentProblem ? "bad" : ""}>
              {profile.paymentProblem ? "Payment didn't go through" : stateWord(profile.status)}
            </Fact>
            <Fact label="Current plan">{reading || usage.plan || "Standard"}</Fact>
            {profile.trialActive ? <Fact label="Trial">{trialLine(profile.trialDaysRemaining, usage.trial_ends_at, zone)}</Fact>
              : usage.trial_ends_at ? <Fact label={new Date(usage.trial_ends_at) < new Date() ? "Trial ended" : "Trial ends"}>{longDate(usage.trial_ends_at, zone)}</Fact> : null}
            <Fact label={ending ? "Plan ends" : "Next payment"}>
              {reading || (ending ? `${next || "At the end of this period"}. It won't renew.` : next || (profile.hasBillingProfile ? "Shown in Stripe" : "None"))}
            </Fact>
          </Facts>
          <div className="set-save">
            <StateButton className="primary" state={openingBilling ? "busy" : "idle"} words={[profile.hasBillingProfile ? "Manage subscription" : "Choose a plan", "Opening"]} onClick={openSubscriptionBilling} />
            <a className="product-button quiet" href={supportTopicMailto("billing and subscription")}>Contact billing support</a>
            <Said {...messages.billing} />
          </div>

          <section className="set-group set-usage">
            <h2>Used so far</h2>
            {billingUsage === false ? (
              <div role="alert" className="ui-notice bad">
                <span>We could not load billing usage. Please try again.</span>
                <button type="button" className="product-button" onClick={() => { setBillingUsage(null); setUsageAttempt((count) => count + 1); }}>Try again</button>
              </div>
            ) : (
              <Facts>
                <Fact label="WhatsApp messages">{reading || usage.whatsapp_messages || 0}</Fact>
                <Fact label="AI generations">{reading || usage.ai_generations || 0}</Fact>
                <Fact label="Active automations">{reading || usage.active_automations || 0}</Fact>
                <Fact label="Team seats">{reading || usage.team_seats || 1}</Fact>
                <Fact label="Clients">{reading || usage.contacts || 0}</Fact>
                <Fact label="Invoices created">{reading || (usage.invoices_created ?? "Unavailable")}</Fact>
              </Facts>
            )}
          </section>

          <section className="set-group">
            <Task
              title="Getting paid by clients"
              action={<button type="button" className="product-button" onClick={() => openTab("integrations")}>Open Integrations</button>}
            >
              <p className={`set-state ${stripe.tone}`}>Stripe: {stripe.word.toLowerCase()}</p>
              <p>This is the Stripe account your clients pay. It is separate from your RetainAI plan.</p>
            </Task>
          </section>

          {profile.hasBillingProfile && !ending ? (
            <section className="set-group set-danger">
              <Task
                title="Cancel your plan"
                action={<button type="button" className="product-button danger" onClick={askCancelPlan}>Cancel plan</button>}
              >
                <p>You keep your workspace until the end of the period you have paid for, or of your trial.</p>
              </Task>
            </section>
          ) : null}
        </>
      );
    },

    notifications: () => (
      <>
        <SectionHead title="Notifications">
          {capabilities.isWorkspaceOwner ? "Choose which emails RetainAI sends. Changes save right away." : "Only the workspace owner can change email settings."}
        </SectionHead>
        {capabilities.isWorkspaceOwner && <WorkspaceEmailSettings key={profile.email} ownerEmail={profile.email} />}
      </>
    ),

    security: () => (
      <>
        <SectionHead title="Security">How you sign in to RetainAI.</SectionHead>
        <Facts>
          <Fact label="Signed in as">{profile.email}</Fact>
          <Fact label="Workspace role">{stateWord(profile.role || "owner")}</Fact>
        </Facts>
        <section className="set-group">
          <TwoFactorSettings />
          <Task title="Password" action={<a className="product-button" href={supportTopicMailto("password reset")}>Email us <span className="ui-sr">for a password reset</span></a>}>
            <p>To change it yourself, log out and choose Forgot password on the sign-in page. If that email doesn't reach you, ask us for a reset.</p>
          </Task>
        </section>
        <p className="set-note">Use a password you don't use anywhere else, and remove teammates as soon as they no longer need the workspace.</p>
      </>
    ),

    account: () => (
      <>
        <SectionHead title="Data & account">Take a copy of your data, or close the workspace.</SectionHead>
        <Facts>
          <Fact label="Workspace">{business || profile.email}</Fact>
          <Fact label="Account owner">{profile.orgOwnerEmail || profile.email}</Fact>
          <Fact label="Deletion status" tone={scheduled ? "bad" : ""}>{scheduled ? "Scheduled" : "Not scheduled"}</Fact>
        </Facts>
        <section className="set-group">
          <Task
            title="Download workspace data"
            action={<StateButton state={exporting} words={["Download export", "Preparing", "Downloaded"]} onClick={downloadWorkspaceData} />}
            below={<Said {...messages.export} />}
          >
            <p>Your profile, team, clients, bookings and automations in one file. Messages are not in it, and passwords and access tokens are always left out.</p>
          </Task>
          <Task
            title="Subscription and invoices"
            action={<StateButton state={openingBilling ? "busy" : "idle"} words={[profile.hasBillingProfile ? "Open billing portal" : "Choose a plan", "Opening"]} onClick={openSubscriptionBilling} />}
            below={<Said {...messages.billing} />}
          >
            <p>{profile.hasBillingProfile ? "Update your card, read past invoices or cancel your plan in Stripe." : "Billing isn't set up for this workspace yet. Choosing a plan opens Stripe."}</p>
          </Task>
        </section>
        <section className="set-group set-danger">
          <h2>Close the workspace</h2>
          <Task
            as="h3"
            title={scheduled ? "Workspace deletion scheduled" : "Delete in 14 days"}
            action={scheduled
              ? <StateButton state={cancelling} words={["Cancel deletion", "Cancelling"]} onClick={cancelAccountDeletion} />
              : <button type="button" className="product-button danger" onClick={askScheduleDeletion}>Schedule deletion</button>}
            below={<Said {...messages.deletion} />}
          >
            <p>
              {scheduled
                ? `Your workspace is deleted on ${dateAndTime(scheduled)}. Until then you can change your mind. Download your data before that day.`
                : `Everything keeps working for 14 days, and you can change your mind. Download your data ${renews ? "and cancel your plan " : ""}first.`}
            </p>
            <Heard text={messages.scheduled?.text} />
          </Task>
          <Task
            as="h3"
            title="Delete workspace now"
            action={profile.platformOwner ? null : <button type="button" className="product-button danger" onClick={askDeleteNow}>Delete now</button>}
          >
            <p>
              {profile.platformOwner
                ? "Platform owner account protected. It cannot be deleted here."
                : "Removes the account and everything in it straight away. Any active subscription is cancelled first. This cannot be undone, so download your data before you delete."}
            </p>
          </Task>
          <p className="set-note">Not sure? <a className="ui-link" href={supportTopicMailto("account closure")}>Get help before you decide</a></p>
        </section>
      </>
    ),

    help: () => (
      <>
        <SectionHead title="Help & support" action={<a className="product-button primary" href={supportMailto}>Email support</a>}>
          The email button starts a message with your account details already in it.
        </SectionHead>
        <Facts>
          <Fact label="Support email">
            <span className="set-actions">
              <a className="ui-link set-address" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
              <StateButton state={copied} words={["Copy", "Copying", "Copied"]} about="support email" onClick={() => {
                say("copy", "");
                answerCopy(() => navigator.clipboard.writeText(SUPPORT_EMAIL))
                  .catch(() => say("copy", "The address could not be copied. Select it and copy it by hand.", true));
              }} />
            </span>
          </Fact>
          <Fact label="Your account email">{profile.email}</Fact>
        </Facts>
        <Said {...messages.copy} />
        <section className="set-group">
          <h2>Choose what you need help with</h2>
          <ul className="set-topics">
            <li>
              <button type="button" onClick={() => openTab("team")}>
                <strong>Account & team</strong> <small>Invites, roles, access, and profile questions.</small>
                <LuChevronRight aria-hidden="true" />
              </button>
            </li>
            <li>
              <button type="button" onClick={() => openTab("integrations")}>
                <strong>Integrations</strong> <small>Calendar, Stripe, WhatsApp, and connection status.</small>
                <LuChevronRight aria-hidden="true" />
              </button>
            </li>
            <li>
              <a href={supportTopicMailto("Billing and invoices")}>
                <strong>Billing & invoices</strong> <small>Subscriptions, payments, invoices, or payouts. Starts an email.</small>
                <LuMail aria-hidden="true" />
              </a>
            </li>
            <li>
              <a href={supportTopicMailto("Automations and messaging")}>
                <strong>Automations & messages</strong> <small>Flow errors, templates, WhatsApp, and email sends. Starts an email.</small>
                <LuMail aria-hidden="true" />
              </a>
            </li>
          </ul>
        </section>
        <section className="set-group">
          <h2>What helps us solve it faster</h2>
          <ul className="set-list">
            <li>What page you were on and what you clicked.</li>
            <li>What you expected and what happened instead.</li>
            <li>A screenshot and the approximate time of the issue.</li>
            <li>The affected client or teammate email, when relevant.</li>
          </ul>
        </section>
        <section className="set-group">
          <h2>Never send sensitive credentials</h2>
          <p className="set-text">
            RetainAI support will never need your password, one-time verification code, Stripe secret key,
            or WhatsApp access token. Cover private client information in screenshots.
          </p>
        </section>
      </>
    ),
  };

  // The role check above has not caught up yet: show nothing it would hide.
  const section = view === MENU || visibleTabKeys.includes(view) ? sections[view] : sections.profile;

  return (
    <div className="set-layout">
      {narrow ? null : (
        <nav className="set-nav" aria-label="Settings">
          <p>Settings</p>
          <div className="set-nav-list">
            <TabMarker active={view} axis="y" />
            {visibleTabs.map(({ key, label }) => (
              <button key={key} type="button" aria-current={view === key ? "page" : undefined} onClick={() => openTab(key)}>
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      <div className="set-panel" key={view} ref={panel}>
        {narrow && view !== MENU ? (
          <button type="button" className="product-button quiet set-back" onClick={openMenu}>
            <LuChevronLeft aria-hidden="true" />All settings
          </button>
        ) : null}
        {profileBackendOk === false && view !== MENU ? (
          <div role="alert" className="ui-notice bad">
            <span>We could not refresh your profile. Some details may be out of date.</span>
            <button type="button" className="product-button" onClick={() => syncProfileFromBackend(profile.email)}>Try again</button>
          </div>
        ) : null}
        {section()}
      </div>
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

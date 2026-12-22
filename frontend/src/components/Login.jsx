// src/components/Login.jsx
import React, { useEffect, useState } from "react";
import { useNavigate, Link } from "react-router";
import { GoogleLogin } from "@react-oauth/google";
import logo from "../assets/logo.png";
import defaultAvatar from "../assets/default-avatar.svg";
import { API_BASE, apiUrl } from "../apiBase";
import { removeLocal, writeLocal } from "../browserStorage";
import "./auth.css";

// ---- Theme ----
const BG = {
  page: "#0B0C0E",
  card: "#15171B",
  line: "#24262B",
  gold: "#F5D87E",
  goldDeep: "#D7BB66",
  text60: "rgba(255,255,255,.60)",
  text80: "rgba(255,255,255,.80)",
};

// Small input
function Input({
  type = "text",
  value,
  onChange,
  placeholder,
  onKeyDown,
  rightEl,
  autoComplete,
  label,
}) {
  return (
    <div style={{ position: "relative" }}>
      <input
        type={type}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        // Placeholder text disappears while typing and is not a reliable
        // accessible name, so every field carries its own label.
        aria-label={label || placeholder}
        autoComplete={autoComplete}
        style={{
          width: "100%",
          padding: "12px 14px",
          paddingRight: rightEl ? 54 : 14,
          borderRadius: 12,
          border: `1px solid ${BG.line}`,
          background: "#0E1013",
          color: "#fff",
          fontSize: 16,
        }}
      />
      {rightEl ? (
        <div
          style={{
            position: "absolute",
            right: 10,
            top: "50%",
            transform: "translateY(-50%)",
          }}
        >
          {rightEl}
        </div>
      ) : null}
    </div>
  );
}

function normEmail(e) {
  return (e || "").trim().toLowerCase();
}

function normalizeUserForStorage(u = {}, fallbackEmail = "") {
  return {
    email: u.email || normEmail(fallbackEmail),
    name: u.name || "",
    logo: u.logo || defaultAvatar,

    businessType: u.businessType || u.lineOfBusiness || "",
    business: u.business || u.businessName || "",
    businessName: u.businessName || u.business || "",
    location: u.location || "",

    people:
      u.people !== undefined && u.people !== null && u.people !== ""
        ? u.people
        : u.teamSize ?? "",
    teamSize:
      u.teamSize !== undefined && u.teamSize !== null && u.teamSize !== ""
        ? u.teamSize
        : u.people ?? "",

    status: u.status || "",

    stripe_connected: Boolean(u.stripe_connected),
    stripe_account_id: u.stripe_account_id || "",

    gcal_connected: Boolean(u.gcal_connected),
    gcal_calendars: Array.isArray(u.gcal_calendars) ? u.gcal_calendars : [],

    role: u.role || "",
    org_id: u.org_id || "",
    orgOwnerEmail: u.orgOwnerEmail || "",

    canInviteTeam: Boolean(u.canInviteTeam),
    canEditBusiness: Boolean(u.canEditBusiness),
    canManageBilling: Boolean(u.canManageBilling),
    platformOwner: Boolean(u.platformOwner),
    emailVerified: Boolean(u.emailVerified),
    trialActive: Boolean(u.trialActive),
    trialDaysRemaining: Number(u.trialDaysRemaining || 0),
    trialEndsAt: u.trialEndsAt || "",
    billingRequired: Boolean(u.billingRequired),
    hasBillingProfile: Boolean(u.hasBillingProfile),
    cancelAtPeriodEnd: Boolean(u.cancelAtPeriodEnd),
    paymentProblem: Boolean(u.paymentProblem),
  };
}

const CHECKOUT_UNCONFIRMED =
  "We couldn't confirm your checkout just now. Sign in to see your account.";

const CHOOSE_PLAN = {
  title: "Your data is safe.",
  body: "Choose a plan to restore your workspace and continue where you left off.",
  action: "Continue to secure checkout",
};

// What a locked-out customer needs to do next depends on why they are locked out.
function recoveryCopy({ reason, trialDays } = {}) {
  if (reason === "payment_problem") {
    return {
      title: "Your workspace and data are safe.",
      body: "Update your payment method with Stripe and sign in again to pick up where you left off.",
      action: "Update payment",
    };
  }
  if (reason === "signup_incomplete") {
    return trialDays > 0
      ? {
          title: "Your account is ready.",
          body: `Add a payment method with Stripe to start your ${trialDays}-day free trial. You pay nothing today.`,
          action: "Start free trial",
        }
      : {
          title: "Your account is ready.",
          body: "Finish checkout with Stripe to open your workspace.",
          action: "Continue to secure checkout",
        };
  }
  return CHOOSE_PLAN;
}

function persistUser(u, remember) {
  const normalized = normalizeUserForStorage(u, u?.email || "");
  writeLocal("user", JSON.stringify(normalized));
  writeLocal("userEmail", normalized.email || "");

  if (remember) {
    writeLocal("rememberEmail", normalized.email || "");
    writeLocal("rememberFlag", "1");
  } else {
    removeLocal("rememberEmail");
    writeLocal("rememberFlag", "0");
  }
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [billingState, setBillingState] = useState(null);
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [resetToken] = useState(
    () => new URLSearchParams(window.location.search).get("reset_token") || ""
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const navigate = useNavigate();

  // Authentication cookies are first-party when the public frontend and API
  // share retainai.ca. Render's temporary hostname makes the API cookie
  // cross-site and some browsers block it, even after a valid password.
  useEffect(() => {
    const host = String(window.location.hostname || "").toLowerCase();
    if (host === "retainai-prod-1-frontend.onrender.com") {
      window.location.replace(
        `https://www.retainai.ca${window.location.pathname}${window.location.search}${window.location.hash}`
      );
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    if (params.get("paid") !== "1" || !sessionId) return;

    let active = true;
    setSubmitting(true);
    setError("Confirming your checkout…");
    fetch(`${API_BASE}/api/stripe/verify?session_id=${encodeURIComponent(sessionId)}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
          throw new Error(
            data.error === "payment_not_complete"
              ? "Stripe has not completed the checkout yet. Wait a moment and refresh this page."
              : CHECKOUT_UNCONFIRMED
          );
        }
        if (!active) return;
        const account = data.user || {};
        const started = data.trialing ? "Your free trial has started." : "Your plan is active.";
        setBillingState(null);
        if (account.email) setEmail(account.email);
        if (account.emailVerified === false) {
          // Password sign-in stays closed until the address is confirmed.
          setVerificationRequired(true);
          setError(`${started} Open the verification link we sent to ${account.email}, then sign in here.`);
        } else {
          setError(`${started} Sign in to open your workspace.`);
        }
        window.history.replaceState({}, "", "/login");
      })
      .catch((verifyError) => {
        if (!active) return;
        setError(verifyError instanceof TypeError ? CHECKOUT_UNCONFIRMED : verifyError.message);
      })
      .finally(() => {
        if (active) setSubmitting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function enterWorkspace(user, fallbackEmail = "") {
    const sessionResponse = await fetch(apiUrl("session"), {
      credentials: "include",
      cache: "no-store",
    });
    const sessionData = await sessionResponse.json().catch(() => ({}));
    if (!sessionResponse.ok || !sessionData?.authenticated || !sessionData?.user) {
      throw new Error(
        "Your sign-in was accepted, but the secure session could not be verified. Open www.retainai.ca/login and try again."
      );
    }
    persistUser(
      normalizeUserForStorage(sessionData.user || user || {}, fallbackEmail),
      remember
    );
    navigate("/app", { replace: true });
  }

  // Prefill remembered email
  useEffect(() => {
    try {
      const storage = window.localStorage;
      const saved = storage.getItem("rememberEmail");
      if (saved) setEmail(saved);
      const savedFlag = storage.getItem("rememberFlag");
      if (savedFlag) setRemember(savedFlag === "1");
    } catch {
      // A blocked preference store leaves the login form at its defaults.
    }
    if (new URLSearchParams(window.location.search).get("password_reset") === "success") {
      setError("Password updated. Sign in with your new password.");
      window.history.replaceState({}, "", "/login");
    }
    const billingReturn = new URLSearchParams(window.location.search);
    if (billingReturn.get("billing") === "canceled" || billingReturn.get("canceled") === "1") {
      setError("Checkout wasn't finished and you haven't been charged. Sign in when you're ready to continue.");
      window.history.replaceState({}, "", "/login");
    } else if (billingReturn.get("billing") === "already_active") {
      setError("You already have a RetainAI plan. Sign in to open your workspace.");
      window.history.replaceState({}, "", "/login");
    } else if (billingReturn.get("account") === "deleted") {
      setError("Your workspace was deleted. Its RetainAI plan won't renew.");
      window.history.replaceState({}, "", "/login");
    }
    const emailVerification = new URLSearchParams(window.location.search).get("email_verified");
    if (emailVerification === "success") {
      setError("Email verified. You can now sign in.");
      window.history.replaceState({}, "", "/login");
    } else if (emailVerification === "invalid") {
      setError("That verification link is invalid or expired. Sign in to request another.");
      window.history.replaceState({}, "", "/login");
    }
  }, []);

  const handleForgot = async () => {
    const cleanedEmail = normEmail(email);
    if (!cleanedEmail) {
      setError("Enter your account email first.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(apiUrl("auth/password/forgot"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanedEmail }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not request a reset link.");
      setError(data.message || "Check your email for a secure reset link.");
    } catch (requestError) {
      setError(requestError.message || "Could not request a reset link.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async (event) => {
    event.preventDefault();
    setError("");
    if (newPassword.length < 12) {
      setError("Use at least 12 characters for your new password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch(apiUrl("auth/password/reset"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: resetToken, password: newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not reset your password.");
      window.location.assign("/login?password_reset=success");
    } catch (requestError) {
      setError(requestError.message || "Could not reset your password.");
      setSubmitting(false);
    }
  };

  function showBillingStep(data) {
    // Stripe may confirm the plan while sign-in is running; then nothing is owed.
    setBillingState(data.account?.reason === "plan_active" ? null : data.account || {});
    setError(data.error || "Your trial has ended. Choose a plan to restore access.");
  }

  // ---- Google OAuth handler ----
  const handleGoogleSuccess = async (credentialResponse) => {
    setSubmitting(true);
    setError("");

    try {
      const token = credentialResponse.credential;

      const res = await fetch(`${API_BASE}/api/oauth/google`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: token, remember }),
      });

      const data = await res.json();

      if (res.status === 202 && data.mfaRequired) {
        setMfaRequired(true);
        setSubmitting(false);
        return;
      }
      if (!res.ok) {
        if (res.status === 404) {
          setError("No account found for this Google email. Please sign up first.");
        } else if ((res.status === 402 || res.status === 403) && (data.code === "billing_required" || data.account)) {
          showBillingStep(data);
        } else {
          setError(data.error || "Google login failed.");
        }
        setSubmitting(false);
        return;
      }

      await enterWorkspace(data.user || {}, data.user?.email || "");
    } catch (requestError) {
      setError(requestError.message || "Google login error.");
      setSubmitting(false);
    }
  };

  // Email/password login
  async function handleLogin(e) {
    e.preventDefault();
    if (submitting) return;

    setError("");
    setBillingState(null);
    setVerificationRequired(false);

    if (!email || !password) {
      setError("All fields required.");
      return;
    }

    setSubmitting(true);

    try {
      const cleanedEmail = normEmail(email);

      const res = await fetch(`${API_BASE}/api/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanedEmail, password, remember }),
      });

      const data = await res.json();

      if (res.status === 202 && data.mfaRequired) {
        setMfaRequired(true);
        setSubmitting(false);
        return;
      }
      if (res.status === 402 && data.code === "billing_required") {
        showBillingStep(data);
        setSubmitting(false);
        return;
      }
      if (!res.ok) {
        if (res.status === 403 && data.code === "email_verification_required") {
          setVerificationRequired(true);
          setError(data.error || "Verify your email before signing in.");
          setSubmitting(false);
          return;
        }
        setError(data.error || "Login failed.");
        setSubmitting(false);
        return;
      }

      await enterWorkspace(data.user || {}, cleanedEmail);
    } catch (requestError) {
      setError(requestError.message || "Login error.");
      setSubmitting(false);
    }
  }

  async function resendVerification() {
    setSubmitting(true);
    try {
      const response = await fetch(apiUrl("auth/email/resend"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normEmail(email) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not send verification email.");
      setError(data.message || "Check your email for a new verification link.");
    } catch (requestError) {
      setError(requestError.message || "Could not send verification email.");
    } finally {
      setSubmitting(false);
    }
  }

  async function continueToCheckout() {
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(apiUrl("billing/checkout"), { method: "POST", credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("Your sign-in expired. Sign in again to continue.");
      if (!response.ok || !data.url) {
        throw new Error(data.error || "Secure checkout is temporarily unavailable.");
      }
      window.location.assign(data.url);
    } catch (checkoutError) {
      setError(checkoutError.message || "Secure checkout is temporarily unavailable.");
    } finally {
      setSubmitting(false);
    }
  }

  async function downloadLockedData() {
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(apiUrl("account/export"), { credentials: "include" });
      if (!response.ok) throw new Error("Your data could not be downloaded. Sign in again and retry.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "retainai-workspace-export.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (downloadError) {
      setError(downloadError.message || "Your data could not be downloaded.");
    } finally {
      setSubmitting(false);
    }
  }

  async function deleteLockedAccount() {
    // Google sign-in leaves the email field empty, so use the signed-in account.
    const normalizedEmail = normEmail(billingState?.email || email);
    const required = `DELETE ${normalizedEmail}`;
    const confirmation = window.prompt(
      `This permanently deletes your RetainAI account and workspace.\n\nType exactly:\n${required}`
    );
    if (confirmation === null) return;
    if (confirmation !== required) {
      setError(`Account not deleted. The confirmation must be exactly: ${required}`);
      return;
    }
    if (!window.confirm("Permanently delete this account now? This cannot be undone.")) return;

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(apiUrl("account/deletion"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_now", confirmation }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.error === "billing_cancellation_failed"
            ? "We could not safely cancel billing, so your account was not deleted. Please contact support."
            : data.error || "Account deletion could not be completed."
        );
      }
      localStorage.removeItem("user");
      localStorage.removeItem("userEmail");
      localStorage.removeItem("rememberEmail");
      localStorage.setItem("rememberFlag", "0");
      setBillingState(null);
      setPassword("");
      setEmail("");
      setError("Your account and workspace were permanently deleted. You may create a new paid account later, but the introductory trial cannot be repeated.");
    } catch (deleteError) {
      setError(deleteError.message || "Account deletion could not be completed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfa(e) {
    e.preventDefault();
    if (submitting || !mfaCode.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(apiUrl("auth/2fa/verify-login"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: mfaCode.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 402 && data.code === "billing_required") {
        setMfaRequired(false);
        setMfaCode("");
        showBillingStep(data);
        setSubmitting(false);
        return;
      }
      if (!response.ok) throw new Error(data.error || "Verification failed.");
      await enterWorkspace(data.user || {}, email);
    } catch (requestError) {
      setError(requestError.message || "Verification failed.");
      setSubmitting(false);
    }
  }

  const onEnter = (e, fn) => {
    if (e.key === "Enter") fn(e);
  };

  // ---------- UI ----------
  const recovery = recoveryCopy(billingState || {});

  return (
    <div className="auth-page auth-login-page" style={{ minHeight: "100vh", background: BG.page, color: "#fff" }}>
      {/* gold glows */}
      <div
        aria-hidden
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          zIndex: 0,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -240,
            right: -200,
            width: 900,
            height: 900,
            borderRadius: "9999px",
            filter: "blur(140px)",
            opacity: 0.2,
            background: BG.gold,
          }}
        />
        <div
          style={{
            position: "absolute",
            top: "35%",
            left: "50%",
            transform: "translateX(-50%)",
            width: "70vw",
            height: "60vh",
            borderRadius: "9999px",
            filter: "blur(120px)",
            opacity: 0.1,
            background: `linear-gradient(90deg, ${BG.gold}, transparent)`,
          }}
        />
      </div>

      {/* top bar */}
      <div
        className="auth-topbar"
        style={{
          position: "sticky",
          top: 0,
          zIndex: 5,
          background: "#0C0D10",
          borderBottom: `1px solid ${BG.line}`,
        }}
      >
        <div
          className="auth-topbar-inner"
          style={{
            maxWidth: 1120,
            margin: "0 auto",
            padding: "12px 24px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img
              src={logo}
              alt="RetainAI"
              style={{ width: 28, height: 28, borderRadius: 6 }}
            />
            <span style={{ color: BG.gold, fontWeight: 900, letterSpacing: 0.2 }}>
              RetainAI
            </span>
          </div>

          <div style={{ fontSize: 13, color: BG.text60 }}>
            New here?{" "}
            <Link
              to="/signup"
              style={{ color: BG.goldDeep, textDecoration: "underline" }}
            >
              Create account
            </Link>
          </div>
        </div>
      </div>

      {/* content */}
      <div
        className="auth-layout auth-login-layout"
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: 1120,
          margin: "0 auto",
          padding: "64px 24px",
          display: "grid",
          gridTemplateColumns: "1fr 460px",
          gap: 24,
        }}
      >
        {/* left brand card */}
        <div
          className="auth-brand-card"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 24,
            border: `1px solid ${BG.line}`,
            background:
              "radial-gradient(1200px 800px at -10% 100%, rgba(245,216,126,.12), transparent 60%), #101216",
            minHeight: 520,
          }}
        >
          <div className="auth-brand-lockup" style={{ display: "flex", alignItems: "center", gap: 18 }}>
            <img
              src={logo}
              alt="RetainAI"
              style={{
                width: 84,
                height: 84,
                borderRadius: 18,
                background: "#111",
                objectFit: "cover",
              }}
            />
            <div>
              <div
                style={{
                  fontSize: 40,
                  fontWeight: 900,
                  letterSpacing: 0.4,
                  color: BG.gold,
                }}
              >
                RetainAI
              </div>
              <div style={{ color: BG.text80, marginTop: 6, fontSize: 16 }}>
                Client relationships. Done right.
              </div>
            </div>
          </div>
        </div>

        {/* right login card */}
        <div
          className="auth-form-card auth-login-card"
          style={{
            borderRadius: 24,
            border: `1px solid ${BG.line}`,
            background: BG.card,
            padding: 28,
            minHeight: 520,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          <h2
            style={{
              color: BG.gold,
              fontWeight: 800,
              fontSize: 28,
              marginBottom: 12,
            }}
          >
            {resetToken
              ? "Choose a new password"
              : mfaRequired
                ? "Two-factor verification"
                : "Welcome back"}
          </h2>

          <form className="auth-form" onSubmit={resetToken ? handlePasswordReset : (mfaRequired ? handleMfa : handleLogin)}>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {resetToken ? (
                <>
                  <div style={{ color: BG.text80, lineHeight: 1.6 }}>
                    Use at least 12 characters. This secure link can only be used once.
                  </div>
                  <Input
                    type={showPw ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password"
                    autoComplete="new-password"
                  />
                  <Input
                    type={showPw ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    autoComplete="new-password"
                  />
                  <label style={{ color: BG.text80, fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={showPw}
                      onChange={(e) => setShowPw(e.target.checked)}
                      style={{ accentColor: BG.gold, marginRight: 8 }}
                    />
                    Show passwords
                  </label>
                </>
              ) : mfaRequired ? (
                <>
                  <div style={{ color: BG.text80, lineHeight: 1.6 }}>
                    Enter the current code from your authenticator app or one of
                    your RetainAI recovery codes to finish signing in.
                  </div>
                  <Input
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="Six-digit or recovery code"
                    autoComplete="one-time-code"
                  />
                </>
              ) : (
                <>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => onEnter(e, handleLogin)}
                placeholder="Email"
                autoComplete="username"
              />

              <Input
                type={showPw ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => onEnter(e, handleLogin)}
                placeholder="Password"
                autoComplete="current-password"
                rightEl={
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    style={{
                      fontSize: 12,
                      color: BG.text60,
                      background: "transparent",
                      border: 0,
                      cursor: "pointer",
                      minWidth: 44,
                      minHeight: 32,
                      padding: "6px 8px",
                    }}
                    aria-label={showPw ? "Hide password" : "Show password"}
                  >
                    {showPw ? "Hide" : "Show"}
                  </button>
                }
              />

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 2,
                }}
              >
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    color: BG.text80,
                    fontSize: 14,
                    whiteSpace: "nowrap",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    style={{ accentColor: BG.gold }}
                  />
                  Remember me
                </label>

                <button
                  type="button"
                  onClick={handleForgot}
                  style={{
                    color: BG.goldDeep,
                    fontSize: 14,
                    textDecoration: "underline",
                    background: "transparent",
                    border: 0,
                    cursor: "pointer",
                  }}
                >
                  Forgot password?
                </button>
              </div>
                </>
              )}

              {error && (
                <div
                  role="status"
                  style={{
                    background: "#1a1306",
                    border: "1px solid #6b4e00",
                    color: BG.gold,
                    borderRadius: 10,
                    padding: "8px 10px",
                    fontSize: 14,
                  }}
                >
                  {error}
                </div>
              )}
              {verificationRequired && (
                <button
                  type="button"
                  className="product-button"
                  onClick={resendVerification}
                  disabled={submitting}
                  style={{ width: "100%" }}
                >
                  Send a new verification email
                </button>
              )}

              {billingState && (
                <div
                  style={{
                    border: `1px solid ${BG.goldDeep}`,
                    borderRadius: 12,
                    padding: 14,
                    background: "rgba(245,216,126,.08)",
                  }}
                >
                  <strong style={{ color: BG.gold }}>{recovery.title}</strong>
                  <p style={{ color: BG.text80, margin: "8px 0 12px", lineHeight: 1.5 }}>
                    {recovery.body}
                  </p>
                  {billingState.checkoutUrl ? (
                    <a
                      href={billingState.checkoutUrl}
                      style={{
                        display: "block",
                        textAlign: "center",
                        background: BG.gold,
                        color: "#0B0B0C",
                        borderRadius: 10,
                        padding: "11px 14px",
                        fontWeight: 900,
                        textDecoration: "none",
                      }}
                    >
                      {recovery.action}
                    </a>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={continueToCheckout}
                        disabled={submitting}
                        style={{
                          width: "100%",
                          textAlign: "center",
                          background: BG.gold,
                          color: "#0B0B0C",
                          border: 0,
                          borderRadius: 10,
                          padding: "11px 14px",
                          fontWeight: 900,
                        }}
                      >
                        {submitting ? "Opening Stripe…" : recovery.action}
                      </button>
                      <small style={{ display: "block", color: BG.text60, marginTop: 10 }}>
                        {billingState.billingError || "You can review the plan and price before paying."}
                      </small>
                    </>
                  )}
                  <div
                    style={{
                      borderTop: "1px solid rgba(255,255,255,.12)",
                      marginTop: 14,
                      paddingTop: 12,
                    }}
                  >
                    <small style={{ display: "block", color: BG.text60, marginBottom: 8 }}>
                      Don't want to continue? Download your data first, or permanently delete your account and stored workspace.
                    </small>
                    <button
                      type="button"
                      onClick={downloadLockedData}
                      disabled={submitting}
                      style={{
                        width: "100%",
                        background: "transparent",
                        color: BG.text80,
                        border: "1px solid rgba(255,255,255,.24)",
                        borderRadius: 10,
                        padding: "10px 14px",
                        marginBottom: 8,
                        fontWeight: 800,
                        cursor: submitting ? "not-allowed" : "pointer",
                      }}
                    >
                      Download my data
                    </button>
                    <button
                      type="button"
                      onClick={deleteLockedAccount}
                      disabled={submitting}
                      style={{
                        width: "100%",
                        background: "transparent",
                        color: "#ff9c9c",
                        border: "1px solid rgba(255,110,110,.55)",
                        borderRadius: 10,
                        padding: "10px 14px",
                        fontWeight: 800,
                        cursor: submitting ? "not-allowed" : "pointer",
                      }}
                    >
                      Permanently delete my account
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  (resetToken
                    ? !newPassword || !confirmPassword
                    : mfaRequired ? !mfaCode.trim() : !email || !password)
                }
                style={{
                  background: BG.gold,
                  color: "#0B0B0C",
                  fontWeight: 800,
                  border: 0,
                  borderRadius: 12,
                  padding: "12px 0",
                  fontSize: 16,
                  cursor: submitting ? "not-allowed" : "pointer",
                  opacity:
                    submitting ||
                    (resetToken
                      ? !newPassword || !confirmPassword
                      : mfaRequired ? !mfaCode.trim() : !email || !password)
                      ? 0.7
                      : 1,
                }}
              >
                {submitting
                  ? (resetToken ? "Updating password…" : "Signing in…")
                  : (resetToken
                    ? "Update password"
                    : mfaRequired
                      ? "Verify code"
                      : "Login")}
              </button>

              {!resetToken && !mfaRequired && (
                <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  color: BG.text60,
                  fontWeight: 700,
                  fontSize: 14,
                  margin: "6px 0",
                }}
              >
                <div style={{ flex: 1, borderBottom: `1px solid ${BG.line}` }} />
                <span>or</span>
                <div style={{ flex: 1, borderBottom: `1px solid ${BG.line}` }} />
              </div>

              <div className="auth-google-button">
                <GoogleLogin
                  onSuccess={handleGoogleSuccess}
                  onError={() => setError("Google Login Failed")}
                  width="370"
                  shape="pill"
                  theme="filled_black"
                  text="signin_with"
                />
              </div>
                </>
              )}

              {mfaRequired && (
                <button
                  type="button"
                  onClick={() => {
                    setMfaRequired(false);
                    setMfaCode("");
                    setError("");
                  }}
                  style={{
                    color: BG.goldDeep,
                    background: "transparent",
                    border: 0,
                    cursor: "pointer",
                    fontWeight: 700,
                  }}
                >
                  Use a different account
                </button>
              )}

              <div
                style={{
                  marginTop: 8,
                  textAlign: "center",
                  color: BG.text60,
                  fontSize: 12,
                }}
              >
                We’ll never post or share without permission.
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

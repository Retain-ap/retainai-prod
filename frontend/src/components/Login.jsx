// src/components/Login.jsx
import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import defaultAvatar from "../assets/default-avatar.svg";
import { API_BASE, apiUrl } from "../apiBase";
import { removeLocal, writeLocal } from "../browserStorage";
import AuthPage, { AuthHelp, GoogleButton, PasswordInput, fieldNote, useKeepPlace } from "./AuthPage";
import usePressOnce from "./usePressOnce";

const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+$/;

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

// What the page is telling someone. `arrival` is news about how they got here.
const QUIET = { text: "" };
const problem = (text) => ({ text, tone: "bad" });
const news = (text) => ({ text, tone: "good" });
const arrived = (text, tone = "") => ({ text, tone, arrival: true });

const CHECKOUT_UNCONFIRMED =
  "We couldn't confirm your checkout just now. Sign in to see your account.";

const CHOOSE_PLAN = {
  title: "Your data is safe",
  body: "Choose a plan to restore your workspace and continue where you left off.",
  action: "Continue to secure checkout",
};

// What a locked-out customer needs to do next depends on why they are locked out.
function recoveryCopy({ reason, trialDays } = {}) {
  if (reason === "payment_problem") {
    return {
      title: "Your workspace and data are safe",
      body: "Update your payment method with Stripe and sign in again to pick up where you left off.",
      action: "Update payment",
    };
  }
  if (reason === "signup_incomplete") {
    return trialDays > 0
      ? {
          title: "Your account is ready",
          body: `Add a payment method with Stripe to start your ${trialDays}-day free trial. You pay nothing today.`,
          action: "Start free trial",
        }
      : {
          title: "Your account is ready",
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
  const [busy, setBusy] = useState(""); // which request is running, for its own button
  const submitting = Boolean(busy);
  const [notice, setNotice] = useState(QUIET);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [billingState, setBillingState] = useState(null);
  const [deleting, setDeleting] = useState(""); // "", "asking", "last" or "declined"
  const [confirmation, setConfirmation] = useState("");
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [resetToken] = useState(
    () => new URLSearchParams(window.location.search).get("reset_token") || ""
  );
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const navigate = useNavigate();
  const wanted = useLocation().state?.from; // the workspace address that asked for a log in
  useKeepPlace(busy);

  /** Say what is wrong and put the person at the field that needs it. */
  function fail(field, text) {
    setNotice({ ...problem(text), field });
    document.getElementById(field)?.focus();
  }
  const noteFor = (field, helpId) => fieldNote(notice.field === field, "login-message", helpId);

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
    setBusy("confirm");
    setNotice(arrived("Confirming your checkout…"));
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
          setNotice(arrived(`${started} Open the verification link we sent to ${account.email}, then sign in here.`, "good"));
        } else {
          setNotice(arrived(`${started} Sign in to open your workspace.`, "good"));
        }
        window.history.replaceState({}, "", "/login");
      })
      .catch((verifyError) => {
        if (!active) return;
        setNotice(arrived(verifyError instanceof TypeError ? CHECKOUT_UNCONFIRMED : verifyError.message));
      })
      .finally(() => {
        if (active) setBusy("");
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
    navigate(wanted ? `${wanted.pathname}${wanted.search}${wanted.hash}` : "/app", { replace: true });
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
      setNotice(arrived("Password updated. Sign in with your new password.", "good"));
      window.history.replaceState({}, "", "/login");
    }
    const billingReturn = new URLSearchParams(window.location.search);
    if (billingReturn.get("billing") === "canceled" || billingReturn.get("canceled") === "1") {
      setNotice(arrived("Checkout wasn't finished and you haven't been charged. Sign in when you're ready to continue."));
      window.history.replaceState({}, "", "/login");
    } else if (billingReturn.get("billing") === "already_active") {
      setNotice(arrived("You already have a RetainAI plan. Sign in to open your workspace."));
      window.history.replaceState({}, "", "/login");
    } else if (billingReturn.get("account") === "deleted") {
      setNotice(arrived("Your workspace was deleted. Its RetainAI plan won't renew."));
      window.history.replaceState({}, "", "/login");
    }
    const emailVerification = new URLSearchParams(window.location.search).get("email_verified");
    if (emailVerification === "success") {
      setNotice(arrived("Email verified. You can now sign in.", "good"));
      window.history.replaceState({}, "", "/login");
    } else if (emailVerification === "invalid") {
      setNotice(arrived("That verification link is invalid or expired. Sign in to request another.", "bad"));
      window.history.replaceState({}, "", "/login");
    }
  }, []);

  const handleForgot = async () => {
    const cleanedEmail = normEmail(email);
    if (!cleanedEmail) return fail("login-email", "Enter your account email first.");
    if (!EMAIL_SHAPE.test(cleanedEmail)) return fail("login-email", "Enter a valid email address.");
    setBusy("forgot");
    setNotice(QUIET);
    try {
      const response = await fetch(apiUrl("auth/password/forgot"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanedEmail }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not request a reset link.");
      setNotice(news(data.message || "Check your email for a secure reset link."));
    } catch (requestError) {
      setNotice(problem(requestError.message || "Could not request a reset link."));
    } finally {
      setBusy("");
    }
  };

  const handlePasswordReset = async (event) => {
    event.preventDefault();
    setNotice(QUIET);
    if (newPassword.length < 12) return fail("login-new-password", "Use at least 12 characters for your new password.");
    if (newPassword !== confirmPassword) return fail("login-confirm-password", "The passwords do not match.");
    setBusy("reset");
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
      setNotice(problem(requestError.message || "Could not reset your password."));
      setBusy("");
    }
  };

  function showBillingStep(data) {
    // Stripe may confirm the plan while sign-in is running; then nothing is owed.
    const why = data.error || "Your trial has ended. Choose a plan to restore access.";
    const active = data.account?.reason === "plan_active";
    setMfaRequired(false);
    setBillingState(active ? null : { ...data.account, why });
    setNotice(active ? arrived(why) : QUIET);
  }

  // ---- Google OAuth handler ----
  const handleGoogleSuccess = async (credentialResponse) => {
    setBusy("login");
    setNotice(QUIET);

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
        setBusy("");
        return;
      }
      if (!res.ok) {
        if (res.status === 404) {
          setNotice(problem("No account found for this Google email. Please sign up first."));
        } else if ((res.status === 402 || res.status === 403) && (data.code === "billing_required" || data.account)) {
          showBillingStep(data);
        } else {
          setNotice(problem(data.error || "Google login failed."));
        }
        setBusy("");
        return;
      }

      await enterWorkspace(data.user || {}, data.user?.email || "");
    } catch (requestError) {
      setNotice(problem(requestError.message || "Google login error."));
      setBusy("");
    }
  };

  // Email/password login
  async function handleLogin(e) {
    e.preventDefault();
    if (submitting) return;

    setNotice(QUIET);
    setBillingState(null);
    setVerificationRequired(false);

    if (!email || !password) return fail(email ? "login-password" : "login-email", "All fields required.");
    if (!EMAIL_SHAPE.test(normEmail(email))) return fail("login-email", "Enter a valid email address.");

    setBusy("login");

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
        setBusy("");
        return;
      }
      if (res.status === 402 && data.code === "billing_required") {
        showBillingStep(data);
        setBusy("");
        return;
      }
      if (!res.ok) {
        if (res.status === 403 && data.code === "email_verification_required") {
          setVerificationRequired(true);
          setNotice(problem(data.error || "Verify your email before signing in."));
          setBusy("");
          return;
        }
        setNotice(problem(data.error || "Login failed."));
        setBusy("");
        return;
      }

      await enterWorkspace(data.user || {}, cleanedEmail);
    } catch (requestError) {
      setNotice(problem(requestError.message || "Login error."));
      setBusy("");
    }
  }

  async function resendVerification() {
    setBusy("resend");
    try {
      const response = await fetch(apiUrl("auth/email/resend"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normEmail(email) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not send verification email.");
      setNotice(news(data.message || "Check your email for a new verification link."));
    } catch (requestError) {
      setNotice(problem(requestError.message || "Could not send verification email."));
    } finally {
      setBusy("");
    }
  }

  async function continueToCheckout() {
    setBusy("checkout");
    setNotice(QUIET);
    try {
      const response = await fetch(apiUrl("billing/checkout"), { method: "POST", credentials: "include" });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) throw new Error("Your sign-in expired. Sign in again to continue.");
      if (!response.ok || !data.url) {
        throw new Error(data.error || "Secure checkout is temporarily unavailable.");
      }
      window.location.assign(data.url);
    } catch (checkoutError) {
      setNotice(problem(checkoutError.message || "Secure checkout is temporarily unavailable."));
    } finally {
      setBusy("");
    }
  }

  async function downloadLockedData() {
    setBusy("download");
    setNotice(QUIET);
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
      setNotice({ ...problem(downloadError.message || "Your data could not be downloaded."), leaving: true });
    } finally {
      setBusy("");
    }
  }

  async function deleteLockedAccount(event) {
    event.preventDefault();
    if (submitting) return;
    // Google sign-in leaves the email field empty, so use the signed-in account.
    const required = `DELETE ${normEmail(billingState?.email || email)}`;
    if (confirmation.trim() !== required) {
      return fail("login-delete", `Account not deleted. The confirmation must be exactly: ${required}`);
    }
    if (deleting !== "last") {
      setNotice(QUIET);
      setDeleting("last");
      return;
    }

    setBusy("delete");
    setNotice(QUIET);
    try {
      const response = await fetch(apiUrl("account/deletion"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_now", confirmation: required }),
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
      setDeleting("");
      setConfirmation("");
      setPassword("");
      setEmail("");
      setNotice(arrived("Your account and workspace were permanently deleted. You may create a new paid account later, but the introductory trial cannot be repeated."));
    } catch (deleteError) {
      setNotice(problem(deleteError.message || "Account deletion could not be completed."));
    } finally {
      setBusy("");
    }
  }

  async function handleMfa(e) {
    e.preventDefault();
    if (submitting || !mfaCode.trim()) return;
    setBusy("login");
    setNotice(QUIET);
    try {
      const response = await fetch(apiUrl("auth/2fa/verify-login"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: mfaCode.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 402 && data.code === "billing_required") {
        setMfaCode("");
        showBillingStep(data);
        setBusy("");
        return;
      }
      if (!response.ok) throw new Error(data.error || "Verification failed.");
      await enterWorkspace(data.user || {}, email);
    } catch (requestError) {
      setNotice(problem(requestError.message || "Verification failed."));
      setBusy("");
    }
  }

  // ---------- UI ----------
  // One screen at a time: a new password, the two-factor code, an account whose
  // access has ended, or the log in form.
  const view = resetToken ? "reset" : billingState ? "ended" : mfaRequired ? "code" : "login";
  const recovery = recoveryCopy(billingState || {});
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    const target = { code: "login-code", login: "login-email" }[view] || "login-title";
    document.getElementById(target)?.focus();
  }, [view]);

  // The last question opens on the answer that deletes nothing.
  const keepAccount = useRef(null);
  const pressOnce = usePressOnce();
  useEffect(() => {
    if (deleting === "last") keepAccount.current?.focus();
  }, [deleting]);

  const title = {
    reset: "Choose a new password",
    code: "Two-factor verification",
    ended: recovery.title,
    login: "Welcome back",
  }[view];

  // News about how someone got here goes above the form; an answer to
  // something they pressed goes beside the button.
  const message = notice.text ? (
    <p id="login-message" role="status" className={`auth-message ${notice.tone || ""}`}>{notice.text}</p>
  ) : null;

  if (view === "ended") {
    const required = `DELETE ${normEmail(billingState.email || email)}`;
    const closing = deleting === "asking" || deleting === "last";
    return (
      <AuthPage>
        <h1 id="login-title" tabIndex={-1}>{title}</h1>
        {billingState.why ? <p role="status" className="auth-why">{billingState.why}</p> : null}
        <p className="auth-lead">{recovery.body}</p>
        <div className="auth-form">
          {billingState.checkoutUrl ? (
            <a href={billingState.checkoutUrl} className="product-button primary">{recovery.action}</a>
          ) : (
            <>
              <button type="button" className="product-button primary" onClick={continueToCheckout} disabled={submitting}>
                {busy === "checkout" ? "Opening Stripe…" : recovery.action}
              </button>
              {/* Pressing the button gives a newer answer than the one that came with the account. */}
              {notice.text && !notice.leaving && !closing ? null : (
                <p className="auth-hint">
                  {billingState.billingError || "You can review the plan and price before paying."}
                </p>
              )}
            </>
          )}
          {notice.leaving || closing ? null : message}
        </div>

        {closing ? (
          <form className="auth-leave auth-form" onSubmit={deleteLockedAccount} onClickCapture={pressOnce} noValidate>
            <h2>Delete your account</h2>
            {deleting === "last" ? (
              <p id="login-last-question" className="auth-why">Permanently delete this account now? This cannot be undone.</p>
            ) : (
              <>
                <p>This permanently deletes your RetainAI account and workspace. It cannot be undone.</p>
                <div className="auth-field">
                  <label htmlFor="login-delete">Type {required} to confirm</label>
                  <input
                    id="login-delete"
                    className="product-input"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck="false"
                    autoFocus
                    {...noteFor("login-delete")}
                  />
                </div>
              </>
            )}
            {message}
            <button type="submit" className="product-button danger" disabled={submitting}>
              {busy === "delete" ? "Deleting…" : "Permanently delete my account now"}
            </button>
            <button
              type="button"
              ref={keepAccount}
              className="product-button"
              disabled={submitting}
              aria-describedby={deleting === "last" ? "login-last-question" : undefined}
              onClick={() => {
                setDeleting("declined");
                setConfirmation("");
                setNotice(QUIET);
              }}
            >
              Keep my account
            </button>
          </form>
        ) : (
          <div className="auth-leave auth-form">
            <h2>Don't want to continue?</h2>
            <p>Download your data first, or permanently delete your account and stored workspace.</p>
            <button type="button" className="product-button" onClick={downloadLockedData} disabled={submitting}>
              {busy === "download" ? "Preparing your file…" : "Download my data"}
            </button>
            {notice.leaving ? message : null}
            <button
              type="button"
              className="product-button danger"
              onClick={() => {
                setNotice(QUIET);
                setDeleting("asking");
              }}
              disabled={submitting}
              autoFocus={deleting === "declined"}
            >
              Permanently delete my account
            </button>
          </div>
        )}
        {closing ? null : (
          <button
            type="button"
            className="ui-link"
            disabled={submitting}
            onClick={() => {
              setBillingState(null);
              setDeleting("");
              setPassword("");
              setNotice(QUIET);
            }}
          >
            Back to log in
          </button>
        )}
        <AuthHelp />
      </AuthPage>
    );
  }

  return (
    <AuthPage aside={view === "login" ? <><span>New here?</span> <Link to="/signup">Create account</Link></> : null}>
      <h1 id="login-title" tabIndex={-1}>{title}</h1>
      {notice.arrival ? message : null}

      <form
        className="auth-form"
        noValidate
        onSubmit={view === "reset" ? handlePasswordReset : view === "code" ? handleMfa : handleLogin}
      >
        {view === "reset" ? (
          <>
            <p id="login-reset-help" className="auth-lead">
              Use at least 12 characters. This secure link can only be used once.
            </p>
            <div className="auth-field">
              <label htmlFor="login-new-password">New password</label>
              <PasswordInput
                id="login-new-password"
                shown={showPw}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                {...noteFor("login-new-password", "login-reset-help")}
              />
            </div>
            <div className="auth-field">
              <label htmlFor="login-confirm-password">Confirm new password</label>
              <PasswordInput
                id="login-confirm-password"
                shown={showPw}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                {...noteFor("login-confirm-password")}
              />
            </div>
            <label className="auth-check">
              <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} />
              Show passwords
            </label>
          </>
        ) : view === "code" ? (
          <>
            <p className="auth-lead">
              Enter the current code from your authenticator app or one of
              your RetainAI recovery codes to finish signing in.
            </p>
            <div className="auth-field">
              <label htmlFor="login-code">Six-digit or recovery code</label>
              <input
                id="login-code"
                className="product-input ui-num"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck="false"
              />
            </div>
          </>
        ) : (
          <>
            <div className="auth-field">
              <label htmlFor="login-email">Email</label>
              <input
                id="login-email"
                className="product-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck="false"
                {...noteFor("login-email")}
              />
            </div>
            <div className="auth-field">
              <label htmlFor="login-password">Password</label>
              <PasswordInput
                id="login-password"
                shown={showPw}
                onToggle={() => setShowPw((v) => !v)}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                {...noteFor("login-password")}
              />
            </div>
            <div className="auth-options">
              <label className="auth-check">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Remember me
              </label>
              <button type="button" className="ui-link" onClick={handleForgot} disabled={submitting}>
                {busy === "forgot" ? "Sending a link…" : "Forgot password?"}
              </button>
            </div>
          </>
        )}

        {notice.arrival ? null : message}
        {verificationRequired && (
          <button type="button" className="product-button" onClick={resendVerification} disabled={submitting}>
            {busy === "resend" ? "Sending…" : "Send a new verification email"}
          </button>
        )}

        <button
          type="submit"
          className="product-button primary"
          disabled={submitting || (view === "code" && !mfaCode.trim())}
        >
          {busy === "reset"
            ? "Updating password…"
            : busy === "login"
              ? "Signing in…"
              : { reset: "Update password", code: "Verify code", login: "Log in" }[view]}
        </button>
      </form>

      {view === "login" && (
        <>
          <p className="auth-divider">or</p>
          <GoogleButton
            text="signin_with"
            onSuccess={handleGoogleSuccess}
            onError={() => setNotice(problem("Google Login Failed"))}
            missing="Google sign-in didn't load. Use your email and password."
          />
          <p className="auth-hint">We’ll never post or share without permission.</p>
        </>
      )}
      {view === "code" && (
        <button
          type="button"
          className="ui-link"
          onClick={() => {
            setMfaRequired(false);
            setMfaCode("");
            setNotice(QUIET);
          }}
        >
          Use a different account
        </button>
      )}
      {view === "reset" && <a className="auth-back" href="/login">Back to log in</a>}
    </AuthPage>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { jwtDecode } from "jwt-decode";
import { API_BASE } from "../apiBase";
import { PRIVACY_VERSION, TERMS_VERSION } from "../policyVersions";
import { cad, forgetScanRecap, scanRecapFromSearch, signupPathWithoutTotals } from "../scanHandoff";
import AuthPage, { AuthHelp, GoogleButton, PasswordInput, fieldNote, useKeepPlace } from "./AuthPage";
import "./signup.css";

const EMAIL_STEPS = ["email", "password", "name", "review"];
const GOOGLE_STEPS = ["email", "name", "review"];
const STEP_ENTRY = "signupStep"; // in history.state: how many steps in this entry is
const STEP_NAMES = { email: "your email", password: "your password", name: "your name", review: "review your trial" };
const BILLING_PATH = "Settings\u00a0→\u00a0Billing"; // kept on one row
const PASSWORD_HELP = "Use 12 or more characters with uppercase and lowercase letters, a number, and a symbol.";

const entryStep = () => window.history.state?.[STEP_ENTRY] || 0;

function validPassword(value) {
  return value.length >= 12 && value.length <= 256 && /[a-z]/.test(value)
    && /[A-Z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value);
}

/** How far along, drawn as a visit line: done, next, and what is still to come. */
function StepLine({ at, of }) {
  return (
    <div className="signup-line" aria-hidden="true" style={{ "--at": at / (of - 1) }}>
      <i className="signup-line-done" />
      {Array.from({ length: of }, (_, index) => (
        <i key={`${of}-${index}`} className={`signup-line-mark${index < at ? " is-done" : ""}`} style={{ left: `${(index / (of - 1)) * 100}%` }} />
      ))}
      <span><i className="signup-line-now" /></span>
    </div>
  );
}

export default function Signup() {
  const [scanRecap] = useState(() => (typeof window === "undefined" ? null : scanRecapFromSearch(window.location.search)));
  const [step, setStep] = useState("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [googleCredential, setGoogleCredential] = useState("");
  const chosenGoogle = useRef(""); // for Forward, after Back to the email step
  const [agreedFor, setAgreedFor] = useState(""); // the account the box was ticked for
  const [error, setError] = useState("");
  const [wrong, setWrong] = useState(""); // the step whose field the error is about
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef(false);
  const previousStep = useRef(step);
  const steps = googleCredential ? GOOGLE_STEPS : EMAIL_STEPS;
  const position = steps.indexOf(step);
  // Another email or Google account, or a password in place of Google, has to agree again.
  const account = `${googleCredential ? "google" : "email"}:${email.trim().toLowerCase()}`;
  const agree = agreedFor === account;
  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) && email.trim().length <= 320;
  const validName = Boolean(name.trim()) && name.trim().length <= 120;
  const noteFor = (field, helpId) => fieldNote(wrong === field, "signup-error", helpId);
  useKeepPlace(submitting);

  useEffect(() => {
    // Links made before Dec 2026 carried the scan's totals in the query string.
    // Drop them from the address bar and history; the recap never reads them.
    const cleaned = signupPathWithoutTotals(window.location.pathname, window.location.search);
    if (cleaned) window.history.replaceState(window.history.state, "", `${cleaned}${window.location.hash || ""}`);
  }, []);

  useEffect(() => {
    if (previousStep.current !== step) document.getElementById(`signup-${step}`)?.focus();
    previousStep.current = step;
  }, [step]);

  // Every step has its own history entry, so the browser's Back and Forward
  // move between them. What was typed is kept here, never in the entry.
  const ownStep = useRef(false);
  function moved() {
    const wanted = entryStep();
    const own = ownStep.current;
    ownStep.current = false;
    if (own || wanted === position) return;
    if (pending.current) {
      window.history.go(position - wanted);
      return;
    }
    const google = googleCredential || chosenGoogle.current;
    const filled = { email: validEmail, password: validPassword(password), name: validName };
    const flow = google ? GOOGLE_STEPS : EMAIL_STEPS;
    const furthest = flow.findIndex((at) => !filled[at]);
    if (wanted > furthest) {
      window.history.go(furthest - wanted);
      return;
    }
    setGoogleCredential(wanted ? google : "");
    changeStep(flow[wanted]);
  }
  useEffect(() => {
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  });
  // Reloaded, or opened again: nothing is filled in, so it starts at the first step's entry.
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current && entryStep()) window.history.go(-entryStep());
    arrived.current = true;
  }, []);

  function goOn(next) {
    changeStep(next);
    window.history.pushState({ ...window.history.state, [STEP_ENTRY]: position + 1 }, "");
  }

  /** The page is at an earlier step already; the browser's history follows. */
  function followBackTo(at) {
    const by = entryStep() - steps.indexOf(at);
    if (by <= 0) return;
    ownStep.current = true;
    window.history.go(-by);
  }

  /** Say what is wrong and put the person at the field that needs it. */
  function fail(at, text) {
    setStep(at);
    followBackTo(at);
    setError(text);
    setWrong(at);
    document.getElementById(at === "review" ? "signup-agree" : `signup-${at}`)?.focus();
  }

  function changeStep(next) {
    setError("");
    setWrong("");
    setStep(next);
  }

  function handleGoogleSuccess(response) {
    try {
      const credential = response.credential;
      const preview = jwtDecode(credential);
      if (!preview.email) throw new Error("Missing email");
      // This is a form preview. The server verifies the signed token, audience,
      // issuer and verified email before it creates any account.
      setGoogleCredential(credential);
      chosenGoogle.current = credential;
      setEmail(preview.email);
      setName(preview.name || "");
      setPassword("");
      goOn("name");
    } catch {
      setError("Google sign-up did not finish. Try again or use your email.");
    }
  }

  function back() {
    const previous = steps[position - 1];
    if (previous === "email") setGoogleCredential("");
    changeStep(previous);
    followBackTo(previous);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (pending.current) return;
    setError("");
    setWrong("");
    if (!validEmail) return fail("email", "Enter a valid email address.");
    if (step === "email") {
      chosenGoogle.current = "";
      return goOn("password");
    }
    if (!googleCredential && !validPassword(password)) return fail("password", PASSWORD_HELP);
    if (step === "password") return goOn("name");
    if (!validName) return fail("name", "Enter your name (120 characters or fewer).");
    if (step === "name") return goOn("review");
    if (!agree) return fail("review", "Please agree to the Terms and Privacy Policy.");

    pending.current = true;
    setSubmitting(true);
    try {
      const response = await fetch(`${API_BASE}/api/auth/signup`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          name: name.trim(),
          ...(googleCredential ? { googleCredential } : { password }),
          termsAccepted: agree,
          termsVersion: TERMS_VERSION,
          privacyVersion: PRIVACY_VERSION,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === "google_token_invalid") {
          setGoogleCredential("");
          chosenGoogle.current = "";
          setStep("email");
          followBackTo("email");
        }
        setError(data.error || "We could not create your account. Please try again.");
        return;
      }
      if (!data.checkoutUrl) throw new Error("checkout_missing");
      forgetScanRecap();
      window.location.assign(data.checkoutUrl);
    } catch {
      setError("We could not open checkout. Please try again. Your trial starts only after checkout is complete.");
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AuthPage
      aside={<><span>Already have an account?</span> <Link to="/login">Log in</Link></>}
      note="Example clients. RetainAI works out each person's usual gap from their past visits and shows who has gone past it. You decide who to message."
    >
      <h1 id="signup-title">Start your 14-day trial</h1>
      {scanRecap && (
        <p className="auth-message" role="note">
          {scanRecap.sample ? "You tried the sample salon. After setup, you can import your own customers." : <>
            {scanRecap.lapsed
              ? <>Your scan found <b>{scanRecap.lapsed} {scanRecap.lapsed === 1 ? "regular" : "regulars"}</b> worth <b>{cad(scanRecap.value)} a year</b>.</>
              : <>Your scan is ready to act on.</>}{" "}
            You can download the win-back list from your scan and import it after setup.
          </>}
        </p>
      )}
      <p className="signup-progress" aria-live="polite">Step {position + 1} of {steps.length}: {STEP_NAMES[step]}</p>
      <StepLine at={position} of={steps.length} />
      <form onSubmit={handleSubmit} noValidate aria-labelledby="signup-title">
        <fieldset className="auth-form" disabled={submitting}>
          <div className="signup-step" key={step}>
            {step === "email" && <>
              <GoogleButton
                text="signup_with"
                onSuccess={handleGoogleSuccess}
                onError={() => setError("Google sign-up did not finish. Try again or use your email.")}
                missing="Google sign-up didn't load."
              />
              <p className="auth-divider">or use your email</p>
              <div className="auth-field">
                <label htmlFor="signup-email">Email address</label>
                <input id="signup-email" className="product-input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck="false" required maxLength={320} value={email} onChange={(event) => { setEmail(event.target.value); setGoogleCredential(""); chosenGoogle.current = ""; }} placeholder="you@business.com" {...noteFor("email", "signup-email-help")} />
                <p id="signup-email-help" className="auth-hint">Use the email you want to sign in with.</p>
              </div>
            </>}
            {step === "password" && (
              <div className="auth-field">
                <label htmlFor="signup-password">Create a password</label>
                <PasswordInput id="signup-password" shown={showPassword} onToggle={() => setShowPassword(!showPassword)} autoComplete="new-password" required minLength={12} maxLength={256} value={password} onChange={(event) => setPassword(event.target.value)} {...noteFor("password", wrong === "password" ? "" : "signup-password-help")} />
                {/* The error is the same sentence, so it takes the help's place. */}
                {wrong === "password" ? null : <p id="signup-password-help" className="auth-hint">{PASSWORD_HELP}</p>}
              </div>
            )}
            {step === "name" && <>
              {googleCredential && <p className="signup-identity">Using Google: <strong>{email}</strong></p>}
              <div className="auth-field">
                <label htmlFor="signup-name">Your name</label>
                <input id="signup-name" className="product-input" autoComplete="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} {...noteFor("name", "signup-name-help")} />
                <p id="signup-name-help" className="auth-hint">Business name, location, team size and your photo can wait until you’re inside.</p>
              </div>
            </>}
            {step === "review" && <>
              <p className="signup-identity">Your account: <strong>{email}</strong></p>
              <div className="signup-terms">
                <h2 id="signup-review" tabIndex={-1}>Full workspace for 14 days</h2>
                <p><strong>C$20 per month after your trial, plus applicable taxes.</strong> Confirm your total at checkout.</p>
                <p>A payment method is required and kept on file by Stripe. Your trial starts after checkout. Cancel in {BILLING_PATH} before it ends to avoid the subscription charge.</p>
                <p>The trial is available once per customer. If you have already used it, checkout shows the subscription charge before you confirm.</p>
                <p>After checkout, sign in and complete your business profile in Settings. You can import contacts and explore your workspace right away.</p>
                {!googleCredential && <p>We’ll also send a link to verify your email.</p>}
              </div>
              <label className="signup-consent">
                <input id="signup-agree" type="checkbox" checked={agree} onChange={(event) => setAgreedFor(event.target.checked ? account : "")} {...noteFor("review")} />
                <span>I agree to the <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer">Terms</Link> and <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer">Privacy Policy</Link>.</span>
              </label>
            </>}
          </div>
          {error && <p id="signup-error" className="auth-message bad" role="alert">{error}</p>}
          <div className="signup-actions">
            {position > 0 && <button type="button" className="product-button" onClick={back}>Back</button>}
            <button type="submit" className="product-button primary">{submitting ? "Opening secure checkout…" : step === "review" ? "Continue to Stripe checkout" : "Continue"}</button>
          </div>
        </fieldset>
      </form>
      {step !== "review" && <p className="signup-billing-note">C$20/month plus applicable taxes after 14 days. Payment method required at Stripe checkout. Cancel anytime in {BILLING_PATH}.</p>}
      <AuthHelp />
    </AuthPage>
  );
}

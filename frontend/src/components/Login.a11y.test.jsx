import fs from "node:fs";
import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import Login from "./Login";

vi.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }) => children,
  GoogleLogin: ({ onSuccess }) => (
    <button type="button" onClick={() => onSuccess({ credential: "fixture-credential" })}>
      Sign in with Google
    </button>
  ),
}));

beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
});
afterEach(() => { delete global.fetch; });

test("the sign-in fields have accessible names and the password toggle names its action", async () => {
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  const email = await screen.findByLabelText("Email");
  expect(email).toHaveAttribute("type", "email");
  const password = screen.getByLabelText("Password");
  expect(password).toHaveAttribute("type", "password");

  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
  expect(screen.getByRole("button", { name: "Hide password" })).toBeInTheDocument();
});

test.each([
  ["password", "/api/login"],
  ["Google", "/api/oauth/google"],
])("%s sign-in explains both two-factor options", async (method, endpoint) => {
  global.fetch.mockResolvedValueOnce({
    ok: true, status: 202, json: async () => ({ mfaRequired: true }),
  });
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);

  if (method === "password") {
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "member@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fixture-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Log in", exact: true }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  }

  const code = await screen.findByRole("textbox", { name: "Six-digit or recovery code" });
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining(endpoint), expect.objectContaining({ method: "POST" }));
  expect(screen.getByText("Enter the current code from your authenticator app or one of your RetainAI recovery codes to finish signing in.")).toBeInTheDocument();
  expect(code).toHaveAttribute("autocomplete", "one-time-code");
  expect(screen.getByRole("button", { name: "Verify code" })).toBeDisabled();
});

const lockedAccount = (error, account) => ({
  ok: false, status: 402,
  json: async () => ({ error, code: "billing_required", account: { email: "owner@salon.test", checkoutUrl: "https://checkout.stripe.com/c/pay/test", ...account } }),
});

test.each([
  ["a failed payment", { reason: "payment_problem", checkoutUrl: "https://billing.stripe.com/session/test" }, "Update payment", /Update your payment method with Stripe/],
  ["an unfinished signup", { reason: "signup_incomplete", trialDays: 14 }, "Start free trial", /start your 14-day free trial. You pay nothing today/],
  ["an unfinished signup with no trial left", { reason: "signup_incomplete", trialDays: 0 }, "Continue to secure checkout", /Finish checkout with Stripe/],
  ["an ended trial", { reason: "trial_ended" }, "Continue to secure checkout", /Choose a plan to restore your workspace/],
])("a customer locked out by %s sees the step that fixes it", async (_name, account, action, explanation) => {
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  global.fetch.mockResolvedValueOnce(lockedAccount("Why it is locked.", account));
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));

  const link = await screen.findByRole("link", { name: action });
  expect(link).toHaveAttribute("href", account.checkoutUrl || "https://checkout.stripe.com/c/pay/test");
  expect(screen.getByText(explanation)).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Why it is locked.");
});

test("a locked customer with two-factor sees the payment step after their code", async () => {
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  global.fetch.mockResolvedValueOnce({ ok: true, status: 202, json: async () => ({ mfaRequired: true }) });
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Six-digit or recovery code" }), { target: { value: "123456" } });
  global.fetch.mockResolvedValueOnce(lockedAccount("Your trial has ended.", { reason: "trial_ended" }));
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  expect(await screen.findByRole("link", { name: "Continue to secure checkout" })).toBeInTheDocument();
});

test("a plan confirmed during sign-in is not offered another checkout", async () => {
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  global.fetch.mockResolvedValueOnce(lockedAccount("Your plan is active. Sign in again to open your workspace.", { reason: "plan_active", checkoutUrl: null }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Your plan is active.");
  expect(screen.queryByRole("button", { name: /checkout|trial|payment/i })).not.toBeInTheDocument();
});

test("a locked-out Google customer can download their data and delete the right account", async () => {
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  global.fetch.mockResolvedValueOnce(lockedAccount("Your trial has ended.", { reason: "trial_ended" }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));

  fireEvent.click(await screen.findByRole("button", { name: "Download my data" }));
  await waitFor(() => expect(global.fetch).toHaveBeenLastCalledWith(expect.stringContaining("/api/account/export"), expect.objectContaining({ credentials: "include" })));

  await waitFor(() => expect(screen.getByRole("button", { name: "Permanently delete my account" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account" }));
  const phrase = screen.getByLabelText("Type DELETE owner@salon.test to confirm");
  const calls = global.fetch.mock.calls.length;

  // The wrong phrase deletes nothing.
  fireEvent.change(phrase, { target: { value: "DELETE someone@else.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account now" }));
  expect(screen.getByText("Account not deleted. The confirmation must be exactly: DELETE owner@salon.test")).toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(calls);

  // The right phrase asks one last question, starting on the way out of it.
  const lastQuestion = "Permanently delete this account now? This cannot be undone.";
  const typePhrase = () => {
    fireEvent.change(screen.getByLabelText("Type DELETE owner@salon.test to confirm"), { target: { value: "DELETE owner@salon.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account now" }));
  };
  typePhrase();
  expect(screen.getByText(lastQuestion)).toBeInTheDocument();
  const keep = screen.getByRole("button", { name: "Keep my account" });
  expect(keep).toHaveFocus();
  expect(keep).toHaveAccessibleDescription(lastQuestion);
  // The second half of a double-click does not answer it.
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account now" }), { detail: 2 });
  fireEvent.click(keep);
  expect(screen.queryByText(lastQuestion)).not.toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledTimes(calls);

  global.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true }) });
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account" }));
  typePhrase();
  expect(global.fetch).toHaveBeenCalledTimes(calls);
  fireEvent.click(screen.getByRole("button", { name: "Permanently delete my account now" }));
  expect(await screen.findByText(/Your account and workspace were permanently deleted/)).toBeInTheDocument();
  expect(JSON.parse(global.fetch.mock.calls[calls][1].body)).toEqual({ action: "delete_now", confirmation: "DELETE owner@salon.test" });
});

test.each([
  ["?billing=canceled", /haven't been charged/],
  ["?canceled=1", /haven't been charged/],
  ["?billing=already_active", /already have a RetainAI plan/],
  ["?account=deleted", /workspace was deleted/],
])("returning with %s is explained", async (query, message) => {
  window.history.replaceState({}, "", `/login${query}`);
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  expect(await screen.findByRole("status")).toHaveTextContent(message);
  expect(window.location.search).toBe("");
});

describe("returning from a finished checkout", () => {
  const finish = async (response) => {
    window.history.replaceState({}, "", "/login?paid=1&session_id=cs_test_1");
    global.fetch.mockResolvedValueOnce(response);
    render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("Confirming"));
    return screen.getByRole("status");
  };
  const done = (body) => ({ ok: true, status: 200, json: async () => ({ ok: true, ...body }) });

  test("a new trial customer is told to verify their email before signing in", async () => {
    const notice = await finish(done({ trialing: true, user: { email: "new@salon.test", emailVerified: false } }));
    expect(notice).toHaveTextContent("Your free trial has started. Open the verification link we sent to new@salon.test, then sign in here.");
    expect(screen.getByLabelText("Email")).toHaveValue("new@salon.test");
    expect(screen.getByRole("button", { name: "Send a new verification email" })).toBeInTheDocument();
  });

  test("a verified customer who paid can sign straight in", async () => {
    const notice = await finish(done({ trialing: false, user: { email: "back@salon.test", emailVerified: true } }));
    expect(notice).toHaveTextContent("Your plan is active. Sign in to open your workspace.");
    expect(screen.queryByRole("button", { name: "Send a new verification email" })).not.toBeInTheDocument();
  });

  test("an error code from the server is never shown to the customer", async () => {
    const notice = await finish({ ok: false, status: 502, json: async () => ({ ok: false, error: "verification_unavailable" }) });
    expect(notice).toHaveTextContent("We couldn't confirm your checkout just now. Sign in to see your account.");
  });
});

test("an error names the field it is about, and the keyboard keeps its place", async () => {
  localStorage.clear(); // no remembered address
  window.history.replaceState({}, "", "/login");
  render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
  const email = screen.getByLabelText("Email");
  const login = screen.getByRole("button", { name: "Log in" });

  fireEvent.click(login);
  expect(email).toHaveFocus();
  expect(email).toHaveAttribute("aria-invalid", "true");
  expect(email).toHaveAccessibleDescription("All fields required.");

  fireEvent.change(email, { target: { value: "not an address" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fixture-password" } });
  fireEvent.click(login);
  expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  expect(global.fetch).not.toHaveBeenCalled();

  // The browser drops focus from a button while it is disabled.
  fireEvent.change(email, { target: { value: "member@example.test" } });
  let answer;
  global.fetch.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  login.focus();
  fireEvent.click(login);
  expect(login).toBeDisabled();
  login.blur();
  answer({ ok: false, status: 401, json: async () => ({ error: "Wrong password." }) });
  await waitFor(() => expect(login).toHaveFocus());
  expect(screen.getByRole("status")).toHaveTextContent("Wrong password.");
  expect(email).not.toHaveAttribute("aria-invalid");
});

test("Remember me stays together with a touch-sized label", () => {
  const style = document.createElement("style");
  style.textContent = fs.readFileSync("src/components/auth.css", "utf8");
  document.head.appendChild(style);
  try {
    render(<MemoryRouter initialEntries={["/login"]}><Login /></MemoryRouter>);
    const checkbox = screen.getByRole("checkbox",{name:"Remember me"});
    const label = getComputedStyle(screen.getByText("Remember me"));
    expect(getComputedStyle(checkbox).width).not.toBe("100%");
    expect(label.whiteSpace).toBe("nowrap");
    expect(label.minHeight).toBe("44px");
  } finally { style.remove(); }
});

test.each([
  ["a link into the workspace", { from: { pathname: "/app", search: "?section=calendar&capture=1", hash: "" } }, "/app?section=calendar&capture=1"],
  ["the log in page itself", null, "/app"],
])("someone who came by %s lands there after logging in", async (_name, state, landing) => {
  const Workspace = () => { const { pathname, search } = useLocation(); return <p>{`Opened ${pathname}${search}`}</p>; };
  render(
    <MemoryRouter initialEntries={[{ pathname: "/login", state }]}>
      <Routes><Route path="/login" element={<Login />} /><Route path="/app" element={<Workspace />} /></Routes>
    </MemoryRouter>
  );
  global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ authenticated: true, user: { email: "owner@salon.test" } }) });
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  expect(await screen.findByText(`Opened ${landing}`)).toBeInTheDocument();
});

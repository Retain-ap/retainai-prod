import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Signup from "./Signup";
import pressBack from "./pressBack";
import { PRIVACY_VERSION, TERMS_VERSION } from "../policyVersions";

vi.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }) => children,
  GoogleLogin: ({ onSuccess }) => <button type="button" onClick={() => onSuccess({ credential: "signed-google-token" })}>Sign up with Google</button>,
}));
const google = vi.hoisted(() => ({ email: "google@example.com" }));
vi.mock("jwt-decode", () => ({ jwtDecode: () => ({ email: google.email, name: "Google Sample" }) }));

const originalFetch = global.fetch;
const originalLocation = window.location;

beforeEach(() => {
  google.email = "google@example.com";
  global.fetch = vi.fn();
  localStorage.clear();
  delete window.location;
  window.location = { ...originalLocation, assign: vi.fn() };
});
afterEach(() => { global.fetch = originalFetch; window.location = originalLocation; });

function openSignup() {
  render(<MemoryRouter><Signup /></MemoryRouter>);
}
function emailReview() {
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "member@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "Safe example 123!" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Sample Owner" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

test("email signup has four steps and defers all business questions until after sign-in", async () => {
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ checkoutUrl: "https://checkout.stripe.com/test-only" }) });
  openSignup();
  expect(screen.getByText(/Step 1 of 4/)).toBeInTheDocument();
  expect(screen.getByLabelText("Email address")).toHaveAttribute("inputmode", "email");
  expect(screen.getByRole("button", { name: "Sign up with Google" })).toBeInTheDocument();
  emailReview();
  expect(screen.getByText(/Step 4 of 4/)).toBeInTheDocument();
  expect(screen.getByText(/A payment method is required and kept on file by Stripe/)).toBeInTheDocument();
  expect(screen.getByText(/Cancel in Settings → Billing before it ends/)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Continue to Stripe checkout" }));
  await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith("https://checkout.stripe.com/test-only"));
  const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(payload).toEqual({ email: "member@example.com", password: "Safe example 123!", name: "Sample Owner", termsAccepted: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
  expect(localStorage.getItem("user")).toBeNull();
});

test("email and password validation remain visible before advancing", () => {
  openSignup();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address");
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "member@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByLabelText("Create a password")).toHaveAttribute("autocomplete", "new-password");
  fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "short" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByRole("alert")).toHaveTextContent("12 or more characters");
  expect(screen.getByText(/Step 2 of 4/)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});

test("the password rules are said once, as help and then as the error", () => {
  openSignup();
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "member@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  const password = screen.getByLabelText("Create a password");
  expect(password).toHaveAccessibleDescription(/12 or more characters/);
  expect(password).not.toHaveAttribute("aria-invalid");
  fireEvent.change(password, { target: { value: "short" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getAllByText(/12 or more characters/)).toHaveLength(1);
  expect(password).toHaveAccessibleDescription(/12 or more characters/);
  expect(password).toHaveAttribute("aria-invalid", "true");
});

test("a final review cannot submit without explicit terms consent", () => {
  openSignup();
  emailReview();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Continue to Stripe checkout" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Please agree to the Terms and Privacy Policy");
  expect(global.fetch).not.toHaveBeenCalled();
});

describe("the agreement belongs to the account it was given for", () => {
  const press = (name) => fireEvent.click(screen.getByRole("button", { name }));
  const agreed = () => screen.getByRole("checkbox").checked;

  test("another email has to agree again, and the same one does not", () => {
    openSignup();
    emailReview();
    fireEvent.click(screen.getByRole("checkbox"));
    ["Back", "Back", "Back", "Continue", "Continue", "Continue"].forEach(press);
    expect(agreed()).toBe(true);
    ["Back", "Back", "Back"].forEach(press);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "other@example.com" } });
    ["Continue", "Continue", "Continue"].forEach(press);
    expect(screen.getByText("other@example.com")).toBeInTheDocument();
    expect(agreed()).toBe(false);
    press("Continue to Stripe checkout");
    expect(screen.getByRole("alert")).toHaveTextContent("Please agree to the Terms and Privacy Policy");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("another Google account, or a password in place of Google, has to agree again", () => {
    openSignup();
    ["Sign up with Google", "Continue"].forEach(press);
    fireEvent.click(screen.getByRole("checkbox"));
    ["Back", "Back"].forEach(press);
    google.email = "second@example.com";
    ["Sign up with Google", "Continue"].forEach(press);
    expect(screen.getByText("second@example.com")).toBeInTheDocument();
    expect(agreed()).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    ["Back", "Back", "Continue"].forEach(press);
    fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "Safe example 123!" } });
    ["Continue", "Continue"].forEach(press);
    expect(screen.getByText("second@example.com")).toBeInTheDocument();
    expect(agreed()).toBe(false);
  });
});

test("Google signup skips password and submits the signed credential for server verification", async () => {
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ checkoutUrl: "https://checkout.stripe.com/google-test" }) });
  openSignup();
  fireEvent.click(screen.getByRole("button", { name: "Sign up with Google" }));
  expect(screen.getByText(/Step 2 of 3/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Create a password")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Your name")).toHaveValue("Google Sample");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Continue to Stripe checkout" }));
  await waitFor(() => expect(window.location.assign).toHaveBeenCalled());
  const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(payload.googleCredential).toBe("signed-google-token");
  expect(payload.password).toBeUndefined();
  expect(payload.termsAccepted).toBe(true);
});

test("an expired or rejected Google credential returns to account selection", async () => {
  global.fetch.mockResolvedValue({ ok: false, json: async () => ({ code: "google_token_invalid", error: "Choose your Google account again." }) });
  openSignup();
  fireEvent.click(screen.getByRole("button", { name: "Sign up with Google" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Continue to Stripe checkout" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose your Google account again");
  expect(screen.getByRole("button", { name: "Sign up with Google" })).toBeInTheDocument();
  expect(window.location.assign).not.toHaveBeenCalled();
});

test("Back keeps entered details but switching away from Google requires an email password", () => {
  openSignup();
  fireEvent.click(screen.getByRole("button", { name: "Sign up with Google" }));
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "email@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByLabelText("Create a password")).toBeInTheDocument();
  expect(screen.getByText(/Step 2 of 4/)).toBeInTheDocument();
});

test("a missing checkout response never signs the visitor into a fabricated local account", async () => {
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({}) });
  openSignup();
  emailReview();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Continue to Stripe checkout" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We could not open checkout");
  expect(window.location.assign).not.toHaveBeenCalled();
  expect(localStorage.getItem("user")).toBeNull();
});

test("shows what a free scan found when signup comes from the scan in the same tab", () => {
  sessionStorage.setItem("retainai.scanRecap", JSON.stringify({ lapsed: 11, value: 11440 }));
  window.location = { ...window.location, pathname: "/signup", search: "?from=scan", hash: "" };
  openSignup();
  expect(screen.getByRole("note")).toHaveTextContent("Your scan found 11 regulars worth $11,440 a year.");
  sessionStorage.clear();
});

test("shows a recap without figures and strips legacy totals from the address bar", () => {
  sessionStorage.clear();
  const replaceState = vi.spyOn(window.history, "replaceState");
  window.location = { ...window.location, pathname: "/signup", search: "?from=scan&lapsed=11&value=11440", hash: "" };
  openSignup();
  const note = screen.getByRole("note");
  expect(note).toHaveTextContent("Your scan is ready to act on.");
  expect(note).not.toHaveTextContent("11,440");
  expect(replaceState.mock.calls.at(-1)[2]).toBe("/signup?from=scan");
  replaceState.mockRestore();
});

test("shows no scan recap for an ordinary signup", () => {
  window.location = { ...window.location, search: "" };
  openSignup();
  expect(screen.queryByRole("note")).not.toBeInTheDocument();
});

test("distinguishes sample bookings from the visitor’s own customers even if an older recap exists", () => {
  sessionStorage.setItem("retainai.scanRecap", JSON.stringify({ lapsed: 11, value: 11440 }));
  window.location = { ...window.location, search: "?from=sample" };
  openSignup();
  expect(screen.getByRole("note")).toHaveTextContent("You tried the sample salon");
  expect(screen.getByRole("note")).not.toHaveTextContent("11,440");
  sessionStorage.clear();
});

describe("the browser's Back and Forward", () => {
  beforeEach(() => window.history.pushState({}, "", "/signup"));

  test("move one step at a time, and everything typed is still there", async () => {
    openSignup();
    emailReview();
    fireEvent.click(screen.getByRole("checkbox"));
    await pressBack();
    expect(screen.getByLabelText("Your name")).toHaveValue("Sample Owner");
    await pressBack();
    expect(screen.getByLabelText("Create a password")).toHaveValue("Safe example 123!");
    await pressBack();
    expect(screen.getByLabelText("Email address")).toHaveValue("member@example.com");
    await pressBack(1);
    expect(screen.getByText(/Step 2 of 4/)).toBeInTheDocument();
    await pressBack(2);
    expect(screen.getByText(/Step 4 of 4/)).toBeInTheDocument();
    expect(JSON.stringify(window.history.state)).not.toMatch(/member@|Safe example|Sample/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("agree with the page's own Back button", async () => {
    openSignup();
    emailReview();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await pressBack();
    expect(screen.getByLabelText("Create a password")).toBeInTheDocument();
  });

  test("bring back the Google account that was chosen, which still skips the password", async () => {
    openSignup();
    fireEvent.click(screen.getByRole("button", { name: "Sign up with Google" }));
    await pressBack();
    expect(screen.getByRole("button", { name: "Sign up with Google" })).toBeInTheDocument();
    await pressBack(1);
    expect(screen.getByText(/Step 2 of 3/)).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toHaveValue("Google Sample");
  });

  test("Forward never goes past a step that is no longer filled in", async () => {
    openSignup();
    emailReview();
    await pressBack(-2);
    fireEvent.change(screen.getByLabelText("Create a password"), { target: { value: "short" } });
    await pressBack(2);
    expect(screen.getByLabelText("Create a password")).toHaveValue("short");
  });
});

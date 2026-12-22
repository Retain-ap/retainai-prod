import fs from "node:fs";
import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import Login from "./Login";

vi.mock("@react-oauth/google", () => ({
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
    fireEvent.click(screen.getByRole("button", { name: "Login", exact: true }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  }

  const code = await screen.findByRole("textbox", { name: "Six-digit or recovery code" });
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining(endpoint), expect.objectContaining({ method: "POST" }));
  expect(screen.getByText("Enter the current code from your authenticator app or one of your RetainAI recovery codes to finish signing in.")).toBeInTheDocument();
  expect(code).toHaveAttribute("autocomplete", "one-time-code");
  expect(screen.getByRole("button", { name: "Verify code" })).toBeDisabled();
});

test("Remember me stays together with a touch-sized label", () => {
  const style = document.createElement("style");
  style.textContent = fs.readFileSync("src/retainai-ui.css", "utf8");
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

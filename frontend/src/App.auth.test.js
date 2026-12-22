import { vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import App from "./App";

vi.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }) => <div data-testid="google-script">{children}</div>,
  GoogleLogin: () => null,
}));

vi.mock("./components/CrmDashboard", () => ({
  __esModule: true,
  default: ({ authenticatedUser }) => (
    <div>
      <span>{authenticatedUser?.email || "Missing verified session"}</span>
      <span>{authenticatedUser?.platformOwner ? "Owner console enabled" : "Standard workspace"}</span>
    </div>
  ),
}));

const originalFetch = global.fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/app?section=owner");
});

afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
  sessionStorage.clear();
});

test.each(["/login", "/app"])("opens the verified workspace from %s with storage denied before startup", async (path) => {
  const user = { email: "fixture@example.test" };
  let signedIn = path === "/app";
  global.fetch = vi.fn(async (url) => {
    if (url.endsWith("/api/login")) signedIn = true;
    if (url.endsWith("/api/owner/access")) {
      return { ok: true, json: async () => ({ allowed: false }) };
    }
    return { ok: true, status: 200, json: async () => ({ authenticated: signedIn, user }) };
  });
  window.history.replaceState({}, "", path);
  const denied = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  try {
    render(<App />);
    if (path === "/login") {
      fireEvent.change(await screen.findByLabelText("Email"), { target: { value: user.email } });
      fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fixture-only" } });
      fireEvent.click(screen.getByRole("checkbox", { name: "Remember me" }));
      fireEvent.click(screen.getByRole("button", { name: "Log in" }));
    }
    // Signing in goes through three answers and a lazy page, so allow a slow machine its time.
    expect(await screen.findByText(user.email, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText("Standard workspace")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/api\/session$/), {
      credentials: "include",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
  } finally {
    denied.mockRestore();
  }
}, 15000);

test.each([
  [true, "Owner console enabled"],
  [false, "Standard workspace"],
])("passes the server-verified owner capability (%s) through the lazy app route", async (allowed, expected) => {
  // Cached owner access must never override the fresh server response.
  localStorage.setItem("user", JSON.stringify({ email: "stale@example.com", platformOwner: true }));
  global.fetch = vi.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ authenticated: true, user: { email: "reviewer@example.com", platformOwner: true } }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ allowed }) });

  render(<App />);

  expect(await screen.findByText("reviewer@example.com")).toBeInTheDocument();
  expect(screen.getByText(expected)).toBeInTheDocument();
  expect(screen.queryByText("Missing verified session")).not.toBeInTheDocument();
  expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/owner\/access$/), {
    credentials: "include",
    cache: "no-store",
    signal: expect.any(AbortSignal),
  });
});

test.each([
  ["/login", 1],
  ["/signup", 1],
  ["/", 0],
  ["/privacy-policy", 0],
  ["/lost-revenue-scan", 0],
])("Google's script is asked for only where its button is: %s", async (path, times) => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
  window.history.replaceState({}, "", path);
  render(<App />);
  expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
  expect(screen.queryAllByTestId("google-script")).toHaveLength(times);
});

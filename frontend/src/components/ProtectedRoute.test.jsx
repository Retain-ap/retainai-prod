import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import ProtectedRoute from "./ProtectedRoute";
import { SettingsProvider } from "./SettingsContext";

function renderRoute() {
  function PrivateWorkspace() {
    return <div>Private workspace</div>;
  }

  return render(
    <MemoryRouter initialEntries={["/app"]}>
      <Routes>
        <Route path="/login" element={<div>Login screen</div>} />
        <Route
          path="/app"
          element={
            <ProtectedRoute>
              <PrivateWorkspace />
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
    { wrapper: SettingsProvider }
  );
}

describe("ProtectedRoute", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  test("redirects only when the session endpoint explicitly rejects authentication", async () => {
    localStorage.setItem("user", JSON.stringify({ email: "member@example.com" }));
    localStorage.setItem("appSettings", JSON.stringify({
      accent: "#123456", user: { email: "member@example.com" },
    }));
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });

    renderRoute();

    expect(await screen.findByText("Login screen")).toBeInTheDocument();
    expect(localStorage.getItem("user")).toBeNull();
    expect(JSON.parse(localStorage.getItem("appSettings"))).toMatchObject({
      accent: "#123456", user: null,
    });
  });

  test("preserves the session and offers retry during a service outage", async () => {
    localStorage.setItem("user", JSON.stringify({ email: "member@example.com" }));
    global.fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ authenticated: true, user: { email: "member@example.com" } }),
      })
      .mockRejectedValueOnce(new TypeError("owner access unavailable"));

    renderRoute();

    expect(await screen.findByText("We could not reach your workspace")).toBeInTheDocument();
    expect(localStorage.getItem("user")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Private workspace")).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
  });

  test("says when trying again did not help", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    renderRoute();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Trying again…" })).toBeDisabled();
    expect(await screen.findByText("We tried again just now and still can't reach it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  test("redirects an expired session even when browser storage access is denied", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Storage access denied", "SecurityError");
    });
    try {
      renderRoute();
      expect(await screen.findByText("Login screen")).toBeInTheDocument();
      expect(storage).toHaveBeenCalled();
    } finally {
      storage.mockRestore();
    }
  });
});

test("a stalled session reaches retry without clearing the stored user", async () => {
  vi.useFakeTimers();
  try {
    localStorage.setItem("user", "{}");
    global.fetch = vi.fn(() => new Promise(() => {}));
    renderRoute();
    await act(async () => { await vi.advanceTimersByTimeAsync(26000); });
    expect(screen.getByRole("button",{name:"Try again"})).toBeInTheDocument();
    expect(localStorage.getItem("user")).toBe("{}");
  } finally { vi.useRealTimers(); }
});

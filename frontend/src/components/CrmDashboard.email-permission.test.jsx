import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import CrmDashboard from "./CrmDashboard";

vi.mock("./SettingsContext", () => {
  const context = { settings: {}, setUser: vi.fn() };
  return { useSettings: () => context };
});

// The dashboard shows its saved copy first; the first case must not hand its copy to the second.
beforeEach(() => localStorage.clear());

test.each([200, 409])("a reminder preserves the confirmed withdrawal from a %i response while the dashboard drawer reloads", async (status) => {
  const owner = { email: "fixture-owner@example.test", role: "owner" };
  const initial = { id: "lead-1", name: "Casey Fixture", email: "casey@example.test",
    email_consent_status: "confirmed", email_opt_out: false, email_consent_updated_at: "2026-03-01T00:00:00Z" };
  const decision = { email_consent_status: "withdrawn", email_opt_out: true,
    email_consent_updated_at: "2026-03-02T00:00:00Z", email_consent_source: "workspace_user" };
  const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
  let stored = initial;
  let revision = "initial";
  let releaseReload;
  const delayedReload = new Promise(resolve => { releaseReload = resolve; });
  const writes = [];
  const decisions = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    const path = String(url).split("?")[0];
    if (path.endsWith("/leads/email-permission")) {
      decisions.push(JSON.parse(options.body));
      stored = { ...stored, ...decision };
      revision = "withdrawn";
      return response({ ok: status === 200, permission: decision,
        ...(status === 409 ? { error: "Email permission changed. Review its current status before saving." } : {}),
      }, status);
    }
    if (path.endsWith("/leads")) {
      if (options.method === "POST") {
        const body = JSON.parse(options.body);
        if (body.base_revision !== revision) {
          return response({ error: "leads_changed", revision, leads: [stored] }, 409);
        }
        writes.push(body.leads[0]);
        stored = { ...body.leads[0], ...decision };
        revision = "reminder";
        return response({ ok: true, leads: [stored], count: 1, revision });
      }
      if (revision === "withdrawn") await delayedReload;
      return response({ leads: [stored], revision });
    }
    return response({ appointments: [], connected: false });
  }));
  try {
    render(<MemoryRouter initialEntries={["/app?section=dashboard"]}><CrmDashboard authenticatedUser={owner} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /Casey Fixture/i }));
    const select = screen.getByLabelText("Follow-up email status");
    expect(select).toHaveValue("confirmed");
    expect(screen.getByRole("link", { name: "Email" })).toHaveAttribute("href", "mailto:casey@example.test");
    fireEvent.change(select, { target: { value: "withdrawn" } });
    expect(decisions).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save permission" })).not.toBeInTheDocument());
    expect(select).toHaveValue("withdrawn");

    fireEvent.change(screen.getByPlaceholderText(/Add a reminder/), { target: { value: "Check booking notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Reminders saved")).toBeInTheDocument();
    expect(screen.getByLabelText("Follow-up email status")).toHaveValue("withdrawn");
    expect(screen.queryByRole("link", { name: "Email" })).not.toBeInTheDocument();
    expect(decisions).toEqual([expect.objectContaining({ status: "withdrawn", email: initial.email })]);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject(decision);
    expect(stored.reminders[0].text).toBe("Check booking notes");
    expect(stored.email_opt_out).toBe(true);
  } finally {
    await act(async () => { releaseReload(); await delayedReload; });
    vi.unstubAllGlobals();
  }
});

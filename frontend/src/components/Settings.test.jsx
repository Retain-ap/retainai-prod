import fs from "node:fs";
import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import Settings from "./Settings";

const user = {
  email: "owner@example.com",
  name: "Owner",
  business: "Acme",
  businessType: "Salon",
  role: "owner",
  canInviteTeam: true,
  canEditBusiness: true,
  canManageBilling: true,
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Service Unavailable",
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify(body),
  };
}

test("keeps an unsaved profile draft editable when the backend rejects it", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.setItem("user", JSON.stringify(user));
  global.fetch = vi.fn().mockImplementation((_url, options = {}) => {
    if (options.method === "POST") return Promise.resolve(response({ error: "unavailable" }, 503));
    return Promise.resolve(response(user));
  });

  render(
    <MemoryRouter>
      <Settings user={user} refreshUser={vi.fn()} />
    </MemoryRouter>
  );

  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  fireEvent.change(await screen.findByDisplayValue("Acme"), { target: { value: "Acme Updated" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText(/temporarily unavailable/i)).toBeInTheDocument();
  expect(screen.getByDisplayValue("Acme Updated")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("user")).business).toBe("Acme");
  expect(warning).toHaveBeenCalledWith("Profile save failed.", expect.any(Error));
  warning.mockRestore();
});

test("opens the signed-in profile when site storage is blocked", async () => {
  global.fetch = vi.fn().mockResolvedValue(response(user));
  const denied = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  try {
    render(<MemoryRouter><Settings user={user} /></MemoryRouter>);
    expect(await screen.findByDisplayValue(user.business)).toBeInTheDocument();
  } finally {
    denied.mockRestore();
  }
});

test("late Settings profile responses leave the cache cleared after unmount", async () => {
  let finishRefresh;
  const pending = new Promise(resolve => { finishRefresh = resolve; });
  global.fetch = vi.fn(() => pending);
  const view = render(<MemoryRouter><Settings user={user} /></MemoryRouter>);
  await waitFor(() => expect(global.fetch.mock.calls.filter(([url]) => String(url).includes("/api/profile?"))).toHaveLength(2));
  expect(JSON.parse(localStorage.getItem("user")).email).toBe(user.email);
  view.unmount();
  localStorage.removeItem("user");
  await act(async () => { finishRefresh(response(user)); });
  expect(localStorage.getItem("user")).toBeNull();
});

test.each([
  ["while Settings is open", false],
  ["after Settings closes", true],
])("a profile save that finishes %s respects the current cache", async (_label, closeSettings) => {
  let finishSave;
  const saving = new Promise(resolve => { finishSave = resolve; });
  let saved = user;
  global.fetch = vi.fn(async (_url, options = {}) => {
    if (options.method === "POST") {
      await saving;
      saved = { ...user, ...JSON.parse(options.body) };
    }
    return response(saved);
  });
  const view = render(<MemoryRouter><Settings user={user} /></MemoryRouter>);
  fireEvent.change(await screen.findByDisplayValue("Acme"), { target: { value: "New Studio" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(global.fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true);
  if (closeSettings) {
    view.unmount();
    localStorage.removeItem("user");
  }
  await act(async () => { finishSave(); });
  expect(saved.business).toBe("New Studio");
  const cached = JSON.parse(localStorage.getItem("user"));
  expect(cached?.business ?? null).toBe(closeSettings ? null : "New Studio");
});

test("does not restart profile polling when the refresh callback identity changes", async () => {
  localStorage.setItem("user", JSON.stringify(user));
  global.fetch = vi.fn().mockResolvedValue(response(user));

  const view = render(
    <MemoryRouter>
      <Settings user={user} refreshUser={vi.fn().mockResolvedValue(undefined)} />
    </MemoryRouter>
  );

  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  await Promise.resolve();
  const requestsAfterInitialLoad = global.fetch.mock.calls.length;

  view.rerender(
    <MemoryRouter>
      <Settings user={user} refreshUser={vi.fn().mockResolvedValue(undefined)} />
    </MemoryRouter>
  );
  await Promise.resolve();
  await Promise.resolve();

  expect(global.fetch).toHaveBeenCalledTimes(requestsAfterInitialLoad);
});

test("allows leaving the route-selected Import Contacts tab", async () => {
  localStorage.setItem("user", JSON.stringify(user));
  global.fetch = vi.fn().mockResolvedValue(response(user));

  render(
    <MemoryRouter>
      <Settings
        user={user}
        initialTab="imports"
        refreshUser={vi.fn().mockResolvedValue(undefined)}
      />
    </MemoryRouter>
  );

  expect(await screen.findByRole("heading", { name: "Import contacts" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Profile" }));

  expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
});

// Mirrors CrmDashboard: the ?tab= query is what selects Settings' initialTab.
function RoutedSettings({ profile = user }) {
  const location = useLocation();
  const navigate = useNavigate();
  const initialTab = new URLSearchParams(location.search).get("tab");
  return (
    <>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={() => navigate(1)}>Browser forward</button>
      <output data-testid="location">{location.pathname}{location.search}</output>
      <Settings user={profile} initialTab={initialTab} refreshUser={vi.fn().mockResolvedValue(undefined)} />
    </>
  );
}

function renderRouted(path, profile) {
  localStorage.setItem("user", JSON.stringify(profile || user));
  global.fetch = vi.fn().mockResolvedValue(response(profile || user));
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RoutedSettings profile={profile} />
    </MemoryRouter>
  );
}

test("settings tabs and help shortcuts update the URL so reload and Back match the visible tab", async () => {
  renderRouted("/app?tab=profile");
  expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Integrations" }));
  expect(await screen.findByRole("heading", { name: "Integrations" })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=integrations");

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=profile");

  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  expect(await screen.findByRole("heading", { name: "Integrations" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Help & support" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=help");
  fireEvent.click(await screen.findByRole("button", { name: /^Integrations\s*Calendar, Stripe, WhatsApp, and connection status\.$/ }));
  expect(await screen.findByRole("heading", { name: "Integrations" })).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=integrations");
});

test("tab links respect role restrictions and never put a hidden tab in the URL", async () => {
  const member = { ...user, role: "member", canInviteTeam: false, canEditBusiness: false, canManageBilling: false };
  renderRouted("/app?tab=billing", member);

  await waitFor(() => expect(screen.getByRole("button", { name: "Profile" })).toHaveAttribute("aria-current", "page"));
  expect(screen.queryByRole("button", { name: "Billing" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Team" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Help & support" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=help");
  fireEvent.click(await screen.findByRole("button", { name: /^Account & team/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Profile" })).toHaveAttribute("aria-current", "page"));
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=profile");
});

test("the owner can choose the optional salon and barber preset; general is the default", async () => {
  localStorage.setItem("user", JSON.stringify(user));
  global.fetch = vi.fn().mockImplementation((_url, options = {}) => {
    if (options.method === "POST") return Promise.resolve(response({ ok: true, ...user, setup_preset: "salon_barber" }));
    return Promise.resolve(response(user));
  });

  render(
    <MemoryRouter>
      <Settings user={user} refreshUser={vi.fn()} />
    </MemoryRouter>
  );

  expect(await screen.findByLabelText("Setup preset")).toHaveDisplayValue("General service business");
  fireEvent.change(screen.getByLabelText("Setup preset"), { target: { value: "salon_barber" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(global.fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true));
  const [, options] = global.fetch.mock.calls.find(([, call]) => call?.method === "POST");
  expect(JSON.parse(options.body)).toEqual({ email: user.email, setup_preset: "salon_barber" });
});

function googleCard() {
  return screen.getByRole("heading", { name: "Google Contacts" }).closest("section");
}

function renderImports(path) {
  localStorage.setItem("user", JSON.stringify(user));
  global.fetch = vi.fn().mockResolvedValue(response(user));
  render(
    <MemoryRouter initialEntries={[path]}>
      <Settings user={user} initialTab="imports" refreshUser={vi.fn().mockResolvedValue(undefined)} />
    </MemoryRouter>
  );
}

test("opening the importer from Contacts starts at the file importer, not the Google card", async () => {
  renderImports("/app/import");
  expect(await screen.findByRole("heading", { name: "Import contacts" })).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Contact sources" })).toBeInTheDocument();
  expect(googleCard()).not.toHaveClass("google-import-focus");
});

test("only a Google prompt (?source=google) highlights the Google Contacts card", async () => {
  renderImports("/app/import?source=google");
  expect(await screen.findByRole("heading", { name: "Import contacts" })).toBeInTheDocument();
  expect(googleCard()).toHaveClass("google-import-focus");
});

test("a source chosen before navigation opens its matching file guide", async () => {
  renderImports("/app/import?source=excel");
  expect(await screen.findByRole("button", { name: "Microsoft Excel" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Upload the CSV, not the .xlsx workbook/)).toBeInTheDocument();
  expect(googleCard()).not.toHaveClass("google-import-focus");
});

test("the owner saves the mailing address and contact that customer emails must show (CASL)", async () => {
  localStorage.setItem("user", JSON.stringify(user));
  const saved = [];
  global.fetch = vi.fn().mockImplementation((_url, options = {}) => {
    if (options.method === "POST") {
      saved.push(JSON.parse(options.body));
      return Promise.resolve(response({ ...user, ...saved[saved.length - 1] }));
    }
    return Promise.resolve(response(user));
  });

  render(
    <MemoryRouter>
      <Settings user={user} refreshUser={vi.fn()} />
    </MemoryRouter>
  );

  await screen.findByRole("heading", { name: "Shown in emails to clients" });
  const field = (label) => screen.getByRole("textbox", { name: label });
  expect(field("Mailing address")).toHaveAccessibleDescription(/can't be sent without it/);
  fireEvent.change(field("Mailing address"), { target: { value: "12 Main St, Toronto ON M5V 1A1" } });
  fireEvent.change(field("How clients reach you"), { target: { value: "416-555-0100" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]).toMatchObject({ mailingAddress: "12 Main St, Toronto ON M5V 1A1", businessContact: "416-555-0100" });
});

// Hard to undo: the exact words are typed in a dialog before anything is sent.
async function confirmInDialog(phrase, action) {
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: phrase } });
  fireEvent.click(dialog.getByRole("button", { name: action }));
  return dialog;
}

test("expired Stripe setup returns to Integrations and can get a fresh link", async () => {
  renderRouted("/app?tab=integrations&stripe_refresh=1", { ...user, stripe_account_id: "acct_1", stripe_status: "pending" });
  expect(await screen.findByText(/Stripe link expired/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Resume setup" }));
  await waitFor(() => expect(global.fetch.mock.calls.some(([url]) => url.includes("stripe/connect-url"))).toBe(true));
});

test.each([
  ["billing", "Choose a plan", "Billing is unavailable."],
  ["account", "Download export", "Workspace export is unavailable."],
  ["account", "Schedule deletion", "Could not schedule account deletion."],
])("announces %s errors for %s", async (tab, button, message) => {
  renderRouted("/app?tab=" + tab);
  const action = await screen.findByRole("button", { name: button });
  global.fetch.mockResolvedValue(response({ error: "internal" }, 500));
  fireEvent.click(action);
  if (button === "Schedule deletion") await confirmInDialog(user.email, "Schedule deletion");
  expect(await screen.findByText(message)).toHaveAttribute("role", "alert");
});

test("shows cancel immediately after scheduling and confirms cancellation", async () => {
  renderRouted("/app?tab=account");
  const schedule = await screen.findByRole("button", { name: "Schedule deletion" });
  global.fetch.mockResolvedValueOnce(response({ deletion_scheduled_for: "2027-01-12" }));
  schedule.focus();
  fireEvent.click(schedule);
  await confirmInDialog(user.email, "Schedule deletion");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const cancel = await screen.findByRole("button", { name: "Cancel deletion" });
  await waitFor(() => expect(cancel).toHaveFocus());
  fireEvent.click(cancel);
  expect(await screen.findByText(/Scheduled deletion cancelled/)).toHaveAttribute("role", "status");
  await waitFor(() => expect(screen.getByRole("button", { name: "Schedule deletion" })).toHaveFocus());
});

test("announces invitation errors inside the dialog", async () => {
  renderRouted("/app?tab=team");
  fireEvent.click(await screen.findByRole("button", { name: "Invite member" }));
  const modal = within(screen.getByRole("dialog"));
  global.fetch.mockResolvedValue(response({ error: "email_in_use" }, 409));
  fireEvent.change(modal.getByLabelText("Email address"), { target: { value: "taken@example.test" } });
  fireEvent.click(modal.getByRole("button", { name: "Send invitation" }));
  expect(await modal.findByRole("alert")).toHaveTextContent("already belongs");
});

test("offers only delivered integrations and leaves stored device preferences alone", async () => {
  const key = "retainai:notification-preferences";
  const saved = JSON.stringify({ appointmentAlerts: false, weeklyReport: true });
  localStorage.setItem(key, saved);
  renderRouted("/app?tab=integrations");
  await screen.findByRole("heading", { name: "Integrations" });
  expect(screen.queryByText("Instagram")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  expect(screen.queryByText(/Browser alerts|Daily action briefing|Automation failures|Appointment alerts|Weekly business report/)).toBeNull();
  expect(localStorage.getItem(key)).toBe(saved);
});

test("a stale profile request cannot undo the Stripe return check", async () => {
  const pending = { ...user, stripe_account_id: "acct_1", stripe_status: "pending" };
  const ready = { ...pending, stripe_status: "ready", stripe_connected: true };
  let finish;
  const delayed = new Promise(resolve => { finish = resolve; });
  global.fetch = vi.fn(async url => {
    if (url.includes("refresh_stripe=1")) return response(ready);
    if (url.includes("/profile?")) return delayed;
    return response({});
  });
  render(<MemoryRouter initialEntries={["/app?tab=integrations&stripe_connected=1"]}>
    <RoutedSettings profile={pending} />
  </MemoryRouter>);
  expect(await screen.findByText("Stripe is ready for payments.")).toHaveAttribute("role", "status");
  await act(async () => finish(response(pending)));
  expect(screen.getByRole("button", { name: "Open Stripe" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Billing" }));
  expect(screen.queryByText("Stripe is ready for payments.")).toBeNull();
});

const posts = () => global.fetch.mock.calls.filter(([, options]) => options?.method === "POST");

test("deleting now takes the exact phrase and a last answer before anything is sent", async () => {
  renderRouted("/app?tab=account");
  fireEvent.click(await screen.findByRole("button", { name: "Delete now" }));
  const dialog = await confirmInDialog("DELETE someone@else.test", "Delete now");
  expect(dialog.getByRole("alert")).toHaveTextContent("Your workspace is unchanged");
  await confirmInDialog("DELETE " + user.email, "Delete now");
  expect(await dialog.findByText(/Final confirmation/)).toBeInTheDocument();
  expect(posts()).toHaveLength(0);

  global.fetch.mockResolvedValue(response({ error: "billing_cancellation_failed" }, 502));
  fireEvent.click(dialog.getByRole("button", { name: "Delete now" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Billing could not be cancelled safely");
  expect(JSON.parse(posts()[0][1].body)).toEqual({ action: "delete_now", confirmation: "DELETE " + user.email });
  expect(localStorage.getItem("user")).not.toBeNull();
});

test("a saved plan is cancelled in Stripe, and only after a question", async () => {
  renderRouted("/app?tab=billing", { ...user, hasBillingProfile: true });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel plan" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/until the end of the period/)).toBeInTheDocument();
  expect(posts()).toHaveLength(0);
  global.fetch.mockResolvedValue(response({ error: "internal" }, 500));
  fireEvent.click(dialog.getByRole("button", { name: "Go to Stripe" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Billing is unavailable.");
  expect(posts()[0][0]).toContain("billing/portal");
});

test("going to Stripe from the question does not step back in history, which would stop Stripe from loading", async () => {
  renderRouted("/app?tab=billing", { ...user, hasBillingProfile: true });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel plan" }));
  await screen.findByRole("dialog");
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const go = vi.spyOn(window.history, "go");
  const said = vi.spyOn(console, "error").mockImplementation(() => {}); // the test browser loads no other page, and says so
  global.fetch.mockResolvedValue(response({ url: "https://billing.example.test/" }));
  fireEvent.click(screen.getByRole("button", { name: "Go to Stripe" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
  expect(go).not.toHaveBeenCalled();
  go.mockRestore();
  said.mockRestore();
});

test("a question that fails brings the reason into view, clear of the pinned buttons", async () => {
  const shown = [];
  Element.prototype.scrollIntoView = function scrollIntoView() { shown.push(this.textContent); };
  renderRouted("/app?tab=billing", { ...user, hasBillingProfile: true });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel plan" }));
  global.fetch.mockResolvedValue(response({ error: "Stripe is not answering." }, 502));
  fireEvent.click(await screen.findByRole("button", { name: "Go to Stripe" }));
  expect(shown).toContain((await screen.findByRole("alert")).textContent);
  delete Element.prototype.scrollIntoView;
});

test("a member reads the business details and cannot change them", async () => {
  renderRouted("/app?tab=profile", { ...user, role: "member", canInviteTeam: false, canEditBusiness: false, canManageBilling: false });
  expect(await screen.findByText(/Only the workspace owner can edit/)).toBeInTheDocument();
  expect(screen.getByText("Acme")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("Save says so when nothing changed, and sends nothing", async () => {
  renderRouted("/app?tab=profile");
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
  expect(posts()).toHaveLength(0);
});

test("the save bar stays in reach until it has said Saved", async () => {
  renderRouted("/app?tab=profile");
  fireEvent.change(await screen.findByDisplayValue("Acme"), { target: { value: "Acme Two" } });
  // eslint-disable-next-line testing-library/no-node-access -- the bar has no role; settings.css holds it in view by this class
  const bar = screen.getByRole("button", { name: "Save" }).closest(".set-save");
  expect(bar).toHaveClass("is-held");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
    expect(bar).toHaveClass("is-held");
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(bar).not.toHaveClass("is-held");
  } finally {
    vi.useRealTimers();
  }
});

test("the save bar is held while it is needed and for as long as the keyboard is in it", () => {
  const styles = fs.readFileSync("src/components/settings.css", "utf8");
  expect(styles).toMatch(/form > \.set-save:is\(\.is-held, :has\(:focus-visible\)\) \{[^}]*position: sticky/);
  // Focusing a button in a held bar must not scroll the page under it.
  expect(styles).toMatch(/\.set-panel \.set-save \.product-button \{ scroll-margin-block: 0; \}/);
});

test("a draft survives a look at another section, and can be discarded", async () => {
  renderRouted("/app?tab=profile");
  fireEvent.change(await screen.findByDisplayValue("Acme"), { target: { value: "Acme Draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Security" }));
  fireEvent.click(await screen.findByRole("button", { name: "Profile" }));
  expect(await screen.findByDisplayValue("Acme Draft")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.getByDisplayValue("Acme")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
});

test("a field the server refuses is marked, described and given the keyboard", async () => {
  renderRouted("/app?tab=profile");
  fireEvent.change(await screen.findByLabelText("Team size"), { target: { value: "0" } });
  global.fetch.mockResolvedValue(response({ error: "Team size must be between 1 and 1,000." }, 400));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("between 1 and 1,000");
  const size = screen.getByLabelText("Team size");
  expect(size).toHaveFocus();
  expect(size).toHaveAttribute("aria-invalid", "true");
  expect(size).toHaveAccessibleDescription(/between 1 and 1,000/);
  fireEvent.change(size, { target: { value: "4" } });
  expect(size).not.toHaveAttribute("aria-invalid");
});

test("the trial is one line, and a workspace without a plan is offered one", async () => {
  global.fetch = vi.fn(async url => response(url.includes("billing/usage")
    ? { plan: "Standard", trial_ends_at: "2030-01-01T12:00:00Z" } : { ...user, trialActive: true, trialDaysRemaining: 1 }));
  render(<MemoryRouter initialEntries={["/app?tab=billing"]}>
    <RoutedSettings profile={{ ...user, trialActive: true, trialDaysRemaining: 1 }} />
  </MemoryRouter>);
  expect(await screen.findByText(/^1 day remains in your trial\. It ends on /)).toBeInTheDocument();
  expect(screen.queryByText("Trial ends")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Data & account" }));
  expect(await screen.findByRole("button", { name: "Choose a plan" })).toBeInTheDocument();
  expect(screen.queryByText(/cancel your plan/)).toBeNull();
});

test("billing dates are days in the workspace's time zone, like the trial bar above them", async () => {
  // One instant: January 14 in Los Angeles, January 15 in Auckland.
  global.fetch = vi.fn(async url => response(url.includes("billing/usage")
    ? { plan: "Standard", trial_ends_at: "2030-01-15T04:00:00Z", next_payment_at: Date.parse("2030-01-15T04:00:00Z") / 1000 }
    : { ...user, trialActive: true, trialDaysRemaining: 8 }));
  const billing = zone => <MemoryRouter initialEntries={["/app?tab=billing"]}>
    <Settings user={{ ...user, trialActive: true, trialDaysRemaining: 8 }} initialTab="billing" timeZone={zone} />
  </MemoryRouter>;
  const { rerender } = render(billing("America/Los_Angeles"));
  expect(await screen.findByText(/It ends on /)).toHaveTextContent(/14/);
  expect(screen.getByText(/^\D+14, 2030$/)).toBeInTheDocument(); // the next payment
  rerender(billing("Pacific/Auckland"));
  expect(screen.getByText(/It ends on /)).toHaveTextContent(/15/);
  expect(screen.getByText(/^\D+15, 2030$/)).toBeInTheDocument(); // the next payment
  rerender(billing("Not/AZone")); // a name this browser does not know is not a crash
  expect(screen.getByText(/It ends on /)).toBeInTheDocument();
});

test("closing a paid workspace says to cancel the plan first", async () => {
  renderRouted("/app?tab=account", { ...user, hasBillingProfile: true });
  expect(await screen.findByText(/cancel your plan first/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open billing portal" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Schedule deletion" }));
  expect(within(await screen.findByRole("dialog")).getByText(/can still renew/)).toBeInTheDocument();
});

describe("on phones and iPad portrait", () => {
  beforeEach(() => { window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })); });
  afterEach(() => { delete window.matchMedia; });

  test("a list of sections in words opens one section with a way back", async () => {
    renderRouted("/app?tab=menu");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    const billing = screen.getByRole("button", { name: "Billing" });
    expect(billing).toHaveAccessibleDescription("Your plan, payments and usage");
    fireEvent.click(billing);
    expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=billing");
    expect(await screen.findByRole("heading", { level: 1, name: "Billing" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Security" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All settings" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Billing" })).toHaveFocus());
    expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=menu");
  });

  test("a direct link opens its section, and the way back still leads to the list", async () => {
    renderRouted("/app?tab=security");
    expect(await screen.findByRole("heading", { level: 1, name: "Security" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All settings" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  });
});

test("beside the list of sections, the list's own address shows Profile", async () => {
  renderRouted("/app?tab=menu");
  expect(await screen.findByRole("heading", { level: 1, name: "Profile" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Profile" })).toHaveAttribute("aria-current", "page");
});

test("saving one field never sends the ones that were not read", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.clear();
  global.fetch = vi.fn((_url, options = {}) => Promise.resolve(options.method === "POST" ? response({ ok: true }) : response({ error: "unavailable" }, 500)));
  render(<MemoryRouter><Settings user={user} refreshUser={vi.fn()} /></MemoryRouter>);
  fireEvent.change(await screen.findByDisplayValue("Owner"), { target: { value: "Olive" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(global.fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(true));
  const [, options] = global.fetch.mock.calls.find(([, call]) => call?.method === "POST");
  // The mailing address and contact could not be read, so they are not sent as blank.
  expect(JSON.parse(options.body)).toEqual({ email: user.email, name: "Olive" });
  warning.mockRestore();
});

test("the export says what is in it, and deleting says to download it first", async () => {
  renderRouted("/app?tab=account");
  expect(await screen.findByText(/^Your profile, team, clients, bookings and automations in one file\. Messages are not in it/)).toBeInTheDocument();
  expect(screen.getByText(/This cannot be undone, so download your data before you delete\./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Delete now/ }));
  expect(await screen.findByText(/deletes the workspace, team access, clients, messages, bookings, automations and account data\. This cannot be undone\. Download your data first\./)).toBeInTheDocument();
});

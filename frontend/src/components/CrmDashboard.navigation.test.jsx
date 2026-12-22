import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import CrmDashboard from "./CrmDashboard";
import ProtectedRoute from "./ProtectedRoute";
import Login from "./Login";
import pressBack from "./pressBack";

vi.mock("@react-oauth/google", () => ({ GoogleOAuthProvider: ({ children }) => children, GoogleLogin: () => null }));

const setContextUser = vi.hoisted(() => vi.fn());
vi.mock("./SettingsContext", () => {
  const context = { settings: {}, setUser: setContextUser };
  return { useSettings: () => context };
});
vi.mock("./Sidebar", () => ({
  default: ({ setSection, onLogout }) => (
    <nav>
      {["overview", "dashboard", "calendar", "settings"].map(section => (
        <button key={section} onClick={() => setSection(section)}>{section}</button>
      ))}
      <button onClick={onLogout}>Log out</button>
    </nav>
  ),
}));
const clientsPage = vi.hoisted(() => ({ props: null }));
const clientRows = vi.hoisted(() => ({ names: ["Ava", "Ben"] }));
vi.mock("./LeadsDashboard", () => ({ default: (props) => { clientsPage.props = props; return <><h1>Clients</h1><div>Contact records</div><ul>{clientRows.names.map((name) => <li key={name} data-flip={`c-${name}`}><button>{`Open ${name}`}</button><button>{`Mark ${name}`}</button></li>)}</ul></>; } }));
vi.mock("./LeadModal", () => ({ default: () => null }));
vi.mock("./Calendar", () => ({ default: () => <div>Calendar grid</div> }));
vi.mock("./Appointments", () => ({ default: () => <div>Appointment list</div> }));
vi.mock("./Messages", () => ({ default: ({ onOpenBusinessSettings }) => <div>Message inbox<button onClick={onOpenBusinessSettings}>Inbox business settings</button></div> }));
vi.mock("./NotificationsCenter", () => ({ default: ({ timeZone }) => <output data-testid="zone">{timeZone}</output> }));
vi.mock("./Notifications", () => ({ default: ({ timeZone }) => <output data-testid="zone">{timeZone}</output> }));
vi.mock("./AiPromptsDashboard", () => ({ default: ({ onOpenBusinessSettings, initialFocus }) => <div>AI Studio<button onClick={onOpenBusinessSettings}>Studio business settings</button>{initialFocus && <output data-testid="studio-focus">{`${initialFocus.leadId}|${initialFocus.playbook}|${initialFocus.context}`}</output>}</div> }));
vi.mock("./Settings", () => ({
  default: ({ initialTab, refreshUser }) => (
    <div><span>Settings {initialTab || "profile"}</span><button onClick={refreshUser}>Refresh profile</button></div>
  ),
}));
vi.mock("./Insights", () => ({ default: () => null }));
vi.mock("./Invoices", () => ({ default: ({ timeZone }) => <output data-testid="zone">{timeZone}</output> }));
vi.mock("./Automations", () => ({ default: () => <div>Automation playbooks</div> }));
vi.mock("./InviteTeamModal", () => ({ default: () => null }));
vi.mock("./RetentionCommandCenter", () => ({ default: ({ leads, onSettings, onOpenMessages, onOpenAppointments, onAddBooking, onOpenImports, onDraftFollowUp, onMarkContacted }) => <div>Retention overview<output data-testid="outreach">{(leads || []).map((lead) => lead.last_outreach_at).join()}</output><button onClick={() => onSettings("integrations")}>Setup integrations</button><button onClick={onOpenMessages}>Overview messages shortcut</button><button onClick={onOpenAppointments}>Setup add appointment</button><button onClick={onAddBooking}>Add booking</button><button onClick={() => onAddBooking("lead 1&2")}>Book this client</button><button onClick={onOpenImports}>Setup import contacts</button><button onClick={() => onDraftFollowUp({ id: "lead-1", email: "ava@example.com" }, "Due to rebook: last completed visit Oct 1; usually every 30 days.")}>Rebook draft</button><button onClick={() => onMarkContacted({ id: "lead-1" }).then(() => { global.__marked = "ok"; }, (error) => { global.__marked = error.message; })}>Rebook mark contacted</button></div> }));
vi.mock("./OwnerConsole", () => ({ default: () => <div>Platform owner console</div> }));
vi.mock("./TrialCommandBar", () => ({ default: () => null }));

const member = { email: "reviewer@example.test", role: "owner", platformOwner: false };
const originalFetch = global.fetch;

function HistoryControls() {
  const navigate = useNavigate();
  const location = useLocation();
  return <><button onClick={() => navigate(-1)}>Browser back</button><button onClick={() => navigate(1)}>Browser forward</button><output data-testid="location">{location.pathname}{location.search}</output></>;
}

async function mount(initial = "/app", user = member) {
  render(<MemoryRouter initialEntries={[initial]}><HistoryControls /><CrmDashboard authenticatedUser={user} /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn(query => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ leads: [], appointments: [], connected: false }) }));
});
afterEach(() => { global.fetch = originalFetch; localStorage.clear(); delete window.RetainAI; delete window.matchMedia; });

test("browser back restores the initial overview and forward restores contacts", async () => {
  await mount("/app?section=overview");
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "dashboard", exact: true }));
  expect(screen.getByText("Contact records")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  expect(screen.getByText("Contact records")).toBeInTheDocument();
});

test("logout reaches login when the browser denies access to localStorage", async () => {
  render(
    <MemoryRouter initialEntries={["/app"]}>
      <Routes>
        <Route path="/app" element={<CrmDashboard authenticatedUser={member} />} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </MemoryRouter>
  );
  const logout = await screen.findByRole("button", { name: "Log out" });
  await act(async () => { await Promise.resolve(); });
  const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  try {
    fireEvent.click(logout);
    expect(await screen.findByLabelText("Email")).toHaveValue("");
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/logout$/), {
      method: "POST", credentials: "include", signal: expect.any(AbortSignal),
    });
    expect(storage).toHaveBeenCalled();
  } finally {
    storage.mockRestore();
  }
});

test("a profile refresh that finishes after logout leaves the saved user cleared", async () => {
  let finishRefresh;
  const pending = new Promise(resolve => { finishRefresh = resolve; });
  const usualFetch = global.fetch;
  global.fetch = vi.fn((url, options) => (
    String(url).includes("/api/user/") ? pending : usualFetch(url, options)
  ));
  render(
    <MemoryRouter initialEntries={["/app?tab=profile"]}>
      <Routes>
        <Route path="/app" element={<CrmDashboard authenticatedUser={member} />} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole("button", { name: "Refresh profile" }));
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/api/user/"), expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  expect(await screen.findByLabelText("Email")).toBeInTheDocument();
  await act(async () => { finishRefresh({ ok: true, json: async () => member }); });
  expect(setContextUser).toHaveBeenLastCalledWith(null);
  expect(localStorage.getItem("user")).toBeNull();
});

test("the dashboard loads and signs out when localStorage is blocked from the start", async () => {
  const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  try {
    render(
      <MemoryRouter initialEntries={["/app?section=overview"]}>
        <Routes>
          <Route path="/app" element={<CrmDashboard authenticatedUser={member} />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText("Retention overview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "dashboard" }));
    expect(await screen.findByText("Contact records")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByLabelText("Email")).toHaveValue("");
    expect(storage).toHaveBeenCalled();
  } finally {
    storage.mockRestore();
  }
});

test("a regular Calendar visit resets a previous appointments deep link", async () => {
  await mount("/app?section=calendar&view=appointments");
  expect(screen.getByText("Appointment list")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "dashboard", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "calendar", exact: true }));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText("Calendar grid")).toBeInTheDocument();
  expect(screen.queryByText("Appointment list")).not.toBeInTheDocument();
});

test("command palette changes the URL and history restores Settings", async () => {
  await mount("/app?tab=profile");
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.click(screen.getByRole("button", { name: /Everyone you look after/ }));
  expect(screen.getByText("Contact records")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?section=dashboard");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Settings profile")).toBeInTheDocument();
});

test("an overview shortcut and team shortcut keep their destinations in the URL", async () => {
  await mount("/app?section=overview");
  fireEvent.click(screen.getByRole("button", { name: "Overview messages shortcut" }));
  expect(screen.getByText("Message inbox")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("section=messages");
  act(() => window.RetainAI.openTeam());
  expect(screen.getByText("Settings team")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("tab=team");
});

test("the owner can navigate to Overview and restore the owner landing page with Back", async () => {
  await mount("/app", { ...member, platformOwner: true });
  expect(screen.getByText("Platform owner console")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "overview", exact: true }));
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Platform owner console")).toBeInTheDocument();
});

test("calendar view buttons participate in browser history", async () => {
  await mount("/app?section=calendar");
  fireEvent.click(screen.getByRole("button", { name: "Bookings", exact: true }));
  expect(screen.getByText("Appointment list")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("view=appointments");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Calendar grid")).toBeInTheDocument();
});

test("onboarding shortcuts preserve their destination when leaving an import deep link", async () => {
  await mount("/app/import");
  expect(screen.getByText("Settings imports")).toBeInTheDocument();
  expect(screen.queryByText(/Setup ·/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "overview" }));
  fireEvent.click(screen.getByRole("button", { name: "Setup integrations" }));
  expect(screen.getByText("Settings integrations")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("tab=integrations");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Settings imports")).toBeInTheDocument();
});

test("navigation events cannot open a privileged page for a standard team member", async () => {
  await mount("/app?section=owner", { ...member, role: "member" });
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
  for (const section of ["owner", "invoices", "__proto__"]) {
    act(() => window.RetainAI.openSection(section));
    act(() => window.dispatchEvent(new CustomEvent("retainai:navigate", { detail: section })));
    expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
    expect(screen.queryByText("Platform owner console")).not.toBeInTheDocument();
  }
});

test("Google Calendar prompts open Settings > Integrations, not the Contacts importer, and authorize nothing", async () => {
  await mount("/app?section=calendar");
  fireEvent.click(await screen.findByRole("button", { name: "Connect calendar" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=integrations"));
  expect(screen.getByText("Settings integrations")).toBeInTheDocument();
  expect(screen.getByTestId("location")).not.toHaveTextContent("/app/import");

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(await screen.findByText("Calendar grid")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Connect calendar" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=integrations"));
  expect(screen.getByText("Settings integrations")).toBeInTheDocument();

  const requested = global.fetch.mock.calls.map(([url]) => String(url));
  expect(requested.some((url) => /authorize|oauth/i.test(url))).toBe(false);
});

test("contact import shortcuts open the multi-source importer without the Google-only deep link", async () => {
  await mount("/app?section=dashboard");
  act(() => window.RetainAI.openImports());
  expect(screen.getByText("Settings imports")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/import$/);
});

test("the chosen contact source survives navigation and unknown values use the generic importer", async () => {
  await mount("/app?section=dashboard");
  act(() => window.RetainAI.openImports("whatsapp"));
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/import\?source=whatsapp$/);
  act(() => window.RetainAI.openImports("https://untrusted.example"));
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/import$/);
});

test("the setup checklist's Add appointment opens the appointment list; contact import stays separate", async () => {
  await mount("/app?section=overview");
  fireEvent.click(screen.getByRole("button", { name: "Setup add appointment" }));
  expect(await screen.findByText("Appointment list")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\?section=calendar&view=appointments$/);
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Setup import contacts" }));
  expect(await screen.findByText("Settings imports")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/import$/);
});

test("Add booking opens the bookings list with the client it was pressed for", async () => {
  await mount("/app?section=overview");
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(await screen.findByText("Appointment list")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\?section=calendar&view=appointments&book=new$/);
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  fireEvent.click(screen.getByRole("button", { name: "Book this client" }));
  expect(screen.getByTestId("location")).toHaveTextContent(/&book=lead%201%262$/);
});

test.each([
  ["/app?section=ai-prompts", "Studio business settings"],
  ["/app?section=messages", "Inbox business settings"],
])("a business-name prompt in %s opens Settings > Profile", async (start, action) => {
  await mount(start);
  fireEvent.click(screen.getByRole("button", { name: action }));
  expect(screen.getByText("Settings profile")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?tab=profile");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByRole("button", { name: action })).toBeInTheDocument();
});

test.each(["notifications", "notification-send", "invoices"])("%s goes by the workspace's time zone", async (section) => {
  global.fetch.mockImplementation(async () => ({ ok: true, json: async () => ({ leads: [], appointments: [], timezone: "Pacific/Auckland", connected: false }) }));
  await mount(`/app?section=${section}`);
  await waitFor(() => expect(screen.getByTestId("zone")).toHaveTextContent("Pacific/Auckland"));
});

test("Draft follow-up opens AI Studio on that customer with its context; nothing is sent", async () => {
  await mount("/app?section=overview");
  fireEvent.click(screen.getByRole("button", { name: "Rebook draft" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/app?section=ai-prompts");
  expect(screen.getByTestId("studio-focus")).toHaveTextContent("lead-1|followup|Due to rebook: last completed visit Oct 1; usually every 30 days.");
  expect(global.fetch.mock.calls.some(([url]) => String(url).includes("send-ai-message"))).toBe(false);
});

test("Mark contacted records the contact on the server for that one customer and reloads contacts", async () => {
  await mount("/app?section=overview");
  global.fetch.mockClear();
  global.fetch.mockImplementation(async (url) => String(url).includes("leads/contacted")
    ? { ok: true, status: 200, json: async () => ({ ok: true, lead: { id: "lead-1" } }) }
    : { ok: true, json: async () => ({ leads: [], appointments: [], connected: false }) });
  const reloads = vi.fn();
  window.addEventListener("leads:changed", reloads);
  fireEvent.click(screen.getByRole("button", { name: "Rebook mark contacted" }));
  await waitFor(() => expect(global.__marked).toBe("ok"));
  const [url, options] = global.fetch.mock.calls.find(([called]) => String(called).includes("leads/contacted"));
  expect(String(url)).toMatch(/\/api\/leads\/contacted$/);
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({ leadId: "lead-1" });
  expect(reloads).toHaveBeenCalled();
  window.removeEventListener("leads:changed", reloads);
  delete global.__marked;
});

test("a refused mark-contacted reports a clear error", async () => {
  await mount("/app?section=overview");
  global.fetch.mockImplementation(async (url) => String(url).includes("leads/contacted")
    ? { ok: false, status: 404, json: async () => ({ ok: false, error: "lead_not_found" }) }
    : { ok: true, json: async () => ({ leads: [], appointments: [], connected: false }) });
  fireEvent.click(screen.getByRole("button", { name: "Rebook mark contacted" }));
  await waitFor(() => expect(global.__marked).toBe("This client is no longer in your client list. Reload and try again."));
  delete global.__marked;
});

test("the workspace opens on Today, and Overview keeps its own address", async () => {
  await mount();
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "overview", exact: true }));
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?section=overview");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
});

test("a contact the owner marks stays marked while the list reloads", async () => {
  const reloaded = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (String(url).includes("leads/contacted")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, lead: { id: "lead-1", last_outreach_at: "2026-12-22T14:00:00Z" } }) };
    }
    if (/\/leads$/.test(String(url)) && options.method !== "POST" && reloaded.push(url) > 1) return new Promise(() => {});
    return { ok: true, json: async () => ({ leads: [{ id: "lead-1", name: "Ava" }], revision: "r1", appointments: [], connected: false }) };
  });
  await mount("/app?section=overview");
  await waitFor(() => expect(localStorage.getItem("retainai_leads_reviewer@example.test")).toContain("Ava"));
  fireEvent.click(screen.getByRole("button", { name: "Rebook mark contacted" }));
  await waitFor(() => expect(screen.getByTestId("outreach")).toHaveTextContent("2026-12-22T14:00:00Z"));
  delete global.__marked;
});

test("the installed My day shortcut opens the owner screen", async () => {
  await mount("/app?section=myday&source=pwa");
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Website booking form" })).toBeInTheDocument();
});

test.each(["offline", "server error"])("failed logout (%s) blocks a fresh workspace visit until retry", async reason => {
  let recovered = false;
  const usual = global.fetch;
  global.fetch = vi.fn(async (url, options) => {
    if (url.endsWith("/logout")) {
      if (!recovered && reason === "offline") throw new TypeError("offline");
      return { ok: recovered, status: recovered ? 200 : 503, json: async () => ({ ok: recovered }) };
    }
    if (url.endsWith("/session")) return { ok: true, json: async () => ({ authenticated: true, user: member }) };
    return usual(url, options);
  });
  const mountWorkspace = () => render(
    <MemoryRouter initialEntries={["/app"]}>
      <Routes>
        <Route path="/app" element={<ProtectedRoute><CrmDashboard /></ProtectedRoute>} />
        <Route path="/login" element={<div>Sign in again</div>} />
      </Routes>
    </MemoryRouter>
  );
  const view = mountWorkspace();
  fireEvent.click(await screen.findByRole("button", { name: "Log out" }));
  await screen.findByText("Sign in again");
  view.unmount();
  global.fetch.mockClear();
  mountWorkspace();
  expect(await screen.findByRole("alert")).toHaveTextContent(/signed out on this device/i);
  expect(global.fetch.mock.calls.some(([url]) => url.endsWith("/session"))).toBe(false);
  recovered = true;
  window.dispatchEvent(new Event("online"));
  expect(await screen.findByText("Sign in again")).toBeInTheDocument();
  expect(screen.queryByText("Retention overview")).toBeNull();
});

test("disconnected calendars hide Google refresh and decorative live labels", async () => {
  await mount("/app?section=calendar");
  expect(screen.queryByText("Refresh Google events")).toBeNull();
  expect(screen.queryByText("Workspace live")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"dashboard"}));
  expect(screen.getByRole("heading",{name:"Clients"})).toBeInTheDocument();
});

test("palette keeps keyboard focus, selects with arrows and Enter, and restores the opener", async () => {
  await mount();
  const opener = screen.getByRole("button",{name:"overview"});
  opener.focus();
  fireEvent.keyDown(window,{key:"k",ctrlKey:true});
  const dialog = screen.getByRole("dialog",{name:"Command palette"});
  const input = screen.getByRole("searchbox",{name:"Search pages and clients"});
  await waitFor(() => expect(input).toHaveFocus());
  fireEvent.keyDown(input,{key:"ArrowDown"});
  expect(screen.getByRole("button",{name:/Everyone you look after/})).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button",{name:/Everyone you look after/}),{key:"Enter"});
  expect(screen.getByText("Contact records")).toBeInTheDocument();
  expect(dialog).not.toBeInTheDocument();
  await waitFor(() => expect(opener).toHaveFocus());
  fireEvent.keyDown(window,{key:"k",metaKey:true});
  const search = screen.getByRole("searchbox");
  fireEvent.change(search,{target:{value:"xyz"}});
  fireEvent.click(screen.getByRole("button",{name:"Clear search"}));
  expect(search).toHaveFocus();
  fireEvent.keyDown(search,{key:"Tab",shiftKey:true});
  expect(opener).not.toHaveFocus();
  fireEvent.keyDown(window,{key:"Escape"});
  await waitFor(() => expect(opener).toHaveFocus());
});

test("Back returns a page to where it was left, whatever the shorter page after it did to the scroll", async () => {
  window.history.replaceState(null, "", "/app?section=dashboard");
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  let height = 4000;
  Object.defineProperty(root, "scrollHeight", { get: () => height });
  Object.defineProperty(root, "clientHeight", { value: 800 });
  const frame = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
  try {
    render(<BrowserRouter><HistoryControls /><CrmDashboard authenticatedUser={member} /></BrowserRouter>, { container: root });
    await frame();
    root.scrollTop = 1500;
    fireEvent.scroll(root);
    // The browser is at the next address before the old page has gone, and
    // pulls the scroll up when a shorter page takes its place.
    const go = window.history.pushState;
    vi.spyOn(window.history, "pushState").mockImplementation(function push(...args) {
      go.apply(this, args);
      root.scrollTop = 26;
      fireEvent.scroll(root);
    });
    fireEvent.click(screen.getByRole("button", { name: "calendar" }));
    expect(await screen.findByText("Calendar grid")).toBeInTheDocument();
    await frame();
    expect(root.scrollTop).toBe(0);
    // The list is still being drawn when it comes back.
    height = 900;
    fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
    expect(await screen.findByText("Contact records")).toBeInTheDocument();
    await frame();
    root.scrollTop = 100;
    height = 4000;
    await waitFor(() => expect(root.scrollTop).toBe(1500));
  } finally {
    vi.restoreAllMocks();
    root.remove();
    window.history.replaceState(null, "", "/");
  }
});

describe("the keyboard after Back", () => {
  let root;
  let height;
  beforeEach(() => {
    window.history.replaceState(null, "", "/app?section=dashboard");
    root = document.createElement("div");
    root.id = "root";
    document.body.append(root);
    height = 4000;
    let top = 0;
    Object.defineProperty(root, "scrollHeight", { get: () => height });
    Object.defineProperty(root, "clientHeight", { value: 800 });
    Object.defineProperty(root, "scrollTop", { get: () => top, set: (wanted) => { top = Math.max(0, Math.min(wanted, height - 800)); } });
  });
  afterEach(() => {
    root.remove();
    clientRows.names = ["Ava", "Ben"];
    window.history.replaceState(null, "", "/");
  });
  const button = (name) => screen.getByRole("button", { name });
  const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  const outOfView = (item) => { item.getBoundingClientRect = () => ({ top: -900 }); };
  const leaveFrom = async (from, { scrolledPast = false } = {}) => {
    render(<BrowserRouter><HistoryControls /><CrmDashboard authenticatedUser={member} /></BrowserRouter>, { container: root });
    await settled();
    act(() => button(from).focus());
    if (scrolledPast) outOfView(button(from));
    root.scrollTop = 1500;
    fireEvent.scroll(root);
    fireEvent.click(button("calendar"));
    expect(await screen.findByText("Calendar grid")).toBeInTheDocument();
    await settled();
  };
  const goBack = async () => {
    fireEvent.click(button("Browser back"));
    expect(await screen.findByText("Contact records")).toBeInTheDocument();
    await settled();
  };

  test("is in the row that was left, not on the title far above it", async () => {
    await leaveFrom("Mark Ben");
    await goBack();
    expect(root.scrollTop).toBe(1500);
    expect(button("Open Ben")).toHaveFocus();
  });

  test("finds that row at the same height on screen, however tall the rows above it are drawn this time", async () => {
    let above = 1900;
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect() {
      if (!this.matches('[data-flip="c-Ben"], [data-flip="c-Ben"] *')) return { top: 0 };
      // Once scrolled to, the rows above get their real height after that frame.
      if (above === 2100 && root.scrollTop === 1700) queueMicrotask(() => { above = 2700; });
      return { top: above - root.scrollTop };
    });
    await leaveFrom("Open Ben");
    above = 2100;
    await goBack();
    await waitFor(() => expect(button("Open Ben")).toHaveFocus());
    expect(root.scrollTop).toBe(2300);
    rects.mockRestore();
  });

  test("waits for that row when the list is drawn late", async () => {
    await leaveFrom("Open Ben");
    clientRows.names = [];
    await goBack();
    expect(document.body).toHaveFocus();
    const late = document.createElement("div");
    late.dataset.flip = "c-Ben";
    late.innerHTML = "<button>Late Ben</button>";
    screen.getByRole("main").append(late);
    await waitFor(() => expect(button("Late Ben")).toHaveFocus());
    late.remove();
  });

  test("does not pull the page to a row that had been scrolled out of view", async () => {
    await leaveFrom("Open Ben", { scrolledPast: true });
    await goBack();
    expect(root.scrollTop).toBe(1500);
    expect(screen.getByRole("heading", { name: "Clients" })).toHaveFocus();
  });

  test("does not hold the page up when that row has gone", async () => {
    await leaveFrom("Open Ben");
    clientRows.names = ["Ava"];
    height = 800;
    await goBack();
    height = 4000;
    await settled();
    expect(root.scrollTop).toBe(1500);
  });

  test("goes on from what is in view when a key is pressed before that row is there", async () => {
    await leaveFrom("Open Ben");
    clientRows.names = [];
    await goBack();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(screen.getByRole("heading", { name: "Clients" })).toHaveFocus();
  });

  test("leaves a control that stays on every page only when that is out of view", async () => {
    await leaveFrom("Open Ben");
    const bar = document.createElement("button");
    screen.getByRole("main").append(bar);
    act(() => bar.focus());
    await goBack();
    expect(bar).toHaveFocus();
    fireEvent.click(button("Browser forward"));
    expect(await screen.findByText("Calendar grid")).toBeInTheDocument();
    await settled();
    outOfView(bar);
    await goBack();
    expect(button("Open Ben")).toHaveFocus();
    bar.remove();
  });

  test("stays with someone who has taken it somewhere else", async () => {
    await leaveFrom("Open Ben");
    act(() => button("settings").focus());
    await goBack();
    expect(button("settings")).toHaveFocus();
  });
});

test("quick search says that it finds pages, not clients, and leads to Clients", async () => {
  await mount("/app?section=overview");
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const dialog = within(screen.getByRole("dialog", { name: "Command palette" }));
  expect(dialog.getByRole("status")).toBeEmptyDOMElement();
  fireEvent.change(dialog.getByRole("searchbox"), { target: { value: "Samir" } });
  expect(dialog.getByRole("status")).toHaveTextContent("No page matches “Samir”. To find a client, search in Clients.");
  fireEvent.click(dialog.getByRole("button", { name: "Open Clients" }));
  expect(screen.getByText("Contact records")).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).toBeNull();
  // What was typed is not asked for again, and stays out of the address.
  expect(clientsPage.props.startSearch).toBe("Samir");
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\?section=dashboard$/);
});

test("quick search finds clients without their accents, by number too, and opens one or the whole list", async () => {
  const names = ["Zoé Bélanger", "Ana Belmont", "Bella One", "Bella Two", "Bella Three", "Isabel Dee", "Tom Oak"];
  const leads = [...names.map((name, index) => ({ id: `c${index}`, name, phone: `416555010${index}` })), { id: "m", name: "Mai Lin", email: "mai@example.test" }, { id: "p", phone: "4165550109" }];
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ leads, revision: "r1", appointments: [], connected: false }) }));
  await mount("/app?section=dashboard");
  await waitFor(() => expect(clientsPage.props.leads).toHaveLength(9));
  const lookFor = (value) => {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
    return within(screen.getByRole("dialog", { name: "Command palette" })).getAllByRole("button").map((item) => item.textContent.replace(/\(416\).*|Open in.*/, ""));
  };
  // Five at most, names with a word that starts so before the others, then the rest in Clients.
  expect(lookFor("bel")).toEqual(["Ana Belmont", "Bella One", "Bella Three", "Bella Two", "Zoé Bélanger", "All matching clients"]);
  fireEvent.click(screen.getByRole("button", { name: /All matching clients/ }));
  expect(clientsPage.props.startSearch).toBe("bel");
  expect(lookFor("+1 (416) 555-0105")).toEqual(["Isabel Dee"]);
  fireEvent.keyDown(window, { key: "Escape" });
  // A person comes before a page that only has the letters inside its words.
  expect(lookFor("tom")).toEqual(["Tom Oak", "AutomationsMessages that go out on their own"]);
  fireEvent.keyDown(window, { key: "Escape" });
  // Without a phone number the email address is shown, and nothing is shown twice.
  expect(lookFor("mai")).toEqual(["Mai Linmai@example.test"]);
  fireEvent.keyDown(window, { key: "Escape" });
  lookFor("0109");
  expect(screen.getAllByText("(416) 555-0109")).toHaveLength(1);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(lookFor("belanger")).toEqual(["Zoé Bélanger"]);
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
  expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
  expect(clientsPage.props.drawerLead).toMatchObject({ id: "c0" });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Nobody Here" } });
  expect(screen.getByText("No page or client matches “Nobody Here”.")).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
  expect(clientsPage.props.startSearch).toBe("Nobody Here");
});

test("the first stop for the keyboard goes past the navigation to the page's title", async () => {
  await mount("/app?section=dashboard");
  const title = within(screen.getByRole("main")).getByRole("heading", { level: 1, name: "Clients" });
  fireEvent.click(screen.getByRole("link", { name: "Skip to content" }));
  expect(title).toHaveFocus();
  expect(screen.getByTestId("location")).toHaveTextContent("/app?section=dashboard");
});

test("Back closes More and stays on the page", async () => {
  window.matchMedia = (query) => ({ matches: query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} });
  await mount("/app?section=overview");
  const more = screen.getByRole("button", { name: "More: Open navigation" });
  fireEvent.click(more);
  expect(more).toHaveAttribute("aria-expanded", "true");
  await pressBack();
  expect(more).toHaveAttribute("aria-expanded", "false");
  expect(more).toHaveFocus();
  expect(screen.getByText("Retention overview")).toBeInTheDocument();
});

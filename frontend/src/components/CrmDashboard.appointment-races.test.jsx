import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import CrmDashboard from "./CrmDashboard";

vi.mock("./SettingsContext", () => { const value = { settings: {}, setUser: vi.fn() }; return { useSettings: () => value }; });
vi.mock("./Sidebar", () => ({ default: () => null }));
vi.mock("./LeadsDashboard", () => ({ default: () => null }));
vi.mock("./LeadModal", () => ({ default: () => null }));
vi.mock("./Appointments", () => ({ default: () => null }));
vi.mock("./Messages", () => ({ default: () => null }));
vi.mock("./NotificationsCenter", () => ({ default: () => null }));
vi.mock("./Notifications", () => ({ default: () => null }));
vi.mock("./AiPromptsDashboard", () => ({ default: () => null }));
vi.mock("./Settings", () => ({ default: () => null }));
vi.mock("./Insights", () => ({ default: () => null }));
vi.mock("./Invoices", () => ({ default: () => null }));
vi.mock("./Automations", () => ({ default: () => null }));
vi.mock("./InviteTeamModal", () => ({ default: () => null }));
vi.mock("./RetentionCommandCenter", () => ({ default: ({ appointments }) => <output data-testid="appointments">{appointments.map(item => item.title).join(",")}</output> }));
vi.mock("./OwnerConsole", () => ({ default: () => null }));
vi.mock("./TrialCommandBar", () => ({ default: () => null }));
vi.mock("./OnboardingGuide", () => ({ default: () => null }));

const member = { email: "member@example.test", role: "owner", platformOwner: false };
const originalFetch = global.fetch;
const deferred = () => { let resolve, reject; const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };
const response = appointments => ({ ok: true, json: async () => ({ appointments, timezone: "America/Toronto" }) });
const booking = title => ({ id: title, title, lead_id: "sample", appointment_time: "2026-11-14T10:00:00-05:00", timezone: "America/Toronto" });
let reads, writes;
beforeEach(() => {
  reads = []; writes = []; localStorage.clear();
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  global.fetch = vi.fn((url, options = {}) => {
    if (String(url).includes("/appointments/")) {
      const pending = { url: String(url), signal: options.signal, ...deferred() };
      (options.method === "POST" ? writes : reads).push(pending); return pending.promise;
    }
    return Promise.resolve({ ok: true, json: async () => ({ leads: [{ id: "sample", name: "Fictional client" }], revision: "r1", connected: false }) });
  });
});
afterEach(() => { global.fetch = originalFetch; delete window.matchMedia; delete window.RetainAI; localStorage.clear(); vi.restoreAllMocks(); });
const dashboard = (user = member, path = "/app?section=overview") => <MemoryRouter initialEntries={[path]}><CrmDashboard authenticatedUser={user} /></MemoryRouter>;
const changed = () => act(() => window.dispatchEvent(new Event("appointments:changed")));
async function mount() { const view = render(dashboard()); await waitFor(() => expect(reads).toHaveLength(1)); return view; }

test("the real Calendar shares one workspace load and one replaceable refresh with Overview", async () => {
  const team = { ...member, orgOwnerEmail: "workspace@example.test" };
  const view = render(dashboard(team, "/app?section=calendar"));
  await screen.findByRole("button", { name: "Add booking" });
  expect(reads).toHaveLength(1);
  expect(reads[0].url).toContain("workspace%40example.test");
  fireEvent.click(screen.getByRole("button", { name: "Next month" }));
  fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
  expect(reads).toHaveLength(1);
  changed();
  expect(reads).toHaveLength(2);
  expect(reads[0].signal.aborted).toBe(true);
  await act(async () => reads[1].reject(new Error("Offline")));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(reads).toHaveLength(3);
  await act(async () => reads[2].resolve(response([])));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  changed();
  view.unmount();
  expect(reads[3].signal.aborted).toBe(true);
});

test("a slow initial appointment list cannot replace a newer appointments-changed result", async () => {
  await mount(); changed(); expect(reads).toHaveLength(2);
  await act(async () => reads[1].resolve(response([booking("New booking")])));
  expect(screen.getByTestId("appointments")).toHaveTextContent("New booking");
  await act(async () => reads[0].resolve(response([])));
  expect(screen.getByTestId("appointments")).toHaveTextContent("New booking");
});

test("failed overlapping refreshes keep the last confirmed list and never revive an older result", async () => {
  await mount(); await act(async () => reads[0].resolve(response([booking("Confirmed booking")])));
  changed(); changed();
  await act(async () => reads[2].reject(new Error("Latest lookup failed")));
  await act(async () => reads[1].resolve(response([booking("Old booking")])));
  expect(screen.getByTestId("appointments")).toHaveTextContent("Confirmed booking");
  expect(screen.getByTestId("appointments")).not.toHaveTextContent("Old booking");
});

test("changing workspace clears its appointments and ignores the previous workspace's delayed response", async () => {
  const view = await mount();
  await act(async () => reads[0].resolve(response([booking("First workspace")])));
  changed();
  view.rerender(dashboard({ ...member, email: "second@example.test" }));
  await waitFor(() => expect(reads).toHaveLength(3));
  expect(screen.getByTestId("appointments")).toBeEmptyDOMElement();
  await act(async () => reads[1].resolve(response([booking("Private old booking")])));
  expect(screen.getByTestId("appointments")).toBeEmptyDOMElement();
  await act(async () => reads[2].resolve(response([booking("Second workspace")])));
  expect(screen.getByTestId("appointments")).toHaveTextContent("Second workspace");
});

test("unmount invalidates the pending read and removes its refresh listener", async () => {
  const view = await mount(); view.unmount(); changed();
  expect(reads).toHaveLength(1);
  await act(async () => reads[0].resolve(response([booking("Closed workspace")])));
  expect(screen.queryByTestId("appointments")).not.toBeInTheDocument();
});

test("import completion reloads its own workspace while legacy notifications remain compatible", async () => {
  await mount();
  const leadReads = () => global.fetch.mock.calls.filter(([url]) => /\/leads(?:\?|$)/.test(String(url))).length;
  const initial = leadReads(); expect(initial).toBeGreaterThan(0);
  await act(async () => window.dispatchEvent(new CustomEvent("leads:changed", { detail: { workspaceEmail: "other@example.test" } })));
  expect(leadReads()).toBe(initial);
  await act(async () => window.dispatchEvent(new CustomEvent("leads:changed", { detail: { workspaceEmail: member.email } })));
  expect(leadReads()).toBe(initial + 1);
  await act(async () => window.dispatchEvent(new Event("leads:changed")));
  expect(leadReads()).toBe(initial + 2);
});

test.each(["success", "failure"])("late quick-add %s after unmount does not refresh or alert another workspace", async result => {
  const view = render(dashboard(member, "/app?section=calendar"));
  await waitFor(() => expect(reads).toHaveLength(1));
  await act(async () => reads[0].resolve(response([])));
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
  fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "fict" } });
  fireEvent.click(dialog.getByRole("option", { name: "Fictional client" }));
  fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Fictional appointment" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
  expect(writes).toHaveLength(1); view.unmount();
  const dispatch = vi.spyOn(window, "dispatchEvent"), alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  await act(async () => result === "success" ? writes[0].resolve({ ok: true, json: async () => ({ ok: true }) }) : writes[0].reject(new Error("Old write failed")));
  expect(reads).toHaveLength(1);
  expect(dispatch.mock.calls.some(([event]) => event.type === "appointments:changed")).toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test("the month's form waits for the workspace's time zone, and books without one when it never came", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T20:00:00Z"));
  const bodies = [];
  const { fetch } = global;
  global.fetch = vi.fn((url, options = {}) => { if (options.method === "POST") bodies.push(JSON.parse(options.body)); return fetch(url, options); });
  try {
    render(dashboard(member, "/app?section=calendar"));
    await waitFor(() => expect(reads).toHaveLength(1));
    const open = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
      return within(await screen.findByRole("dialog", { name: "Add booking" }));
    };
    let dialog = await open();
    expect(dialog.getByLabelText("Day")).toHaveValue("");
    expect(dialog.getByLabelText("Time")).toHaveValue("");
    expect(dialog.queryByText(/Times are in/)).toBeNull();
    fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "fict" } });
    fireEvent.click(dialog.getByRole("option", { name: "Fictional client" }));
    fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Cut" } });
    fireEvent.change(dialog.getByLabelText("Day"), { target: { value: "2026-12-23" } });
    fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "10:00" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
    expect(bodies[0]).toMatchObject({ appointment_time: "2026-12-23T10:00:00" });
    expect(bodies[0]).not.toHaveProperty("timezone");
    await act(async () => writes[0].reject(new TypeError("Failed to fetch")));
    expect(await dialog.findByRole("alert")).toHaveTextContent("RetainAI could not be reached. This may already be saved, so check before trying again.");
    // The list is read again, and brings the zone. What was typed stays.
    expect(reads).toHaveLength(2);
    await act(async () => reads[1].resolve({ ok: true, json: async () => ({ appointments: [], timezone: "Asia/Tokyo" }) }));
    expect(await dialog.findByText(/Times are in Tokyo time\./)).toBeInTheDocument();
    expect(dialog.getByLabelText("Time")).toHaveValue("10:00");
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await open();
    expect(dialog.getByLabelText("Day")).toHaveValue("2026-12-23");
    expect(dialog.getByLabelText("Time")).toHaveValue("05:30");
  } finally { vi.useRealTimers(); }
});

test("My day reuses the initial dashboard read but still refreshes on a change", async () => {
  render(dashboard(member, "/app?section=myday&source=pwa"));
  await screen.findByRole("heading", { name: "Today's bookings" });
  expect(reads).toHaveLength(1);
  changed();
  expect(reads).toHaveLength(2);
  expect(reads[0].signal.aborted).toBe(true);
  await act(async () => reads[1].resolve(response([])));
  expect(screen.getByText(/Nothing booked today/)).toBeInTheDocument();
});

test("a stalled appointment body reaches retry", async () => {
  vi.useFakeTimers();
  try {
    global.fetch = vi.fn(async url => ({ok:true,json:async () =>
      String(url).includes("/appointments/") ? new Promise(() => {}) : {leads:[]}}));
    render(<MemoryRouter initialEntries={["/app?section=myday"]}><CrmDashboard authenticatedUser={member} /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(screen.getByText(/Could not refresh bookings/)).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

test("a booking saved from the month is confirmed as saved, and an email that did not go out stays on the page", async () => {
  render(dashboard(member, "/app?section=calendar"));
  await waitFor(() => expect(reads).toHaveLength(1));
  await act(async () => reads[0].resolve(response([])));
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
  fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "fict" } });
  fireEvent.click(dialog.getByRole("option", { name: "Fictional client" }));
  fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Fictional appointment" } });
  fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
  await act(async () => writes[0].resolve({ ok: true, json: async () => ({
    message: "Booking saved. Add your business mailing address in Settings before sending confirmation emails.",
    confirmation_sent: false, confirmation_reason: "sender_address_required",
  }) }));
  // In the calm voice: the booking is saved.
  await waitFor(() => expect(screen.getByText(/^Fictional client is booked for .+ at .+\. No confirmation email was sent\.$/)).toHaveAttribute("role", "status"));
  expect(screen.getByText(/Add your business mailing address in Settings/)).toHaveTextContent("Fictional client is booked. Add your business");
  expect(screen.getByRole("button", { name: "Open Settings" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close this message" }));
  expect(screen.queryByText(/Add your business mailing address/)).toBeNull();
});

import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import CrmDashboard from "./CrmDashboard";

// What happens when something is recorded from Today or a client's details,
// against a small stand-in for the server.

vi.mock("@react-oauth/google", () => ({ GoogleLogin: () => null }));
vi.mock("./SettingsContext", () => {
  const context = { settings: {}, setUser: vi.fn() };
  return { useSettings: () => context };
});
vi.mock("./Sidebar", () => ({ default: ({ setSection }) => <button onClick={() => setSection("overview")}>Overview page</button> }));
const drawer = vi.hoisted(() => ({ props: null }));
vi.mock("./ClientDrawer", () => ({ default: (props) => { drawer.props = props; return null; } }));
vi.mock("./RetentionCommandCenter", () => ({ default: () => <h1>Overview</h1> }));
vi.mock("./LeadModal", () => ({ default: () => null }));
vi.mock("./TrialCommandBar", () => ({ default: () => null }));

const user = { email: "rec@example.test", role: "member", timezone: "America/Toronto" };
const lily = { id: "lily", name: "Lily Pham", phone: "416 555 0117", last_outreach_at: "2026-10-01T10:00:00Z" };
const theo = { id: "theo", name: "Theo Park", phone: "416 555 0118" };
const originalFetch = global.fetch;
let server;

const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const answer = async (url, options = {}) => {
  const path = String(url).replace(/^.*\/api\//, "");
  const body = options.body ? JSON.parse(options.body) : null;
  server.calls.push({ method: options.method || "GET", path, body });
  const special = server.on?.(path, options.method || "GET", body);
  if (special) return special;
  if (path.startsWith("appointments/") && options.method === "PUT") {
    server.visits = server.visits.map((visit) => ({ ...visit, status: body.status, done: body.status !== "scheduled", updated_at: `save-${server.calls.length}` }));
    return json({ updated: true, appointment: server.visits[0] });
  }
  if (path.startsWith("appointments/")) return json({ appointments: server.visits, timezone: "America/Toronto" });
  if (path === "leads" && options.method === "POST") {
    server.leads = body.leads;
    return json({ ok: true, count: body.leads.length, leads: body.leads, revision: "r2" });
  }
  if (path === "leads") return json({ leads: server.leads, revision: "r1" });
  return json({ connected: false });
};

async function mount(start = "/app") {
  render(<MemoryRouter initialEntries={[start]}><CrmDashboard authenticatedUser={user} /></MemoryRouter>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const booking = () => within(screen.getByRole("region", { name: "Today's bookings" }));
const puts = () => server.calls.filter((call) => call.method === "PUT").map((call) => call.body);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T20:00:00Z"));
  window.matchMedia = vi.fn((query) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  server = {
    calls: [],
    leads: [lily, theo],
    visits: [{ id: "v1", lead_id: "theo", title: "Beard trim", appointment_time: "2026-12-22T16:00:00Z", timezone: "America/Toronto", status: "scheduled", done: false, updated_at: "first" }],
  };
  global.fetch = vi.fn(answer);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); global.fetch = originalFetch; localStorage.clear(); delete window.RetainAI; delete window.matchMedia; });

test("undoing an outcome puts back the earlier status, and only over the save it is taking back", async () => {
  await mount();
  fireEvent.click(await booking().findByRole("button", { name: "Complete" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Theo Park's booking is open again.")).toBeInTheDocument();
  const [first, second] = puts();
  expect(first).toEqual({ status: "completed" });
  expect(second).toEqual({ status: "scheduled", if_updated_at: expect.stringMatching(/^save-/) });
  expect(await booking().findByRole("button", { name: "Complete" })).toBeInTheDocument();
});

test("an outcome changed elsewhere since is left alone, and Undo says so", async () => {
  await mount();
  fireEvent.click(await booking().findByRole("button", { name: "Complete" }));
  server.on = (path, method) => (method === "PUT" ? json({ error: "This booking has changed since." }, 409) : null);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Something newer is recorded for Theo Park's booking, so it was left as it is.")).toBeInTheDocument();
});

test("a saved outcome stays when the list cannot be loaded again", async () => {
  await mount();
  const complete = await booking().findByRole("button", { name: "Complete" });
  server.on = (path, method) => (path.startsWith("appointments/") && method === "GET" ? json({ error: "busy" }, 503) : null);
  fireEvent.click(complete);
  expect(await screen.findByText("Theo Park's visit is complete.")).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(booking().getByText("Complete")).toBeInTheDocument();
  expect(booking().queryByRole("button", { name: "Complete" })).toBeNull();
});

test("contacted from a client's details shows at once and is put back, in plain words, when offline", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  server.on = (path) => { if (path === "leads/contacted") throw new TypeError("Failed to fetch"); return null; };
  const outreach = () => drawer.props.leads.find((lead) => lead.id === "lily").last_outreach_at;
  let marking;
  act(() => { marking = drawer.props.onContactedLead(lily); });
  expect(outreach()).toBe("2026-12-22T20:00:00.000Z");
  await act(async () => { await marking; });
  expect(outreach()).toBe(lily.last_outreach_at);
  expect(screen.getByText(/could not be reached, so this was not saved/)).toBeInTheDocument();
  expect(screen.queryByText(/failed to fetch/i)).toBeNull();
});

test("a client deleted on another device is never written back from an open page", async () => {
  await mount();
  const gone = { id: "gone", name: "Gone Client" };
  await expect(drawer.props.onUpdateLead({ ...gone, reminders: [] }, { reminders: [] })).rejects.toThrow(/no longer in your client list/);
  expect(server.calls.some((call) => call.method === "POST" && call.path === "leads")).toBe(false);
});

test("a delete that fails is said on the page it was made from, and cleared on the next one", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  server.on = (path, method) => (path === "leads" && method === "POST" ? json({ error: "The list could not be saved." }, 500) : null);
  await act(async () => { await drawer.props.onDeleteLead("lily"); });
  expect(screen.getByRole("alert")).toHaveTextContent("The list could not be saved.");
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Overview page" }));
  expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("the tab names the page, and a page opened from a control that went with the old one starts at its title", async () => {
  await mount();
  expect(document.title).toBe("Today | RetainAI");
  act(() => window.RetainAI.openSection("overview"));
  expect(document.title).toBe("Overview | RetainAI");
  await waitFor(() => expect(screen.getByRole("heading", { name: "Overview" })).toHaveFocus());
});

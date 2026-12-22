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
vi.mock("./Sidebar", () => ({ default: ({ setSection, onLogout }) => <><button onClick={() => setSection("overview")}>Overview page</button><button onClick={onLogout}>Log out</button></> }));
const drawer = vi.hoisted(() => ({ props: null }));
const form = vi.hoisted(() => ({ props: null }));
vi.mock("./ClientDrawer", () => ({ default: (props) => { drawer.props = props; return null; } }));
vi.mock("./RetentionCommandCenter", () => ({ default: () => <h1>Overview</h1> }));
vi.mock("./LeadModal", () => ({ default: (props) => { form.props = props; return null; } }));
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
  fireEvent.click(await booking().findByRole("button", { name: /^Complete/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Theo Park's booking is open again.")).toBeInTheDocument();
  const [first, second] = puts();
  expect(first).toEqual({ status: "completed", if_updated_at: "first" });
  expect(second).toEqual({ status: "scheduled", if_updated_at: expect.stringMatching(/^save-/) });
  expect(await booking().findByRole("button", { name: /^Complete/ })).toBeInTheDocument();
});

test("an outcome changed elsewhere since is left alone, and Undo says so", async () => {
  await mount();
  fireEvent.click(await booking().findByRole("button", { name: /^Complete/ }));
  server.on = (path, method) => (method === "PUT" ? json({ error: "This booking has changed since." }, 409) : null);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Something newer is recorded for Theo Park's booking, so it was left as it is.")).toBeInTheDocument();
});

describe("an outcome for a booking another device changed since it was read here", () => {
  const complete = async (change) => {
    await mount();
    const button = await booking().findByRole("button", { name: /^Complete/ });
    server.visits = [{ ...server.visits[0], updated_at: "phone", ...change }];
    server.on = (path, method, body) => (method === "PUT" && body.if_updated_at !== "phone"
      ? json({ error: "This booking has changed since.", appointment: server.visits[0] }, 409) : null);
    fireEvent.click(button);
  };

  test.each([
    ["another outcome", { status: "no-show", done: true }],
    ["another day", { appointment_time: "2026-12-23T16:00:00Z" }],
  ])("is not written over %s, which Today then shows", async (_what, change) => {
    await complete(change);
    expect(await screen.findByText("Something newer is recorded for Theo Park's booking, so it was left as it is.")).toBeInTheDocument();
    await waitFor(() => expect(booking().queryByRole("button", { name: /^Complete/ })).toBeNull());
    expect(server.visits[0]).toMatchObject({ status: "scheduled", updated_at: "phone", ...change });
  });

  test("is added to a change of something else", async () => {
    await complete({ notes: "Running late" });
    expect(await screen.findByText("Theo Park's visit is complete.")).toBeInTheDocument();
    expect(server.visits[0]).toMatchObject({ status: "completed", notes: "Running late" });
  });
});

test("an outcome whose answer never came is not called unsaved, and Today shows what the server has", async () => {
  await mount();
  const complete = await booking().findByRole("button", { name: /^Complete/ });
  server.on = (path, method) => {
    if (method !== "PUT") return null;
    server.visits = server.visits.map((visit) => ({ ...visit, status: "completed", done: true, updated_at: "stored" }));
    throw new TypeError("Failed to fetch");
  };
  fireEvent.click(complete);
  expect(await screen.findByText("RetainAI could not be reached. This may already be saved, so check before trying again.")).toBeInTheDocument();
  expect(await booking().findByText("Complete")).toBeInTheDocument();
  expect(booking().queryByRole("button", { name: /^Complete/ })).toBeNull();
});

test("a saved outcome stays when the list cannot be loaded again", async () => {
  await mount();
  const complete = await booking().findByRole("button", { name: /^Complete/ });
  server.on = (path, method) => (path.startsWith("appointments/") && method === "GET" ? json({ error: "busy" }, 503) : null);
  fireEvent.click(complete);
  expect(await screen.findByText("Theo Park's visit is complete.")).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(booking().getByText("Complete")).toBeInTheDocument();
  expect(booking().queryByRole("button", { name: /^Complete/ })).toBeNull();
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
  expect(screen.getByText(/could not be reached\. This may already be saved/)).toBeInTheDocument();
  expect(screen.queryByText(/failed to fetch/i)).toBeNull();
});

test("undoing a mark says what is recorded then: no contact, or the one before it", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  let before;
  server.on = (path, method, body) => {
    if (path === "leads/contacted") return json({ ok: true, lead: { ...lily, last_outreach_at: "2026-12-22T20:00:00Z" }, previous: { last_outreach_at: before } });
    if (path === "leads/contacted/undo") return json({ ok: true, lead: { ...lily, last_outreach_at: body.previous.last_outreach_at } });
    return null;
  };
  const undone = async (earlier) => {
    before = earlier;
    await act(async () => { await drawer.props.onContactedLead(lily); });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  };
  await undone(undefined);
  expect(await screen.findByText("Lily Pham is no longer marked as contacted.")).toBeInTheDocument();
  // Someone else on the team had marked her a few minutes earlier.
  await undone("2026-12-22T19:50:00Z");
  expect(await screen.findByText("Undone. Lily Pham is still recorded as contacted today.")).toBeInTheDocument();
  // Late in the evening in Toronto, already the next day in UTC.
  await undone("2026-12-20T03:00:00Z");
  expect(await screen.findByText("Undone. Lily Pham is still recorded as contacted on Dec 19.")).toBeInTheDocument();
  // A day without a time is that day, also in a browser that is hours ahead of the business.
  vi.stubEnv("TZ", "UTC");
  try {
    await undone("2026-12-16");
    expect(await screen.findByText("Undone. Lily Pham is still recorded as contacted on Dec 16.")).toBeInTheDocument();
  } finally { vi.unstubAllEnvs(); }
});

test("a change someone else made first is kept, and handed back to whoever tried to save another", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  const theirs = [{ ...lily, rebook_interval_days: 28 }, theo];
  server.on = (path, method, body) => (path === "leads" && method === "POST" && body.base_revision !== "r9"
    ? json({ error: "leads_changed", revision: "r9", leads: theirs }, 409) : null);
  let stored;
  await act(async () => { stored = await drawer.props.onUpdateLead({ ...lily, rebook_interval_days: 21 }, { rebook_interval_days: 21 }); });
  expect(stored).toMatchObject({ id: "lily", rebook_interval_days: 28 });
  expect(server.leads).toEqual(theirs);
  expect(screen.getAllByText("Someone else changed Lily Pham\u2019s rebooking interval. We kept their change. Review the client and edit again if needed.")[0]).toBeInTheDocument();
});

test("a change to a client deleted on another device is refused, and does not bring them back", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  act(() => { drawer.props.setLead(drawer.props.leads[0]); });
  server.on = (path, method, body) => (path === "leads" && method === "POST" && body.base_revision !== "r9"
    ? json({ error: "leads_changed", revision: "r9", leads: [theo] }, 409) : null);
  let refused;
  await act(async () => { refused = await drawer.props.onUpdateLead({ ...lily, rebook_interval_days: 21 }, { rebook_interval_days: 21 }).catch((error) => error.message); });
  expect(refused).toBe("Lily Pham is no longer in your client list, so the change was not saved.");
  expect(server.leads).toEqual([theo]);
  expect(drawer.props.leads).toEqual([theo]);
  // Their details stay open, without the change.
  expect(drawer.props.lead).toEqual(lily);
  expect(screen.getAllByText(refused)[0]).toBeInTheDocument();
});

test("after a delete the keyboard goes to the next client, unless another was opened meanwhile", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  server.leads = [lily, theo, { id: "vera", name: "Vera Quinn" }, { id: "wes", name: "Wes Moss" }, { id: "yara", name: "Yara Voss" }];
  server.visits = ["2026-10-01", "2026-11-01"].map((day) => ({ id: day, lead_id: "lily", title: "Cut", appointment_time: `${day}T16:00:00Z`, timezone: "America/Toronto", status: "completed", done: true }));
  await mount("/app?section=dashboard");
  const name = (text) => screen.findByRole("button", { name: text });
  await name("Theo Park");
  const remove = async (id, meanwhile) => {
    let finish;
    server.on = (path, method, body) => (path === "leads" && method === "POST"
      ? new Promise((resolve) => { finish = () => resolve(json({ ok: true, count: body.leads.length, leads: body.leads, revision: `after ${id}` })); }) : null);
    act(() => { drawer.props.setLead(drawer.props.leads.find((lead) => lead.id === id)); });
    let deleting;
    act(() => { deleting = drawer.props.onDeleteLead(id); });
    await waitFor(() => expect(finish).toBeTruthy());
    await meanwhile?.();
    await act(async () => { finish(); await deleting; });
    act(() => { drawer.props.setLead(null); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
  };
  await remove("theo");
  expect(await name("Vera Quinn")).toHaveFocus();
  // Opened from their row, which gets the keyboard back when they are closed.
  await remove("vera", async () => {
    act(() => { drawer.props.setLead(drawer.props.leads.find((lead) => lead.id === "lily")); });
    (await name("Lily Pham")).focus();
  });
  expect(await name("Lily Pham")).toHaveFocus();
  // Their own panel closed while it ran: its row has gone, so the title was given the keyboard.
  const close = async () => {
    act(() => { drawer.props.setLead(null); });
    const title = screen.getByRole("heading", { level: 1 });
    title.tabIndex = -1;
    title.focus();
  };
  await remove("wes", close);
  expect(await name("Yara Voss")).toHaveFocus();
  // Not from the title of another page, which can list the same clients.
  await remove("yara", async () => {
    await close();
    act(() => window.RetainAI.openSection("myday"));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });
  expect(await name("Lily Pham")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

test("a booking that carries only an email address is given to the one client who has it", async () => {
  const slot = { appointment_time: "2026-12-15T16:00:00Z", timezone: "America/Toronto", title: "Cut" };
  server.leads = [
    // The calendar has this visit as cancelled since.
    { ...lily, email: "Lily@example.test", appointments: [{ date: "2026-12-15", time: "11:00", title: "Cut", done: true }] },
    { ...theo, email: "family@example.test" },
    { id: "may", name: "May Park", email: "family@example.test" },
  ];
  server.visits = [
    { ...slot, id: "v1", lead_email: "lily@example.test", status: "cancelled", done: true },
    { ...slot, id: "v2", lead_email: "family@example.test", status: "scheduled", done: false },
  ];
  await mount();
  await waitFor(() => expect(drawer.props.appointments).toHaveLength(2));
  const [hers, shared] = drawer.props.appointments;
  expect(hers).toMatchObject({ status: "cancelled", lead: { id: "lily" } });
  expect(shared.lead).toMatchObject({ id: "", email: "family@example.test" });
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
  // At the top of the page, and where it can be seen with a client open.
  expect(screen.getAllByText("Lily Pham was not deleted. The list could not be saved.")).toHaveLength(2);
  expect(screen.getByRole("heading", { name: "Today's bookings" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Overview page" }));
  expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
  // One is left: the passing notice, which leaves by itself.
  expect(screen.getAllByText("Lily Pham was not deleted. The list could not be saved.")).toHaveLength(1);
});

test("a delete that was stored but whose answer was lost says so and reads the list again", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  server.on = (path, method) => {
    if (path !== "leads" || method !== "POST") return null;
    server.leads = [theo];
    throw new TypeError("Failed to fetch");
  };
  await act(async () => { await drawer.props.onDeleteLead("lily"); });
  expect(screen.getAllByText("RetainAI could not be reached. Lily Pham may already be deleted, so check before trying again.")[0]).toBeInTheDocument();
  await waitFor(() => expect(drawer.props.leads.map((lead) => lead.id)).toEqual(["theo"]));
});

test("a note whose save fails after the client was closed is kept, said, and saved on a retry", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  let fail;
  server.on = (path, method) => (path === "leads" && method === "POST" ? new Promise((resolve) => { fail = () => resolve(json({ error: "Storage is busy." }, 500)); }) : null);
  const notes = [{ id: "n1", text: "Patch test first" }];
  let saving;
  act(() => { saving = drawer.props.onUpdateLead({ ...lily, updates: notes }, { updates: notes }).catch(() => "failed"); });
  await waitFor(() => expect(fail).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Overview page" }));
  await screen.findByRole("heading", { name: "Overview" });
  await act(async () => { fail(); await saving; });
  const words = "The change for Lily Pham is not saved yet. Keep this page open and try again.";
  expect(screen.getAllByText(words).some((item) => item.getAttribute("aria-live") === "assertive")).toBe(true);
  expect(screen.queryByText(/kept on this device/)).toBeNull();
  expect(drawer.props.leads.find((lead) => lead.id === "lily").updates).toEqual(notes);
  server.on = null;
  fireEvent.click(screen.getByRole("button", { name: "Retry saving" }));
  await waitFor(() => expect(server.leads.find((lead) => lead.id === "lily").updates).toEqual(notes));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry saving" })).toBeNull());
  expect(screen.getAllByText("The change for Lily Pham is saved.")).toHaveLength(1);
});

test("a change that failed after its client was closed is sent by the save that waited behind it", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  let fail;
  server.on = (path, method) => (path === "leads" && method === "POST" ? new Promise((resolve) => { fail = () => resolve(json({ error: "Storage is busy." }, 503)); }) : null);
  const reminders = [{ id: "r1", text: "Call back", done: true }];
  const notes = [{ id: "n1", text: "Prefers mornings" }];
  let first;
  let second;
  act(() => { drawer.props.setLead(lily); });
  act(() => { first = drawer.props.onUpdateLead({ ...lily, reminders }, { reminders }).catch((error) => error); });
  await waitFor(() => expect(fail).toBeTruthy());
  act(() => { drawer.props.setLead(theo); });
  act(() => { second = drawer.props.onUpdateLead({ ...theo, updates: notes }, { updates: notes }); });
  server.on = null;
  await act(async () => { fail(); await Promise.all([first, second]); });
  // The client's details must not offer it as well: it would be stored twice.
  expect(await first).toMatchObject({ kept: true });
  const stored = (id) => server.leads.find((lead) => lead.id === id);
  await waitFor(() => expect(stored("theo").updates).toEqual(notes));
  expect(stored("lily").reminders).toEqual(reminders);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry saving" })).toBeNull());
});

test("a client list read while a save was on its way does not take the saved note away", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  const notes = [{ id: "n1", text: "Patch test first" }];
  let store;
  let read;
  server.on = (path, method, body) => {
    if (path !== "leads") return null;
    if (method === "POST") return new Promise((resolve) => { store = () => { server.leads = body.leads; server.on = null; resolve(json({ ok: true, count: 2, leads: body.leads, revision: "r2" })); }; });
    const before = server.leads;
    return new Promise((resolve) => { read = () => resolve(json({ leads: before, revision: "r1" })); });
  };
  act(() => { window.dispatchEvent(new CustomEvent("leads:changed", { detail: { workspaceEmail: user.email } })); });
  await waitFor(() => expect(read).toBeTruthy());
  let saving;
  act(() => { saving = drawer.props.onUpdateLead({ ...lily, updates: notes }, { updates: notes }); });
  await waitFor(() => expect(store).toBeTruthy());
  await act(async () => { store(); await saving; });
  await act(async () => { read(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(drawer.props.leads.find((lead) => lead.id === "lily").updates).toEqual(notes);
});

test("adding, changing and deleting a client is said once it is stored, with the bookings that stay", async () => {
  const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
  server.visits = [
    { id: "v1", lead_id: "theo", title: "Beard trim", appointment_time: "2026-12-22T16:00:00Z", timezone: "America/Toronto", status: "scheduled", done: false },
    { id: "v2", lead_id: "theo", title: "Cut", appointment_time: "2027-01-05T16:00:00Z", timezone: "America/Toronto", status: "scheduled", done: false },
  ];
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  act(() => form.props.onSave({ name: "Zed Tester", phone: "416 555 0119" }));
  expect(screen.queryByText("Zed Tester added.")).toBeNull();
  expect(await screen.findByText("Zed Tester added.")).toBeInTheDocument();
  expect(server.leads.map((lead) => lead.name)).toContain("Zed Tester");
  act(() => form.props.onSave({ ...lily, name: "Lily P" }));
  expect(await screen.findByText("Lily P saved.")).toBeInTheDocument();
  await act(async () => { await drawer.props.onDeleteLead("theo"); });
  expect(ask).toHaveBeenLastCalledWith("Delete Theo Park? This permanently removes the client from this workspace. Their upcoming booking stays in your calendar.");
  expect(screen.getByText("Theo Park deleted. Their upcoming booking stays in your calendar.")).toBeInTheDocument();
});

const open = (section) => act(async () => { window.RetainAI.openSection(section); await new Promise((resolve) => setTimeout(resolve, 0)); });
const openBookings = async () => {
  await open("calendar");
  fireEvent.click(screen.getByRole("button", { name: "Bookings" }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

test("taking back a legacy booking's outcome from another page keeps what was saved on the clients since", async () => {
  const visit = { title: "Colour", date: "2026-12-21", time: "15:00", done: false };
  server.leads = [{ ...lily, appointments: [visit] }, theo];
  server.visits = [];
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  await openBookings();
  fireEvent.click(await screen.findByRole("button", { name: /^No-show/ }));
  expect(await screen.findByText("Lily Pham marked as a no-show.")).toBeInTheDocument();
  await open("dashboard");
  act(() => form.props.onSave({ ...theo, name: "Theo P" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(server.leads[0].appointments[0].status).toBe("scheduled"));
  expect(storedNames()).toEqual(["Lily Pham", "Theo P"]);
  expect(drawer.props.leads.map((lead) => lead.name)).toEqual(["Lily Pham", "Theo P"]);
  expect(server.leads[0].appointments).toEqual([{ ...visit, completed: false, is_done: false, status: "scheduled" }]);
});

test("a legacy booking a teammate gave another outcome is not taken back from another page", async () => {
  const visit = { title: "Colour", date: "2026-12-21", time: "15:00", done: false };
  server.leads = [{ ...lily, appointments: [visit] }, theo];
  server.visits = [];
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  await openBookings();
  fireEvent.click(await screen.findByRole("button", { name: /^Complete/ }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: /^How did it go/ })).getByRole("button", { name: "Skip for now" }));
  await screen.findByRole("button", { name: "Undo" });
  await open("dashboard");
  const theirs = { ...visit, done: true, completed: false, is_done: true, status: "no_show" };
  server.leads = [{ ...lily, appointments: [theirs] }, theo];
  act(() => { window.dispatchEvent(new CustomEvent("leads:changed", { detail: { workspaceEmail: user.email } })); });
  await waitFor(() => expect(drawer.props.leads[0].appointments).toEqual([theirs]));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Something newer is recorded for Lily Pham's booking, so it was left as it is.")).toBeInTheDocument();
  expect(server.leads[0].appointments).toEqual([theirs]);
  expect(drawer.props.leads[0].appointments).toEqual([theirs]);
});

test("an outcome taken back from Today is taken back on the bookings page too, once", async () => {
  await mount();
  fireEvent.click(await booking().findByRole("button", { name: /^Complete/ }));
  await screen.findByRole("button", { name: "Undo" });
  await openBookings();
  expect(await screen.findByRole("button", { name: "History" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^No-show/ })).toBeNull();
  const reads = () => server.calls.filter((call) => call.method === "GET" && call.path.startsWith("appointments/")).length;
  const before = reads();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^No-show/ })).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  // One read for the page and one for the rest of the app.
  expect(reads()).toBe(before + 2);
  expect(screen.getAllByText("Theo Park's booking is open again.")).toHaveLength(1);
});

test("an outcome taken back after the bookings page was left and opened again shows there too", async () => {
  await mount();
  await openBookings();
  fireEvent.click(await screen.findByRole("button", { name: /^No-show/ }));
  expect(await screen.findByText("Theo Park marked as a no-show.")).toBeInTheDocument();
  await open("dashboard");
  await openBookings();
  expect(screen.queryByRole("button", { name: /^No-show/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^No-show/ })).toBeInTheDocument();
});

test("a client can be deleted after the bookings page was open", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  await openBookings();
  await open("dashboard");
  await act(async () => { expect(await drawer.props.onDeleteLead("theo")).toBe(true); });
  expect(server.leads).toEqual([lily]);
});

test("a booking from the month names the address its form showed, also when it is gone", async () => {
  server.leads = [{ ...lily, email: "old@example.test" }, { ...theo, email: "theo@example.test" }];
  await mount("/app?section=calendar");
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  const add = async (name) => {
    fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
    fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: name } });
    fireEvent.click(dialog.getByRole("option", { name: new RegExp(name) }));
    fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Cut" } });
    fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    return server.calls.filter((call) => call.method === "POST" && call.path.startsWith("appointments/")).at(-1).body;
  };
  expect(await add("Theo Park")).toMatchObject({ lead_id: "theo", lead_email: "theo@example.test" });
  server.on = (path, method) => (path === "leads" && method === "POST" ? json({ error: "Storage is busy." }, 500) : null);
  act(() => form.props.onSave({ ...lily, email: "" }));
  expect(await add("Lily Pham")).toMatchObject({ lead_id: "lily", lead_email: "" });
});

test("the tab names the page, and a page opened from a control that went with the old one starts at its title", async () => {
  await mount();
  expect(document.title).toBe("Today | RetainAI");
  act(() => window.RetainAI.openSection("overview"));
  expect(document.title).toBe("Overview | RetainAI");
  await waitFor(() => expect(screen.getByRole("heading", { name: "Overview" })).toHaveFocus());
});

const leavingIsAsked = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const addClient = (client) => act(() => form.props.onSave({ updates: [], tags: [], ...client }));
const storedNames = () => server.leads.map((lead) => lead.name);

test("the browser asks before the page is closed for exactly as long as something is not saved", async () => {
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  expect(leavingIsAsked()).toBe(false);
  addClient({ name: "Zed Tester", phone: "416 555 0119" });
  expect(leavingIsAsked()).toBe(true);
  expect(await screen.findByText("Zed Tester added.")).toBeInTheDocument();
  expect(leavingIsAsked()).toBe(false);

  server.on = (path, method) => { if (path === "leads" && method === "POST") throw new TypeError("Failed to fetch"); return null; };
  addClient({ name: "Yan Tester", phone: "416 555 0120" });
  act(() => form.props.onSave({ ...lily, name: "Lily P" }));
  expect((await screen.findAllByText("The changes for 2 clients are not saved yet. Check your connection, keep this page open and try again."))[0]).toBeInTheDocument();
  expect(leavingIsAsked()).toBe(true);
  server.on = null;
  const sent = () => server.calls.filter((call) => call.method === "POST" && call.path === "leads").length;
  const before = sent();
  fireEvent.click(screen.getByRole("button", { name: "Retry saving" }));
  fireEvent.click(screen.getByRole("button", { name: "Saving" }));
  expect(await screen.findByText("The changes for 2 clients are saved.")).toBeInTheDocument();
  expect(sent()).toBe(before + 1);
  expect(leavingIsAsked()).toBe(false);
  expect(storedNames()).toEqual(expect.arrayContaining(["Yan Tester", "Lily P"]));
});

test("logging out with something unsaved is asked once, by the app", async () => {
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  server.on = (path, method) => (path === "leads" && method === "POST" ? json({ error: "[Errno 28] No space" }, 500) : null);
  addClient({ name: "Zed Tester", phone: "416 555 0119" });
  await screen.findByRole("button", { name: "Retry saving" });
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  expect(ask).toHaveBeenCalledWith("Zed Tester is not saved yet and will be lost. Log out anyway?");
  expect(leavingIsAsked()).toBe(true);
  expect(server.calls.some((call) => call.path === "logout")).toBe(false);
  ask.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  expect(ask).toHaveBeenCalledTimes(2);
  expect(leavingIsAsked()).toBe(false);
  await waitFor(() => expect(server.calls.some((call) => call.path === "logout")).toBe(true));
});

test("logging out while a new client is on its way to the server is asked too", async () => {
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  let store;
  server.on = (path, method, body) => (path === "leads" && method === "POST" ? new Promise((resolve) => { store = () => resolve(json({ ok: true, count: 3, leads: body.leads, revision: "r2" })); }) : null);
  addClient({ name: "Zed Tester", phone: "416 555 0119" });
  await waitFor(() => expect(store).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  expect(ask).toHaveBeenCalledWith("Zed Tester is not saved yet and will be lost. Log out anyway?");
  await act(async () => { store(); });
  expect(await screen.findByText("Zed Tester added.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Log out" }));
  expect(ask).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(server.calls.some((call) => call.path === "logout")).toBe(true));
});

test("a client who is already here is not added a second time without asking", async () => {
  server.leads = [{ ...lily, email: "Lily@Example.test" }, theo];
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  addClient({ name: "Lily", email: " lily@example.TEST " });
  const question = within(await screen.findByRole("dialog", { name: "Add a second client?" }));
  expect(question.getByText("Lily Pham already has this email address.")).toBeInTheDocument();
  expect(drawer.props.leads).toHaveLength(2);
  // Back to the form, which was never closed.
  fireEvent.click(question.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  addClient({ name: "Lily", email: "lily@example.test" });
  fireEvent.click(await screen.findByRole("button", { name: "Open client" }));
  expect(drawer.props.lead).toMatchObject({ id: "lily" });
  expect(form.props.open).toBe(false);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.calls.some((call) => call.method === "POST" && call.path === "leads")).toBe(false);
});

test("family who share a phone number are added with one press, with all that was typed", async () => {
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await mount();
  await waitFor(() => expect(drawer.props.leads).toHaveLength(2));
  const updates = [{ id: "n1", text: "Lily's daughter" }];
  // Opening Lily would drop what was typed, so that is asked first.
  addClient({ name: "May Pham", phone: "416 555 0117" });
  fireEvent.click(await screen.findByRole("button", { name: "Open client" }));
  expect(ask).toHaveBeenLastCalledWith("Open Lily Pham without saving what you wrote?");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  addClient({ name: "Lily", phone: "+1 (416) 555-0117", updates });
  fireEvent.click(await screen.findByRole("button", { name: "Open client" }));
  expect(ask).toHaveBeenCalledTimes(2);
  expect(drawer.props.lead).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  addClient({ name: "May Pham", phone: "+1 (416) 555-0117", email: "may@example.test", updates });
  expect(await screen.findByText("Lily Pham already has this phone number.")).toBeInTheDocument();
  const add = screen.getByRole("button", { name: "Add anyway" });
  fireEvent.click(add);
  fireEvent.click(add);
  expect(await screen.findByText("May Pham added.")).toBeInTheDocument();
  expect(server.leads.find((lead) => lead.name === "May Pham")).toMatchObject({ phone: "+1 (416) 555-0117", updates });
  expect(screen.queryByRole("dialog")).toBeNull();
  // Editing someone is never asked about.
  act(() => form.props.onSave({ ...server.leads.find((lead) => lead.name === "May Pham"), name: "May P" }));
  expect(await screen.findByText("May P saved.")).toBeInTheDocument();
});

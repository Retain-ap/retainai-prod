import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Appointments, { localAppointmentKey } from "./Appointments";
import { NoticeProvider } from "./Notices";
import { applyLeadChanges, diffLeads } from "../leadSync";
import pressBack from "./pressBack";

const user = { email: "owner@example.com" };
const appointment = { _localKey: "appt-1", title: "Colour consult", date: "2026-01-15", time: "10:00", done: false };
const lead = { id: "lead-1", name: "Jamie", email: "jamie@example.com", appointments: [appointment] };
const imported = { id: "imported", name: "Imported Cara", email: "cara@example.com", imported_at: "2026-11-06T00:00:00Z" };

function mockServer(storedLeads) {
  const calls = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url: String(url), method, body });
    if (String(url).includes("/api/appointments/")) {
      return { ok: true, status: 200, json: async () => ({ appointments: [] }) };
    }
    if (String(url).endsWith("/api/leads") && method === "GET") {
      return { ok: true, status: 200, json: async () => ({ ok: true, leads: storedLeads, revision: "rev-1" }) };
    }
    if (String(url).endsWith("/api/leads") && method === "POST") {
      const stored = body.base_revision === "rev-1" ? body.leads : null;
      return stored
        ? { ok: true, status: 200, json: async () => ({ ok: true, count: stored.length, revision: "rev-2", leads: stored }) }
        : { ok: false, status: 428, json: async () => ({ ok: false, code: "revision_required" }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });
  return calls;
}

afterEach(() => {
  delete global.fetch;
  window.history.replaceState(null, "", "/");
});

/** Pressing a row opens its booking. */
const openBooking = async (name = "Jamie", index = 0) => {
  fireEvent.click((await screen.findAllByRole("button", { name }))[index]);
  await screen.findByRole("dialog");
};
/** Completes a visit that has started from its dialog. Its row has a Complete button of its own. */
const completeBooking = async (name, index) => {
  await openBooking(name, index);
  fireEvent.click(screen.getByRole("button", { name: "Mark as complete" }));
};

test("editing a title keeps the second 1:30 during the fall clock change", async () => {
  const row = { id: "fall", lead_id: lead.id, title: "Visit", timezone: "America/Toronto", appointment_time: "2026-11-01T01:30:00-05:00" };
  const writes = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (options.method === "PUT") writes.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ appointments: [row] }) };
  });
  render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
  await openBooking();
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "New title" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  // The day and time are not the change, so they are not sent.
  await waitFor(() => expect(writes[0]).toMatchObject({ title: "New title" }));
  for (const field of ["appointment_time", "time", "timezone"]) expect(writes[0]).not.toHaveProperty(field);
});

test("only manual bookings offer cancellation, with delete still available", async () => {
  const manual = { id: "m", lead_id: lead.id, appointment_time: "2099-01-15T10:00:00", title: "Manual" };
  const rows = [manual, { ...manual, id: "s", title: "Synced", source: "square" }];
  const writes = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (options.method === "PUT") {
      writes.push(JSON.parse(options.body));
      Object.assign(manual, writes[0]);
      return { ok: true, json: async () => ({ appointment: manual }) };
    }
    return { ok: true, json: async () => ({ appointments: rows.map(row => ({ ...row })) }) };
  });
  render(<Appointments user={user} leads={[]} setLeads={vi.fn()} />);
  // One in the row, and the same offer again when the booking is open.
  fireEvent.click(await screen.findByRole("button", { name: "Cancel booking for Client" }));
  const question = within(await screen.findByRole("dialog", { name: "Cancel this booking?" }));
  expect(question.getByText(/won't get an email/)).toBeInTheDocument();
  expect(writes).toEqual([]);
  fireEvent.click(question.getByRole("button", { name: "Cancel booking" }));
  await waitFor(() => expect(writes).toMatchObject([{ status: "cancelled", completed: false }]));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(within(screen.getByRole("article", { name: "Synced" })).getByRole("button", { name: "Client" }));
  const synced = within(await screen.findByRole("dialog"));
  expect(synced.queryByRole("button", { name: "Cancel booking" })).not.toBeInTheDocument();
  expect(synced.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  fireEvent.click(synced.getAllByRole("button", { name: "Close" })[0]);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const history = within(await screen.findByRole("article", { name: "Manual" }));
  fireEvent.click(history.getByRole("button", { name: "Client" }));
  expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" })).toBeInTheDocument();
});

test("standalone: completing an appointment saves only that change onto the latest list", async () => {
  // Since this screen loaded, the contact was renamed elsewhere and a contact was imported.
  const calls = mockServer([{ ...lead, name: "Jamie Renamed" }, imported]);
  const setLeads = vi.fn();
  render(<Appointments user={user} leads={[lead]} setLeads={setLeads} />);

  await completeBooking();

  await waitFor(() => expect(setLeads.mock.calls.some(([value]) => Array.isArray(value))).toBe(true));
  const leadCalls = calls.filter((call) => call.url.endsWith("/api/leads"));
  expect(leadCalls.map((call) => call.method)).toEqual(["GET", "POST"]);
  const posted = leadCalls[1].body;
  expect(posted.base_revision).toBe("rev-1");
  expect(posted.leads).toEqual([
    { ...lead, name: "Jamie Renamed", appointments: [{ ...appointment, done: true }] },
    imported,
  ]);
  // The screen shows exactly the list the server stored (other calls are the
  // component's derived-count updater functions, not list writes).
  const listWrites = setLeads.mock.calls.map(([value]) => value).filter(Array.isArray);
  expect(listWrites).toEqual([posted.leads]);
});

test("inside the dashboard: hands the change to the shared save instead of posting itself", async () => {
  const calls = mockServer([lead]);
  const saveLeads = vi.fn(async (next) => ({ leads: next, conflicts: [] }));
  render(<Appointments user={user} leads={[lead]} setLeads={vi.fn()} saveLeads={saveLeads} />);

  await completeBooking();

  await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
  const [next, previous] = saveLeads.mock.calls[0];
  expect(previous).toEqual([lead]);
  expect(next).toEqual([{ ...lead, appointments: [{ ...appointment, done: true }] }]);
  expect(calls.some((call) => call.url.endsWith("/api/leads"))).toBe(false);
});

test("shows an error and changes nothing when the latest list cannot be loaded", async () => {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes("/api/appointments/")) return { ok: true, status: 200, json: async () => ({ appointments: [] }) };
    return { ok: false, status: 503, json: async () => ({ error: "Service unavailable" }) };
  });
  const setLeads = vi.fn();
  render(<Appointments user={user} leads={[lead]} setLeads={setLeads} />);

  await completeBooking();

  expect(await screen.findByText(/Service unavailable/)).toBeInTheDocument();
  expect(setLeads.mock.calls.some(([value]) => Array.isArray(value))).toBe(false);
  expect(global.fetch.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
});

describe("appointments saved before keys were stored", () => {
  // Same title, date and time three times: twice on one contact, once on another.
  const slot = { title: "Colour consult", date: "2099-01-15", time: "10:00", done: false };
  const first = { ...slot, notes: "first" };
  const second = { ...slot, notes: "second" };
  const other = { ...slot, notes: "other contact" };
  const ana = { id: "ana", name: "Ana", email: "ana@example.com", appointments: [first, second] };
  const ben = { id: "ben", name: "Ben", email: "ben@example.com", appointments: [other] };

  async function showLegacyAppointments(leads = [ana, ben]) {
    mockServer(leads);
    const saveLeads = vi.fn(async (next) => ({ leads: next, conflicts: [] }));
    render(<Appointments user={user} leads={leads} setLeads={vi.fn()} saveLeads={saveLeads} />);
    expect(await screen.findAllByRole("article", { name: slot.title })).toHaveLength(3);
    return saveLeads;
  }

  const savedList = (saveLeads) => saveLeads.mock.calls[0][0];

  test("Done changes only the clicked appointment, not its identical twin or the other contact's", async () => {
    const past = (client) => ({ ...client, appointments: client.appointments.map((visit) => ({ ...visit, date: "2026-01-15" })) });
    const saveLeads = await showLegacyAppointments([past(ana), past(ben)]);
    // The newest is listed first, so the second of the twins is on top.
    await completeBooking("Ana", 0);
    await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
    const [one, two] = past(ana).appointments;
    expect(savedList(saveLeads)).toEqual([
      { ...ana, appointments: [one, { ...two, done: true }] },
      past(ben),
    ]);
  });

  test("reschedule moves only the clicked appointment", async () => {
    const saveLeads = await showLegacyAppointments();
    fireEvent.click(screen.getAllByRole("button", { name: "Reschedule Ana" })[0]);
    const dialog = within(await screen.findByRole("dialog", { name: "Ana" }));
    fireEvent.click(dialog.getByRole("button", { name: "1 week later" }));
    expect(dialog.getByLabelText("Day")).toHaveValue("2099-01-22");
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
    const [savedAna, savedBen] = savedList(saveLeads);
    expect(savedBen).toEqual(ben);
    expect(savedAna.appointments).toEqual([second, { ...first, date: "2099-01-22", _localKey: expect.stringMatching(/^ana\|local\|/) }]);
  });

  test("Back closes Reschedule, and the question about cancelling, with nothing changed", async () => {
    const saveLeads = await showLegacyAppointments();
    fireEvent.click(screen.getAllByRole("button", { name: "Reschedule Ana" })[0]);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Ana" })).getByRole("button", { name: "1 week later" }));
    await pressBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openBooking("Ben");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("dialog", { name: "Delete this booking?" });
    await pressBack();
    // To the booking the question was asked from, and from there to the list.
    expect(await screen.findByRole("dialog", { name: "Ben" })).toBeInTheDocument();
    await pressBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saveLeads).not.toHaveBeenCalled();
  });

  test("delete removes only the clicked appointment", async () => {
    const saveLeads = await showLegacyAppointments();
    await openBooking("Ben");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const question = within(await screen.findByRole("dialog", { name: "Delete this booking?" }));
    expect(saveLeads).not.toHaveBeenCalled();
    fireEvent.click(question.getByRole("button", { name: "Delete booking" }));
    await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
    expect(savedList(saveLeads)).toEqual([ana, { ...ben, appointments: [] }]);
  });

  test("edit replaces only the clicked appointment and gives it a key of its own", async () => {
    const saveLeads = await showLegacyAppointments();
    await openBooking("Ana", 0);
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut and colour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
    const [savedAna, savedBen] = savedList(saveLeads);
    expect(savedBen).toEqual(ben);
    expect(savedAna.appointments).toHaveLength(2);
    expect(savedAna.appointments[0]).toEqual(second); // the twin is untouched
    const edited = savedAna.appointments[1];
    expect(edited).toMatchObject({ title: "Cut and colour", date: slot.date, time: slot.time, notes: "first" });
    // A positional key would now equal the twin's (it moved to position 0).
    expect(edited._localKey).toMatch(/^ana\|local\|/);
    expect(edited._localKey).not.toBe(localAppointmentKey("ana", second, 0));
  });
});

test("localAppointmentKey keeps stored keys and tells identical legacy appointments apart", () => {
  const legacy = { title: "Consult", date: "2099-01-15", time: "10:00" };
  expect(localAppointmentKey("ana", { ...legacy, _localKey: "stored" }, 4)).toBe("stored");
  expect(localAppointmentKey("ana", legacy, 0)).not.toBe(localAppointmentKey("ana", legacy, 1));
  expect(localAppointmentKey("ana", legacy, 0)).not.toBe(localAppointmentKey("ben", legacy, 0));
});

test("cancelled and missed visits appear only in history with truthful outcomes and no reinstate controls", async () => {
  localStorage.clear();
  const visit = (id, status) => ({ id, title: id, lead_id: "ana", lead_email: "ana@example.com", appointment_time: "2026-11-14T10:00:00", timezone: "America/Toronto", status, done: true, is_done: true });
  global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ timezone: "America/Toronto", appointments: [
    visit("Missed visit", "no_show"), visit("Cancelled visit", "cancelled"), visit("Attended visit", "completed"),
  ] }) });
  const staleMirror = { id: "ana", email: "ana@example.com", appointments: [
    { title: "Cancelled visit", date: "2026-11-14", time: "10:00", done: false },
  ] };
  render(<Appointments user={user} leads={[staleMirror]} setLeads={vi.fn()} />);
  expect(await screen.findByText("Nothing booked ahead")).toBeInTheDocument();
  expect(screen.queryByText("Missed visit")).not.toBeInTheDocument();
  expect(screen.queryByText("Cancelled visit")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(screen.getByText("1 complete, 1 no-show, 1 cancelled")).toBeInTheDocument();
  const missed = within(await screen.findByRole("article", { name: "Missed visit" }));
  const cancelled = within(screen.getByRole("article", { name: "Cancelled visit" }));
  expect(missed.getByText("No-show")).toBeInTheDocument();
  expect(cancelled.getByText("Cancelled")).toBeInTheDocument();
  expect(screen.getByText("Times are in Toronto time.")).toHaveAttribute("title", "America/Toronto");
  expect(screen.getAllByRole("article", { name: "Cancelled visit" })).toHaveLength(1);
  // Opened, a missed or cancelled visit is only shown; a completed one can be corrected.
  const correct = { name: "Mark as not complete" };
  for (const [title, offered] of [["Missed visit", false], ["Cancelled visit", false], ["Attended visit", true]]) {
    fireEvent.click(within(screen.getByRole("article", { name: title })).getByRole("button", { name: "ana@example.com" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(Boolean(dialog.queryByRole("button", correct))).toBe(offered);
    expect(Boolean(dialog.queryByRole("button", { name: "Save" }))).toBe(offered);
    fireEvent.click(dialog.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }
});

test("undoing a locally completed visit clears its explicit completed status", async () => {
  localStorage.clear();
  const completedLead = { ...lead, appointments: [{ ...appointment, done: true, status: "completed" }] };
  mockServer([completedLead]);
  const saveLeads = vi.fn(async (next) => ({ leads: next, conflicts: [] }));
  render(<Appointments user={user} leads={[completedLead]} setLeads={vi.fn()} saveLeads={saveLeads} />);
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  await openBooking();
  fireEvent.click(screen.getByRole("button", { name: "Mark as not complete" }));
  await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(1));
  expect(saveLeads.mock.calls[0][0][0].appointments[0]).toMatchObject({ done: false, status: "scheduled" });
});

test("saving a no-show note records the outcome on a local appointment", async () => {
  localStorage.clear();
  mockServer([lead]);
  const page = (leads) => <Appointments user={user} leads={leads} setLeads={vi.fn()} saveLeads={saveLeads} />;
  const saveLeads = vi.fn(async (next) => { rerender(page(next)); return { leads: next, conflicts: [] }; });
  const { rerender } = render(page([lead]));
  await completeBooking();
  const dialog = within(await screen.findByRole("dialog", { name: /^How did it go with / }));
  fireEvent.click(dialog.getByRole("button", { name: "No-show" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
  await waitFor(() => expect(saveLeads).toHaveBeenCalledTimes(2));
  expect(saveLeads.mock.calls[1][0][0].updates).toMatchObject([
    { type: "note", text: "Visit outcome: No-show", id: expect.any(String), date: expect.any(String) },
  ]);
  expect(saveLeads.mock.calls[1][0][0].appointments[0]).toMatchObject({ status: "no_show", done: true, notes: "Visit outcome: No-show" });
});

test("saving a no-show note sends the actual outcome to the server", async () => {
  localStorage.clear();
  const stored = { id: "server-visit", title: "Provider visit", lead_id: lead.id, lead_email: lead.email, appointment_time: "2026-01-15T10:00:00", timezone: "America/Toronto", status: "scheduled", done: false };
  const writes = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      writes.push(body);
      Object.assign(stored, body);
      return { ok: true, json: async () => ({ appointment: stored }) };
    }
    return { ok: true, json: async () => ({ timezone: "America/Toronto", appointments: [stored] }) };
  });
  render(<Appointments user={user} leads={[]} setLeads={vi.fn()} saveLeads={vi.fn(async (next) => ({ leads: next }))} />);
  await completeBooking(lead.email);
  const dialog = within(await screen.findByRole("dialog", { name: /^How did it go with / }));
  fireEvent.click(dialog.getByRole("button", { name: "No-show" }));
  fireEvent.click(dialog.getByRole("button", { name: "Save note" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]).toMatchObject({ status: "no_show", done: true, is_done: true, completed: false });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(within(screen.getByRole("article", { name: "Provider visit" })).getByText("No-show")).toBeInTheDocument();
});

test("a booking can be marked complete or missed from its dialog only once it has started", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const row = { id: "v", lead_id: lead.id, title: "Cut", timezone: "America/Toronto", appointment_time: "2026-12-22T10:00:00-05:00", status: "scheduled" };
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ appointments: [row], timezone: "America/Toronto" }) }));
    for (const [now, offered] of [["2026-12-22T14:59:00Z", false], ["2026-12-22T15:00:00Z", true]]) {
      vi.setSystemTime(new Date(now));
      const { unmount } = render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
      await openBooking();
      const dialog = within(screen.getByRole("dialog"));
      expect(Boolean(dialog.queryByRole("button", { name: "Mark as complete" }))).toBe(offered);
      expect(Boolean(dialog.queryByRole("button", { name: "Mark as no-show" }))).toBe(offered);
      expect(dialog.getByRole("button", { name: "Cancel booking" })).toBeInTheDocument();
      unmount();
    }
  } finally {
    vi.useRealTimers();
  }
});

test("in the hour that comes twice in the fall, a booking starts once", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const row = { id: "v", lead_id: lead.id, title: "Cut", timezone: "America/Toronto", appointment_time: "2026-11-01T01:30:00-05:00", status: "scheduled" };
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ appointments: [row], timezone: "America/Toronto" }) }));
    for (const [now, offered] of [["2026-11-01T05:45:00Z", 0], ["2026-11-01T06:30:00Z", 1]]) {
      vi.setSystemTime(new Date(now));
      const { unmount } = render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
      await screen.findByRole("article", { name: "Cut" });
      expect(screen.queryAllByRole("button", { name: /^Complete / })).toHaveLength(offered);
      unmount();
    }
  } finally {
    vi.useRealTimers();
  }
});

describe("visits that have passed", () => {
  const visit = (id, title, more = {}) => ({ id, title, lead_id: lead.id, appointment_time: "2026-11-14T10:00:00", timezone: "America/Toronto", status: "scheduled", ...more });

  /** A server that keeps changes, and can hold its answers back. */
  function server(rows) {
    const waiting = [];
    const writes = [];
    const held = { puts: false, reads: false };
    const answer = (kind, body) => (held[kind]
      ? new Promise((resolve) => waiting.push(() => resolve({ ok: true, status: 200, json: async () => body() })))
      : Promise.resolve({ ok: true, status: 200, json: async () => body() }));
    global.fetch = vi.fn((url, options = {}) => {
      if (options.method === "PUT") {
        const body = JSON.parse(options.body);
        const row = rows.find((item) => String(url).endsWith(`/${item.id}`));
        writes.push([row.id, body.status]);
        Object.assign(row, body);
        const stored = { ...row };
        return answer("puts", () => ({ appointment: stored }));
      }
      const snapshot = rows.map((row) => ({ ...row }));
      return answer("reads", () => ({ timezone: "America/Toronto", appointments: snapshot }));
    });
    return { held, writes, release: () => act(async () => { waiting.splice(0).forEach((go) => go()); }) };
  }
  const row = (title) => within(screen.getByRole("article", { name: title }));

  test("are grouped as needing an outcome, each with Complete and No-show", async () => {
    server([visit("a", "Cut"), visit("b", "Colour", { appointment_time: "2099-01-15T10:00:00" })]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    const group = within(await screen.findByRole("region", { name: "Needs an outcome" }));
    expect(group.getAllByRole("article")).toHaveLength(1);
    expect(group.getByRole("button", { name: "Complete Jamie" })).toBeEnabled();
    expect(group.getByRole("button", { name: "No-show Jamie" })).toBeEnabled();
    expect(row("Colour").queryByRole("button", { name: "Complete Jamie" })).not.toBeInTheDocument();
    expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
  });

  test("a completed visit never comes back while the list is read again", async () => {
    const api = server([visit("a", "Cut")]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    fireEvent.click((await screen.findByRole("article", { name: "Cut" })) && row("Cut").getByRole("button", { name: "Complete Jamie" }));
    api.held.reads = true;
    // Gone at once, before the server has answered anything.
    expect(screen.queryByRole("article", { name: "Cut" })).not.toBeInTheDocument();
    const seen = vi.fn();
    const watch = new MutationObserver(() => { if (screen.queryAllByRole("article", { name: "Cut", hidden: true }).length) seen(); });
    watch.observe(document.body, { childList: true, subtree: true });
    fireEvent.click(within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" })).getByRole("button", { name: "Skip for now" }));
    await api.release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    watch.disconnect();
    expect(seen).not.toHaveBeenCalled();
    expect(api.writes).toEqual([["a", "completed"]]);
  });

  test("one visit being saved leaves the others usable", async () => {
    const api = server([visit("a", "Cut"), visit("b", "Colour", { appointment_time: "2026-11-14T12:00:00" })]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    await screen.findByRole("article", { name: "Cut" });
    api.held.puts = true;
    fireEvent.click(row("Cut").getByRole("button", { name: "No-show Jamie" }));
    fireEvent.click(row("Colour").getByRole("button", { name: "No-show Jamie" }));
    expect(api.writes).toEqual([["a", "no_show"], ["b", "no_show"]]);
    await api.release();
    expect(await screen.findByText("Nothing booked ahead")).toBeInTheDocument();
  });

  test("an outcome that could not be saved puts the visit back and says so there", async () => {
    server([visit("a", "Cut")]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    await screen.findByRole("article", { name: "Cut" });
    global.fetch.mockImplementationOnce(async () => ({ ok: false, status: 503, json: async () => ({ error: "Storage is busy." }) }));
    fireEvent.click(row("Cut").getByRole("button", { name: "Complete Jamie" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Storage is busy.");
    expect(row("Cut").getByRole("button", { name: "Complete Jamie" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("an outcome that could not be saved keeps the keyboard, and brings it back with the visit", async () => {
    server([visit("a", "Cut"), visit("b", "Colour", { appointment_time: "2026-11-14T12:00:00" })]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    await screen.findByRole("article", { name: "Cut" });
    const refusals = [];
    const refuseNext = () => global.fetch.mockImplementationOnce(() => new Promise((resolve) => {
      refusals.push(() => resolve({ ok: false, status: 503, json: async () => ({ error: "Storage is busy." }) }));
    }));
    const refuse = () => act(async () => { refusals.splice(0).forEach((go) => go()); });
    const press = (title) => {
      const button = row(title).getByRole("button", { name: "Complete Jamie" });
      button.focus();
      fireEvent.click(button);
    };
    const name = (title) => row(title).getByRole("button", { name: "Jamie" });

    refuseNext();
    press("Cut");
    await waitFor(() => expect(name("Colour")).toHaveFocus());
    await refuse();
    await waitFor(() => expect(name("Cut")).toHaveFocus());

    // Someone who has gone on to something else meanwhile stays there.
    refuseNext();
    press("Cut");
    await waitFor(() => expect(name("Colour")).toHaveFocus());
    const elsewhere = screen.getByRole("button", { name: "Add booking" });
    elsewhere.focus();
    await refuse();
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Storage is busy.");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
    expect(elsewhere).toHaveFocus();
  });

  test("a no-show can be undone from the line that reports it", async () => {
    const api = server([visit("a", "Cut")]);
    render(<NoticeProvider><Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} /></NoticeProvider>);
    await screen.findByRole("article", { name: "Cut" });
    fireEvent.click(row("Cut").getByRole("button", { name: "No-show Jamie" }));
    expect(await screen.findByText("Jamie marked as a no-show.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("article", { name: "Cut" })).toBeInTheDocument();
    expect(api.writes).toEqual([["a", "no_show"], ["a", "scheduled"]]);
    // Undo is gone, so the keyboard is on the booking it brought back.
    await waitFor(() => expect(row("Cut").getByRole("button", { name: "Jamie" })).toHaveFocus());
  });

  test("a long backlog shows its newest three first and never hides what is ahead", async () => {
    const old = Array.from({ length: 70 }, (_, index) => visit(`old-${index}`, `Old ${index}`, {
      appointment_time: `2026-0${1 + Math.floor(index / 28)}-${String(1 + (index % 28)).padStart(2, "0")}T10:00:00`,
    }));
    server([...old, visit("next", "Colour", { appointment_time: "2099-01-15T10:00:00" })]);
    render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
    const group = within(await screen.findByRole("region", { name: "Needs an outcome" }));
    expect(group.getByText("70 visits")).toBeInTheDocument();
    expect(group.getAllByRole("article").map((item) => item.getAttribute("aria-label"))).toEqual(["Old 69", "Old 68", "Old 67"]);
    expect(screen.getByRole("article", { name: "Colour" })).toBeInTheDocument();
    fireEvent.click(group.getByRole("button", { name: "Show 67 older" }));
    expect(group.getAllByRole("article")).toHaveLength(70);
    expect(screen.getByRole("article", { name: "Colour" })).toBeInTheDocument();
    await waitFor(() => expect(within(group.getByRole("article", { name: "Old 66" })).getByRole("button", { name: "Jamie" })).toHaveFocus());
  });
});

test("a new booking is sent with its client, service, time and length", async () => {
  const posts = [];
  global.fetch = vi.fn(async (_url, options = {}) => {
    if (options.method === "POST") posts.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ timezone: "America/Toronto", appointments: [] }) };
  });
  render(<Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} />);
  await screen.findByText("No bookings yet");
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
  fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
  expect(dialog.getByText("Choose a client from the list.")).toBeInTheDocument();
  expect(posts).toEqual([]);
  fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "jam" } });
  fireEvent.click(dialog.getByRole("option", { name: /Jamie/ }));
  fireEvent.change(dialog.getByLabelText("Service"), { target: { value: " Cut " } });
  fireEvent.change(dialog.getByLabelText("Day"), { target: { value: "2099-01-15" } });
  fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "14:15" } });
  fireEvent.change(dialog.getByLabelText("Length"), { target: { value: "45" } });
  expect(dialog.getByText(/sends a confirmation email to jamie@example\.com/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({ lead_id: "lead-1", title: "Cut", appointment_time: "2099-01-15T14:15:00", duration: 45, timezone: "America/Toronto", status: "scheduled" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

/**
 * A server that stamps every save and refuses one made from an older copy.
 * `answers` is what a new booking gets back.
 */
function stampedServer(rows, answers = {}) {
  let minute = 0;
  const stamp = () => `2026-11-14T15:${String(minute += 1).padStart(2, "0")}:00+00:00`;
  const writes = [];
  rows.forEach((row) => { row.updated_at = stamp(); });
  global.fetch = vi.fn(async (url, options = {}) => {
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const method = options.method || "GET";
    if (method === "GET") return reply(200, { timezone: "America/Toronto", appointments: rows.map((row) => ({ ...row })) });
    const body = options.body ? JSON.parse(options.body) : null;
    writes.push({ method, ...body });
    const at = rows.findIndex((row) => String(url).endsWith(`/${row.id}`));
    if (method === "DELETE") {
      rows.splice(at, 1);
      return reply(200, {});
    }
    if (method === "POST") {
      rows.push({ id: `new-${rows.length}`, ...body, updated_at: stamp() });
      return reply(201, { appointment: { ...rows.at(-1) }, ...answers });
    }
    if (at === -1) return reply(404, { error: "Appointment not found" });
    if ("if_updated_at" in body && body.if_updated_at !== rows[at].updated_at) return reply(409, { error: "This booking has changed since.", appointment: { ...rows[at] } });
    const { if_updated_at: _since, ...changes } = body;
    Object.assign(rows[at], changes, { updated_at: stamp() });
    return reply(200, { appointment: { ...rows[at] } });
  });
  return { rows, writes, elsewhere: (changes) => Object.assign(rows[0], changes, { updated_at: stamp() }) };
}
const later = (more = {}) => ({ id: "a", title: "Cut", lead_id: lead.id, appointment_time: "2099-01-15T10:00:00", timezone: "America/Toronto", status: "scheduled", ...more });
const earlier = (more = {}) => later({ appointment_time: "2026-11-14T10:00:00", ...more });
const show = (props = {}) => render(
  <NoticeProvider><Appointments user={user} leads={[{ ...lead, appointments: [] }]} setLeads={vi.fn()} {...props} /></NoticeProvider>
);
/** A booking form, filled in for Jamie. */
const fillBooking = async ({ day = "2099-01-15", ...props } = {}) => {
  show(props);
  fireEvent.click(await screen.findByRole("button", { name: "Add booking" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
  fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "jam" } });
  fireEvent.click(dialog.getByRole("option", { name: /Jamie/ }));
  fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Cut" } });
  fireEvent.change(dialog.getByLabelText("Day"), { target: { value: day } });
  fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "14:15" } });
  return dialog;
};

describe("a button pressed again while its dialog leaves", () => {
  // Leaving takes a moment in the browser; here it takes until `leave` is called.
  let leave;
  beforeEach(() => {
    const running = [];
    Element.prototype.getAnimations = function getAnimations() {
      if (!this.hasAttribute("data-leave")) return [];
      return [{ finished: new Promise((resolve) => running.push(resolve)), cancel() {} }];
    };
    leave = () => act(async () => { running.splice(0).forEach((done) => done()); });
  });
  afterEach(() => { delete Element.prototype.getAnimations; });

  test("cancels the booking and does not delete it as well", async () => {
    const { writes } = stampedServer([later()]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel booking for Jamie" }));
    const answer = within(await screen.findByRole("dialog", { name: "Cancel this booking?" })).getByRole("button", { name: "Cancel booking" });
    fireEvent.click(answer);
    expect(await screen.findByText("Jamie's booking is cancelled.")).toBeInTheDocument();
    expect(answer).toBeInTheDocument();
    fireEvent.click(answer);
    await leave();
    expect(writes).toMatchObject([{ method: "PUT", status: "cancelled" }]);
  });

  test("keeps the booking when its question was answered with that", async () => {
    const { writes } = stampedServer([later()]);
    show();
    await openBooking();
    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    const question = within(await screen.findByRole("dialog", { name: "Cancel this booking?" }));
    const [keep, yes] = ["Keep booking", "Cancel booking"].map((name) => question.getByRole("button", { name }));
    fireEvent.click(keep);
    expect(yes).toBeInTheDocument();
    fireEvent.click(yes);
    fireEvent.click(keep);
    await leave();
    expect(await screen.findByRole("dialog", { name: "Jamie" })).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  test("adds one booking", async () => {
    const { writes } = stampedServer([], { confirmation_sent: true });
    const dialog = await fillBooking();
    const add = dialog.getByRole("button", { name: "Add booking" });
    fireEvent.click(add);
    expect(await screen.findByText(/^Jamie is booked for/)).toBeInTheDocument();
    expect(add).toBeInTheDocument();
    fireEvent.click(add);
    await leave();
    expect(writes).toHaveLength(1);
  });
});

test.each(["Cancel booking", "Delete"])("%s asks over the booking, and keeping it goes back to what was typed", async (press) => {
  const { writes } = stampedServer([later()]);
  show();
  await openBooking();
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut and colour" } });
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-22" } });
  const ask = async () => {
    fireEvent.click(within(screen.getByRole("dialog", { name: "Jamie" })).getByRole("button", { name: press }));
    return within(await screen.findByRole("dialog", { name: /this booking\?$/ }));
  };
  fireEvent.click((await ask()).getByRole("button", { name: "Keep booking" }));
  const editor = within(await screen.findByRole("dialog", { name: "Jamie" }));
  expect(editor.getByLabelText("Service")).toHaveValue("Cut and colour");
  expect(editor.getByLabelText("Day")).toHaveValue("2099-01-22");
  expect(writes).toEqual([]);
  fireEvent.click((await ask()).getByRole("button", { name: press === "Delete" ? "Delete booking" : press }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(writes).toMatchObject([press === "Delete" ? { method: "DELETE" } : { method: "PUT", status: "cancelled" }]));
});

test.each(["jamie@example.com", ""])("a new booking names the address its form showed (%s)", async (email) => {
  const { writes } = stampedServer([], { confirmation_sent: Boolean(email) });
  const dialog = await fillBooking({ leads: [{ ...lead, email, appointments: [] }] });
  expect(dialog.getByText(email ? `This also sends a confirmation email to ${email}.` : "Jamie has no email address, so no confirmation is sent.")).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
  await waitFor(() => expect(writes).toMatchObject([{ method: "POST", lead_id: lead.id, lead_email: email }]));
});

test("a booking without a client in the list can be moved", async () => {
  const { rows } = stampedServer([later({ lead_id: "", lead_full_name: "Walk-in" })]);
  show();
  await openBooking("Walk-in");
  fireEvent.click(screen.getByRole("button", { name: "1 week later" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(rows[0].appointment_time).toBe("2099-01-22T10:00:00"));
});

test("a time is only suggested by the workspace's clock, also before the first booking", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T20:00:00Z"));
  try {
    let answer;
    global.fetch = vi.fn(() => new Promise((resolve) => { answer = () => resolve({ ok: true, status: 200, json: async () => ({ timezone: "Asia/Tokyo", appointments: [] }) }); }));
    // The page knows the zone, though there are no bookings.
    const { unmount } = show({ appointmentFeed: { appointments: [], timezone: "Asia/Tokyo" } });
    fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
    await screen.findByRole("dialog", { name: "Add booking" });
    expect(screen.getByLabelText("Day")).toHaveValue("2026-12-23");
    expect(screen.getByLabelText("Time")).toHaveValue("05:30");
    unmount();
    // Nobody knows it yet: the form waits for it, and then fills it in once.
    show({ appointmentFeed: { appointments: [], timezone: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
    await screen.findByRole("dialog", { name: "Add booking" });
    expect(screen.getByLabelText("Day")).toHaveValue("");
    expect(screen.getByLabelText("Time")).toHaveValue("");
    await act(async () => answer());
    expect(screen.getByLabelText("Day")).toHaveValue("2026-12-23");
    expect(screen.getByLabelText("Time")).toHaveValue("05:30");
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "" } });
    expect(screen.getByLabelText("Time")).toHaveValue("");
  } finally {
    vi.useRealTimers();
  }
});

describe("undo", () => {
  const undo = async () => fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

  test("puts back the day, the words and the length, and says so", async () => {
    const { rows, writes } = stampedServer([later()]);
    show();
    await openBooking();
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-22" } });
    fireEvent.change(screen.getByLabelText("Length"), { target: { value: "240" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(rows[0]).toMatchObject({ appointment_time: "2099-01-22T10:00:00", duration: 240 }));
    const saved = rows[0].updated_at;
    await undo();
    expect(await screen.findByText("Jamie's booking is back as it was.")).toBeInTheDocument();
    expect(writes[1]).toMatchObject({ if_updated_at: saved, duration: 30 });
    expect(rows[0]).toMatchObject({ appointment_time: "2099-01-15T10:00:00", title: "Cut", duration: 30 });
  });

  test("leaves a length alone that was not changed", async () => {
    const { writes } = stampedServer([later()]);
    show();
    await openBooking();
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Colour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await undo();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ title: "Cut" });
    expect(writes[1]).not.toHaveProperty("duration");
  });

  test.each([
    ["an edit", later(), async () => {
      await openBooking();
      fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Colour" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    }],
    ["a no-show", earlier(), async () => fireEvent.click(await screen.findByRole("button", { name: "No-show Jamie" }))],
  ])("of %s never writes over what someone else saved since", async (_what, row, change) => {
    const { rows, elsewhere } = stampedServer([row]);
    show();
    await change();
    await screen.findByRole("button", { name: "Undo" });
    elsewhere({ title: "Cut and colour", notes: "Patch test done", status: "completed" });
    await undo();
    expect(await screen.findByText(/Something newer is recorded for Jamie's booking, so it was left as it is\./)).toBeInTheDocument();
    expect(rows[0]).toMatchObject({ title: "Cut and colour", notes: "Patch test done", status: "completed" });
  });
});

describe("a booking that was changed on another device since it was read here", () => {
  const note = (text) => {
    fireEvent.change(screen.getByLabelText("Notes, if any"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };
  const newer = /^Something newer is recorded for Jamie's booking, so it was left as it is\./;

  test("keeps its new day when only the title is changed here", async () => {
    const { rows, elsewhere } = stampedServer([later()]);
    show();
    await openBooking();
    elsewhere({ appointment_time: "2099-01-20T16:00:00", notes: "Moved on the phone" });
    fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut and colour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Jamie's booking is saved.")).toBeInTheDocument();
    expect(rows[0]).toMatchObject({ title: "Cut and colour", appointment_time: "2099-01-20T16:00:00", notes: "Moved on the phone" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Jamie's booking is back as it was.")).toBeInTheDocument();
    expect(rows[0]).toMatchObject({ title: "Cut", appointment_time: "2099-01-20T16:00:00", notes: "Moved on the phone" });
  });

  test("keeps its new note when another is written here, and says so in the dialog", async () => {
    const { rows, elsewhere } = stampedServer([later({ notes: "Likes tea" })]);
    show();
    await openBooking();
    elsewhere({ notes: "Allergic to latex" });
    note("Likes coffee");
    expect(await screen.findByRole("alert")).toHaveTextContent(newer);
    expect(screen.getByRole("alert")).toHaveTextContent("Close this and open it again to see it.");
    expect(screen.getByLabelText("Notes, if any")).toHaveValue("Likes coffee");
    expect(rows[0].notes).toBe("Allergic to latex");
  });

  test.each([
    ["another outcome", { status: "completed" }],
    ["another day", { appointment_time: "2099-01-20T16:00:00" }],
  ])("is not marked as a no-show over %s", async (_what, change) => {
    const { rows, elsewhere } = stampedServer([earlier()]);
    show();
    await screen.findByRole("button", { name: "No-show Jamie" });
    elsewhere(change);
    fireEvent.click(screen.getByRole("button", { name: "No-show Jamie" }));
    expect(await screen.findByText(newer)).toBeInTheDocument();
    expect(rows[0]).toMatchObject({ ...earlier(), ...change });
    await waitFor(() => expect(screen.queryByRole("button", { name: "No-show Jamie" })).toBeNull());
  });

  test("gets the visit note below the one that was written meanwhile", async () => {
    const { rows, elsewhere } = stampedServer([earlier()]);
    show({ saveLeads: vi.fn(async (_leads, change) => ({ leads: change, conflicts: [] })) });
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    elsewhere({ notes: "Paid in cash" });
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    await waitFor(() => expect(rows[0].notes).toBe("Paid in cash\n\nVisit outcome: Completed"));
  });

  test("kept on the client's record, is not edited or undone over what a teammate made of it", async () => {
    let stored = [lead];
    const saveLeads = vi.fn(async (_next, _from, change) => {
      stored = change(stored);
      rerender(page(stored));
      return { leads: stored, conflicts: [] };
    });
    const page = (leads) => <NoticeProvider><Appointments user={user} leads={leads} setLeads={vi.fn()} saveLeads={saveLeads} /></NoticeProvider>;
    stampedServer([]);
    const { rerender } = render(page(stored));
    await openBooking();
    stored = [{ ...lead, appointments: [{ ...appointment, notes: "Allergic to latex" }] }];
    note("Likes coffee");
    expect(await screen.findByRole("alert")).toHaveTextContent(newer);
    expect(stored[0].appointments[0].notes).toBe("Allergic to latex");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "No-show Jamie" }));
    await screen.findByText("Jamie marked as a no-show.");
    stored = [{ ...lead, appointments: [{ ...appointment, done: true, status: "completed" }] }];
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(newer)).toBeInTheDocument();
    expect(stored[0].appointments[0].status).toBe("completed");
  });
});

describe("a change whose answer never came", () => {
  /** The server stores what is sent next, and the answer is lost. */
  const loseAnswers = () => {
    const answer = global.fetch.getMockImplementation();
    global.fetch.mockImplementation(async (url, options = {}) => {
      const reply = await answer(url, options);
      if (options.method && options.method !== "GET") throw new TypeError("Failed to fetch");
      return reply;
    });
  };

  test("is not called unsaved, and the list shows what the server has", async () => {
    stampedServer([earlier()]);
    show();
    await screen.findByRole("button", { name: "No-show Jamie" });
    loseAnswers();
    fireEvent.click(screen.getByRole("button", { name: "No-show Jamie" }));
    expect(await screen.findByText("RetainAI could not be reached. Check Jamie's booking before trying again.")).toBeInTheDocument();
    expect(screen.queryByText(/Not saved|Failed to fetch/)).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: "No-show Jamie" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(within(await screen.findByRole("article", { name: "Cut" })).getByText("No-show")).toBeInTheDocument();
  });

  test("is not called unsaved for a visit kept on the client's record either", async () => {
    stampedServer([]);
    const reread = vi.fn();
    window.addEventListener("leads:changed", reread, { once: true });
    show({ leads: [lead], saveLeads: vi.fn(async () => { throw Object.assign(new Error("RetainAI could not be reached."), { lost: true }); }) });
    fireEvent.click(await screen.findByRole("button", { name: "No-show Jamie" }));
    expect(await screen.findByText("RetainAI could not be reached. Check Jamie's booking before trying again.")).toBeInTheDocument();
    expect(screen.queryByText(/Not saved/)).toBeNull();
    expect(reread).toHaveBeenCalledTimes(1);
  });

  test("leaves one visit note on the client when it is saved again", async () => {
    stampedServer([earlier()]);
    let stored = [{ ...lead, appointments: [] }];
    let lose = true;
    const page = () => <NoticeProvider><Appointments user={user} leads={stored} setLeads={vi.fn()} saveLeads={saveLeads} /></NoticeProvider>;
    const saveLeads = vi.fn(async (_next, _from, change) => {
      stored = change(stored);
      rerender(page());
      if (lose) throw Object.assign(new Error("RetainAI could not be reached."), { lost: true });
      return { leads: stored, conflicts: [] };
    });
    const { rerender } = render(page());
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Check Jamie's booking before trying again.");
    lose = false;
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await screen.findByText("Saved to Jamie.")).toBeInTheDocument();
    expect(stored[0].updates).toHaveLength(1);
  });

  test.each([["Completed", "completed"], ["No-show", "no_show"]])("%s, leaves one visit note on a visit kept on the client's record too", async (outcome, status) => {
    stampedServer([]);
    let stored = [lead];
    let lose = true;
    const page = () => <NoticeProvider><Appointments user={user} leads={stored} setLeads={vi.fn()} saveLeads={saveLeads} /></NoticeProvider>;
    const saveLeads = vi.fn(async (_next, _from, change) => {
      stored = change(stored);
      rerender(page());
      if (lose) throw Object.assign(new Error("RetainAI could not be reached."), { lost: true });
      return { leads: stored, conflicts: [] };
    });
    window.history.replaceState(null, "", "/?capture=1");
    const { rerender } = render(page());
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    fireEvent.click(dialog.getByRole("button", { name: outcome }));
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Check Jamie's booking before trying again.");
    lose = false;
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await screen.findByText("Saved to Jamie.")).toBeInTheDocument();
    expect(stored[0].updates).toHaveLength(1);
    expect(stored[0].appointments.filter((visit) => visit.status === status && visit.notes.includes(`Visit outcome: ${outcome}`))).toHaveLength(1);
  });

  test("may be a booking that was added, and the form says so", async () => {
    stampedServer([]);
    const dialog = await fillBooking();
    loseAnswers();
    fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("RetainAI could not be reached. Jamie's booking may have been added, so check before trying again.");
    expect(await dialog.findByText(/Already booked that day: 2:15 PM\./)).toBeInTheDocument();
  });

  test("to a booking that was deleted elsewhere says that, and takes its row away", async () => {
    const { rows } = stampedServer([earlier()]);
    show();
    await screen.findByRole("button", { name: "No-show Jamie" });
    rows.splice(0);
    fireEvent.click(screen.getByRole("button", { name: "No-show Jamie" }));
    expect(await screen.findByText("Jamie's booking has been deleted, so this was not saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Cut")).toBeNull());
  });
});

describe("before the workspace's time zone is known", () => {
  test("a booking is sent without one, and the form names none", async () => {
    const { writes } = stampedServer([], { confirmation_sent: true });
    const answer = global.fetch.getMockImplementation();
    global.fetch.mockImplementation((url, options = {}) => (options.method === "POST" ? answer(url, options) : new Promise(() => {})));
    const dialog = await fillBooking();
    expect(dialog.queryByText(/Times are in/)).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ appointment_time: "2099-01-15T14:15:00" });
    expect(writes[0]).not.toHaveProperty("timezone");
  });

  test("the form promises no more about the email than is so in every zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T18:00:00Z"));
    try {
      global.fetch = vi.fn(() => new Promise(() => {}));
      const dialog = await fillBooking({ day: "2026-12-22" });
      const at = (day, time) => {
        fireEvent.change(dialog.getByLabelText("Day"), { target: { value: day } });
        fireEvent.change(dialog.getByLabelText("Time"), { target: { value: time } });
      };
      // Noon has gone by in Toronto, and not yet in Vancouver.
      at("2026-12-22", "12:00");
      expect(dialog.getByText(`If this visit is still ahead, a confirmation email goes to ${lead.email}.`)).toBeInTheDocument();
      at("2026-12-20", "12:00");
      expect(dialog.getByText("This visit is in the past, so no email is sent.")).toBeInTheDocument();
      at("2026-12-24", "12:00");
      expect(dialog.getByText(`This also sends a confirmation email to ${lead.email}.`)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a booking that carries only an address", () => {
  const bare = (more) => earlier({ lead_id: undefined, lead_email: "Jamie@Example.com", ...more });

  test("gives its visit note to the one client who has it", async () => {
    const { rows } = stampedServer([bare()]);
    let stored = [{ ...lead, appointments: [] }];
    show({ saveLeads: vi.fn(async (_next, _from, change) => { stored = change(stored); return { leads: stored, conflicts: [] }; }) });
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    fireEvent.change(dialog.getByLabelText("Preferences to remember"), { target: { value: "Short fringe" } });
    fireEvent.change(dialog.getByLabelText("Suggest their next visit around"), { target: { value: "2099-02-01" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await screen.findByText("Saved to Jamie.")).toBeInTheDocument();
    expect(stored[0]).toMatchObject({ last_appointment_note: expect.stringContaining("Short fringe"), rebook_recommended_for: "2099-02-01" });
    expect(rows[0].notes).toContain("Short fringe");
  });

  test("that has moved to someone else keeps the note on the booking", async () => {
    const { rows } = stampedServer([bare()]);
    const now = [{ ...lead, email: "new@example.com", appointments: [] }, { id: "nia", name: "Nia", email: lead.email }];
    const saveLeads = vi.fn(async (next, from, _change, onlyWith) => applyLeadChanges(now, diffLeads(from, next, onlyWith)));
    show({ saveLeads });
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    fireEvent.change(dialog.getByLabelText("Preferences to remember"), { target: { value: "Short fringe" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    expect(await screen.findByText("Saved to this booking.")).toBeInTheDocument();
    expect(screen.getByText(/no longer belongs only to Jamie, so nothing was added to their record/)).toBeInTheDocument();
    expect((await saveLeads.mock.results[0].value).leads).toEqual(now);
    expect(rows[0].notes).toContain("Short fringe");
  });

  test("that two clients share, keeps the note to itself and says so", async () => {
    stampedServer([bare()]);
    show({ leads: [{ ...lead, appointments: [] }, { id: "nia", name: "Nia", email: lead.email }] });
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie@Example.com" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^How did it go/ }));
    expect(dialog.getByText("What you write is saved to this booking. Nothing is sent.")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText("Saved to this booking.")).toBeInTheDocument();
  });

  test("replaces the older copy on the client's record, also when it was cancelled", async () => {
    stampedServer([bare({ appointment_time: "2099-01-15T10:00:00", status: "cancelled" })]);
    show({ leads: [{ ...lead, appointments: [{ title: "Cut", date: "2099-01-15", time: "10:00", done: false }] }] });
    expect(await screen.findByText("Nothing booked ahead")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Cut" })).toBeNull();
  });
});

test("where a time ends in a full stop, the sentence gets no second one", async () => {
  const { DateTimeFormat } = Intl;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function inCanada(locale, options) { return new DateTimeFormat(locale || "en-CA", options); });
  try {
    stampedServer([later(), later({ id: "b", title: "Colour", appointment_time: "2099-01-22T14:15:00" })]);
    show();
    await openBooking();
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-22" } });
    expect(screen.getByText(/Already booked that day: 2:15\sp\.m\. Times are in Toronto time\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^Jamie is moved to .* at 10:00\sa\.m\. Jamie won't get an email/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Cancel booking for Jamie" })[0]);
    expect(within(await screen.findByRole("dialog", { name: "Cancel this booking?" })).getByText((_words, item) => item.matches("p.bk-ask") && / at 10:00\sa\.m\.$/.test(item.textContent))).toBeInTheDocument();
  } finally {
    vi.restoreAllMocks();
  }
});

describe("a link to a new booking", () => {
  const link = (book) => window.history.replaceState(null, "", `/app?section=calendar&view=appointments&book=${book}`);
  const address = () => window.location.pathname + window.location.search;
  const client = (dialog) => within(dialog).getByRole("combobox", { name: "Client" });

  test("opens the form with its client and leaves the address clean", async () => {
    stampedServer([]);
    link("lead-1");
    show();
    const dialog = await screen.findByRole("dialog", { name: "Add booking" });
    expect(client(dialog)).toHaveValue("Jamie");
    expect(within(dialog).getByLabelText("Service")).toHaveFocus();
    expect(address()).toBe("/app?section=calendar&view=appointments");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The button that was pressed is on another page, so the keyboard is on this one's.
    expect(screen.getByRole("button", { name: "Add booking" })).toHaveFocus();
  });

  test.each(["new", "gone"])("with %s opens a form without a client", async (book) => {
    stampedServer([]);
    link(book);
    show({ clientFeed: { loading: false } });
    expect(client(await screen.findByRole("dialog", { name: "Add booking" }))).toHaveValue("");
    expect(address()).toBe("/app?section=calendar&view=appointments");
  });

  test("waits for a client who is not in the list yet", async () => {
    stampedServer([]);
    link("lead-2");
    const page = (leads, loading) => (
      <NoticeProvider><Appointments user={user} leads={leads} setLeads={vi.fn()} clientFeed={{ loading }} /></NoticeProvider>
    );
    const { rerender } = render(page([lead], true));
    await screen.findByRole("button", { name: "Add booking" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    rerender(page([lead, { id: "lead-2", name: "Omar" }], false));
    expect(client(await screen.findByRole("dialog", { name: "Add booking" }))).toHaveValue("Omar");
  });
});

describe("what the client is told", () => {
  const unsent = (reason) => ({ confirmation_sent: false, confirmation_reason: reason, message: "Booking saved." });
  const add = (dialog) => fireEvent.click(dialog.getByRole("button", { name: "Add booking" }));

  test("a visit in the past promises no email and warns about none", async () => {
    stampedServer([], { ...unsent("visit_in_past"), confirmation_skipped: true });
    const dialog = await fillBooking({ day: "2026-08-04" });
    expect(dialog.getByText("This visit is in the past, so no email is sent.")).toBeInTheDocument();
    add(dialog);
    expect(await screen.findByText(/^Visit on Tuesday, August 4(, 2026)? at 2:15 PM added for Jamie\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/confirmation/)).not.toBeInTheDocument();
  });

  test("without a mailing address the form says no email goes out, and the page where to add it", async () => {
    stampedServer([], unsent("sender_address_required"));
    const openAddress = vi.fn();
    const dialog = await fillBooking({ user: { ...user, mailingAddress: "" }, onOpenBusinessSettings: openAddress });
    const words = "No confirmation email goes out until you add your mailing address in Settings.";
    expect(dialog.getByText(words)).toBeInTheDocument();
    add(dialog);
    expect(await screen.findByText(/^Jamie is booked for .* No confirmation email was sent\.$/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText(words)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(openAddress).toHaveBeenCalledTimes(1);
  });

  test("someone who cannot write the address is told who can, and is not sent to Settings", async () => {
    stampedServer([], unsent("sender_address_required"));
    const dialog = await fillBooking({ user: { ...user, mailingAddress: "", canEditBusiness: false }, onOpenBusinessSettings: vi.fn() });
    const words = "No confirmation email goes out until the workspace owner adds the mailing address in Settings.";
    expect(dialog.getByText(words)).toBeInTheDocument();
    add(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Settings" })).toBeNull();
  });

  test("an email that failed is said on the page, after the booking itself", async () => {
    stampedServer([], unsent("delivery_failed"));
    add(await fillBooking());
    expect(await screen.findByText(/^Jamie is booked for .* No confirmation email was sent\.$/)).toBeInTheDocument();
    expect(screen.getByText("The confirmation email to Jamie could not be sent. Please let them know yourself.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("a moved booking says before and after saving that nobody is told", async () => {
    stampedServer([later()]);
    show();
    await openBooking();
    const words = /Jamie won't get an email, so let them know yourself\./;
    expect(screen.queryByText(words)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-22" } });
    expect(screen.getByText(words)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^Jamie is moved to .* Jamie won't get an email, so let them know yourself\.$/)).toBeInTheDocument();
  });
});

describe("a dialog that could not be saved", () => {
  /** Refuses the next save once `refuse` is called. */
  const refuseSaves = () => {
    const answer = global.fetch.getMockImplementation();
    let refuse;
    const sent = [];
    global.fetch.mockImplementation((url, options = {}) => {
      if (!options.method || options.method === "GET") return answer(url, options);
      sent.push(options.method);
      return new Promise((resolve) => {
        refuse = () => act(async () => resolve({ ok: false, status: 503, json: async () => ({ error: "Storage is busy." }) }));
      });
    });
    return { sent, refuse: () => refuse() };
  };

  test.each([
    ["the booking form", async () => fillBooking(), "Add booking"],
    ["the visit note", async () => {
      show({ saveLeads: vi.fn(async (_user, change) => change([{ ...lead, appointments: [] }])) });
      fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
      return within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    }, "Save to client"],
  ])("%s keeps the keyboard on its button, and a second press sends nothing", async (_what, open, words) => {
    Element.prototype.scrollIntoView = vi.fn();
    stampedServer([earlier()]);
    const dialog = await open();
    const { sent, refuse } = refuseSaves();
    const save = dialog.getByRole("button", { name: words });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(save).toBeEnabled();
    fireEvent.click(save);
    // It stays while it saves, whatever is pressed.
    fireEvent.keyDown(save, { key: "Escape" });
    expect(save).toHaveFocus();
    await refuse();
    const problem = await dialog.findByRole("alert");
    expect(problem).toHaveTextContent("Storage is busy.");
    expect(Element.prototype.scrollIntoView.mock.contexts).toContain(problem);
    delete Element.prototype.scrollIntoView;
    expect(save).toHaveFocus();
    expect(save).not.toHaveAttribute("aria-disabled");
    expect(sent).toHaveLength(1);
  });
});

test("the buttons in a row say whose booking they are for", async () => {
  stampedServer([earlier(), later({ id: "b", title: "Colour", lead_id: "nia" })]);
  show({ leads: [{ ...lead, appointments: [] }, { id: "nia", name: "Nia Example", appointments: [] }] });
  const names = async (title) => within(await screen.findByRole("article", { name: title })).getAllByRole("button").map((button) => button.getAttribute("aria-label") || button.textContent);
  expect(await names("Cut")).toEqual(["Jamie", "Complete Jamie", "No-show Jamie"]);
  expect(await names("Colour")).toEqual(["Nia Example", "Reschedule Nia Example", "Cancel booking for Nia Example"]);
});

describe("finding a client", () => {
  const chloe = { id: "chloe", name: "Chlo\u00e9 B\u00e9langer", appointments: [] };

  test("works without the accents, in the list and in the form", async () => {
    stampedServer([later({ lead_id: "chloe" })]);
    show({ leads: [chloe] });
    await screen.findByRole("article", { name: "Cut" });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "belanger" } });
    expect(screen.getByRole("article", { name: "Cut" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
    fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "chloe" } });
    expect(dialog.getByRole("option", { name: /Chlo\u00e9/ })).toBeInTheDocument();
  });

  test("what a search of the list finds is said aloud", async () => {
    stampedServer([later(), later({ id: "b", title: "Colour" })]);
    show();
    await screen.findByRole("article", { name: "Cut" });
    // The line is there before its words: one that arrives with them is not read.
    const lines = screen.getAllByRole("status");
    const saidFor = (value) => {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
      return lines.map((line) => line.textContent).join("");
    };
    expect(saidFor("jamie")).toBe("2 bookings found.");
    expect(saidFor("colour")).toBe("1 booking found.");
    expect(saidFor("zz")).toBe("No matching bookings.");
    expect(saidFor("")).toBe("");
  });

  test("a search that only finds something in the other list leads there, with the keyboard", async () => {
    stampedServer([later({ status: "cancelled" })]);
    show();
    await screen.findByText("Nothing booked ahead");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "jamie" } });
    const other = screen.getByRole("button", { name: "See 1 in History" });
    other.focus();
    fireEvent.click(other);
    expect(screen.getByRole("article", { name: "Cut" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "History" })).toHaveFocus());
  });

  test("a name nobody has is said aloud", async () => {
    stampedServer([]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add booking" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add booking" }));
    const status = dialog.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    fireEvent.change(dialog.getByRole("combobox", { name: "Client" }), { target: { value: "zz" } });
    expect(status).toHaveTextContent("No client matches \u201czz\u201d.");
  });
});

test("the list starts with the bookings the page already has", () => {
  global.fetch = vi.fn(() => new Promise(() => {}));
  show({ appointmentFeed: { appointments: [later()], timezone: "America/Toronto" } });
  expect(screen.getByRole("article", { name: "Cut" })).toBeInTheDocument();
  expect(screen.queryByText("Loading bookings")).not.toBeInTheDocument();
});

test("a double-click on Complete does not reach the visit that moves up", async () => {
  const { writes } = stampedServer([earlier(), earlier({ id: "b", title: "Colour", appointment_time: "2026-11-14T12:00:00" })]);
  show();
  const first = (await screen.findAllByRole("button", { name: "No-show Jamie" }))[0];
  fireEvent.click(first, { detail: 1 });
  fireEvent.click(screen.getAllByRole("button", { name: "No-show Jamie" })[0], { detail: 2 });
  expect(await screen.findByText(/marked as a no-show\.$/)).toBeInTheDocument();
  expect(writes).toHaveLength(1);
});

describe("the next visit suggested in a visit note", () => {
  const today = new Date("2026-11-14T16:00:00Z");
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: today }));
  afterEach(() => vi.useRealTimers());

  test.each([
    ["counts from the visit", "2026-11-10T10:00:00", "After 4 weeks, Dec 8", "2026-12-08", "December 8, 2026"],
    ["counts from today once that day is over", "2026-08-04T10:00:00", "In 4 weeks, Dec 12", "2026-12-12", "December 12, 2026"],
  ])("%s, and is written in words", async (_how, visited, offer, day, words) => {
    const { writes } = stampedServer([later({ appointment_time: visited })]);
    show({ saveLeads: vi.fn(async (_user, change) => change([{ ...lead, appointments: [] }])) });
    fireEvent.click(await screen.findByRole("button", { name: "Complete Jamie" }));
    const dialog = within(await screen.findByRole("dialog", { name: "How did it go with Jamie?" }));
    fireEvent.click(dialog.getByRole("button", { name: offer }));
    expect(dialog.getByLabelText("Suggest their next visit around")).toHaveValue(day);
    fireEvent.click(dialog.getByRole("button", { name: "Save to client" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1].notes).toBe(`Visit outcome: Completed\nSuggested rebook: ${words}`);
  });
});

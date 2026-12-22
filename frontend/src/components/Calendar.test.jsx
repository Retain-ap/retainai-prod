import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Calendar from "./Calendar";
import { NoticeProvider } from "./Notices";
import pressBack from "./pressBack";

const originalFetch = global.fetch;
/** What a day is called in the month. */
const dayName = (date) => `Select ${date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}`;

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

afterEach(() => {
  global.fetch = originalFetch;
});

test("surfaces appointment load failures and clears the error after retry", async () => {
  global.fetch = vi
    .fn()
    .mockResolvedValueOnce(jsonResponse({ error: "calendar_unavailable" }, 503))
    .mockResolvedValueOnce(jsonResponse({ appointments: [] }));

  render(
    <Calendar
      user={{ email: "member@example.com", orgOwnerEmail: "owner@example.com" }}
      setSelectedDate={vi.fn()}
      onDayClick={vi.fn()}
    />
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Bookings could not be loaded"
  );
  expect(global.fetch.mock.calls[0][0]).toContain("owner%40example.com");

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test("day buttons announce one appointment, plural appointments, and empty dates", async () => {
  const dates = [1, 2, 3].map(day => new Date(2026, 8, day, 12));
  const [empty, single, multiple] = dates.map(date => dayName(date));
  const appointments = [
    { id: "first", appointment_time: "2026-09-02T10:00:00" },
    { id: "second", appointment_time: "2026-09-03T10:00:00" },
    { id: "third", appointment_time: "2026-09-03T11:00:00" },
  ];
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ timezone: "America/Toronto", appointments }));

  render(<Calendar user={{ email: "owner@example.com" }} selectedDate={dates[0]} />);

  expect(await screen.findByRole("button", { name: `${multiple}, 2 bookings` })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `${single}, 1 booking` })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: empty })).toBeInTheDocument();
});

test("calendar refresh reuses an in-flight load on visibility and replaces it when appointments change", async () => {
  const pending = [];
  global.fetch = vi.fn((_url, { signal }) => new Promise(resolve => pending.push({ signal, resolve })));
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  try {
    const day = new Date(2026, 8, 3, 12);
    const visit = title => jsonResponse({
      timezone: "America/Toronto", appointments: [{ id: "visit", title, appointment_time: "2026-09-03T10:00:00" }],
    });
    const { unmount } = render(<Calendar user={{ email: "owner@example.com" }} selectedDate={day} />);
    fireEvent(document, new Event("visibilitychange"));
    expect(pending).toHaveLength(1);
    fireEvent(window, new Event("appointments:changed"));
    expect(pending).toHaveLength(2);
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => { pending[1].resolve(visit("Updated visit")); });
    await act(async () => { pending[0].resolve(visit("Stale visit")); });
    expect(screen.getByText("Updated visit")).toBeInTheDocument();
    expect(screen.queryByText("Stale visit")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent(document, new Event("visibilitychange"));
    expect(pending).toHaveLength(3);
    unmount();
    expect(pending[2].signal.aborted).toBe(true);
  } finally {
    visibility.mockRestore();
  }
});

test("a selected date does not pull month browsing back, and Today restores the current date", () => {
  const selected = new Date(2026, 11, 20, 12);
  const book = vi.fn();
  function WorkingCalendar() {
    const [day, setDay] = React.useState(selected);
    return <Calendar selectedDate={day} setSelectedDate={setDay} onDayClick={book} />;
  }
  render(<WorkingCalendar />);
  const month = () => screen.getByRole("heading", { level: 2 });
  const title = date => date.toLocaleDateString([], { month: "long", year: "numeric" });
  expect(month()).toHaveAttribute("aria-live", "polite");
  expect(month()).toHaveAttribute("aria-atomic", "true");
  const next = screen.getByRole("button", { name: "Next month" });
  next.focus();
  fireEvent.click(next);
  expect(month()).toHaveTextContent(title(new Date(2027, 0, 1)));
  expect(next).toHaveFocus();
  // The day that is open stays open, and can still be booked, while other months are looked at.
  expect(screen.getByRole("button", { name: "Add booking" })).toBeEnabled();
  const previous = screen.getByRole("button", { name: "Previous month" });
  previous.focus();
  fireEvent.click(previous);
  expect(month()).toHaveTextContent(title(selected));
  expect(previous).toHaveFocus();
  expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName(dayName(selected));
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(book).toHaveBeenCalledWith(selected);
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  const today = new Date();
  expect(month()).toHaveTextContent(title(today));
  expect(screen.getByRole("button", { pressed: true })).toHaveAccessibleName(dayName(today));
});

test("places offset and all-day events on their workspace calendar day", async () => {
  global.fetch = vi.fn().mockResolvedValue(
    jsonResponse({
      timezone: "America/Toronto",
      appointments: [
        {
          id: "appointment-1",
          title: "Evening consultation",
          appointment_time: "2026-09-04T01:30:00Z",
          timezone: "America/Toronto",
        },
      ],
    })
  );

  render(
    <Calendar
      user={{ email: "owner@example.com" }}
      selectedDate={new Date(2026, 8, 3, 12, 0, 0)}
      setSelectedDate={vi.fn()}
      onDayClick={vi.fn()}
      googleEvents={[
        {
          id: "google-1",
          summary: "Team holiday",
          start: { date: "2026-09-03" },
        },
      ]}
    />
  );

  expect(await screen.findByText("Evening consultation")).toBeInTheDocument();
  expect(screen.getByText("Team holiday")).toBeInTheDocument();
  expect(screen.getByText("All day")).toBeInTheDocument();
  expect(screen.getByText("Toronto time")).toHaveAttribute("title", "America/Toronto");
});

test.each([
  ["cancelled", "Cancelled"],
  ["no_show", "No-show"],
])("provider %s is displayed as its actual outcome, not completed", async (status, label) => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({
    timezone: "America/Toronto",
    appointments: [{ id: "visit", title: "Provider visit", appointment_time: "2026-11-14T10:00:00", timezone: "America/Toronto", status, done: true, is_done: true }],
  }));
  render(<Calendar user={{ email: "owner@example.com" }} selectedDate={new Date(2026, 10, 14, 12)} setSelectedDate={vi.fn()} onDayClick={vi.fn()} />);
  const visit = within(await screen.findByRole("article", { name: "Provider visit" }));
  expect(visit.getByText(label)).toBeInTheDocument();
  expect(screen.queryByText("Complete")).not.toBeInTheDocument();
  expect(screen.getByText("Toronto time")).toBeInTheDocument();
});

test("local no-show status also overrides done while legacy completed visits remain completed", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ timezone: "America/Toronto", appointments: [] }));
  const leads = [{ id: "ana", name: "Ana", appointments: [
    { title: "Missed local visit", date: "2026-11-14", time: "10:00", status: "no-show", done: true },
    { title: "Finished legacy visit", date: "2026-11-14", time: "11:00", done: true },
  ] }];
  render(<Calendar user={{ email: "owner@example.com" }} leads={leads} selectedDate={new Date(2026, 10, 14, 12)} setSelectedDate={vi.fn()} onDayClick={vi.fn()} />);
  expect(within(await screen.findByRole("article", { name: "Missed local visit" })).getByText("No-show")).toBeInTheDocument();
  expect(within(screen.getByRole("article", { name: "Finished legacy visit" })).getByText("Complete")).toBeInTheDocument();
  expect(screen.getAllByText("Complete")).toHaveLength(1);
});

test("an older UTC record retains its recorded wall time and explicitly displays UTC", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ timezone: "America/Toronto", appointments: [
    { id: "old", title: "Older UTC visit", appointment_time: "2026-11-14T15:00:00", timezone: "UTC" },
  ] }));
  render(<Calendar user={{ email: "owner@example.com" }} selectedDate={new Date(2026, 10, 14, 12)} setSelectedDate={vi.fn()} onDayClick={vi.fn()} />);
  expect(await screen.findByText("UTC")).toHaveAttribute("title", "UTC");
  expect(screen.queryByText("Toronto time")).not.toBeInTheDocument();
});

test("an empty calendar without clients offers the first step", () => {
  const open = vi.fn();
  render(<Calendar appointmentFeed={{appointments:[]}} leads={[]} onClients={open} />);
  fireEvent.click(screen.getByRole("button",{name:"Open clients"}));
  expect(open).toHaveBeenCalled();
});

test("a December page shows birthdays on the January days it includes", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ timezone: "America/Toronto", appointments: [] }));
  const newYear = new Date(2027, 0, 1, 12);
  const { rerender } = render(
    <Calendar user={{ email: "owner@example.com" }} selectedDate={new Date(2026, 11, 22, 12)}
      leads={[{ id: "l1", name: "Nia New Year", email: "nia@example.com", birthday: "1990-01-01" }]} />
  );
  const day = await screen.findByRole("button", { name: `${dayName(newYear)}, 1 birthday` });
  expect(within(day).getByText("1 birthday")).toBeInTheDocument();
  rerender(
    <Calendar user={{ email: "owner@example.com" }} selectedDate={newYear}
      leads={[{ id: "l1", name: "Nia New Year", email: "nia@example.com", birthday: "1990-01-01" }]} />
  );
  expect((await screen.findAllByText(/Nia New Year's birthday/)).length).toBeGreaterThan(0);
});

test("arrow keys move between days, and Enter opens the one they reach", () => {
  function WorkingCalendar() {
    const [day, setDay] = React.useState(new Date(2026, 11, 30, 12));
    return <Calendar appointmentFeed={{ appointments: [], timezone: "America/Toronto" }} leads={[{ id: "l1", name: "Nia" }]} selectedDate={day} setSelectedDate={setDay} />;
  }
  render(<WorkingCalendar />);
  const day = (year, month, date) => screen.getByRole("button", { name: dayName(new Date(year, month, date)) });
  expect(day(2026, 11, 30)).toHaveAttribute("tabindex", "0");
  expect(day(2026, 11, 30)).toHaveAccessibleName("Select Wednesday, December 30");
  fireEvent.keyDown(day(2026, 11, 30), { key: "ArrowRight" });
  expect(day(2026, 11, 31)).toHaveFocus();
  fireEvent.keyDown(day(2026, 11, 31), { key: "ArrowDown" });
  expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("January 2027");
  expect(day(2027, 0, 7)).toHaveFocus();
  expect(screen.getByRole("button", { pressed: false, name: day(2027, 0, 7).getAttribute("aria-label") })).toBeInTheDocument();
  fireEvent.click(day(2027, 0, 7));
  expect(day(2027, 0, 7)).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Thursday, January 7");
});

test("Home, End, Page Up and Page Down move within the week and between months", () => {
  render(<Calendar appointmentFeed={{ appointments: [], timezone: "America/Toronto" }} leads={[{ id: "l1", name: "Nia" }]}
    selectedDate={new Date(2027, 0, 29, 12)} setSelectedDate={vi.fn()} />);
  const day = (year, month, date) => screen.getByRole("button", { name: dayName(new Date(year, month, date)) });
  fireEvent.keyDown(day(2027, 0, 29), { key: "Home" });
  expect(day(2027, 0, 24)).toHaveFocus();
  fireEvent.keyDown(day(2027, 0, 24), { key: "End" });
  expect(day(2027, 0, 30)).toHaveFocus();
  // February has no 30th, so its last day is the nearest.
  fireEvent.keyDown(day(2027, 0, 30), { key: "PageDown" });
  expect(day(2027, 1, 28)).toHaveFocus();
  fireEvent.keyDown(day(2027, 1, 28), { key: "PageUp" });
  expect(day(2027, 0, 28)).toHaveFocus();
});

test("a booking opens in place where changes can be saved, and is only read where they can't", async () => {
  const booked = { id: "visit", title: "Colour", lead_id: "l1", appointment_time: "2099-09-03T10:00:00", timezone: "America/Toronto", status: "scheduled" };
  const writes = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (options.method === "PUT") writes.push([String(url), JSON.parse(options.body)]);
    return jsonResponse({ timezone: "America/Toronto", appointments: [booked], appointment: { ...booked, title: "Colour and cut" } });
  });
  const reload = vi.fn(async () => {});
  const props = {
    user: { email: "owner@example.com" },
    leads: [{ id: "l1", name: "Nia" }],
    selectedDate: new Date(2099, 8, 3, 12),
    setSelectedDate: vi.fn(),
    appointmentFeed: { appointments: [booked], timezone: "America/Toronto", reload },
  };
  const { rerender } = render(<Calendar {...props} />);
  expect(screen.getByText("Nia")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Nia" })).not.toBeInTheDocument();

  rerender(<Calendar {...props} setLeads={vi.fn()} saveLeads={vi.fn(async (next) => ({ leads: next }))} />);
  fireEvent.click(screen.getByRole("button", { name: "Nia" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Nia" }));
  fireEvent.change(dialog.getByLabelText("Service"), { target: { value: "Colour and cut" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0][0]).toContain("/api/appointments/owner%40example.com/visit");
  expect(writes[0][1]).toMatchObject({ title: "Colour and cut" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

test("cancelled bookings are not counted, and an empty day points to the next booking", () => {
  const select = vi.fn();
  render(<Calendar
    appointmentFeed={{ timezone: "America/Toronto", appointments: [
      { id: "gone", title: "Cut", lead_id: "l1", appointment_time: "2098-09-02T10:00:00", status: "cancelled" },
      { id: "next", title: "Colour", lead_id: "l1", appointment_time: "2098-09-09T14:15:00", status: "scheduled" },
    ] }}
    leads={[{ id: "l1", name: "Nia" }]} selectedDate={new Date(2098, 8, 2, 12)} setSelectedDate={select} />);
  expect(screen.getByRole("button", { name: dayName(new Date(2098, 8, 2)) })).toBeInTheDocument();
  expect(screen.getByText("Nothing booked")).toBeInTheDocument();
  expect(screen.getByText("Next is Nia at 2:15 PM.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Go to Tuesday, September 9" }));
  expect(select.mock.calls[0][0].toDateString()).toBe(new Date(2098, 8, 9).toDateString());
});

test("a booking that carries only an address replaces the older copy on that client's record", () => {
  const slot = { title: "Cut", appointment_time: "2098-09-02T10:00:00", timezone: "America/Toronto", lead_email: "Nia@Example.com" };
  const nia = { id: "l1", name: "Nia", email: "nia@example.com", appointments: [{ title: "Cut", date: "2098-09-02", time: "10:00", done: false }] };
  const page = (status, leads = [nia]) => <Calendar appointmentFeed={{ timezone: "America/Toronto", appointments: [{ ...slot, id: "a", status }] }} leads={leads} selectedDate={new Date(2098, 8, 2, 12)} />;
  const { rerender } = render(page("cancelled"));
  expect(screen.getAllByRole("article", { name: "Cut" })).toHaveLength(1);
  expect(screen.getByText("Cancelled")).toBeInTheDocument();
  expect(screen.getByText("Nia")).toBeInTheDocument();
  // An address two clients share says nothing about who came.
  rerender(page("scheduled", [nia, { id: "l2", name: "Omar", email: "nia@example.com" }]));
  expect(screen.getAllByRole("article", { name: "Cut" })).toHaveLength(2);
});

test("a day note is written in a dialog, kept in this browser, and can be deleted and restored", async () => {
  localStorage.clear();
  const calendar = <NoticeProvider><Calendar user={{ email: "owner@example.com" }} appointmentFeed={{ appointments: [], timezone: "America/Toronto" }}
    leads={[{ id: "l1", name: "Nia" }]} selectedDate={new Date(2026, 8, 3, 12)} setSelectedDate={vi.fn()} /></NoticeProvider>;
  const { unmount } = render(calendar);
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add note" }));
  fireEvent.change(dialog.getByLabelText("Note for the day"), { target: { value: "Order towels" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Order towels")).toBeInTheDocument();
  unmount();
  render(calendar);
  expect(screen.getByText("Order towels")).toBeInTheDocument();
  // Each note's buttons say which note they are for.
  expect(screen.getByRole("button", { name: "Edit note: Order towels" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Delete note: Order towels" }));
  expect(screen.queryByText("Order towels")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Order towels")).toBeInTheDocument();
  // Said too, for someone who does not see it come back.
  expect(await screen.findByText("Note restored.")).toHaveAttribute("role", "status");
});

test("a note written or changed across midnight stays on the day it was opened for", async () => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-09-04T03:59:00Z")); // Thursday, 11:59 PM in Toronto
    render(<Calendar user={{ email: "owner@example.com" }} appointmentFeed={{ appointments: [], timezone: "America/Toronto" }} leads={[{ id: "l1", name: "Nia" }]} setSelectedDate={vi.fn()} />);
    const write = async (press, text, then = () => {}) => {
      fireEvent.click(screen.getByRole("button", { name: press }));
      const dialog = within(await screen.findByRole("dialog"));
      then();
      expect(dialog.getByText("Thursday, September 3")).toBeInTheDocument();
      fireEvent.change(dialog.getByLabelText("Note for the day"), { target: { value: text } });
      fireEvent.click(dialog.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      return Object.values(localStorage).map((value) => { try { return JSON.parse(value)["2026-09-03"]; } catch { return null; } }).find(Boolean)?.map((note) => note.text);
    };
    const midnight = () => {
      vi.setSystemTime(new Date("2026-09-04T04:01:00Z"));
      fireEvent(document, new Event("visibilitychange"));
    };
    expect(await write("Add note", "Order towels")).toEqual(["Order towels"]);
    expect(await write("Edit note: Order towels", "Order ten towels", midnight)).toEqual(["Order ten towels"]);
  } finally {
    vi.useRealTimers();
  }
});

/** The calendar with its own chosen day, as the app keeps it. */
function ChosenDay({ start, ...props }) {
  const [day, setDay] = React.useState(start);
  return <NoticeProvider><Calendar user={{ email: "owner@example.com" }} leads={[{ id: "l1", name: "Nia" }]} selectedDate={day} setSelectedDate={setDay} {...props} /></NoticeProvider>;
}

test("deleting a note moves the keyboard to the next one, and undo brings it back", async () => {
  localStorage.clear();
  render(<ChosenDay start={new Date(2026, 8, 3, 12)} appointmentFeed={{ appointments: [], timezone: "America/Toronto" }} />);
  for (const text of ["Order towels", "Call the plumber"]) {
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add note" }));
    fireEvent.change(dialog.getByLabelText("Note for the day"), { target: { value: text } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }
  const press = (name) => {
    const button = screen.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
  };
  press("Delete note: Order towels");
  expect(screen.getByRole("button", { name: "Edit note: Call the plumber" })).toHaveFocus();
  press("Undo");
  await waitFor(() => expect(screen.getByRole("button", { name: "Edit note: Order towels" })).toHaveFocus());
  // The last in the list hands over to the one before it, the only one to the day.
  press("Delete note: Call the plumber");
  expect(screen.getByRole("button", { name: "Edit note: Order towels" })).toHaveFocus();
  press("Delete note: Order towels");
  const day = screen.getByRole("heading", { name: "Thursday, September 3" });
  expect(day).toHaveFocus();
  // Undone by its keys, the note comes back and the keyboard stays where it was.
  fireEvent.keyDown(day, { key: "z", ctrlKey: true });
  expect(await screen.findByRole("button", { name: "Edit note: Order towels" })).toBeInTheDocument();
  expect(day).toHaveFocus();
});

test("a deleted note comes back from Undo on another page, and to a calendar opened since", async () => {
  localStorage.clear();
  const page = (open) => <NoticeProvider>{open ? <Calendar key={open} user={{ email: "owner@example.com" }} leads={[]} selectedDate={new Date(2026, 8, 3, 12)} setSelectedDate={() => {}} appointmentFeed={{ appointments: [], timezone: "America/Toronto" }} /> : null}</NoticeProvider>;
  const { rerender } = render(page("first"));
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add note" }));
  fireEvent.change(dialog.getByLabelText("Note for the day"), { target: { value: "Order towels" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  for (const next of ["", "second"]) {
    fireEvent.click(await screen.findByRole("button", { name: "Delete note: Order towels" }));
    rerender(page(next));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Note restored.")).toBeInTheDocument();
    if (!next) rerender(page("first again"));
    expect(screen.getByRole("button", { name: "Delete note: Order towels" })).toBeInTheDocument();
  }
});

test("Go to a day takes the keyboard to that day", () => {
  render(<ChosenDay start={new Date(2098, 8, 2, 12)} appointmentFeed={{ timezone: "America/Toronto", appointments: [
    { id: "next", title: "Colour", lead_id: "l1", appointment_time: "2098-09-09T14:15:00", status: "scheduled" },
  ] }} />);
  const go = screen.getByRole("button", { name: "Go to Tuesday, September 9" });
  go.focus();
  fireEvent.click(go);
  expect(screen.getByRole("heading", { name: "Tuesday, September 9" })).toHaveFocus();
});

test("Back closes the note dialog and stays on the calendar", async () => {
  render(<NoticeProvider><Calendar user={{ email: "owner@example.com" }} appointmentFeed={{ appointments: [], timezone: "America/Toronto" }}
    leads={[]} selectedDate={new Date(2026, 8, 3, 12)} setSelectedDate={vi.fn()} /></NoticeProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  await screen.findByRole("dialog", { name: "Add note" });
  await pressBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Add note" })).toBeInTheDocument();
});

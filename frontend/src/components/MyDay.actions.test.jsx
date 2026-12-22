import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MyDay from "./MyDay";
import { NoticeProvider } from "./Notices";

const NOW = new Date("2026-12-22T20:00:00Z"); // 3 PM in Toronto
const ZONE = "America/Toronto";
const member = { email: "riley@example.com", name: "Riley Marsh", role: "member" };

const visits = (lead, dates, over = {}) => dates.map((date) => ({
  id: `${lead.id}-${date}`, lead, lead_id: lead.id, date, time: "10:00", title: "Cut", status: "completed", done: true, _backend: { id: `${lead.id}-${date}` }, ...over,
}));
const maya = { id: "maya", name: "Maya Okafor", email: "maya@example.com", phone: "416 555 0142" };
const lily = { id: "lily", name: "Lily Pham", phone: "416 555 0117" };
const theo = { id: "theo", name: "Theo Park", email: "theo@example.com" };
const leads = [maya, lily, theo];
const past = [
  ...visits(maya, ["2026-08-09", "2026-09-20", "2026-11-01"]),
  ...visits(lily, ["2026-09-07", "2026-10-04", "2026-11-01"]),
  ...visits(theo, ["2026-09-29", "2026-10-27", "2026-11-24"]),
];
const today = (over = {}) => ({ id: "now", lead: theo, lead_id: "theo", date: "2026-12-22", time: "11:00", title: "Beard trim", status: "scheduled", done: false, _backend: { id: "now" }, ...over });

function Today(props) {
  return <NoticeProvider><MyDay user={member} leads={leads} appointments={past} timeZone={ZONE} onUpdateLead={vi.fn()} {...props} /></NoticeProvider>;
}
const section = (name) => screen.getByRole("region", { name });
const rowOf = (name) => screen.getAllByRole("listitem").find((row) => within(row).queryByText(name));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

test("past due clients are listed longest wait first, each with the one next step that can work", () => {
  const draft = vi.fn();
  render(<Today onDraftFollowUp={draft} onMarkContacted={vi.fn()} />);
  const rows = within(section("Past due")).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(/^Lily Pham.*23 days late/);
  expect(rows[1]).toHaveTextContent(/^Maya Okafor.*9 days late/);
  expect(within(rows[0]).getByRole("link", { name: /^Call/ })).toHaveAttribute("href", "tel:416 555 0117");
  // One filled button in the list: the person to start with.
  expect(within(rows[0]).getByRole("link", { name: /^Call/ })).toHaveClass("primary");
  expect(within(rows[1]).getByRole("button", { name: /^Draft follow-up/ })).not.toHaveClass("primary");
  fireEvent.click(within(rows[1]).getByRole("button", { name: /^Draft follow-up/ }));
  expect(draft).toHaveBeenCalledWith(maya, expect.stringMatching(/last completed visit/i));
});

test("a contacted client moves to waiting at once, and the keyboard goes to the next client", async () => {
  let finish;
  const mark = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  const view = render(<Today onMarkContacted={mark} />);
  const button = within(rowOf("Lily Pham")).getByRole("button", { name: /^Mark as contacted/ });
  button.focus();
  fireEvent.click(button);
  expect(within(section("Contacted, waiting to book")).getByText("Lily Pham")).toBeInTheDocument();
  expect(within(section("Contacted, waiting to book")).getByText("Contacted today")).toBeInTheDocument();
  expect(within(rowOf("Maya Okafor")).getByRole("link", { name: /^Call/ })).toHaveFocus();
  // The server's own record takes over without a step back in between.
  view.rerender(<Today onMarkContacted={mark} leads={[maya, { ...lily, last_outreach_at: NOW.toISOString() }, theo]} />);
  await act(async () => finish());
  expect(within(section("Contacted, waiting to book")).getByText("Lily Pham")).toBeInTheDocument();
});

test("a contact the server refuses goes back to past due and says why", async () => {
  render(<Today onMarkContacted={vi.fn().mockRejectedValue(new Error("This client is no longer in your client list."))} />);
  fireEvent.click(within(rowOf("Lily Pham")).getByRole("button", { name: /^Mark as contacted/ }));
  expect(await screen.findByText("This client is no longer in your client list.")).toBeInTheDocument();
  expect(within(section("Past due")).getByText("Lily Pham")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Contacted, waiting to book" })).toBeNull();
});

test("completing a booking ticks it and works out the next date before the server answers", async () => {
  let finish;
  const outcome = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  render(<Today appointments={[...past, today()]} onBookingOutcome={outcome} />);
  const row = rowOf("Theo Park");
  expect(within(row).getByText(/Booked for Dec 22/)).toBeInTheDocument();
  fireEvent.click(within(row).getByRole("button", { name: /^Complete/ }));
  expect(outcome).toHaveBeenCalledWith(expect.objectContaining({ id: "now" }), "completed");
  expect(within(rowOf("Theo Park")).getByText("Complete")).toBeInTheDocument();
  expect(within(rowOf("Theo Park")).getByText("Due Jan 19")).toBeInTheDocument();
  expect(within(rowOf("Theo Park")).queryByRole("button", { name: /^Complete/ })).toBeNull();
  await act(async () => finish());
});

test("a refused outcome puts the buttons back", async () => {
  render(<Today appointments={[...past, today()]} onBookingOutcome={vi.fn().mockRejectedValue(new Error("Could not save the booking."))} />);
  fireEvent.click(within(rowOf("Theo Park")).getByRole("button", { name: /^No-show/ }));
  expect(await screen.findByText("Could not save the booking.")).toBeInTheDocument();
  expect(within(rowOf("Theo Park")).getByRole("button", { name: /^Complete/ })).toBeInTheDocument();
});

test("a booking still to come cannot be completed yet", () => {
  render(<Today appointments={[...past, today({ time: "16:30" })]} onBookingOutcome={vi.fn()} />);
  expect(within(rowOf("Theo Park")).queryByRole("button", { name: /^Complete/ })).toBeNull();
  expect(within(rowOf("Theo Park")).getByText("4:30 PM")).toBeInTheDocument();
});

test("clients away much longer get their own link instead of filling the list", () => {
  const open = vi.fn();
  const ana = { id: "ana", name: "Ana Ruiz", phone: "416 555 0199" };
  render(<Today leads={[...leads, ana]} appointments={[...past, ...visits(ana, ["2026-03-01", "2026-03-29", "2026-04-26"])]} onOpenClients={open} />);
  expect(screen.queryByText("Ana Ruiz")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1 client has been away much longer" }));
  expect(open).toHaveBeenCalledWith("quiet");
});

test("the last past due client hands the keyboard to the list's own heading", async () => {
  render(<Today leads={[maya]} appointments={visits(maya, ["2026-08-09", "2026-09-20", "2026-11-01"])} onMarkContacted={vi.fn().mockResolvedValue({})} />);
  const button = within(rowOf("Maya Okafor")).getByRole("button", { name: /^Mark as contacted/ });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(screen.getByRole("heading", { name: "Past due" })).toHaveFocus());
});

test("a no-show hands the keyboard to the booking beside it", () => {
  const second = today({ id: "later", lead: lily, lead_id: "lily", time: "13:00", _backend: { id: "later" } });
  const outcome = vi.fn(() => new Promise(() => {}));
  render(<Today appointments={[...past, today(), second]} onBookingOutcome={outcome} onOpenClient={vi.fn()} />);
  const button = within(rowOf("Theo Park")).getByRole("button", { name: /^No-show/ });
  button.focus();
  fireEvent.click(button);
  expect(within(section("Today's bookings")).getByRole("button", { name: "Lily Pham" })).toHaveFocus();
});

test("a weekly client who was in today is not also listed as due again", () => {
  const weekly = { id: "wes", name: "Wes Hall", phone: "416 555 0101" };
  const history = visits(weekly, ["2026-12-01", "2026-12-08", "2026-12-15"]);
  render(<Today leads={[weekly]} appointments={[...history, today({ lead: weekly, lead_id: "wes", status: "completed", done: true, completed: true })]} />);
  expect(within(section("Today's bookings")).getByText("Wes Hall")).toBeInTheDocument();
  expect(screen.getAllByText("Wes Hall")).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: "Due this week" })).toBeNull();
});

test("the second half of a double-click does not reach the next booking or client", () => {
  const second = today({ id: "later", lead: lily, lead_id: "lily", time: "13:00", _backend: { id: "later" } });
  const outcome = vi.fn(() => new Promise(() => {}));
  const mark = vi.fn(() => new Promise(() => {}));
  const { unmount } = render(<Today appointments={[...past, today(), second]} onBookingOutcome={outcome} />);
  fireEvent.click(screen.getByRole("button", { name: "No-show Theo Park" }), { detail: 1 });
  fireEvent.click(screen.getByRole("button", { name: "No-show Lily Pham" }), { detail: 2 });
  expect(outcome).toHaveBeenCalledTimes(1);
  unmount();
  render(<Today onMarkContacted={mark} />);
  fireEvent.click(screen.getByRole("button", { name: "Mark as contacted Lily Pham" }), { detail: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Mark as contacted Maya Okafor" }), { detail: 2 });
  expect(mark).toHaveBeenCalledTimes(1);
});

test("a client whose email bounces is called, not sent a draft that would be refused", () => {
  const cut = { ...maya, email_delivery: { reason: "Returned." } };
  render(<Today leads={[cut]} appointments={visits(cut, ["2026-08-09", "2026-09-20", "2026-11-01"])} onDraftFollowUp={vi.fn()} />);
  expect(screen.queryByRole("button", { name: /^Draft follow-up/ })).toBeNull();
  expect(screen.getByRole("link", { name: "Call Maya Okafor" })).toBeInTheDocument();
});

test("two past due clients with one name are told apart", () => {
  const twin = { id: "twin", name: "Maya Okafor", phone: "4165550188" };
  render(<Today leads={[maya, twin]} appointments={[maya, twin].flatMap((lead) => visits(lead, ["2026-08-09", "2026-09-20", "2026-11-01"]))} />);
  const rows = within(section("Past due")).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(section("Past due")).toHaveTextContent("(416) 555-0188, usually every 42 days");
  expect(section("Past due")).toHaveTextContent("maya@example.com, usually every 42 days");
});

test("Add booking opens the booking form, or the list where there is no form", () => {
  const add = vi.fn();
  const list = vi.fn();
  const { rerender } = render(<Today onAddBooking={add} onOpenAppointments={list} />);
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(add.mock.calls).toEqual([[]]);
  expect(list).not.toHaveBeenCalled();
  rerender(<Today onOpenAppointments={list} />);
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(list).toHaveBeenCalledTimes(1);
});

test("a finished website request says so and moves to the next one", async () => {
  const ask = (id, name) => ({ id, name, phone: "416 555 0100", tags: ["new request"], website_requests: [{ at: "2026-12-22T10:00:00Z", name, phone: "416 555 0100", note: "A trim" }] });
  const first = ask("r1", "Priya Nair");
  const second = ask("r2", "Sam Cole");
  function Live() {
    const [list, setList] = React.useState([first, second]);
    return <Today leads={list} appointments={[]} onUpdateLead={async (lead) => setList((now) => now.map((item) => (item.id === lead.id ? lead : item)))} />;
  }
  render(<Live />);
  const region = () => within(section("New requests from your website"));
  const done = region().getAllByRole("button", { name: /^Done/ })[0];
  const name = region().getAllByText(/Priya Nair|Sam Cole/)[0].textContent;
  done.focus();
  fireEvent.click(done);
  expect(await screen.findByText(`${name} is done. They stay in Clients.`)).toBeInTheDocument();
  expect(region().getByRole("link", { name: /^Call/ })).toHaveFocus();
});

test("in the hour that comes twice in the fall, an outcome is asked for once the booking has started", () => {
  const stored = { id: "now", appointment_time: "2026-11-01T01:30:00-05:00" };
  const late = today({ date: "2026-11-01", time: "01:30", ...stored, _backend: stored });
  vi.setSystemTime(new Date("2026-11-01T05:45:00Z")); // The first 1:45
  const { unmount } = render(<Today appointments={[late]} onBookingOutcome={vi.fn()} />);
  expect(within(rowOf("Theo Park")).queryByRole("button", { name: /^Complete/ })).toBeNull();
  unmount();
  vi.setSystemTime(new Date("2026-11-01T06:30:00Z"));
  render(<Today appointments={[late]} onBookingOutcome={vi.fn()} />);
  expect(within(rowOf("Theo Park")).getByRole("button", { name: /^Complete/ })).toBeInTheDocument();
});

import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RetentionCommandCenter from "./RetentionCommandCenter";
import { NoticeProvider } from "./Notices";
import pressBack from "./pressBack";
import fs from "node:fs";

function daysAgo(days) {
  const date = new Date();
  // These workspaces use UTC; the fixture must too, including near midnight.
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

const ana = { id: "a", name: "Ana Rivera", email: "ana@example.com", last_contacted: new Date().toISOString() };
const ben = { id: "b", name: "Ben Old", email: "ben@example.com", last_contacted: "2025-01-01T00:00:00Z" };
const completed = (lead, days) => ({ lead, date: daysAgo(days), time: "10:00", status: "completed", _backend: {} });
// Ana visits every 30 days; her last visit was 40 days ago, so she is 10 days overdue.
const appointments = [completed(ana, 100), completed(ana, 70), completed(ana, 40)];

beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: "owner_required" }) }));
});
afterEach(() => { delete global.fetch; });

test("rebooking opportunities use each customer's visit rhythm and save an owner interval", async () => {
  const onUpdateLead = vi.fn().mockResolvedValue(undefined);
  render(<RetentionCommandCenter leads={[ana, ben]} appointments={appointments} user={{ timezone: "UTC" }} onUpdateLead={onUpdateLead} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));

  expect(within(screen.getByRole("region", { name: "Past due" })).getByText("10 days late")).toBeInTheDocument();
  expect(screen.getByText("usually every 30 days")).toBeInTheDocument();
  expect(screen.getByText(/Nothing is sent automatically/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Details for Ben Old" }));
  expect(screen.getByText(/Win-back: no completed visit is recorded/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Set interval" })).not.toBeInTheDocument(); // no visits, nothing to set
  fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
  expect(screen.getByText(/median of 2 gaps between 3 completed visits/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Set interval" }));
  const field = screen.getByLabelText("Days between visits");
  expect(field).toHaveValue("30");
  fireEvent.change(field, { target: { value: "21" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onUpdateLead).toHaveBeenCalledWith({ ...ana, rebook_interval_days: 21 }, { rebook_interval_days: 21 });
  await waitFor(() => expect(screen.queryByLabelText("Days between visits")).not.toBeInTheDocument());
});

test("no value is invented: only values the owner recorded are shown or added up", () => {
  const valued = { ...ana, id: "v", name: "Val Recorded", email: "val@example.com", average_sale: 120 };
  const { unmount } = render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} />);
  expect(screen.getByText("No client values recorded")).toBeInTheDocument();
  expect(screen.queryByText(/\$75/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
  expect(screen.getByText("No value recorded")).toBeInTheDocument();
  unmount();

  render(<RetentionCommandCenter leads={[ana, valued]} appointments={[...appointments, completed(valued, 70), completed(valued, 40)]} user={{ timezone: "UTC" }} />);
  // Shown on the metric card.
  expect(screen.getAllByText(/\$120 recorded for 1 of 2/).length).toBeGreaterThanOrEqual(1);
});

test("a due customer can be drafted for review or marked contacted; nothing is sent from the list", async () => {
  const onDraftFollowUp = vi.fn();
  const onMarkContacted = vi.fn().mockResolvedValue({});
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onDraftFollowUp={onDraftFollowUp} onMarkContacted={onMarkContacted} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));

  fireEvent.click(screen.getByRole("button", { name: /^Draft follow-up/ }));
  expect(onDraftFollowUp).toHaveBeenCalledTimes(1);
  const [lead, context] = onDraftFollowUp.mock.calls[0];
  expect(lead).toBe(ana);
  expect(context).toMatch(/^Due to rebook: last completed visit .+; they usually return about every 30 days \(measured from their completed visits\)\.$/);

  fireEvent.click(screen.getByRole("button", { name: /^Mark as contacted/ }));
  await waitFor(() => expect(onMarkContacted).toHaveBeenCalledWith(ana));
  expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("send-ai-message"), expect.anything());
});

test("a failed mark-contacted shows the reason and keeps the customer on the list", async () => {
  const onMarkContacted = vi.fn().mockRejectedValue(new Error("The contact could not be recorded (HTTP 500)."));
  render(<NoticeProvider><RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onMarkContacted={onMarkContacted} /></NoticeProvider>);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  fireEvent.click(screen.getByRole("button", { name: /^Mark as contacted/ }));
  // In the notice at the foot of the page, which is in view wherever the row is.
  expect(await screen.findByText("The contact could not be recorded (HTTP 500).")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Mark as contacted/ })).toBeEnabled();
});

test("a saved interval can be undone, whatever the workspace answers", async () => {
  // The workspace resolves with the client; only text may reach the notice.
  const onUpdateLead = vi.fn(async (lead) => lead);
  render(<NoticeProvider><RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onUpdateLead={onUpdateLead} /></NoticeProvider>);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
  fireEvent.click(screen.getByRole("button", { name: "Set interval" }));
  fireEvent.change(screen.getByLabelText("Days between visits"), { target: { value: "21" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Ana Rivera is now expected every 21 days.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(onUpdateLead).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a", rebook_interval_days: null }), { rebook_interval_days: null }));
  await waitFor(() => expect(screen.queryByText("Ana Rivera is now expected every 21 days.")).not.toBeInTheDocument());
  expect(screen.getByRole("heading", { name: "Past due" })).toBeInTheDocument();
});

describe("an interval someone else changed", () => {
  const save = async (days, props) => {
    render(<NoticeProvider><RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} {...props} /></NoticeProvider>);
    fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
    fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
    fireEvent.click(screen.getByRole("button", { name: "Set interval" }));
    fireEvent.change(screen.getByLabelText("Days between visits"), { target: { value: days } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByLabelText("Days between visits")).not.toBeInTheDocument());
  };

  test("first is kept, and the one that was not stored is neither announced nor undone", async () => {
    await save("21", { onUpdateLead: vi.fn(async (lead) => ({ ...lead, rebook_interval_days: 28 })) });
    expect(screen.queryByText(/is now expected every/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  test("since is not written over by Undo", async () => {
    const onUpdateLead = vi.fn(async (lead) => lead);
    const clientNow = vi.fn(() => ({ ...ana, rebook_interval_days: 28 }));
    await save("21", { onUpdateLead, clientNow });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Ana Rivera's interval has changed since, so it was left as it is.")).toBeInTheDocument();
    expect(clientNow).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(onUpdateLead).toHaveBeenCalledTimes(1);
  });
});

test("only the people who are past due get the filled button", () => {
  const soon = { ...ana, id: "s", name: "Sam Soon", email: "sam@example.com" };
  const quiet = { ...ben, phone: "416-555-0100" };
  render(<RetentionCommandCenter leads={[ana, soon, quiet]} appointments={[...appointments, completed(soon, 86), completed(soon, 56), completed(soon, 26)]}
    user={{ timezone: "UTC" }} onDraftFollowUp={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  const draft = (group) => within(screen.getByRole("region", { name: group })).getByRole("button", { name: /^Draft follow-up/ });
  expect(draft("Past due")).toHaveClass("primary");
  expect(draft("Due this week")).not.toHaveClass("primary");
  expect(draft("No completed visit recorded")).not.toHaveClass("primary");
});

test("unsubscribed or email-less customers get no email draft action", () => {
  const optedOut = { ...ana, id: "o", name: "Opted Out", email: "out@example.com", email_opt_out: true };
  const noEmail = { ...ana, id: "n", name: "No Email", email: "" };
  render(<RetentionCommandCenter leads={[optedOut, noEmail]} appointments={[...appointments.map((a) => ({ ...a, lead: optedOut })), ...appointments.map((a) => ({ ...a, lead: noEmail }))]}
    user={{ timezone: "UTC" }} onDraftFollowUp={vi.fn()} onMarkContacted={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  expect(screen.queryByRole("button", { name: /^Draft follow-up/ })).not.toBeInTheDocument();
  expect(screen.getByText("Unsubscribed from email")).toBeInTheDocument();
  expect(screen.getByText("No email address")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /^Mark as contacted/ })).toHaveLength(2);
});

test("someone with no completed visit gets a draft too, with nothing said about visits; without an email, a call", () => {
  const onDraftFollowUp = vi.fn();
  const phone = "416-555-0100";
  const quiet = [{ ...ben, phone }, { ...ben, id: "c", name: "Cam Quiet", email: "", phone }, { ...ben, id: "d", name: "Dot Quiet", email_opt_out: true, phone }];
  render(<RetentionCommandCenter leads={quiet} appointments={[]} user={{ timezone: "UTC" }} onDraftFollowUp={onDraftFollowUp} onMarkContacted={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  const list = within(screen.getByRole("region", { name: "No completed visit recorded" }));
  expect(list.getAllByRole("button", { name: /^Draft follow-up/ })).toHaveLength(1);
  expect(list.getAllByRole("link", { name: /^Call/ }).map((link) => link.getAttribute("aria-label"))).toEqual(["Call Cam Quiet", "Call Dot Quiet"]);
  fireEvent.click(list.getByRole("button", { name: "Draft follow-up Ben Old" }));
  expect(onDraftFollowUp).toHaveBeenCalledWith(quiet[0], "");
});

test("a customer followed up this week waits to book instead of staying on the contact list", () => {
  const followedUp = { ...ana, last_outreach_at: `${daysAgo(2)}T15:00:00Z` };
  render(<RetentionCommandCenter leads={[followedUp]} appointments={appointments.map((a) => ({ ...a, lead: followedUp }))} user={{ timezone: "UTC" }} onMarkContacted={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  expect(screen.getByText("No one is due right now")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Contacted, waiting to book (1)" })).toBeInTheDocument();
  expect(screen.getByText(/Back on the list .+ if they haven't booked\./)).toBeInTheDocument();
});

test("rejects an invalid interval without saving", () => {
  const onUpdateLead = vi.fn();
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onUpdateLead={onUpdateLead} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
  fireEvent.click(screen.getByRole("button", { name: "Set interval" }));
  const field = screen.getByLabelText("Days between visits");
  for (const value of ["3", "366", "", "10.5"]) {
    fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number of days from 7 to 365.");
    expect(field).toBeInvalid();
    expect(field).toHaveFocus();
  }
  expect(onUpdateLead).not.toHaveBeenCalled();
  // Cancel leaves everything as it was and hands the keyboard back.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Set interval" })).toHaveFocus();
});

test("an interval the server refuses stays in the field with the reason", async () => {
  const onUpdateLead = vi.fn().mockRejectedValue(new Error("Could not save. Try again."));
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onUpdateLead={onUpdateLead} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  fireEvent.click(screen.getByRole("button", { name: "Details for Ana Rivera" }));
  fireEvent.click(screen.getByRole("button", { name: "Set interval" }));
  fireEvent.change(screen.getByLabelText("Days between visits"), { target: { value: "45" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save. Try again.");
  expect(screen.getByLabelText("Days between visits")).toHaveValue("45");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

test("Client health lists the people who need attention first, each with a way to open that client", () => {
  const onOpenClient = vi.fn();
  render(<RetentionCommandCenter leads={[ana, ben]} appointments={[]} user={{ timezone: "UTC" }} onOpenClient={onOpenClient} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  const names = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  expect(names).toEqual(["Needs attention", "In touch"]);
  const attention = screen.getByRole("region", { name: "Needs attention" });
  expect(attention).not.toHaveTextContent("Ana Rivera");
  fireEvent.click(within(attention).getByRole("button", { name: "Open client Ben Old" }));
  expect(onOpenClient).toHaveBeenCalledWith(ben);
});

test("Client health puts the lowest score first and anyone already booked last", () => {
  const long = { id: "l", name: "Lee Long", last_contacted: `${daysAgo(60)}T12:00:00Z` };
  const booked = { id: "k", name: "Kim Booked", last_contacted: `${daysAgo(75)}T12:00:00Z` };
  const recent = { id: "r", name: "Rae Recent", last_contacted: `${daysAgo(20)}T12:00:00Z` };
  render(<RetentionCommandCenter leads={[recent, booked, long]} user={{ timezone: "UTC" }} onOpenClient={vi.fn()}
    appointments={[completed(booked, 75), { lead: booked, date: daysAgo(-3), time: "10:00", status: "scheduled", _backend: {} }]} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  const rows = within(screen.getByRole("region", { name: "Needs attention" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getAllByRole("button")[0].textContent)).toEqual(["Lee Long", "Rae Recent"]);
  expect(rows[0]).toHaveTextContent("Score 40");
  expect(rows[0]).toHaveTextContent("Out of touch");
  const last = screen.getAllByRole("listitem").at(-1);
  expect(within(last).getByRole("button", { name: "Kim Booked" })).toBeInTheDocument();
});

test("a client who is booked, not due yet or new is never called out of touch or counted as needing attention", () => {
  const long = { id: "l", name: "Lee Long", last_contacted: `${daysAgo(60)}T12:00:00Z` };
  const booked = { id: "k", name: "Kim Booked", last_contacted: `${daysAgo(75)}T12:00:00Z` };
  const first = { id: "f", name: "Flo First", last_contacted: `${daysAgo(120)}T12:00:00Z` };
  const regular = { id: "g", name: "Gus Regular", rebook_interval_days: 40 };
  const late = { id: "d", name: "Dee Late", rebook_interval_days: 20 };
  const fresh = { id: "n", name: "Nia New", createdAt: `${daysAgo(2)}T12:00:00Z` };
  const ahead = (lead) => ({ lead, date: daysAgo(-3), time: "10:00", status: "scheduled", _backend: {} });
  render(<RetentionCommandCenter leads={[long, booked, first, regular, late, fresh]} user={{ timezone: "UTC" }} onOpenClient={vi.fn()}
    appointments={[completed(booked, 75), ahead(booked), ahead(first), completed(regular, 25), completed(late, 25)]} />);
  expect(screen.getByRole("button", { name: /^Needs attention ?2/ })).toBeInTheDocument();
  // Someone with a first visit ahead is not among the ones to win back either.
  expect(screen.getByRole("button", { name: /^Due to rebook ?1/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  const namesIn = (region) => within(screen.getByRole("region", { name: region })).getAllByRole("listitem")
    .map((row) => within(row).getAllByRole("button")[0].textContent);
  expect(namesIn("Needs attention")).toEqual(["Lee Long", "Dee Late"]);
  const steady = screen.getByRole("region", { name: "On schedule or new" });
  expect(namesIn("On schedule or new").sort()).toEqual(["Flo First", "Gus Regular", "Kim Booked", "Nia New"]);
  expect(steady).not.toHaveTextContent(/Out of touch|Inactive|Follow up/);
  expect(within(steady).getAllByText(/^Score \d+$/)).toHaveLength(4);
  expect(screen.queryByText(/At risk/)).toBeNull();
});

test("a client brought in today whose visits say they are late needs attention; one with no visits does not", () => {
  const createdAt = new Date().toISOString();
  const late = { id: "d", name: "Dee Late", createdAt };
  const fresh = { id: "n", name: "Nia New", createdAt };
  render(<RetentionCommandCenter leads={[late, fresh]} appointments={[completed(late, 130), completed(late, 100)]} user={{ timezone: "UTC" }} />);
  expect(screen.getByRole("button", { name: /^Needs attention ?1/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  expect(screen.getByRole("region", { name: "Needs attention" })).toHaveTextContent(/Dee Late.*Inactive/);
  expect(screen.getByRole("region", { name: "On schedule or new" })).toHaveTextContent("Nia New");
});

test("the VIP points go to a client with the VIP tag", async () => {
  const vip = { id: "v", name: "Vi", tags: ["VIP"], last_contacted: new Date(Date.now() - 30.5 * 86400000).toISOString() };
  render(<RetentionCommandCenter leads={[vip]} appointments={[]} user={{ timezone: "UTC" }} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  expect(screen.getByText("Score 82")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Relationship with Vi" }));
  expect(await screen.findByRole("dialog", { name: "Vi" })).toHaveTextContent("Marked as VIP+12");
});

test("Show all hands the keyboard to the first client it adds", () => {
  const many = Array.from({ length: 22 }, (_, index) => ({ id: `m${index}`, name: `Client ${index + 1}`, phone: "416-555-0100", last_contacted: `${daysAgo(100)}T12:00:00Z` }));
  render(<RetentionCommandCenter leads={many} appointments={[]} user={{ timezone: "UTC" }} onOpenClient={vi.fn()} onMarkContacted={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  fireEvent.click(screen.getByRole("button", { name: "Show all 22" }));
  expect(screen.getByRole("button", { name: "Client 21" })).toHaveFocus();
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  const more = screen.getByRole("button", { name: "Show all 22" });
  more.focus();
  fireEvent.click(more);
  expect(screen.getByRole("button", { name: "Client 13" })).toHaveFocus();
});

test("a client's row is named as in every other list, so Undo can bring the keyboard back to it", () => {
  const quiet = { id: "vi", name: "Vi", last_contacted: `${daysAgo(100)}T12:00:00Z` };
  const { container } = render(<RetentionCommandCenter leads={[quiet]} appointments={[]} user={{ timezone: "UTC" }} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  // eslint-disable-next-line testing-library/no-node-access, testing-library/no-container -- notices find a row by data-flip, which no role exposes
  expect(container.querySelector('[data-flip="c-vi"]')).toHaveTextContent("Vi");
});

test("the relationship dialog says what the score is made of and closes on Escape", async () => {
  const onOpenClient = vi.fn();
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} onOpenClient={onOpenClient} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  fireEvent.click(screen.getByRole("button", { name: "Relationship with Ana Rivera" }));
  const dialog = await screen.findByRole("dialog", { name: "Ana Rivera" });
  expect(dialog).toHaveTextContent(/Every client starts at100.*Email address on file\+4/);
  expect(within(dialog).getByText("Last completed visit")).toBeInTheDocument();
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "Relationship with Ana Rivera" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Open client" }));
  expect(onOpenClient).toHaveBeenCalledWith(ana);
});

test("the relationship dialog explains the word beside the score and says who has unsubscribed", async () => {
  const away = { ...ben, last_contacted: `${daysAgo(20)}T12:00:00Z`, email_opt_out: true };
  render(<RetentionCommandCenter leads={[away]} appointments={[]} user={{ timezone: "UTC" }} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  fireEvent.click(screen.getByRole("button", { name: "Relationship with Ben Old" }));
  const dialog = await screen.findByRole("dialog", { name: "Ben Old" });
  expect(dialog).toHaveTextContent(/Score, out of 10084Out of touch\. 14 to 90 days since the last contact or visit\./);
  expect(within(dialog).getByText("Unsubscribed from email")).toBeInTheDocument();
});

test("the tabs answer to the arrow keys and there is one page heading", () => {
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} />);
  expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Overview"]);
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Summary", "Due to rebook", "Client health", "Playbooks", "Value receipt"]);
  fireEvent.keyDown(screen.getByRole("tab", { name: "Summary" }), { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Due to rebook" })).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Due to rebook" })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Due to rebook" }), { key: "End" });
  expect(screen.getByRole("tab", { name: "Value receipt" })).toHaveAttribute("aria-selected", "true");
});

test("the Value Receipt keeps estimates separate and makes no protected-value claim", async () => {
  render(<RetentionCommandCenter leads={[ana, ben]} appointments={appointments} user={{ timezone: "UTC" }} />);
  fireEvent.click(screen.getByRole("tab", { name: "Value receipt" }));
  expect(screen.getByRole("heading", { name: "Estimates, not revenue" })).toBeInTheDocument();
  expect(screen.getByText(/never included in verified revenue/)).toBeInTheDocument();
  expect(screen.queryByText(/protecting relationships worth/)).not.toBeInTheDocument();
  expect(screen.queryByText(/admin time saved/i)).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Only the workspace owner can see revenue."));
});

test("general mode is the default service-business setup; Calendly is optional for the booking step", () => {
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} />);
  expect(screen.queryByRole("region", { name: "Salon and barber setup" })).not.toBeInTheDocument();
  const panel = screen.getByRole("region", { name: "Set up RetainAI" });
  expect(within(panel).getByRole("heading", { name: "Set up RetainAI" })).toBeInTheDocument();
  expect(within(panel).getByText("Bring in your bookings")).toBeInTheDocument();
  expect(within(panel).getByTestId("setup-step-bookings")).toHaveClass("done"); // no Calendly booking among them
  expect(within(panel).getByText(/Importing or syncing never records consent/)).toBeInTheDocument();
  expect(panel).toHaveTextContent(/No bookings imported from a booking platform yet/);
  expect(panel).not.toHaveTextContent(/connected to Calendly/i); // never claims a live connection
  fireEvent.click(screen.getByRole("tab", { name: "Playbooks" }));
  expect(screen.queryByText("Recover unpaid invoices")).not.toBeInTheDocument();
  expect(screen.queryByText("Smart rebooking")).not.toBeInTheDocument();
  expect(screen.getByText("Reminder the day before")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /birthday/i })).toHaveAttribute("href", "/app?tab=notifications#description-birthday_greeting_emails");
});

test("appointments added in RetainAI complete the booking step without Calendly", () => {
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} />);
  const panel = screen.getByRole("region", { name: "Set up RetainAI" });
  const step = within(panel).getByTestId("setup-step-bookings");
  expect(step).toHaveClass("done");
  expect(within(step).queryByRole("button", { name: "Add booking" })).not.toBeInTheDocument();
});

test("with no bookings yet, the booking step offers Add appointment, separate from contact import", () => {
  const onOpenImports = vi.fn();
  const onOpenAppointments = vi.fn();
  render(<RetentionCommandCenter leads={[]} appointments={[]} user={{ timezone: "UTC" }} onOpenImports={onOpenImports} onOpenAppointments={onOpenAppointments} />);
  const panel = screen.getByRole("region", { name: "Set up RetainAI" });
  const step = within(panel).getByTestId("setup-step-bookings");
  expect(step).not.toHaveClass("done");
  expect(within(step).getByText(/or sync them from Calendly if it is available/)).toBeInTheDocument();
  expect(within(step).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  fireEvent.click(within(step).getByRole("button", { name: "Add booking" }));
  expect(onOpenAppointments).toHaveBeenCalledTimes(1);
  expect(onOpenImports).not.toHaveBeenCalled();
  // Importing contacts keeps its own action.
  fireEvent.click(within(panel).getByRole("button", { name: "Import" }));
  expect(onOpenImports).toHaveBeenCalledTimes(1);
  expect(onOpenAppointments).toHaveBeenCalledTimes(1);
});

test("bookings synced from Calendly tick the booking step and are counted, not named", () => {
  const synced = { ...appointments[0], source: "calendly", id: "calendly:E1:I1" };
  render(<RetentionCommandCenter leads={[ana]} appointments={[synced, ...appointments.slice(1)]} user={{ timezone: "UTC" }} />);
  const panel = screen.getByRole("region", { name: "Set up RetainAI" });
  expect(panel).toHaveTextContent("1 booking imported from Calendly, plus the ones added in RetainAI.");
  expect(within(panel).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  expect(panel).not.toHaveTextContent("Ana Rivera");
});

test("a booking under an address two clients share is no one's next booking", () => {
  const family = ["Mo", "Jo"].map((name) => ({ id: name, name, email: "family@example.com" }));
  const next = { id: "n", lead_email: "family@example.com", date: daysAgo(-3), time: "10:00", status: "scheduled", _backend: {} };
  const counted = (leads) => {
    const { unmount } = render(<RetentionCommandCenter leads={leads} appointments={[next]} user={{ timezone: "UTC" }} />);
    const { textContent } = screen.getByTestId("salon-metric-withNextBooking");
    unmount();
    return textContent;
  };
  expect(counted(family)).toBe("0Clients with a next booking");
  expect(counted(family.slice(0, 1))).toBe("1Clients with a next booking");
  expect(counted([ana])).toBe("0Clients with a next booking");
});

test("the salon preset adds a checklist, count-only metrics and review-only playbooks", () => {
  const onOpenAutomations = vi.fn();
  const imported = { id: "i", name: "Imported Iris", email: "iris@example.com", imported_at: "2026-11-01T00:00:00Z" };
  const noShow = { lead: ana, date: daysAgo(5), time: "10:00", status: "no-show", _backend: {} };
  render(
    <RetentionCommandCenter
      leads={[ana, imported]}
      appointments={[...appointments, noShow]}
      user={{ timezone: "UTC", setup_preset: "salon_barber" }}
      onOpenAutomations={onOpenAutomations}
    />
  );
  const panel = screen.getByRole("region", { name: "Salon and barber setup" });
  expect(within(panel).getByText("Review marketing email permission for 2 clients")).toBeInTheDocument();
  expect(within(panel).getByText("A client has a personal rebooking rhythm")).toBeInTheDocument();
  const metrics = within(panel).getByTestId("salon-metrics");
  expect(within(metrics).getByTestId("salon-metric-withRhythm")).toHaveTextContent(/^1Clients with a rebooking rhythm$/);
  expect(within(metrics).getByTestId("salon-metric-dueNow")).toHaveTextContent(/^1Due to rebook this week$/);
  expect(within(metrics).getByTestId("salon-metric-noShowRate30")).toHaveTextContent(/^100%No-show rate/);
  expect(panel).not.toHaveTextContent("Ana Rivera"); // counts only, no names
  expect(panel).toHaveTextContent(/No bookings imported from a booking platform yet/);

  fireEvent.click(within(panel).getByText("Rebooking and email tips"));
  fireEvent.click(within(panel).getByRole("button", { name: "Review" }));
  expect(screen.getByText("Reminder the day before")).toBeInTheDocument();
  for (const [name, id] of [
    ["Reminder the day before", "appointment-reminder"],
    ["Thank-you and review request", "salon-review"],
    ["Win back lapsed clients", "salon-lapsed"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: "Review " + name }));
    expect(onOpenAutomations).toHaveBeenLastCalledWith(id);
  }
  expect(screen.getAllByText(/Nothing is sent until you activate it/).length).toBeGreaterThan(0);
});

describe("draft context only calls a measured visit pattern the customer's habit", () => {
  const draftContextFor = (lead, visits) => {
    const onDraftFollowUp = vi.fn();
    const { unmount } = render(<RetentionCommandCenter leads={[lead]} appointments={visits} user={{ timezone: "UTC" }} onDraftFollowUp={onDraftFollowUp} />);
    fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
    fireEvent.click(screen.getByRole("button", { name: /^Draft follow-up/ }));
    unmount();
    return onDraftFollowUp.mock.calls[0][1];
  };

  test("one completed visit uses a labelled standard interval, never 'usually'", () => {
    const single = { id: "s", name: "Sol Single", email: "sol@example.com" };
    const context = draftContextFor(single, [completed(single, 90)]);
    expect(context).toMatch(/only one completed visit recorded; planning uses a standard 60-day interval, not a habit of this client\.$/);
    expect(context).not.toMatch(/usually/);
  });

  test("two visits days apart are neither called one visit nor given a gap", () => {
    const close = { id: "c", name: "Cleo Close", email: "cleo@example.com" };
    const context = draftContextFor(close, [completed(close, 94), completed(close, 90)]);
    expect(context).toMatch(/no usual gap known from their 2 completed visits; planning uses a standard 60-day interval, not a habit of this client\.$/);
    expect(context).not.toMatch(/only one/);
  });

  test("an owner-set interval is attributed to the owner, not the customer", () => {
    const owned = { id: "o", name: "Oli Owner", email: "oli@example.com", rebook_interval_days: 21 };
    const context = draftContextFor(owned, [completed(owned, 90)]);
    expect(context).toMatch(/the owner set a 21-day rebooking interval for this client\.$/);
    expect(context).not.toMatch(/usually/);
  });

  test("two visits describe the single measured gap, not a habit", () => {
    const pair = { id: "p", name: "Pat Pair", email: "pat@example.com" };
    const context = draftContextFor(pair, [completed(pair, 100), completed(pair, 60)]);
    expect(context).toMatch(/one gap of 40 days between their two completed visits so far\.$/);
    expect(context).not.toMatch(/usually/);
  });

  test("three or more visits may state the measured cadence", () => {
    const context = draftContextFor(ana, appointments);
    expect(context).toMatch(/they usually return about every 30 days \(measured from their completed visits\)\.$/);
  });
});

test("Mark contacted right after a same-day visit moves the customer to waiting", async () => {
  // Owner interval of 7 days and a completed visit today at 00:00 UTC: due today.
  const today = { id: "t", name: "Tia Today", email: "tia@example.com", rebook_interval_days: 7 };
  const visits = [{ lead: today, date: daysAgo(0), time: "00:00", status: "completed", _backend: {} }];
  function Host() {
    const [lead, setLead] = React.useState(today);
    // Mirrors the server: marking records last_outreach_at, and the list reloads.
    const onMarkContacted = async () => setLead({ ...lead, last_outreach_at: new Date().toISOString() });
    return <RetentionCommandCenter leads={[lead]} appointments={visits.map((item) => ({ ...item, lead }))} user={{ timezone: "UTC" }} onMarkContacted={onMarkContacted} />;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  expect(within(screen.getByRole("region", { name: "Due this week" })).getByText("Tia Today")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Mark as contacted/ }));
  expect(await screen.findByRole("heading", { name: "Contacted, waiting to book (1)" })).toBeInTheDocument();
  expect(screen.getByText("No one is due right now")).toBeInTheDocument();
});

test("Needs attention opens only clients without recent contact or a completed visit", () => {
  const now = new Date(Date.now() - 60000).toISOString();
  const leads = [ben, { ...ben, id: "c", last_inbound_at: now },
    { ...ben, id: "d", last_inbound_at: "bad", last_outbound_at: now },
    { ...ben, id: "e" }, { id: "f", updated_at: now }];
  const onAttention = vi.fn();
  render(<RetentionCommandCenter leads={leads} appointments={[{lead_id: "e", status: "completed", appointment_time: now}]} onAttention={onAttention} />);
  fireEvent.click(screen.getByRole("button", {name: /Needs attention.*2/}));
  expect(onAttention).toHaveBeenCalled();
});

test("a client whose email bounces is called, not sent a draft that would be refused", () => {
  const cut = { ...ana, phone: "4165550199", email_delivery: { reason: "Returned." } };
  render(<RetentionCommandCenter leads={[cut]} appointments={appointments.map((item) => ({ ...item, lead: cut }))} user={{ timezone: "UTC" }} onDraftFollowUp={vi.fn()} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  expect(screen.queryByRole("button", { name: /^Draft follow-up/ })).toBeNull();
  expect(screen.getByRole("link", { name: "Call Ana Rivera" })).toHaveAttribute("href", "tel:4165550199");
  expect(screen.getByText("Email isn't reaching them")).toBeInTheDocument();
});

test("the second half of a double-click does not mark the next client", async () => {
  const onMarkContacted = vi.fn().mockResolvedValue({});
  const two = [ana, { ...ana, id: "z", name: "Zoe Next", email: "zoe@example.com" }];
  render(<RetentionCommandCenter leads={two} appointments={two.flatMap((lead) => appointments.map((item) => ({ ...item, lead })))}
    user={{ timezone: "UTC" }} onMarkContacted={onMarkContacted} />);
  fireEvent.click(screen.getByRole("tab", { name: "Due to rebook" }));
  const [first, second] = screen.getAllByRole("button", { name: /^Mark as contacted/ });
  fireEvent.click(first, { detail: 1 });
  fireEvent.click(second, { detail: 2 });
  expect(onMarkContacted).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getAllByRole("button", { name: /^Mark as contacted/ })).toHaveLength(2));
});

test("next 7 days opens exactly the upcoming appointments, excluding terminal and eighth day", () => {
  const events = [1,6,7,2].map((day,i) => ({id:String(i),lead:ana,title:"Visit "+i,date:daysAgo(-day),time:"12:00",status:i===3?"no-show":"scheduled"}));
  render(<RetentionCommandCenter appointments={events} user={{timezone:"UTC"}} />);
  fireEvent.click(screen.getByRole("button",{name:/Next 7 days.*2/}));
  const list = screen.getByRole("list",{name:"Bookings in the next 7 days"});
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  expect(list).toHaveTextContent("Visit 0");
  expect(list).toHaveTextContent("Visit 1");
});

const overviewStyles = fs.readFileSync("src/components/product-system.css", "utf8");

test("phone overview wraps tabs with readable labels and touch targets", () => {
  render(<RetentionCommandCenter />);
  for (const tab of screen.getAllByRole("tab")) expect(tab).toHaveTextContent(tab.getAttribute("aria-label"));
  expect(overviewStyles).toMatch(/@media \(max-width: 620px\)[\s\S]*?\.retention-overview \.product-tabs\s*\{[^}]*flex-wrap: wrap/);
  expect(overviewStyles).toMatch(/\.retention-overview \.product-tab-label\s*\{[^}]*display: inline/);
  expect(overviewStyles).toMatch(/\.retention-overview \.product-tab\s*\{[^}]*min-height: 44px/);
});

describe("contrast themes", () => {
  const [, block] = overviewStyles.split("@media (forced-colors: active) {");
  const rule = (part) => block.split("}").find((text) => text.split("{")[0].includes(part));

  test.each(['[aria-pressed="true"]:not(.product-tab)', '[role="option"].is-active', '.command-result[aria-current="true"]'])("%s is filled, and what is written in it can be read", (chosen) => {
    const filled = rule(chosen);
    expect(filled).toMatch(/background: Highlight;/);
    expect(filled).toMatch(/[^-]color: HighlightText;/);
    expect(filled).toMatch(/forced-color-adjust: none;/);
    expect(filled).toMatch(/--ui-ink: HighlightText;/);
    expect(filled).toMatch(/--ui-focus: CanvasText;/);
  });

  test.each([".bk-now", ".client-line .va", ".letter-line .va", ".msg-visits > div", ".au-switch input"])("%s keeps its drawing", (drawing) => {
    expect(rule(drawing)).toMatch(/--ui-ink: CanvasText;/);
  });
});

test("no healthy verdict or win-back claim for a new workspace without recorded activity", () => {
  const {rerender} = render(<RetentionCommandCenter />);
  expect(screen.queryByText(/relationships look healthy/)).toBeNull();
  rerender(<RetentionCommandCenter leads={[{id:"a",name:"A",updated_at:new Date().toISOString()}]} />);
  fireEvent.click(screen.getByRole("tab", {name:"Due to rebook"}));
  expect(screen.queryByText(/inactive for 90/)).toBeNull();
});

describe("a playbook that is already on", () => {
  const flow = (id, name, trigger, more = {}) => ({ id, name, enabled: true, trigger, steps: [{ type: "send_email", subject: "Hi", body: "Hello" }], ...more });
  const reminder = (id = "f1", name = "Riley's reminder", more) => flow(id, name, { type: "appointment_reminder", within_hours: 24 }, more);
  const answer = (flows) => {
    global.fetch = vi.fn(async (url) => (String(url).endsWith("/automations/")
      ? { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ flows }) }
      : { ok: false, status: 403, json: async () => ({ error: "owner_required" }) }));
  };
  const show = (more = {}) => render(<RetentionCommandCenter leads={[{ ...ana, email_consent_status: "confirmed" }]} appointments={appointments}
    user={{ timezone: "UTC", email: "owner@example.com" }} onOpenAutomations={vi.fn()} onOpenClient={vi.fn()} {...more} />);
  const row = (name) => screen.getAllByRole("listitem").find((item) => within(item).queryByText(name));

  test("is not suggested again on the summary", async () => {
    answer([reminder()]);
    show();
    expect(await screen.findByText(/^Day-before reminders are on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review reminder" })).not.toBeInTheDocument();
  });

  test("says so under Playbooks and opens the saved automation", async () => {
    answer([reminder()]);
    const onOpenAutomations = vi.fn();
    show({ onOpenAutomations });
    fireEvent.click(screen.getByRole("tab", { name: "Playbooks" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Riley's reminder" }));
    expect(onOpenAutomations).toHaveBeenCalledWith("f1");
    expect(row("Reminder the day before")).toHaveTextContent("On as “Riley's reminder”.");
    // The others are still there to set up.
    fireEvent.click(within(row("Request client reviews")).getByRole("button", { name: /^Review/ }));
    expect(onOpenAutomations).toHaveBeenLastCalledWith("home-review");
  });

  test("two reminders on at once are both named, with what that means for a client", async () => {
    answer([reminder(), reminder("f2", "Second reminder")]);
    const onOpenAutomations = vi.fn();
    show({ onOpenAutomations });
    fireEvent.click(screen.getByRole("tab", { name: "Playbooks" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open automations" }));
    expect(onOpenAutomations).toHaveBeenCalledWith("");
    expect(row("Reminder the day before")).toHaveTextContent("On as “Riley's reminder” and “Second reminder”. The same client can get a message from each.");
  });

  test.each([
    ["is off", [reminder("f1", "Riley's reminder", { enabled: false })]],
    ["only tells the owner", [reminder("f1", "Riley's reminder", { steps: [{ type: "push_owner", title: "Tomorrow" }] })]],
    ["starts at another moment", [flow("f1", "After a visit", { type: "appointment_completed", within_days: 14 })]],
  ])("a reminder is still suggested when the automation %s", async (_, flows) => {
    answer(flows);
    const onOpenAutomations = vi.fn();
    show({ onOpenAutomations });
    fireEvent.click(await screen.findByRole("button", { name: "Review reminder" }));
    expect(onOpenAutomations).toHaveBeenCalledWith("appointment-reminder");
    fireEvent.click(screen.getByRole("tab", { name: "Playbooks" }));
    expect(screen.queryByText("On", { exact: true })).not.toBeInTheDocument();
  });

  test("the suggestion comes after what is already there, so nothing moves under a finger", async () => {
    answer([]);
    show({ leads: [ana, { ...ben, email_consent_status: "unknown" }] });
    expect(screen.getByRole("button", { name: /^Open client/ })).toBeInTheDocument();
    const late = await screen.findByRole("button", { name: "Review reminder" });
    expect(screen.getByRole("button", { name: /^Open client/ }).compareDocumentPosition(late)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test("nothing is suggested before the automations are known, and a busy answer is asked for again", async () => {
    vi.useFakeTimers();
    try {
      answer([reminder()]);
      const ready = global.fetch;
      let busy = true;
      global.fetch = vi.fn((url) => (busy && String(url).endsWith("/automations/")
        ? Promise.resolve({ ok: false, status: 409, headers: { get: () => "application/json" }, json: async () => ({ error: "busy" }) })
        : ready(url)));
      show();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(screen.queryByRole("button", { name: "Review reminder" })).not.toBeInTheDocument();
      busy = false;
      await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
      expect(screen.getByText(/^Day-before reminders are on/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

test("Back closes the relationship dialog and keeps the list", async () => {
  render(<RetentionCommandCenter leads={[ana]} appointments={appointments} user={{ timezone: "UTC" }} />);
  fireEvent.click(screen.getByRole("tab", { name: "Client health" }));
  fireEvent.click(screen.getByRole("button", { name: "Relationship with Ana Rivera" }));
  await screen.findByRole("dialog", { name: "Ana Rivera" });
  await pressBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Relationship with Ana Rivera" })).toBeInTheDocument();
});

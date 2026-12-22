import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import Insights from "./Insights";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-10T15:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const visit = (lead_id, date) => ({ lead_id, date, time: "10:00", status: "completed" });
const names = { a: "Ana Roy", b: "Bo Lee", c: "Cy Diaz" };
const leads = Object.entries(names).map(([id, name]) => ({ id, name, source: id === "c" ? "Google" : "Instagram", createdAt: "2026-01-02T12:00:00Z" }));
const events = [
  visit("a", "2026-01-05"), visit("a", "2026-05-03"), visit("a", "2026-06-02"),
  visit("b", "2026-01-06"), visit("b", "2026-05-20"), visit("b", "2026-06-04"),
  visit("c", "2026-01-07"), visit("c", "2026-01-28"), visit("c", "2026-02-18"), visit("c", "2026-05-13"),
];
const feeds = { user: { timezone: "UTC" }, clientFeed: {}, appointmentFeed: { timezone: "UTC" } };

test("each finding is a sentence with its numbers, and the names behind them open the client", () => {
  const openClient = vi.fn();
  render(<Insights {...feeds} leads={leads} events={events} onOpenClient={openClient} />);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Insights");
  expect(screen.getByText("Worked out from 10 completed visits since January 5.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "About as many regulars are coming back" })).toBeInTheDocument();
  expect(screen.getByText("2 clients came back between June 1 and 10. In the same days of May it was 1.")).toBeInTheDocument();
  const month = screen.getByRole("tabpanel");
  fireEvent.click(within(month).getByRole("button", { name: "Bo Lee" }));
  expect(openClient).toHaveBeenCalledWith(leads[1]);
});

test("the months can be read with the arrow keys and as a table", () => {
  render(<Insights {...feeds} leads={leads} events={events} />);
  const june = screen.getByRole("tab", { name: "Jun: 2 clients came back in June so far" });
  expect(june).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(june, { key: "ArrowLeft" });
  const may = screen.getByRole("tab", { name: "May: 3 clients came back in May, 1 of them by May 10" });
  expect(may).toHaveFocus();
  expect(within(screen.getByRole("tabpanel")).getByText("Cy Diaz")).toBeInTheDocument();
  expect(screen.getByRole("row", { name: "May 1 3 0", hidden: true })).toBeInTheDocument();
});

test("who is drifting links to the same list in Clients", () => {
  const openClients = vi.fn();
  render(<Insights {...feeds} leads={leads} events={events} onOpenClients={openClients} />);
  expect(screen.getByRole("heading", { name: "Cy Diaz is drifting away" })).toBeInTheDocument();
  expect(screen.getByText("7 days late")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open past due clients" }));
  expect(openClients).toHaveBeenCalledWith("due");
});

test("sources count new clients and how many came back", () => {
  const more = [...leads, { id: "d", name: "Di Fox", source: "Instagram", createdAt: "2026-06-01T12:00:00Z" }];
  render(<Insights {...feeds} leads={more} events={events} />);
  expect(screen.getByRole("heading", { name: "Instagram brought the most new clients" })).toBeInTheDocument();
  expect(screen.getByText("4 new clients in the last 12 months. 3 of them have come back for a second visit.")).toBeInTheDocument();
});

test("a lead of one client is not a finding about sources", () => {
  render(<Insights {...feeds} leads={leads} events={events} />);
  expect(screen.getByRole("heading", { name: "New clients came almost evenly from 2 sources" })).toBeInTheDocument();
});

test("a month with bookings nobody marked is not called a drop", () => {
  const open = (lead_id, date) => ({ lead_id, date, time: "10:00", status: "scheduled" });
  const quiet = ["d", "e", "f"].map((id) => ({ id, name: id }));
  const was = quiet.flatMap(({ id }) => [visit(id, "2026-01-05"), visit(id, "2026-05-04")]);
  const { rerender } = render(<Insights {...feeds} leads={quiet} events={was} />);
  expect(screen.getByRole("heading", { name: "Fewer regulars are coming back" })).toBeInTheDocument();
  rerender(<Insights {...feeds} leads={quiet} events={[...was, open("d", "2026-06-03"), open("e", "2026-06-04"), open("f", "2026-06-05"), open("f", "2026-06-20")]} />);
  expect(screen.getByRole("heading", { name: "June may be busier than it looks" })).toBeInTheDocument();
  expect(screen.getByText("3 past bookings in June are not marked completed, no-show or cancelled in Calendar, so more clients may have come back.")).toBeInTheDocument();
});

test("a few days late is not called drifting away", () => {
  const late = [visit("a", "2026-04-29"), visit("a", "2026-05-13"), visit("a", "2026-05-25")];
  render(<Insights {...feeds} leads={leads.slice(0, 1)} events={late} />);
  expect(screen.getByRole("heading", { name: "Ana Roy is just past their usual visit" })).toBeInTheDocument();
});

test("showing everyone keeps the keyboard at the first new name", () => {
  const many = Array.from({ length: 14 }, (_, index) => ({ id: `m${index}`, name: `Client ${String(index).padStart(2, "0")}` }));
  render(<Insights {...feeds} leads={many} events={many.flatMap(({ id }) => [visit(id, "2026-05-01"), visit(id, "2026-06-05")])} onOpenClient={() => {}} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Show all 14" })[0]);
  expect(screen.getByRole("button", { name: "Client 12" })).toHaveFocus();
});

test("with too few months it says when the comparison starts and draws no chart", () => {
  render(<Insights {...feeds} leads={leads} events={[visit("a", "2026-05-20"), visit("a", "2026-06-05")]} />);
  expect(screen.getByRole("heading", { name: "It is too early to compare months" })).toBeInTheDocument();
  expect(screen.getByText(/From September 8, this page compares/)).toBeInTheDocument();
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  expect(screen.getByText("1 client came back in June so far")).toBeInTheDocument();
});

test("a second visit days after the first is not called one visit, and no gap is claimed from it", () => {
  const close = [visit("a", "2026-05-01"), visit("a", "2026-05-05")];
  const { rerender } = render(<Insights {...feeds} leads={leads} events={close} />);
  expect(screen.getByRole("heading", { name: "No usual gap to go by yet" })).toBeInTheDocument();
  expect(screen.getByText("One client has more than one completed visit, but less than a week or more than a year apart, so their usual gap isn't known yet.")).toBeInTheDocument();
  expect(screen.queryByText(/has one completed visit/)).toBeNull();

  rerender(<Insights {...feeds} leads={leads} events={[...close, visit("b", "2026-05-01")]} />);
  expect(screen.getByRole("heading", { name: "No usual gap to go by yet" })).toBeInTheDocument();
  expect(screen.getByText(/^One client has one completed visit\. .* One client has more than one completed visit, but /)).toBeInTheDocument();

  rerender(<Insights {...feeds} leads={leads} events={[visit("b", "2026-05-01")]} />);
  expect(screen.getByRole("heading", { name: "Usual gaps appear after a second visit" })).toBeInTheDocument();

  // Someone whose gap is not known may be late, so an all clear leaves them out.
  rerender(<Insights {...feeds} leads={leads} events={[...close, visit("b", "2026-05-10"), visit("b", "2026-06-05")]} />);
  expect(screen.getByRole("heading", { name: "No regular is past their usual visit" })).toBeInTheDocument();
  expect(screen.getByText(/^Every client whose usual gap is known is within it/)).toBeInTheDocument();
});

test("a client with three visits and one gap to go by is not said to have two", () => {
  render(<Insights {...feeds} leads={leads} events={[visit("a", "2026-04-01"), visit("a", "2026-04-06"), visit("a", "2026-05-06")]} />);
  expect(screen.getByText("30 days between 2 of 3 visits")).toBeInTheDocument();
});

test("nothing is counted while the calendar is loading", () => {
  render(<Insights {...feeds} appointmentFeed={{ loading: true }} leads={leads} events={[]} />);
  expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
});

test("a month without returns says so, and what to do if clients have been in", () => {
  render(<Insights {...feeds} leads={leads.slice(0, 1)} events={[visit("a", "2026-01-05"), visit("a", "2026-05-03")]} />);
  expect(screen.getByRole("heading", { name: "No client has come back in June so far" })).toBeInTheDocument();
  expect(screen.getByText(/mark their bookings complete in Calendar/)).toBeInTheDocument();
  expect(screen.queryByText(/About as many/)).toBeNull();
});

test("regulars gone for months are not covered by an all clear", () => {
  render(<Insights {...feeds} leads={leads.slice(0, 1)} events={[visit("a", "2025-09-01"), visit("a", "2025-10-01")]} />);
  expect(screen.getByRole("heading", { name: "Ana Roy has gone quiet" })).toBeInTheDocument();
  expect(screen.getByText(/Every other client with two or more completed visits is within their usual gap, booked, or was contacted in the last week\./)).toBeInTheDocument();
  expect(screen.queryByText(/No regular is past their usual visit/)).toBeNull();
});

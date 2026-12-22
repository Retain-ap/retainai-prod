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
  const june = screen.getByRole("tab", { name: "2 clients came back in June so far" });
  expect(june).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(june, { key: "ArrowLeft" });
  const may = screen.getByRole("tab", { name: "3 clients came back in May, 1 of them by May 10" });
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
  render(<Insights {...feeds} leads={leads} events={events} />);
  expect(screen.getByRole("heading", { name: "Instagram brought the most new clients" })).toBeInTheDocument();
  expect(screen.getByText("3 new clients in the last 12 months. All of them have come back for a second visit so far.")).toBeInTheDocument();
});

test("with too few months it says when the comparison starts and draws no chart", () => {
  render(<Insights {...feeds} leads={leads} events={[visit("a", "2026-05-20"), visit("a", "2026-06-05")]} />);
  expect(screen.getByRole("heading", { name: "It is too early to compare months" })).toBeInTheDocument();
  expect(screen.getByText(/From September 8, this page compares/)).toBeInTheDocument();
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  expect(screen.getByText("1 client came back in June so far")).toBeInTheDocument();
});

test("nothing is counted while the calendar is loading", () => {
  render(<Insights {...feeds} appointmentFeed={{ loading: true }} leads={leads} events={[]} />);
  expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
});

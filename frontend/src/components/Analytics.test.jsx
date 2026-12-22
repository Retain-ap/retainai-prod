import { vi } from "vitest";
import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import Analytics, { busyTimes } from "./Analytics";

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test.each(["ana-old@example.com", ""])("completed metrics suppress stale mirrors by stable contact ID even with provider email '%s'", async (providerEmail) => {
  const visit = (id, status) => ({ id, title: id, lead_id: "ana", lead_email: providerEmail, appointment_time: "2026-10-14T10:00:00", status, done: true, is_done: true });
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ timezone: "America/Toronto", appointments: [
    visit("Attended", "completed"), visit("Missed", "no_show"), visit("Cancelled", "cancelled"),
  ] }) });
  render(<Analytics user={{ email: "owner@example.com" }} leads={[{ id: "ana", email: "ana@example.com", appointments: [
    { title: "Cancelled", date: "2026-10-14", time: "10:00", done: true },
    { title: "Local cancelled", date: "2026-10-14", time: "11:00", status: "canceled", done: true },
    { title: "Local no-show", date: "2026-10-14", time: "12:00", status: "no-show", done: true },
    { title: "Legacy completed", date: "2026-10-14", time: "13:00", done: true },
  ] }]} />);
  // Two outcomes come from the calendar, so the no-shows reach 2 only once it has loaded.
  await waitFor(() => expect(within(screen.getByRole("group", { name: "No-shows" })).getByText("2")).toBeInTheDocument());
  expect(within(screen.getByRole("group", { name: "Completed" })).getByText("2")).toBeInTheDocument();
  expect(within(screen.getByRole("group", { name: "Past, not marked" })).getByText("0")).toBeInTheDocument();
});

test("the week table counts each booking in its own day and part of the day", () => {
  // Oct 14, 2026 is a Wednesday and Oct 18 a Sunday.
  const week = busyTimes([{ day: "2026-10-14", time: "11:59" }, { day: "2026-10-14", time: "12:00" }, { day: "2026-10-18", time: "18:30" }]);
  expect(week[2]).toEqual([1, 1, 0, 0]);
  expect(week[6]).toEqual([0, 0, 0, 1]);
  expect(week.flat().reduce((sum, value) => sum + value)).toBe(3);
});

test("a calendar that fails to load is said, not shown as no bookings", async () => {
  global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
  render(<Analytics user={{ email: "owner@example.com" }} leads={[]} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Your calendar could not be loaded.");
  expect(screen.queryByText(/When you book visits/)).not.toBeInTheDocument();
});

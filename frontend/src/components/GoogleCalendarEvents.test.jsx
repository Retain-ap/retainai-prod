import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import GoogleCalendarEvents from "./GoogleCalendarEvents";

const user = { email: "owner@example.test" };
const key = "retainai_selected_calendar_owner@example.test";
let status;
beforeEach(() => {
  localStorage.clear();
  status = { connected: true, calendars: [{ id: "a", summary: "Salon", primary: true }, { id: "b", summary: "Home" }] };
  global.fetch = vi.fn(async (url) => ({
    ok: true, status: 200, statusText: "OK", headers: { get: () => "application/json" },
    text: async () => JSON.stringify(url.includes("google/status") ? status : url.includes("auth-url") ? { url: "https://accounts.example.test" } : { disconnected: true }),
  }));
});

test("the chosen calendar is kept for this workspace and told to the calendar page", async () => {
  const changed = vi.fn();
  render(<GoogleCalendarEvents user={user} onCalendarChange={changed} />);
  const select = await screen.findByLabelText("Calendar used by RetainAI");
  expect(select).toHaveValue("a");
  fireEvent.change(select, { target: { value: "b" } });
  expect(localStorage.getItem(key)).toBe("b");
  expect(changed).toHaveBeenLastCalledWith("b");
});

test("disconnecting asks first, then forgets the calendar", async () => {
  const onStatus = vi.fn();
  render(<GoogleCalendarEvents user={user} onStatus={onStatus} />);
  fireEvent.click(await screen.findByRole("button", { name: "Disconnect Google Calendar" }));
  await screen.findByRole("dialog", { name: "Disconnect Google Calendar?" });
  expect(global.fetch.mock.calls.some(([url]) => url.includes("google/disconnect"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText("Google Calendar is disconnected.")).toBeInTheDocument();
  expect(localStorage.getItem(key)).toBeNull();
  expect(onStatus).toHaveBeenLastCalledWith("not_connected");
});

test("a blocked sign-in window says what to do", async () => {
  status = { connected: false };
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(<GoogleCalendarEvents user={user} />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect Google Calendar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Allow pop-ups for RetainAI");
  expect(await screen.findByRole("button", { name: "Connect Google Calendar" })).toBeInTheDocument();
  open.mockRestore();
});

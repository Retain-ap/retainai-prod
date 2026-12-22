import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

test("checking again keeps the row and the keyboard's place, and a failure can be tried again", async () => {
  const good = global.fetch;
  render(<GoogleCalendarEvents user={user} />);
  const check = await screen.findByRole("button", { name: "Check again with Google Calendar" });
  check.focus();
  fireEvent.click(check);
  expect(screen.getByText("Connected")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Checked with Google Calendar" })).toHaveFocus();

  global.fetch = vi.fn().mockRejectedValue(new Error("offline"));
  fireEvent.click(check);
  expect(await screen.findByRole("alert")).toHaveTextContent("could not check Google Calendar");
  const retry = screen.getByRole("button", { name: "Try again with Google Calendar" });
  await waitFor(() => expect(retry).toHaveFocus());

  global.fetch = good;
  fireEvent.click(retry);
  await waitFor(() => expect(screen.getByLabelText("Calendar used by RetainAI")).toHaveFocus());
  expect(screen.queryByRole("alert")).toBeNull();
});

test("the row names the Google account it is connected to", async () => {
  status = { connected: true, calendars: [{ id: "riley@example.test", summary: "Riley", primary: true }] };
  render(<GoogleCalendarEvents user={user} />);
  expect(await screen.findByText("riley@example.test")).toBeInTheDocument();
});

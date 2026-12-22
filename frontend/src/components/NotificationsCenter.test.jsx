import Notifications from "./Notifications";
import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import NotificationsCenter from "./NotificationsCenter";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("bulk read continues after a failure and keeps only the failed alert unread", async () => {
  global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ notifications: [
    { id: "a", timestamp: new Date().toISOString(), subject: "Upcoming appointment" }, { id: "b", timestamp: new Date().toISOString(), subject: "Appointment no-show" },
  ] })).mockResolvedValueOnce(jsonResponse({}, 500)).mockResolvedValueOnce(jsonResponse({ ok: true }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));
  expect(await screen.findByText(/1 notification could not be marked as read/)).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "Mark as read" })).toHaveLength(1);
  expect(global.fetch).toHaveBeenCalledTimes(3);
});

test("uses workspace identity and rolls back a failed optimistic read", async () => {
  global.fetch = vi
    .fn()
    .mockResolvedValueOnce(
      jsonResponse({
        notifications: [
          {
            id: "notice-1",
            subject: "Customer reply",
            message: "Please call me",
            timestamp: new Date().toISOString(),
            read: false,
          },
        ],
      })
    )
    .mockResolvedValueOnce(jsonResponse({ error: "write_failed" }, 500));

  render(
    <NotificationsCenter
      user={{ email: "member@example.com", orgOwnerEmail: "owner@example.com", role: "member" }}
    />
  );

  expect(await screen.findByText("Customer reply")).toBeInTheDocument();
  expect(global.fetch.mock.calls[0][0]).toContain("owner%40example.com");

  fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));

  expect(await screen.findByText("This could not be marked as read. Please try again.")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Mark as read" })).toBeInTheDocument();
  expect(global.fetch.mock.calls[1][0]).toContain("owner%40example.com");
});

test("booking alerts route to My day regardless of the service text", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [
    { id: "n", timestamp: new Date().toISOString(), kind: "website_request", channel: "website", subject: "New website request", message: "Appointment" },
  ] }));
  const openSection = vi.fn();
  const original = window.RetainAI;
  try {
    window.RetainAI = { openSection };
    render(<NotificationsCenter user={{ email: "owner@example.invalid", role: "owner" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Today" }));
    expect(openSection).toHaveBeenCalledWith("myday");
  } finally {
    window.RetainAI = original;
  }
});

test("opens the full email reply inline even if the preview mentions an appointment", async () => {
  global.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ notifications: [{
      id: "n", timestamp: new Date().toISOString(), channel: "email", reply_id: "r1",
      subject: "Email received", message: "About my appointment...",
    }] }))
    .mockResolvedValueOnce(jsonResponse({ text: "About my appointment. Please cancel." }));
  render(<NotificationsCenter user={{ email: "owner@example.invalid" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Read full reply" }));
  expect(await screen.findByText(/Please cancel/)).toBeVisible();
  expect(global.fetch.mock.calls[1][0]).toContain("/api/email/replies/r1");
});

test.each([NotificationsCenter, Notifications])("a client whose name or address is a number does not stop the page", async (Page) => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [
    { id: "a", channel: "appointment", lead_email: 5551234, subject: "Appointment created", message: "5551234 has an appointment.", timestamp: new Date().toISOString() },
    { id: "b", lead_id: "c2", subject: "Invoice paid", message: "Someone paid $20.", timestamp: new Date().toISOString() },
  ] }));
  render(<Page user={{ email: "owner@example.com" }} leads={[{ id: "c1", name: "Ana Roy", email: 5551234 }, { id: "c2", name: 1984, email: "old@example.com" }]} />);
  expect(await screen.findByText("Ana Roy has a booking.")).toBeInTheDocument();
  expect(screen.getByText("Someone paid $20.")).toBeInTheDocument();
});

test("empty notifications point to My day", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [] }));
  const open = vi.fn();
  render(<NotificationsCenter user={{email:"owner@example.com"}} onMyDay={open} />);
  fireEvent.click(await screen.findByRole("button",{name:"Open Today"}));
  expect(open).toHaveBeenCalled();
});

test("notification addresses resolve to client names when available", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [
    {id:"1",lead_email:"a@example.com",subject:"Reply",timestamp:new Date().toISOString()},
    {id:"2",lead_email:"b@example.com",subject:"Reply",timestamp:new Date().toISOString()}
  ] }));
  render(<NotificationsCenter user={{email:"owner@example.com"}} leads={[{email:"A@example.com",name:"Ana"}]} />);
  expect(await screen.findByText("b@example.com")).toBeInTheDocument();
  expect(screen.getByText("Ana")).toBeInTheDocument();
  expect(screen.queryByText("a@example.com")).toBeNull();
});


test("the legacy notification route uses the same client name", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({notifications:[{id:"n",lead_email:"a@example.com",subject:"Test alert"}]}));
  render(<Notifications user={{email:"owner@example.com"}} leads={[{name:"Ana",email:"a@example.com"}]} />);
  expect(await screen.findByText("Ana")).toBeInTheDocument();
});

test("newer news joins the list without replacing it with a loading line", async () => {
  const first = { id: "a", timestamp: new Date().toISOString(), subject: "First alert" };
  let finish;
  global.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ notifications: [first] }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  expect(await screen.findByText("First alert")).toBeInTheDocument();
  act(() => { window.dispatchEvent(new Event("notifications:changed")); });
  expect(screen.getByText("First alert")).toBeInTheDocument();
  expect(screen.queryByText("Loading notifications")).toBeNull();
  await act(async () => finish(jsonResponse({ notifications: [{ ...first, id: "b", subject: "Second alert" }, first] })));
  expect(await screen.findByText("Second alert")).toBeInTheDocument();
  expect(screen.getByText("First alert")).toBeInTheDocument();
});

test("marking everything as read changes every row before any of it is saved", async () => {
  const alerts = ["a", "b", "c"].map((id) => ({ id, timestamp: new Date().toISOString(), subject: `Alert ${id}` }));
  global.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ notifications: alerts }))
    .mockImplementation(() => new Promise(() => {}));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  expect(await screen.findAllByRole("button", { name: "Mark as read" })).toHaveLength(3);
  expect(screen.getAllByText("Unread", { selector: ".ui-sr" })).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
  expect(screen.queryByText("Unread", { selector: ".ui-sr" })).toBeNull();
});

test("news stands under the day it arrived, and bookings to come have their own list", async () => {
  global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ notifications: [
    { id: "appt_upcoming_1", derived: true, channel: "appointment", lead_name: "Jonah Friesen", timestamp: new Date(Date.now() + 3600e3).toISOString(), subject: "Upcoming appointment" },
    { id: "now", timestamp: new Date().toISOString(), subject: "New today" },
    { id: "old", timestamp: "2020-01-02T15:00:00Z", subject: "Long ago", read: true },
  ] }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  await screen.findByText("New today");
  const list = (name) => screen.getByRole("region", { name });
  expect(list("Today")).toHaveTextContent("New today");
  expect(list("Today")).not.toHaveTextContent("Jonah");
  expect(list("Earlier")).toHaveTextContent("Long ago");
  expect(list("Coming up")).toHaveTextContent("Jonah Friesen is booked");
});

test("a reply opened under Unread stays there while it is read", async () => {
  global.fetch = vi.fn(async (url) => {
    if (url.includes("/replies/")) return jsonResponse({ text: "See you on Friday then." });
    if (url.includes("/mark_read")) return jsonResponse({ ok: true });
    return jsonResponse({ notifications: [{ id: "n", timestamp: new Date().toISOString(), channel: "email", reply_id: "r1", subject: "Email received", message: "See you" }] });
  });
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  await screen.findByRole("button", { name: "Read full reply" });
  fireEvent.click(screen.getByRole("button", { name: /^Unread/ }));
  fireEvent.click(screen.getByRole("button", { name: "Read full reply" }));
  expect(await screen.findByText("See you on Friday then.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Read$/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Unread/ }));
  expect(screen.getByText("You have read everything.")).toBeInTheDocument();
});

test("a list fetched before a read was saved does not bring it back as unread", async () => {
  const alert = { id: "a", timestamp: new Date().toISOString(), subject: "First alert", read: false };
  let finish;
  global.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ notifications: [alert] }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(jsonResponse({ ok: true }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  const read = await screen.findByRole("button", { name: "Mark as read" });
  act(() => { window.dispatchEvent(new Event("notifications:changed")); });
  fireEvent.click(read);
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
  await act(async () => finish(jsonResponse({ notifications: [alert] })));
  expect(screen.getByText("First alert")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
});

test("a first load that fails offers only another try", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({}, 502));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  expect(await screen.findByText("Notifications could not be loaded. Please try again.")).toBeInTheDocument();
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again"]);
});

test("each button says which client it is about", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: ["Ana Roy", "Bo Lee"].map((name, index) => (
    { id: `r${index}`, reply_id: `reply${index}`, type: "inbound", channel: "email", subject: "Email received", message: "Hello", lead_name: name, timestamp: new Date().toISOString() })) }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  expect(await screen.findByRole("button", { name: "Mark as read (Ana Roy)" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Mark as read (Bo Lee)" })).toBeInTheDocument();
});

test("news is found without typing the accent, and by the words on the page", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [
    { id: "1", type: "inbound", channel: "email", subject: "Email received", message: "Hello", lead_name: "Chlo\u00e9 B\u00e9langer", timestamp: new Date().toISOString() },
    { id: "2", subject: "Appointment updated", message: "Appointment updated for Bo Lee.", lead_name: "Bo Lee", timestamp: new Date().toISOString() },
  ] }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  await screen.findByText("Chlo\u00e9 B\u00e9langer");
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "belanger" } });
  await waitFor(() => expect(screen.queryByText("Booking updated for Bo Lee.")).toBeNull());
  expect(screen.getByText("Chlo\u00e9 B\u00e9langer")).toBeInTheDocument();
  fireEvent.change(search, { target: { value: "booking updated" } });
  expect(await screen.findByText("Booking updated for Bo Lee.")).toBeInTheDocument();
});

test("Show more takes the keyboard to the first notification it brought", async () => {
  const at = (index) => new Date(Date.now() - index * 60e3).toISOString();
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: Array.from({ length: 20 }, (_, index) => (
    { id: `n${index}`, timestamp: at(index), subject: `Alert ${index}`, lead_name: `Client ${index}` })) }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  const more = await screen.findByRole("button", { name: "Show more" });
  expect(screen.queryByRole("button", { name: /Client 12/ })).toBeNull();
  more.focus();
  fireEvent.click(more);
  expect(more).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open Overview (Client 12)" })).toHaveFocus();
});

test("the ways out of an empty list leave the keyboard on All", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [{ id: "one", subject: "Alert", lead_name: "Ana Roy", timestamp: new Date().toISOString() }] }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  const all = await screen.findByRole("button", { name: "All" });
  const press = (name) => {
    const button = screen.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
  };
  press("Read");
  press("Show all");
  expect(all).toHaveFocus();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zz" } });
  press("Clear search");
  expect(all).toHaveFocus();
  expect(screen.getByRole("searchbox")).toHaveValue("");
});

test("Try again leaves the keyboard on All, whether it was the list or the reading that failed", async () => {
  const rows = { notifications: [{ id: "one", subject: "Alert", timestamp: new Date().toISOString() }] };
  global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, 500)).mockResolvedValueOnce(jsonResponse(rows))
    .mockResolvedValueOnce(jsonResponse({}, 500)).mockResolvedValue(jsonResponse({ ok: true }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  const tryAgain = async () => {
    const button = await screen.findByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);
  };
  await tryAgain();
  expect(await screen.findByText("Alert")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "All" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
  await tryAgain();
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull();
  expect(screen.getByRole("button", { name: "All" })).toHaveFocus();
});

test("the unread dot belongs to its line, on both pages", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [{ id: "one", subject: "Alert", timestamp: new Date().toISOString() }] }));
  for (const Page of [NotificationsCenter, Notifications]) {
    const { unmount } = render(<Page user={{ email: "owner@example.com" }} />);
    // eslint-disable-next-line no-await-in-loop
    expect(await screen.findByText("Unread", { selector: ".news-body > .news-dot > *" })).toBeInTheDocument();
    unmount();
  }
});

test("what a search finds is said aloud", async () => {
  global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: ["Ana Roy", "Ana Lee"].map((name, index) => (
    { id: `r${index}`, type: "inbound", channel: "email", subject: "Email received", message: "Hello", lead_name: name, timestamp: new Date().toISOString() })) }));
  render(<NotificationsCenter user={{ email: "owner@example.com" }} />);
  await screen.findByText("Ana Roy");
  // The line is there before its words: one that arrives with them is not read.
  const said = screen.getByRole("status");
  const search = (value) => fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
  expect(said).toBeEmptyDOMElement();
  search("ana");
  expect(said).toHaveTextContent("2 notifications found.");
  search("roy");
  expect(said).toHaveTextContent("1 notification found.");
  search("zz");
  expect(said).toHaveTextContent("No matching notifications.");
  search("");
  expect(said).toBeEmptyDOMElement();
});

test("the day and the time are the workspace's, not the browser's", async () => {
  // 08:30 UTC on December 22 is still the evening of December 21 in Honolulu.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T08:30:00Z") });
  try {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse({ notifications: [
      { id: "n1", subject: "Alert", timestamp: "2026-12-22T08:00:00Z" },
      { id: "appt_upcoming_1", subject: "Upcoming appointment", lead_name: "Ana Roy", timestamp: "2026-12-22T09:30:00Z" },
    ] }));
    const user = { email: "owner@example.com" };
    const { unmount } = render(<NotificationsCenter user={user} timeZone="Pacific/Honolulu" />);
    expect(await screen.findByText(/^Ana Roy is booked today at 11:30\sPM\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^10:00\sPM$/)).toBeInTheDocument();
    unmount();
    render(<Notifications user={user} timeZone="Pacific/Honolulu" />);
    expect(await screen.findByText(/^Ana Roy is booked today at 11:30\sPM\.$/)).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

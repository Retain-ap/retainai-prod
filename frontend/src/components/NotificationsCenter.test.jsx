import Notifications from "./Notifications";
import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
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

  expect(await screen.findByText("write_failed")).toBeInTheDocument();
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
  expect(await screen.findByText(/Ana/)).toBeInTheDocument();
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

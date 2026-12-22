import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import NotificationsCenter from "./NotificationsCenter";

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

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

  fireEvent.click(screen.getByRole("button", { name: "Mark as Read" }));

  expect(await screen.findByText("write_failed")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Mark as Read" })).toBeInTheDocument();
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
    fireEvent.click(await screen.findByRole("button", { name: "Open My day" }));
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

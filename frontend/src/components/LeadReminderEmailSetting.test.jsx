import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import WorkspaceEmailSettings from "./WorkspaceEmailSettings";

const response = (enabled, ok = true, birthdays = false) => ({ ok, json: async () => ({ preferences: { lead_reminder_emails: enabled, birthday_greeting_emails: birthdays } }) });
const leadCheckbox = () => screen.getByRole("checkbox", { name: "Email me when clients need attention" });
const ownerEmail = "Owner@Example.test";
beforeEach(() => { global.fetch = vi.fn(); });

test("owner enables and disables customer birthday mail without editing the reminder preference", async () => {
  fetch.mockResolvedValueOnce(response(true)).mockResolvedValueOnce(response(true, true, true))
    .mockResolvedValueOnce(response(true));
  render(<WorkspaceEmailSettings ownerEmail={ownerEmail} />);
  const birthdays = screen.getByRole("checkbox", { name: "Allow birthday emails to clients" });
  await waitFor(() => expect(birthdays).not.toBeDisabled());
  expect(birthdays).not.toBeChecked();
  expect(birthdays).toHaveAccessibleDescription(/Birthday playbook/);
  fireEvent.click(birthdays);
  expect(await screen.findByText("Client birthday emails turned on.")).toBeInTheDocument();
  expect(birthdays).toBeChecked();
  fireEvent.click(birthdays);
  expect(await screen.findByText("Client birthday emails turned off.")).toBeInTheDocument();
  expect(birthdays).not.toBeChecked();
  expect(leadCheckbox()).toBeChecked();
  expect(fetch.mock.calls.slice(1).map(([, options]) => JSON.parse(options.body))).toEqual([
    { birthday_greeting_emails: true }, { birthday_greeting_emails: false },
  ]);
});

test("loads server preference and confirms a disable without changing browser preferences", async () => {
  localStorage.setItem("retainai:notification-preferences", "unchanged");
  fetch.mockResolvedValueOnce(response(true)).mockResolvedValueOnce(response(false));
  render(<WorkspaceEmailSettings ownerEmail={ownerEmail} />);
  const checkbox = screen.getByRole("checkbox", { name: "Email me when clients need attention" });
  expect(checkbox).toBeDisabled();
  await waitFor(() => expect(checkbox).toBeChecked());
  fireEvent.click(checkbox);
  expect(await screen.findByText("Follow-up reminder emails turned off.")).toBeInTheDocument();
  expect(checkbox).not.toBeChecked();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ lead_reminder_emails: false });
  expect(fetch.mock.calls[1][1].credentials).toBe("include");
  expect(fetch.mock.calls[0][1].headers["X-User-Email"]).toBe("owner@example.test");
  expect(fetch.mock.calls[1][1].headers["X-User-Email"]).toBe("owner@example.test");
  expect(localStorage.getItem("retainai:notification-preferences")).toBe("unchanged");
});

test("says who the reminder email counts and who it leaves out", async () => {
  fetch.mockResolvedValueOnce(response(true));
  render(<WorkspaceEmailSettings ownerEmail={ownerEmail} />);
  await waitFor(() => expect(leadCheckbox()).not.toBeDisabled());
  expect(leadCheckbox()).toHaveAccessibleDescription(/no contact or completed visit in the last 14 days/);
  expect(leadCheckbox()).toHaveAccessibleDescription(/booked, not due yet, or newly added and not past due is left out/);
});

test("blocks duplicate saves while waiting for server confirmation", async () => {
  let finish;
  fetch.mockResolvedValueOnce(response(true)).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<WorkspaceEmailSettings ownerEmail={ownerEmail} />);
  const checkbox = leadCheckbox();
  await waitFor(() => expect(checkbox).not.toBeDisabled());
  fireEvent.click(checkbox); fireEvent.click(checkbox);
  expect(checkbox).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => finish(response(false)));
  expect(checkbox).not.toBeChecked();
});

test("a lost save response requires a readback and never claims success", async () => {
  fetch.mockResolvedValueOnce(response(true)).mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce(response(false));
  render(<WorkspaceEmailSettings ownerEmail={ownerEmail} />);
  await waitFor(() => expect(leadCheckbox()).not.toBeDisabled());
  fireEvent.click(leadCheckbox());
  expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm");
  expect(leadCheckbox()).toBeDisabled();
  expect(screen.queryByText("Follow-up reminder emails turned off.")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reload email preference" }));
  await waitFor(() => expect(leadCheckbox()).not.toBeDisabled());
  expect(leadCheckbox()).not.toBeChecked();
  expect(fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
});

test("a late response from a previous account cannot replace the current setting", async () => {
  let finishOld;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; })).mockResolvedValueOnce(response(false));
  const view = render(<WorkspaceEmailSettings key="old-owner" ownerEmail="old@example.test" />);
  view.rerender(<WorkspaceEmailSettings key="new-owner" ownerEmail="new@example.test" />);
  await waitFor(() => expect(leadCheckbox()).not.toBeDisabled());
  await act(async () => finishOld(response(true)));
  expect(leadCheckbox()).not.toBeChecked();
  expect(fetch.mock.calls[0][1].headers["X-User-Email"]).toBe("old@example.test");
  expect(fetch.mock.calls[1][1].headers["X-User-Email"]).toBe("new@example.test");
});

test("missing displayed owner identity disables changes without a request", async () => {
  render(<WorkspaceEmailSettings ownerEmail="  " />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Sign in as the workspace owner");
  const checkbox = leadCheckbox();
  expect(checkbox).toBeDisabled();
  fireEvent.click(checkbox);
  expect(fetch).not.toHaveBeenCalled();
});

test("a stale tab remains bound to its displayed owner when the session changes", async () => {
  fetch.mockResolvedValueOnce(response(true)).mockResolvedValueOnce(response(null, false));
  render(<WorkspaceEmailSettings ownerEmail="first@example.test" />);
  await waitFor(() => expect(leadCheckbox()).not.toBeDisabled());
  fireEvent.click(leadCheckbox());
  expect(await screen.findByRole("alert")).toHaveTextContent("could not confirm");
  expect(fetch.mock.calls[1][1].headers["X-User-Email"]).toBe("first@example.test");
  expect(leadCheckbox()).toBeDisabled();
});

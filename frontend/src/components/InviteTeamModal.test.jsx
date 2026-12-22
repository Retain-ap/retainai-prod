import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import InviteTeamModal from "./InviteTeamModal";
import CommandPalette from "./CommandPalette";
import pressBack from "./pressBack";

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test("the keyboard lands on the new link once the form has gone", async () => {
  global.fetch = vi.fn(async () => Response.json({ ok: true, accept_url: "https://example.test/join" }));
  render(<InviteTeamModal open user={{ email: "o@example.test" }} onClose={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "new@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  const copy = await screen.findByRole("button", { name: "Copy link" });
  await waitFor(() => expect(copy).toHaveFocus());
  expect(copy).toHaveAccessibleDescription(/^Invitation ready\. Send this link to new@example\.test yourself\./);
});

test("Control K opens the page search, but not over a dialog that is already open", async () => {
  const page = (open) => <><CommandPalette setSection={() => {}} /><InviteTeamModal open={open} onClose={() => {}} /></>;
  const { rerender } = render(page(true));
  await screen.findByRole("dialog", { name: "Invite a teammate" });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.queryByRole("searchbox")).toBeNull();
  rerender(page(false));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.getByRole("searchbox", { name: "Search pages" })).toBeInTheDocument();
});

test("inviting someone again says which role the open invitation has and that no email went out", async () => {
  global.fetch = vi.fn(async () => Response.json({ ok: true, existing: true, invite: { email: "new@example.test", role: "member", expires_at: 1900000000, email_sent: true, accept_url: "https://example.test/join" } }));
  render(<InviteTeamModal open user={{ email: "o@example.test" }} onClose={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "new@example.test" } });
  fireEvent.click(screen.getByRole("radio", { name: /Manager/ }));
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
  expect(await screen.findByRole("button", { name: "Copy link" })).toHaveAccessibleDescription(/^new@example\.test already has an invitation\. They would join as a Member, and this link works until Mar 1[78]\. No new email was sent\. To make them a Manager, cancel this invitation under Team in Settings, then invite them again\./);
  expect(screen.queryByText(/Invitation ready/)).toBeNull();
});

test("what is wrong is written under the address, not down where the pinned buttons can cover it", async () => {
  render(<InviteTeamModal open onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Send invitation" }));
  const problem = await screen.findByRole("alert");
  expect(screen.getByLabelText("Email address")).toHaveAccessibleDescription(problem.textContent);
  expect(problem.compareDocumentPosition(screen.getByRole("group", { name: "What they can use" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("each role is offered with what it can do", async () => {
  render(<InviteTeamModal open onClose={vi.fn()} />);
  expect(await screen.findByRole("radio", { name: /^Member\s*Works with clients, messages, the calendar and insights\. Can see automations, but not change them\.$/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /^Manager\s*Does everything a member does, and can change automations\.$/ })).toBeInTheDocument();
});

test("Back closes the invitation form", async () => {
  const close = vi.fn();
  render(<InviteTeamModal open onClose={close} />);
  await screen.findByRole("dialog", { name: "Invite a teammate" });
  await pressBack();
  expect(close).toHaveBeenCalled();
});

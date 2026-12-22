import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import InviteTeamModal from "./InviteTeamModal";
import CommandPalette from "./CommandPalette";

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test("the keyboard lands on the new link once the form has gone", async () => {
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, accept_url: "https://example.test/join" }) }));
  render(<InviteTeamModal open user={{ email: "o@example.test" }} onClose={() => {}} />);
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "new@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Create invite" }));
  const copy = await screen.findByRole("button", { name: "Copy link" });
  await waitFor(() => expect(copy).toHaveFocus());
  expect(copy).toHaveAccessibleDescription("Invite created. Share this link with your teammate:");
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

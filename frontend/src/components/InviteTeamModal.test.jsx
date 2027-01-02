import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InviteTeamModal from "./InviteTeamModal";

test.each([
  ["cannot_invite_owner", "You already own this workspace."],
  ["already_member", "That person is already on this team."],
  ["some_new_code", "Something went wrong. Please try again."],
])("a rejected invite (%s) is explained in words", async (code, words) => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ error: code }) }));
  render(<InviteTeamModal user={{ email: "owner@example.com" }} onClose={vi.fn()} />);
  const form = screen.getByRole("dialog", { name: "Invite a teammate" });
  fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "owner@example.com" } });
  fireEvent.click(within(form).getByRole("button", { name: "Create Invite" }));
  expect(await within(form).findByRole("alert")).toHaveTextContent(words);
});

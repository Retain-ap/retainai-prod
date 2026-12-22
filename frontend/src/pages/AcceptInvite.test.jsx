import { vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AcceptInvite, { getInvitePasswordError } from "./AcceptInvite";

function jsonResponse(data, ok = true) {
  return {
    ok,
    json: async () => data,
  };
}

describe("AcceptInvite", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/accept-invite?token=invite-token");
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          invite: {
            email: "member@example.com",
            org_id: "owner@example.com",
            role: "member",
          },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("requires a strong password", () => {
    expect(getInvitePasswordError("short")).toMatch(/at least 12/i);
    expect(getInvitePasswordError("alllowercase12!")).toMatch(/uppercase/i);
    expect(getInvitePasswordError("StrongPassword!")).toMatch(/number/i);
    expect(getInvitePasswordError("StrongPassword12")).toMatch(/symbol/i);
    expect(getInvitePasswordError("StrongPassword12!")).toBe("");
  });

  test("posts the confirmed password when accepting an invitation", async () => {
    render(<AcceptInvite />);

    fireEvent.change(await screen.findByLabelText(/your name/i), {
      target: { value: "Taylor Member" },
    });
    fireEvent.change(screen.getByLabelText(/^create a password$/i), {
      target: { value: "StrongPassword12!" },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: "StrongPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /accept invite/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    const [, options] = global.fetch.mock.calls[1];
    expect(JSON.parse(options.body)).toMatchObject({
      token: "invite-token",
      email: "member@example.com",
      name: "Taylor Member",
      password: "StrongPassword12!",
    });
  });

  test.each([
    [{ error: "expired" }, /has expired\. Ask the person who invited you/],
    [{ error: "some_new_code" }, /went wrong on our side/],
  ])("explains an invitation that can't be used in plain words: %o", async (body, words) => {
    global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(body, false));
    render(<AcceptInvite />);
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    expect(screen.queryByText(body.error)).not.toBeInTheDocument(); // the bare code
    expect(screen.getByRole("link", { name: "Go to log in" })).toHaveAttribute("href", "/login");
  });

  test("a lost connection is not described as a bad invitation", async () => {
    global.fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<AcceptInvite />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach RetainAI. Check your connection and try again.");
  });

  test("moves to the field that needs attention", async () => {
    render(<AcceptInvite />);
    fireEvent.change(await screen.findByLabelText(/your name/i), { target: { value: "Taylor Member" } });
    fireEvent.click(screen.getByRole("button", { name: /accept invite/i }));
    expect(screen.getByRole("alert")).toHaveTextContent("Use at least 12 characters.");
    expect(screen.getByLabelText(/^create a password$/i)).toHaveFocus();
    expect(screen.getByLabelText(/^create a password$/i)).toHaveAccessibleDescription(/^Use at least 12 characters\./);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

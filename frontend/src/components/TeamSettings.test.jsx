import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NoticeProvider } from "./Notices";
import TeamSettings from "./TeamSettings";
import { TEAM_CHANGED } from "./InviteTeamModal";

const owner = { email: "owner@example.test", role: "owner", canInviteTeam: true };
const members = [
  { email: owner.email, name: "Olive", role: "owner", status: "active", last_login: "2026-01-05T15:00:00Z" },
  { email: "sam@example.test", name: "Sam", role: "member", status: "active", last_login: "" },
];
const invite = { token: "t1", email: "new@example.test", role: "manager", expires_at: 1900000000, accept_url: "https://app.example.test/accept?token=t1" };

let team;
let invites;
let refusal;
beforeEach(() => {
  team = members;
  invites = [invite];
  refusal = null;
  global.fetch = vi.fn(async (url, options = {}) => {
    const body = options.method === "POST" ? JSON.parse(options.body) : null;
    const refused = body && refusal;
    const data = refused ? { error: refusal }
      : url.includes("team/members") ? { members: team, can_manage: true }
      : url.includes("team/invites") ? { invites }
      : url.includes("team/role") ? { member: { ...team[1], role: body.role } } : { ok: true };
    return { ok: !refused, status: refused ? 409 : 200, statusText: "", headers: { get: () => "application/json" }, text: async () => JSON.stringify(data) };
  });
});

const show = (user = owner) => render(<NoticeProvider><TeamSettings user={user} /></NoticeProvider>);
const sent = (path) => global.fetch.mock.calls.filter(([url, options]) => url.includes(path) && options?.method === "POST").map(([, options]) => JSON.parse(options.body));

test("a role changes at once and Undo puts it back", async () => {
  show();
  const role = await screen.findByRole("combobox", { name: "Role for Sam" });
  expect(screen.getByText("Has not signed in yet")).toBeInTheDocument();
  fireEvent.change(role, { target: { value: "manager" } });
  expect(role).toHaveValue("manager");
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(role).toHaveValue("member"));
  expect(sent("team/role").map((body) => body.role)).toEqual(["manager", "member"]);
});

test("a role the server refuses goes back, with the reason", async () => {
  show();
  const role = await screen.findByRole("combobox", { name: "Role for Sam" });
  refusal = "forbidden";
  fireEvent.change(role, { target: { value: "manager" } });
  expect(await screen.findByText("Only the workspace owner can manage team members.")).toBeInTheDocument();
  expect(role).toHaveValue("member");
});

test("the owner's row never shows the plan's status as if it were theirs", async () => {
  team = [{ ...members[0], status: "trial", last_login: "" }];
  invites = [];
  show();
  expect(await screen.findByText("Olive (you)")).toBeInTheDocument();
  expect(screen.queryByText(/Status:/)).toBeNull();
  expect(screen.queryByText("Has not signed in yet")).toBeNull();
});

test("removing someone asks first and says what happens", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Remove Sam" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Remove Sam?" }));
  expect(sent("team/remove")).toHaveLength(0);
  fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("Sam was removed from the workspace.")).toBeInTheDocument();
  expect(sent("team/remove")).toEqual([{ email: "sam@example.test" }]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("sam@example.test")).toBeNull();
});

test("a new invitation appears as soon as it is made elsewhere in the app", async () => {
  invites = [];
  show();
  await screen.findByRole("list", { name: "Team members" });
  expect(screen.queryByRole("heading", { name: "Pending invitations" })).toBeNull();
  invites = [invite];
  await act(async () => { window.dispatchEvent(new Event(TEAM_CHANGED)); });
  expect(await screen.findByRole("heading", { name: "Pending invitations" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy link for new@example.test" })).toBeInTheDocument();
});

test("a list that will not load says why and can be tried again", async () => {
  const working = global.fetch;
  global.fetch = vi.fn().mockRejectedValue(new Error("offline"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  global.fetch = working;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("sam@example.test")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});

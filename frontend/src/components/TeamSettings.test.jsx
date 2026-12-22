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
    if (url.includes("team/remove") && !refused) team = team.filter(({ email }) => email !== body.email);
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

test("a second change waits until the first is saved, from the list and from Undo", async () => {
  const working = global.fetch;
  const held = [];
  global.fetch = vi.fn((url, options) => (url.includes("team/role")
    ? new Promise((resolve) => { held.push(() => resolve(working(url, options))); })
    : working(url, options)));
  show();
  const role = await screen.findByRole("combobox", { name: "Role for Sam" });
  const asked = () => sent("team/role").map((body) => body.role);
  fireEvent.change(role, { target: { value: "manager" } });
  expect(role).toHaveAttribute("aria-disabled", "true");
  fireEvent.change(role, { target: { value: "member" } });
  expect(role).toHaveValue("manager");
  expect(asked()).toEqual(["manager"]);
  await act(async () => held[0]());
  expect(role).not.toHaveAttribute("aria-disabled");
  const undo = await screen.findByRole("button", { name: "Undo" });
  // Undo for the last change is still there while the next one is being saved.
  fireEvent.change(role, { target: { value: "member" } });
  fireEvent.click(undo);
  expect(await screen.findByText("The role for Sam is still being saved. Try again in a moment.")).toBeInTheDocument();
  expect(asked()).toEqual(["manager", "member"]);
  await act(async () => held[1]());
  expect(role).toHaveValue("member");
  expect(await screen.findByText("Sam is now a member.")).toBeInTheDocument();
});

test("a change still being saved holds the next one after leaving the page and coming back", async () => {
  const working = global.fetch;
  let save;
  global.fetch = vi.fn((url, options) => (url.includes("team/role")
    ? new Promise((resolve) => { save = () => resolve(working(url, options)); })
    : working(url, options)));
  const { unmount } = show();
  fireEvent.change(await screen.findByRole("combobox", { name: "Role for Sam" }), { target: { value: "manager" } });
  unmount();
  show();
  fireEvent.change(await screen.findByRole("combobox", { name: "Role for Sam" }), { target: { value: "manager" } });
  expect(await screen.findByText("The role for Sam is still being saved. Try again in a moment.")).toBeInTheDocument();
  expect(sent("team/role")).toHaveLength(1);
  await act(async () => save());
  fireEvent.change(screen.getByRole("combobox", { name: "Role for Sam" }), { target: { value: "manager" } });
  expect(sent("team/role")).toHaveLength(2);
  await act(async () => save());
});

describe("the box shows the role the server has", () => {
  // The server's own list, which a save changes even if its answer is lost.
  const serverSaves = (answer = (reply) => reply()) => {
    const working = global.fetch;
    global.fetch = vi.fn((url, options) => {
      if (!url.includes("team/role")) return working(url, options);
      const { role } = JSON.parse(options.body);
      return answer(() => {
        team = [team[0], { ...team[1], role }];
        return working(url, options);
      }, role);
    });
  };
  const box = () => screen.findByRole("combobox", { name: "Role for Sam" });

  test("after a save that ends when the list was opened again", async () => {
    let save;
    serverSaves((reply) => new Promise((resolve) => { save = () => resolve(reply()); }));
    const { unmount } = show();
    fireEvent.change(await box(), { target: { value: "manager" } });
    unmount();
    show();
    expect(await box()).toHaveValue("member");
    await act(async () => save());
    await waitFor(async () => expect(await box()).toHaveValue("manager"));
  });

  test("after Undo from a list that was opened again", async () => {
    serverSaves();
    const page = (key) => <NoticeProvider><TeamSettings key={key} user={owner} /></NoticeProvider>;
    const { rerender } = render(page("first"));
    fireEvent.change(await box(), { target: { value: "manager" } });
    const undo = await screen.findByRole("button", { name: "Undo" });
    rerender(page("second"));
    expect(await box()).toHaveValue("manager");
    fireEvent.click(undo);
    await waitFor(async () => expect(await box()).toHaveValue("member"));
    expect(team[1].role).toBe("member");
  });

  test("after a save whose answer was lost", async () => {
    serverSaves(async (reply) => { await reply(); throw new TypeError("Failed to fetch"); });
    show();
    fireEvent.change(await box(), { target: { value: "manager" } });
    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
    await waitFor(async () => expect(await box()).toHaveValue("manager"));
  });

  test("and a list asked for earlier never replaces a newer one or a role being saved", async () => {
    const saves = [];
    serverSaves((reply) => new Promise((resolve) => { saves.push(() => resolve(reply())); }));
    show();
    const role = await box();
    const old = team;
    const reads = [];
    const working = global.fetch;
    global.fetch = vi.fn((url, options) => {
      if (!url.includes("team/members")) return working(url, options);
      return new Promise((resolve) => { reads.push((rows) => { const now = team; team = rows; resolve(working(url, options)); team = now; }); });
    });
    fireEvent.change(role, { target: { value: "manager" } });
    await act(async () => { window.dispatchEvent(new Event(TEAM_CHANGED)); });
    await act(async () => reads[0](old));
    expect(role).toHaveValue("manager");
    await act(async () => { window.dispatchEvent(new Event(TEAM_CHANGED)); });
    await act(async () => saves[0]());
    expect(reads).toHaveLength(3);
    await act(async () => reads[2](team));
    await act(async () => reads[1](old));
    expect(role).toHaveValue("manager");
  });
});

describe("reading the list again after a role change", () => {
  const lost = () => new TypeError("Failed to fetch");
  const wrong = "Something went wrong. Please try again.";

  test("says nothing of its own when that fails as well", async () => {
    show();
    const role = await screen.findByRole("combobox", { name: "Role for Sam" });
    let loseList;
    global.fetch = vi.fn((url) => (url.includes("team/members") ? new Promise((resolve, reject) => { loseList = () => reject(lost()); }) : Promise.reject(lost())));
    fireEvent.change(role, { target: { value: "manager" } });
    expect(await screen.findByText(wrong)).toBeInTheDocument();
    await act(async () => loseList());
    expect(screen.getAllByText(wrong)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(role).toHaveValue("member");
  });

  test("still says what is wrong when there is no list to show yet", async () => {
    const working = global.fetch;
    let save;
    global.fetch = vi.fn((url, options) => (url.includes("team/role") ? new Promise((resolve) => { save = () => resolve(working(url, options)); }) : working(url, options)));
    const { unmount } = show();
    fireEvent.change(await screen.findByRole("combobox", { name: "Role for Sam" }), { target: { value: "manager" } });
    unmount();
    global.fetch = vi.fn(() => new Promise(() => {}));
    show();
    expect(screen.getByText("Loading your team…")).toBeInTheDocument();
    global.fetch = vi.fn((url, options) => (url.includes("team/members") ? Promise.reject(lost()) : working(url, options)));
    await act(async () => save());
    expect(await screen.findByRole("alert")).toHaveTextContent(wrong);
    expect(screen.queryByText("Loading your team…")).toBeNull();
    global.fetch = working;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("combobox", { name: "Role for Sam" })).toBeInTheDocument();
  });
});

test("the line under the team says what each role can do", async () => {
  show();
  expect(await screen.findByText("Members use clients, messages, the calendar, insights and notifications. Managers can also change automations. Only you see invoices and payments.")).toBeInTheDocument();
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
  const remove = dialog.getByRole("button", { name: "Remove" });
  remove.focus();
  fireEvent.click(remove);
  // It stays until the server has answered, and so does the keyboard.
  fireEvent.keyDown(remove, { key: "Escape" });
  expect(remove).toHaveFocus();
  expect(await screen.findByText("Sam was removed from the workspace.")).toBeInTheDocument();
  expect(sent("team/remove")).toEqual([{ email: "sam@example.test" }]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("sam@example.test")).toBeNull();
});

test("a list asked for before someone was removed does not bring them back", async () => {
  const working = global.fetch;
  let answer;
  show();
  await screen.findByRole("button", { name: "Remove Sam" });
  global.fetch = vi.fn((url, options) => (url.includes("team/invites") && !answer
    ? new Promise((resolve) => { answer = () => resolve(working(url, options)); })
    : working(url, options)));
  await act(async () => { window.dispatchEvent(new Event(TEAM_CHANGED)); });
  await waitFor(() => expect(answer).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Remove Sam" }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove Sam?" })).getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("Sam was removed from the workspace.")).toBeInTheDocument();
  await act(async () => answer());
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

describe("sending an invitation again", () => {
  const renewed = { ...invite, token: "t2", accept_url: "https://app.example.test/accept?token=t2", expires_at: 1900600000 };
  const answer = (emailed) => {
    const working = global.fetch;
    global.fetch = vi.fn((url, options) => {
      if (!url.includes("team/invite/resend")) return working(url, options);
      invites = [renewed];
      return Promise.resolve({ ok: true, status: 200, statusText: "", headers: { get: () => "application/json" }, text: async () => JSON.stringify({ ok: true, invite: { ...renewed, email_sent: emailed } }) });
    });
  };

  test("without an email it says so, and gives the link that works now", async () => {
    show();
    const resend = await screen.findByRole("button", { name: "Resend to new@example.test" });
    answer(false);
    fireEvent.click(resend);
    expect(await screen.findByText(/No email was sent, and the link they had before has stopped working/)).toHaveTextContent(renewed.accept_url);
    expect(screen.queryByText(/token=t1/)).toBeNull();
    // A second press renews the new invitation, not the one that is gone.
    fireEvent.click(screen.getByRole("button", { name: /to new@example\.test$/ }));
    await waitFor(() => expect(sent("team/invite/resend").map((body) => body.token)).toEqual(["t1", "t2"]));
  });

  test("with an email it says who got it and that the old link has stopped", async () => {
    show();
    const resend = await screen.findByRole("button", { name: "Resend to new@example.test" });
    answer(true);
    fireEvent.click(resend);
    expect(await screen.findByText("Invitation sent again to new@example.test. Any link they had before has stopped working.")).toBeInTheDocument();
    expect(screen.queryByText(/No email was sent/)).toBeNull();
  });
});

test("a teammate is found without typing the accent", async () => {
  team = [...members, ...["\u00c9lodie", "Bea", "Cal", "Dev", "Eve", "Flo", "Gus", "Hal"].map((name, index) => ({ email: `m${index}@example.test`, name, role: "member", status: "active", last_login: "" }))];
  show();
  const search = await screen.findByRole("searchbox");
  // The line is there before its words: a live region that arrives with them is not read.
  const said = screen.getAllByRole("status").find((line) => !line.textContent);
  fireEvent.change(search, { target: { value: "elodie" } });
  expect(screen.getByRole("combobox", { name: "Role for \u00c9lodie" })).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "Role for Bea" })).toBeNull();
  expect(said).toHaveTextContent("1 team member found.");
  fireEvent.change(search, { target: { value: "zz" } });
  expect(said).toHaveTextContent("Nobody on the team matches.");
  fireEvent.change(search, { target: { value: "" } });
  expect(said).toBeEmptyDOMElement();
});

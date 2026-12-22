import fs from "node:fs";
import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { allowHeldDrafts, dropHeldDrafts } from "../businessProfile";
import Messages from "./Messages";
import { NoticeProvider } from "./Notices";
import { inferParamKindsFromBody, normalizeThreadMessages, parseApptFromText, pushTemplateRenderCache } from "./messageText";

const owner = { email: "owner@example.com", name: "Riley Marsh", business: "Northside Hair" };
const ada = { id: "ada", name: "Ada Example", email: "ada@example.com", phone: "+14165550101" };
const ben = { id: "ben", name: "Ben Example", email: "ben@example.com", phone: "+14165550102" };
const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
const row = (id, direction, text, hours, status) => ({ id, message_id: id, direction, text, time: ago(hours), status });

let server;
beforeEach(() => {
  Element.prototype.scrollTo = vi.fn();
  server = {
    health: { graph_ok: true },
    chats: { ada: [row("a1", "outbound", "See you soon", 3, "read"), row("a2", "inbound", "Is it still at noon?", 2)] },
    templates: [],
    body: "",
    sends: [],
    answer: () => ({ ok: true, saved: true, message_id: "wamid-1" }),
  };
  global.fetch = vi.fn(async (address, options) => {
    const url = new URL(String(address), "http://localhost");
    const id = url.searchParams.get("lead_id");
    const last = (key) => (server.chats[key] || []).slice(-1)[0];
    let status = 200;
    let data = {};
    if (url.pathname.endsWith("/health")) data = server.health;
    if (url.pathname.endsWith("/messages")) data = { messages: server.chats[id] || [], ...server.permission };
    if (url.pathname.includes("/api/appointments/")) data = { appointments: server.bookings || [], timezone: server.zone ?? "UTC" };
    if (url.pathname.endsWith("/conversations") && server.listFails) status = 503;
    else if (url.pathname.endsWith("/conversations")) {
      data = {
        conversations: Object.fromEntries(Object.keys(server.chats).map((key) => [key, {
          count: server.chats[key].length, unread: last(key).direction === "inbound" ? 1 : 0, text: last(key).text,
          time: last(key).time, direction: last(key).direction, status: last(key).status,
        }])),
        unmatched_count: 0,
      };
    }
    if (url.pathname.endsWith("/window-state")) {
      data = { inside24h: (server.chats[id] || []).some((item) => item.direction === "inbound"), templateApproved: true, templateStatus: "APPROVED" };
    }
    if (url.pathname.endsWith("/templates")) data = { data: server.templates };
    if (url.pathname.endsWith("/template-info")) {
      data = { templates: [{ name: server.templates[0]?.name, body_param_count: server.paramCount || 4, body_param_keys: server.paramKeys, components: [{ type: "BODY", text: server.body }] }] };
    }
    if (url.pathname.endsWith("/send")) {
      server.sends.push(JSON.parse(options.body));
      const answer = server.answer();
      status = answer.httpStatus || 200;
      data = answer;
    }
    return { ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) };
  });
});
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  delete global.fetch;
});

const box = () => screen.findByPlaceholderText("Type a message");
const open = (name) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));

test("the conversation shows whose words they are, when, and what became of them", async () => {
  render(<Messages user={owner} leads={[ben, ada]} />);
  await box();
  const log = await screen.findByRole("log");
  const items = within(log).getAllByRole("listitem");
  expect(items[0]).toHaveTextContent(/Today|Yesterday/);
  expect(items.find((item) => item.textContent.includes("See you soon"))).toHaveTextContent(/^You: See you soon.*Read$/);
  expect(items.find((item) => item.textContent.includes("noon"))).toHaveTextContent(/^Ada: Is it still at noon\?/);
  expect(screen.getByRole("button", { name: /^Ada Example/ })).toHaveTextContent("Needs a reply");
});

test("a refused message stays in the conversation, says why, and can be sent again", async () => {
  server.answer = () => ({ httpStatus: 429, ok: false });
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.change(await box(), { target: { value: "Yes, noon." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(/WhatsApp is limiting messages right now/)).toBeVisible();
  expect(screen.getByRole("log")).toHaveTextContent("Yes, noon.");

  server.answer = () => ({ ok: true, saved: true, message_id: "wamid-2" });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByText(/WhatsApp is limiting messages/)).toBeNull());
  expect(server.sends.map((sent) => sent.message)).toEqual(["Yes, noon.", "Yes, noon."]);
  expect(within(screen.getByRole("log")).getAllByText(/Yes, noon\./)).toHaveLength(1);
});

test("a send whose outcome is unknown is never offered as a plain retry", async () => {
  server.answer = () => { throw new TypeError("network"); };
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.change(await box(), { target: { value: "Yes, noon." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(/Check WhatsApp before trying again/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
  expect(await box()).toHaveValue("Yes, noon.");
});

test.each([
  ["a server that timed out", { httpStatus: 502, ok: false, error: "Network error: read timed out" }, /couldn’t confirm the send/, false],
  ["a connection WhatsApp no longer accepts", { httpStatus: 403, ok: false, mode: "free_text", code: 10 }, /Reconnect WhatsApp in Settings/, true],
  ["a client who may not be written to", { httpStatus: 403, ok: false, error: "This client opted out of WhatsApp messages." }, /This client can’t receive WhatsApp messages/, false],
  ["a sign-in that ended", { httpStatus: 401, error: "session_revoked" }, /Sign in again/, true],
  ["no connection at all", { httpStatus: 409, ok: false, error: "Connect WhatsApp in Settings before sending." }, /isn’t connected/, true],
])("%s is told apart, and only a sure refusal offers a retry", async (_case, answer, reason, retry) => {
  server.answer = () => answer;
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.change(await box(), { target: { value: "Yes, noon." } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(reason)).toBeVisible();
  expect(Boolean(screen.queryByRole("button", { name: "Try again" }))).toBe(retry);
});

test("words refused after the 24 hours can be edited, not sent the same way again", async () => {
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.change(await box(), { target: { value: "Yes, noon." } });
  server.answer = () => {
    server.chats.ada = [];
    return { httpStatus: 422, ok: false, code: "TEMPLATE_REQUIRED_OUTSIDE_24H" };
  };
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("region", { name: "Approved template" });
  expect(screen.getByText(/The 24 hours to reply are over/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Yes, noon.");
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

test("a message WhatsApp couldn't deliver is offered again once", async () => {
  server.chats.ada = [row("a1", "inbound", "Are you open on Friday?", 3), row("a2", "outbound", "Yes, from 10.", 2, "failed")];
  server.answer = () => {
    server.chats.ada.push(row("wamid-9", "outbound", "Yes, from 10.", 0, "sent_request"));
    return { ok: true, saved: true, message_id: "wamid-9" };
  };
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Send it again" }));
  await waitFor(() => expect(server.sends).toHaveLength(1));
  expect(server.sends[0].message).toBe("Yes, from 10.");
  expect(screen.queryByRole("button", { name: "Send it again" })).toBeNull();
});

test.each([
  ["an automation's own words, kept in place of the template's", "[template:check_in/en] My own words", "My own words", false],
  ["only the name of the template", "Template sent: check_in", "Template sent: check_in", false],
  ["the words of the template", "Hi Ada, we have openings.", "Hi Ada, we have openings.", true],
])("a template that failed is sent again only from the words the client would have got: %s", async (_case, text, shown, again) => {
  server.chats.ada = [row("a1", "inbound", "Hello", 3), row("a2", "outbound", text, 2, "failed")];
  render(<Messages user={owner} leads={[ada]} />);
  await box();
  await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent(shown));
  await screen.findByRole("button", { name: "Send" });
  expect(Boolean(screen.queryByRole("button", { name: "Send it again" }))).toBe(again);
});

test("an approved template that failed is not offered as ordinary words", async () => {
  server.chats.ada = [
    { ...row("a1", "outbound", "Hi Ada, we have openings this week.", 5, "failed"), type: "template" },
    { ...row("a2", "outbound", "See you at noon.", 4, "failed"), type: "text" },
    row("a3", "inbound", "Are you open on Friday?", 3),
  ];
  render(<Messages user={owner} leads={[ada]} />);
  await box();
  await screen.findAllByText(/couldn’t deliver this message/);
  const line = (words) => within(screen.getByRole("log")).getAllByRole("listitem").find((item) => item.textContent.includes(words));
  expect(line("openings this week")).toHaveTextContent(/Hi Ada, we have openings this week\.Template/);
  expect(within(line("openings this week")).queryByRole("button")).toBeNull();
  expect(within(line("See you at noon")).getByRole("button", { name: "Send it again" })).toBeEnabled();
});

test("what was written to one client stays with that client", async () => {
  server.chats.ben = [row("b1", "inbound", "Hello", 1)];
  render(<Messages user={owner} leads={[ada, ben]} />);
  await screen.findByRole("heading", { name: "Ben Example" });
  fireEvent.change(await box(), { target: { value: "For Ben" } });
  open("Ada Example");
  await screen.findByRole("heading", { name: "Ada Example" });
  expect(await box()).toHaveValue("");
  open("Ben Example");
  await screen.findByRole("heading", { name: "Ben Example" });
  expect(await box()).toHaveValue("For Ben");
});

describe("when Messages is left", () => {
  // Another page takes its place, as in the app: the notices stay.
  const App = ({ here }) => <NoticeProvider>{here ? <Messages user={owner} leads={[ben, ada]} /> : <h1>Today</h1>}</NoticeProvider>;
  const start = async (text) => {
    const view = render(<App here />);
    fireEvent.change(await box(), { target: { value: text } });
    const leave = () => view.rerender(<App />);
    const back = async () => { view.rerender(<App here />); return box(); };
    return { leave, back };
  };
  const late = () => {
    let settle;
    const wait = new Promise((resolve) => { settle = resolve; });
    const real = global.fetch;
    global.fetch = vi.fn((address, options) => (String(address).includes("/send") ? wait.then((fail) => (fail ? Promise.reject(new TypeError("Failed to fetch")) : real(address, options))) : real(address, options)));
    return (fail) => act(async () => { settle(fail); await new Promise((resolve) => setTimeout(resolve, 0)); });
  };

  test("what was written and not sent is there on return", async () => {
    const { leave, back } = await start("Half a thought");
    leave();
    expect(await back()).toHaveValue("Half a thought");
    expect(sessionStorage.length).toBe(0);
  });

  test("a message refused since is announced where the owner is, and its words are back in the box", async () => {
    server.answer = () => ({ httpStatus: 400, ok: false, error: "Rejected" });
    const { leave, back } = await start("Can you come at 3?");
    const answer = late();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    leave();
    await answer();
    expect(screen.getByText("The message to Ada was not sent. WhatsApp couldn’t send your message. Check the number and try again. Your words are still in Messages.")).toBeInTheDocument();
    expect(await back()).toHaveValue("Can you come at 3?");
  });

  test("a refusal that comes when the conversation is open again puts the words back there", async () => {
    server.answer = () => ({ httpStatus: 400, ok: false, error: "Rejected" });
    const { leave, back } = await start("Can you come at 3?");
    const answer = late();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    leave();
    fireEvent.change(await back(), { target: { value: "Or at 4?" } });
    await answer();
    expect(await box()).toHaveValue("Can you come at 3?\n\nOr at 4?");
  });

  test.each([["after", true], ["before", false]])("a message nobody can confirm, lost %s leaving, comes back with a warning", async (_when, first) => {
    const { leave, back } = await start("Running late");
    const answer = late();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    if (first) leave();
    await answer(true);
    if (!first) leave();
    expect(screen.queryAllByText("We couldn’t confirm the message to Ada. Check WhatsApp before trying again. Your words are still in Messages.")).toHaveLength(first ? 1 : 0);
    expect(await back()).toHaveValue("Running late");
    expect(screen.getByText("We couldn’t confirm the send. Check WhatsApp before trying again.")).toBeInTheDocument();
  });

  test("a message that went out says nothing and leaves nothing", async () => {
    const { leave, back } = await start("See you at 3");
    const answer = late();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    leave();
    await answer();
    expect(screen.queryByText(/The message to|couldn’t confirm/)).toBeNull();
    expect(await back()).toHaveValue("");
  });

  test("nothing is held once the owner has signed out", async () => {
    const { leave } = await start("Private words");
    dropHeldDrafts();
    leave();
    expect(sessionStorage.length).toBe(0);
    allowHeldDrafts();
  });
});

test("searching the list leaves the open conversation and its draft alone", async () => {
  render(<Messages user={owner} leads={[ada, ben]} />);
  fireEvent.change(await box(), { target: { value: "Half a reply" } });
  const search = screen.getByRole("searchbox", { name: "Search clients" });
  fireEvent.change(search, { target: { value: "ben" } });
  expect(screen.queryByRole("button", { name: /^Ada Example/ })).toBeNull();
  expect(screen.getByRole("heading", { name: "Ada Example" })).toBeInTheDocument();
  expect(await box()).toHaveValue("Half a reply");
  fireEvent.change(search, { target: { value: "nobody" } });
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(search).toHaveFocus();
  expect(screen.getByRole("button", { name: /^Ada Example/ })).toBeInTheDocument();
});

test("a day the client asks for can be put in the calendar once, from under their message", async () => {
  server.chats.ada = [row("a2", "inbound", "Tomorrow at 3pm is perfect", 1)];
  render(<Messages user={owner} leads={[ada]} />);
  expect(await screen.findByText(/Suggested booking/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Add to calendar" }));
  await waitFor(() => expect(screen.queryByText(/Suggested booking/)).toBeNull());
  const saved = global.fetch.mock.calls.filter(([url, options]) => String(url).includes("/api/appointments/") && options?.method === "POST");
  expect(saved).toHaveLength(1);
  expect(JSON.parse(saved[0][1].body)).toMatchObject({ lead_id: "ada", duration: 30, status: "scheduled", timezone: "UTC" });
  expect(server.sends).toHaveLength(0);
});

test("a booking from a message leaves the time zone to the server while the workspace's is unknown", async () => {
  server.zone = "";
  server.chats.ada = [row("a2", "inbound", "Tomorrow at 3pm is perfect", 1)];
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Add to calendar" }));
  await waitFor(() => expect(screen.queryByText(/Suggested booking/)).toBeNull());
  const saved = global.fetch.mock.calls.find(([url, options]) => String(url).includes("/api/appointments/") && options?.method === "POST");
  expect(JSON.parse(saved[1].body)).not.toHaveProperty("timezone");
});

test("Autofill keeps what was typed where it knows nothing better", async () => {
  server.chats = {};
  server.templates = [{ name: "appointment_reminder", language: "en", status: "APPROVED" }];
  server.body = "Hi {{1}}, this is {{2}}. Your appointment is on {{3}} at {{4}}.";
  render(<Messages user={owner} leads={[ada]} />);
  const date = await screen.findByLabelText("Appointment date");
  fireEvent.change(screen.getByLabelText("Client first name"), { target: { value: "" } });
  fireEvent.change(date, { target: { value: "Friday, June 5" } });
  fireEvent.click(screen.getByRole("button", { name: "Autofill" }));
  expect(screen.getByLabelText("Client first name")).toHaveValue("Ada");
  expect(date).toHaveValue("Friday, June 5");
});

test("a template shows what the client will receive and goes out with every field filled", async () => {
  server.chats = {};
  server.templates = [{ name: "appointment_reminder", language: "en", status: "APPROVED" }];
  server.body = "Hi {{1}}, this is {{2}}. Your appointment is on {{3}} at {{4}}.";
  render(<Messages user={owner} leads={[ada]} />);
  const date = await screen.findByLabelText("Appointment date");
  expect(screen.getByLabelText("Client first name")).toHaveValue("Ada");
  fireEvent.click(screen.getByRole("button", { name: "Send template" }));
  expect(screen.getByText(/This template needs 4 fields/)).toBeVisible();
  expect(date).toHaveFocus();
  expect(server.sends).toHaveLength(0);

  fireEvent.change(date, { target: { value: "Friday, June 5" } });
  fireEvent.change(screen.getByLabelText("Appointment time"), { target: { value: "3:00 PM" } });
  expect(screen.getByRole("region", { name: "Approved template" })).toHaveTextContent("Your appointment is on Friday, June 5 at 3:00 PM.");
  fireEvent.click(screen.getByRole("button", { name: "Send template" }));
  await waitFor(() => expect(server.sends).toHaveLength(1));
  expect(server.sends[0]).toMatchObject({ template_name: "appointment_reminder", template_params: ["Ada", "Riley Marsh", "Friday, June 5", "3:00 PM"] });
  expect(await screen.findByText(/You can write freely for 24 hours once Ada replies/)).toBeVisible();
});

test("a template with named placeholders reads as the client will get it, before and after it is sent", async () => {
  server.chats = {};
  server.templates = [{ name: "appointment_reminder", language: "en", status: "APPROVED" }];
  server.body = "Hi {{first_name}}, this is {{ sender }}. Your appointment is on {{day}} at {{hour}}.";
  server.paramKeys = ["first_name", "sender", "day", "hour"];
  render(<Messages user={owner} leads={[ada]} />);
  const [, , date, time] = await screen.findAllByRole("textbox", { name: /name|date|time|Field/ });
  fireEvent.change(date, { target: { value: "Friday, June 5" } });
  fireEvent.change(time, { target: { value: "3:00 PM" } });
  const words = "Hi Ada, this is Riley Marsh. Your appointment is on Friday, June 5 at 3:00 PM.";
  expect(screen.getByRole("region", { name: "Approved template" })).toHaveTextContent(words);
  fireEvent.click(screen.getByRole("button", { name: "Send template" }));
  expect(await within(await screen.findByRole("log")).findByText(words)).toBeVisible();
  expect(server.sends[0]).toMatchObject({ template_params: ["Ada", "Riley Marsh", "Friday, June 5", "3:00 PM"] });
});

test("a named placeholder is filled by its own name, and an unknown one is left to the owner", async () => {
  server.chats = {};
  server.templates = [{ name: "visit_reminder", language: "en", status: "APPROVED" }];
  server.body = "Hi {{first_name}}, your {{service}} at {{business_name}} is on {{ visit_day }} at {{visit_time}}. {{booking_link}} {{owner_name}}";
  server.paramKeys = ["first_name", "service", "business_name", "visit_day", "visit_time", "booking_link", "owner_name"];
  server.paramCount = 7;
  render(<Messages user={owner} leads={[{ ...ada, tags: ["VIP"] }]} />);
  await screen.findByLabelText("Client first name");
  const fields = within(screen.getByRole("group", { name: "Fill the required fields" })).getAllByRole("textbox");
  expect(fields.map((field) => [field.labels[0].textContent, field.value])).toEqual([
    ["Client first name", "Ada"], ["Service", ""], ["Business name", "Northside Hair"], ["Visit date", ""], ["Visit time", ""],
    ["Booking link", ""], ["Owner name", ""],
  ]);
  expect(fields[5]).not.toHaveAttribute("placeholder");
  expect(screen.getByRole("region", { name: "Approved template" }))
    .toHaveTextContent("Hi Ada, your Service at Northside Hair is on Visit date at Visit time. Booking link Owner name");
});

test("a send the server answers with a coded failure is never offered as a plain retry", async () => {
  server.answer = () => ({ httpStatus: 500, error: "Service temporarily unavailable", code: 2 });
  render(<Messages user={owner} leads={[ada]} />);
  fireEvent.change(await box(), { target: { value: "Noon works" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(/We couldn’t confirm the send/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a template sent from anywhere is shown as the client read it", () => {
  pushTemplateRenderCache(owner.email, "ada", "See you Friday at 3");
  const thread = normalizeThreadMessages([
    row("t1", "outbound", "[template:reminder] Hi Ada, see you Monday.", 5),
    row("t2", "outbound", "[template:reminder]", 4),
  ], owner.email, "ada");
  expect(thread.map((item) => item.text)).toEqual(["Hi Ada, see you Monday.", "See you Friday at 3"]);
});

test("a client who does not want emails is offered a call or a text, not an email or a draft of one", async () => {
  server.health = { graph_ok: false };
  const props = { user: owner, onDraftFollowUp: vi.fn() };
  const { rerender } = render(<Messages {...props} leads={[{ ...ada, email_opt_out: true }]} />);
  expect(await screen.findByRole("link", { name: "Text Ada" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Call Ada" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Email Ada" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Draft in AI Studio" })).toBeNull();
  expect(screen.getByText("Email is not offered because Ada does not want your emails.")).toBeVisible();

  rerender(<Messages {...props} leads={[{ ...ada, phone: "", email_consent_status: "withdrawn" }]} />);
  expect(await screen.findByRole("heading", { name: "WhatsApp isn’t connected" })).toBeVisible();
  expect(screen.queryByText(/There is no phone number or email/)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

test("on a phone the list says when the conversations could not be loaded, until they are", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ matches: query === "(max-width: 999px)", addEventListener() {}, removeEventListener() {} });
  try {
    server.listFails = true;
    render(<Messages user={owner} leads={[ada, ben]} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t load your WhatsApp messages.");
    server.listFails = false;
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /^Ada Example/ })).toHaveTextContent("Is it still at noon?");
  } finally {
    window.matchMedia = matchMedia;
    vi.useRealTimers();
  }
});

test("a client is found by a name typed without its accents", async () => {
  render(<Messages user={owner} leads={[ada, { ...ben, name: "Benoît Bélanger" }]} />);
  fireEvent.change(await screen.findByRole("searchbox", { name: "Search clients" }), { target: { value: "belanger" } });
  expect(screen.getByRole("button", { name: /^Benoît Bélanger/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Ada Example/ })).toBeNull();
});

test("what a search of the clients finds is said aloud", async () => {
  render(<Messages user={owner} leads={[ada, ben]} />);
  const field = await screen.findByRole("searchbox", { name: "Search clients" });
  await screen.findByRole("button", { name: /^Ada Example/ });
  // The line is there before its words: one that arrives with them is not read.
  const said = within(screen.getByRole("region", { name: "Clients" })).getByRole("status");
  const saidFor = (value) => {
    fireEvent.change(field, { target: { value } });
    return said.textContent;
  };
  expect(saidFor("example")).toBe("2 clients found.");
  expect(saidFor("ada")).toBe("1 client found.");
  expect(saidFor("zz")).toBe("No matching clients.");
  expect(saidFor("")).toBe("");
});

test("a phone number is written the same way however it was saved", async () => {
  server.chats = {};
  render(<Messages user={owner} leads={[{ ...ada, phone: "4165550101" }, ben]} />);
  expect(await screen.findByRole("button", { name: /^Ada Example/ })).toHaveTextContent("(416) 555-0101");
  expect(screen.getByRole("button", { name: /^Ben Example/ })).toHaveTextContent("(416) 555-0102");
});

test("a phone saved as a number opens like any other", async () => {
  render(<Messages user={owner} leads={[{ ...ada, phone: 14165550101 }]} />);
  expect(await box()).toBeInTheDocument();
  expect(await screen.findByRole("log")).toHaveTextContent("Is it still at noon?");
});

test("a client whose first visit is still ahead is shown with it", async () => {
  const day = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
  server.bookings = [{ id: "v1", lead_id: "ada", appointment_time: `${day}T12:00:00Z`, status: "scheduled" }];
  render(<Messages user={owner} leads={[ada]} />);
  expect(await screen.findByText("First visit")).toBeVisible();
});

test("a client who opted out is offered the other ways only", async () => {
  render(<Messages user={owner} leads={[{ ...ada, wa_opt_out: true }]} />);
  expect(await screen.findByRole("heading", { name: "This client can’t receive WhatsApp messages" })).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  expect(screen.getByRole("link", { name: "Call Ada" })).toHaveAttribute("href", "tel:+14165550101");
  screen.getAllByRole("link").forEach((link) => expect(link).not.toHaveClass("primary"));
});

test("a STOP closes the message box and a START opens it, without reloading the page", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    server.permission = { wa_opt_out: false, wa_opt_out_number: "" };
    render(<Messages user={owner} leads={[ada]} />);
    await box();
    server.permission = { wa_opt_out: true, wa_opt_out_number: "14165550101" };
    server.chats.ada = [...server.chats.ada, row("a3", "inbound", "STOP", 0)];
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(screen.getByRole("heading", { name: "This client can’t receive WhatsApp messages" })).toBeVisible();
    expect(screen.queryByPlaceholderText("Type a message")).toBeNull();
    server.permission = { wa_opt_out: false, wa_opt_out_number: "14165550101" };
    server.chats.ada = [...server.chats.ada, row("a4", "inbound", "START", 0)];
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(screen.queryByRole("heading", { name: "This client can’t receive WhatsApp messages" })).toBeNull();
    expect(screen.getByPlaceholderText("Type a message")).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test("whoever is writing when a STOP arrives is taken to the messages, not the top of the page", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    server.permission = { wa_opt_out: false, wa_opt_out_number: "" };
    render(<Messages user={owner} leads={[ada]} />);
    const writing = await box();
    act(() => writing.focus());
    fireEvent.change(writing, { target: { value: "half a message" } });
    server.permission = { wa_opt_out: true, wa_opt_out_number: "14165550101" };
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(writing).not.toBeInTheDocument();
    const messages = screen.getByRole("region", { name: "Messages with Ada" });
    expect(messages).toHaveFocus();
    server.permission = { wa_opt_out: false, wa_opt_out_number: "14165550101" };
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await box()).toHaveValue("half a message");
    expect(messages).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

test("a client without a number or email says what is missing", async () => {
  render(<Messages user={owner} leads={[{ id: "cy", name: "Cy Example" }]} />);
  expect(await screen.findByRole("heading", { name: "No WhatsApp number for this client" })).toBeVisible();
  expect(screen.getByText(/There is no phone number or email for Cy yet/)).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
});

test("the count of clients found is heard, and does not make the page longer than the window", async () => {
  render(<Messages user={owner} leads={[ada, ben]} />);
  fireEvent.change(await screen.findByLabelText("Search clients"), { target: { value: "ada" } });
  expect(screen.getByText("1 client found.")).toHaveAttribute("role", "status");
  // It is hidden by position, so the list that scrolls has to be what it is placed in.
  const styles = fs.readFileSync("src/components/Messages.css", "utf8");
  expect(styles).toMatch(/\.msg-clients-scroll \{(?=[^}]*position: relative)[^}]*overflow-y: auto/);
});

test("the client's name opens their details only when the page can", async () => {
  const onOpenClient = vi.fn();
  const { rerender } = render(<Messages user={owner} leads={[ada]} />);
  const heading = await screen.findByRole("heading", { name: "Ada Example" });
  expect(within(heading).queryByRole("button")).toBeNull();
  rerender(<Messages user={owner} leads={[ada]} onOpenClient={onOpenClient} />);
  fireEvent.click(within(screen.getByRole("heading", { name: "Ada Example" })).getByRole("button"));
  expect(onOpenClient).toHaveBeenCalledWith(ada);
});

test("clients that are loading or could not be loaded are not shown as none", () => {
  const reload = vi.fn();
  const { rerender } = render(<Messages user={owner} leads={[]} clientFeed={{ loading: true, ready: false, error: "", reload }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading clients");
  rerender(<Messages user={owner} leads={[]} clientFeed={{ loading: false, ready: false, error: "x", reload }} />);
  fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
  expect(reload).toHaveBeenCalledTimes(1);
});

test("a day in a message counts from when it was written", () => {
  const found = parseApptFromText("Tomorrow at 3pm works", "UTC", "2026-03-10T12:00:00Z");
  expect(found).toMatchObject({ date: "2026-03-11", time: "15:00" });
});

test("the fields of a reminder are read as a day and a time, not the business twice", () => {
  expect(inferParamKindsFromBody("Hi {{1}}, this is {{2}}. Your appointment is on {{3}} at {{4}}.", 4)).toEqual(["lead_name", "user_name", "date", "time"]);
  expect(inferParamKindsFromBody("Hi {{1}}, this is {{2}} at {{3}}.", 3)).toEqual(["lead_name", "user_name", "business"]);
});

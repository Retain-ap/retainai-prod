import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AiPromptsDashboard from "./AiPromptsDashboard";
import sendAiEmail from "./aiEmail";
import { NoticeProvider } from "./Notices";
import { heldDraftScope, holdDraft } from "../businessProfile";

beforeEach(() => sessionStorage.clear());

const lead = { email_consent_status: "confirmed", id: "lead-1", name: "Jordan", email: "jordan@example.com" };

function prepareDraft(onSendAIPromptEmail) {
  render(
    <AiPromptsDashboard
      leads={[lead]}
      user={{ email: "owner@example.com", business: "Acme" }}
      onSendAIPromptEmail={onSendAIPromptEmail}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
  fireEvent.change(
    screen.getByPlaceholderText("Your generated message will appear here. You can also write your own."),
    { target: { value: "Thanks for visiting us." } }
  );
  fireEvent.click(screen.getByRole("button", { name: /Send email/ }));
}

test("does not report success when the delivery callback resolves false", async () => {
  const send = vi.fn().mockResolvedValue(false);
  prepareDraft(send);

  expect(await screen.findByText("Message could not be sent.")).toBeInTheDocument();
  expect(screen.queryByText("Message sent successfully.")).not.toBeInTheDocument();
});

test("holds an unconfirmed manual contact while allowing its draft to be edited", () => {
  const send = vi.fn();
  render(<AiPromptsDashboard leads={[{ ...lead, email_consent_status: "unknown" }]} user={{ email: "owner@example.com" }} onSendAIPromptEmail={send} />);
  fireEvent.click(screen.getByText(lead.name));
  fireEvent.change(screen.getByPlaceholderText(/Your generated message/), { target: { value: "Draft only" } });
  expect(screen.getByRole("button", { name: /Send email/ })).toBeDisabled();
  expect(screen.getByText(/Record marketing email permission/)).toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

test("uses the selected address's permission when earlier contacts have no ID", () => {
  const contacts = [
    { name: "Robin", email: "robin@example.test", email_consent_status: "confirmed" },
    { name: "Alex", email: "alex@example.test", email_consent_status: "unknown" },
  ];
  render(<AiPromptsDashboard leads={contacts} user={{ business: "Example" }} />);
  fireEvent.click(screen.getByRole("button", { name: /Alex/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Message draft" }), { target: { value: "A draft" } });
  expect(screen.getByRole("button", { name: /Alex/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /Robin/ })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: /Send email/ })).toBeDisabled();
});

test("reports success only after the delivery callback confirms success", async () => {
  const send = vi.fn().mockResolvedValue(true);
  prepareDraft(send);

  expect(await screen.findByText("Message sent successfully.")).toBeInTheDocument();
  await waitFor(() => expect(send).toHaveBeenCalledWith(
    lead,
    "Thanks for visiting us.",
    "Checking in, Jordan",
    "followup"
  ));
});

test("shows progress on the send action and leaves the generate action correctly labelled", async () => {
  let finish;
  const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  prepareDraft(send);
  const sending = screen.getByRole("button", { name: "Sending…" });
  expect(sending).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: "Generate another version" })).toBeInTheDocument();
  fireEvent.click(sending);
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => finish(true));
  expect(screen.getByText("Message sent successfully.")).toHaveAttribute("role", "status");
});

test("keeps the draft on clipboard denial and confirms a successful retry", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    render(<AiPromptsDashboard leads={[lead]} user={{ business: "Example Studio" }} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    const draft = screen.getByRole("textbox", { name: "Message draft" });
    fireEvent.change(draft, { target: { value: "A fictional appointment" } });
    const copy = screen.getByRole("button", { name: "Copy", exact: true });
    fireEvent.click(copy);
    expect(await screen.findByRole("alert")).toHaveTextContent("copy it manually");
    expect(draft).toHaveValue("A fictional appointment");
    fireEvent.click(copy);
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByText("Copied to clipboard.")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(writeText).toHaveBeenLastCalledWith("A fictional appointment");
  } finally {
    if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
    else delete navigator.clipboard;
  }
});

describe("business name required before customer messages", () => {
  const refusal = {
    ok: false,
    code: "business_profile_required",
    settings_path: "/app?tab=profile",
    error: "Add your business name in Settings before creating or sending client messages.",
  };
  const owner = { email: "owner@example.com" };
  const ownerScope = () => heldDraftScope("ai-studio", owner, "lead-1");
  const draftBox = () => screen.getByPlaceholderText("Your generated message will appear here. You can also write your own.");
  const holdFor = (user, fields = {}) => holdDraft(heldDraftScope("ai-studio", user, "lead-1"), {
    leadId: "lead-1", playbook: "reengage", tone: "Concise", length: "Short", context: "Visited in May.", draft: "Held words.", ...fields,
  });

  afterEach(() => {
    sessionStorage.clear();
    delete global.fetch;
  });

  test("a refused send keeps the draft, clears Sending… and holds the draft for this account", async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error(refusal.error), { code: refusal.code }));
    const openSettings = vi.fn();
    render(<AiPromptsDashboard leads={[lead]} user={owner} onSendAIPromptEmail={send} onOpenBusinessSettings={openSettings} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.change(draftBox(), { target: { value: "Thanks for visiting us." } });
    fireEvent.click(screen.getByRole("button", { name: /Send email/ }));

    const action = await screen.findByRole("link", { name: "Add business name in Settings" });
    expect(screen.getByRole("alert")).toHaveTextContent(refusal.error);
    expect(action).toHaveAttribute("href", "/app?tab=profile");
    expect(draftBox()).toHaveValue("Thanks for visiting us.");
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
    expect(screen.queryByText("Message sent successfully.")).not.toBeInTheDocument();

    fireEvent.click(action);
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(Object.keys(sessionStorage)).toEqual([ownerScope()]);
    expect(JSON.parse(sessionStorage.getItem(ownerScope()))).toMatchObject({ leadId: "lead-1", draft: "Thanks for visiting us." });
  });

  test("a draft edited after the refusal is held as last typed", async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error(refusal.error), { code: refusal.code }));
    render(<AiPromptsDashboard leads={[lead]} user={owner} onSendAIPromptEmail={send} onOpenBusinessSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.change(draftBox(), { target: { value: "First words" } });
    fireEvent.click(screen.getByRole("button", { name: /Send email/ }));
    const action = await screen.findByRole("link", { name: "Add business name in Settings" });
    fireEvent.change(draftBox(), { target: { value: "First words, then an edit" } });
    fireEvent.click(action);
    expect(JSON.parse(sessionStorage.getItem(ownerScope()))).toMatchObject({ draft: "First words, then an edit" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("a 4500-character draft survives Settings whole, and the box allows the 5000 the send accepts", async () => {
    const long = "Thank you for visiting. ".repeat(187) + "Thanks again";
    expect(long).toHaveLength(4500);
    const send = vi.fn().mockRejectedValue(Object.assign(new Error(refusal.error), { code: refusal.code }));
    const { unmount } = render(<AiPromptsDashboard leads={[lead]} user={owner} onSendAIPromptEmail={send} onOpenBusinessSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    expect(draftBox()).toHaveAttribute("maxLength", "5000");
    fireEvent.change(draftBox(), { target: { value: long } });
    expect(screen.getByText("4500/5000")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Send email/ }));
    fireEvent.click(await screen.findByRole("link", { name: "Add business name in Settings" }));
    expect(send).toHaveBeenCalledWith(lead, long.trim(), "Checking in, Jordan", "followup");
    unmount();

    render(<AiPromptsDashboard leads={[lead]} user={owner} />);
    expect((await screen.findByText("Writing for")) && draftBox()).toHaveValue(long);
    expect(sessionStorage.getItem(ownerScope())).toBeNull();
  });

  test("a draft over the send limit is refused visibly instead of being cut short", async () => {
    const send = vi.fn();
    render(<AiPromptsDashboard leads={[lead]} user={owner} onSendAIPromptEmail={send} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.change(draftBox(), { target: { value: "x".repeat(5001) } });
    fireEvent.click(screen.getByRole("button", { name: /Send email/ }));
    expect(await screen.findByText("Shorten the message to 5000 characters or fewer before sending.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    expect(draftBox().value).toHaveLength(5001);
  });

  test("a refused draft request shows the Settings action and leaves an existing draft alone", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => refusal });
    render(<AiPromptsDashboard leads={[lead]} user={owner} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.change(draftBox(), { target: { value: "My own words." } });
    fireEvent.click(screen.getByRole("button", { name: /Generate another version/ }));

    expect(await screen.findByRole("link", { name: "Add business name in Settings" })).toHaveAttribute("href", "/app?tab=profile");
    expect(draftBox()).toHaveValue("My own words.");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test("other errors do not show the Settings action", async () => {
    const send = vi.fn().mockRejectedValue(new Error("Message could not be sent."));
    prepareDraft(send);
    expect(await screen.findByText("Message could not be sent.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add business name in Settings" })).not.toBeInTheDocument();
  });

  test("a held draft waits for customers to load, then returns once and is removed", async () => {
    holdFor(owner);
    const { rerender } = render(<AiPromptsDashboard leads={[]} user={owner} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(sessionStorage.getItem(ownerScope())).not.toBeNull();

    rerender(<AiPromptsDashboard leads={[lead]} user={owner} />);
    expect(await screen.findByDisplayValue("Held words.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Visited in May.")).toBeInTheDocument();
    expect(screen.getByText("Writing for")).toBeInTheDocument();
    expect(sessionStorage.getItem(ownerScope())).toBeNull();
  });

  test.each([
    ["another person", { email: "other@example.com" }],
    ["the same person in another workspace", { email: "owner@example.com", org_id: "second@example.com" }],
    ["an unknown account", {}],
  ])("%s never receives a held draft for the same customer id", async (_label, other) => {
    holdFor(owner);
    render(<AiPromptsDashboard leads={[lead]} user={other} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(screen.queryByDisplayValue("Held words.")).not.toBeInTheDocument();
    expect(screen.queryByText("Writing for")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(ownerScope())).not.toBeNull();
  });

  test("an unknown account holds nothing", async () => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error(refusal.error), { code: refusal.code }));
    render(<AiPromptsDashboard leads={[lead]} user={{}} onSendAIPromptEmail={send} onOpenBusinessSettings={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.change(draftBox(), { target: { value: "Private words." } });
    fireEvent.click(screen.getByRole("button", { name: /Send email/ }));
    fireEvent.click(await screen.findByRole("link", { name: "Add business name in Settings" }));
    expect(sessionStorage.length).toBe(0);
  });
});

describe("opening from the rebooking list", () => {
  afterEach(() => {
    sessionStorage.clear();
    delete global.fetch;
  });

  test("selects the customer with the follow-up playbook and factual context, and generates or sends nothing", async () => {
    global.fetch = vi.fn();
    const applied = vi.fn();
    const send = vi.fn();
    render(<AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} onSendAIPromptEmail={send}
      initialFocus={{ leadId: "lead-1", playbook: "followup", context: "Due to rebook: last completed visit Oct 1; usually every 30 days." }} onFocusApplied={applied} />);
    expect(await screen.findByText("Writing for")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Due to rebook: last completed visit Oct 1; usually every 30 days.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Follow-up/ })).toHaveClass("active");
    expect(applied).toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test("a focus request for a customer who is gone is cleared without selecting anyone", async () => {
    const applied = vi.fn();
    render(<AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} initialFocus={{ leadId: "gone", playbook: "followup", context: "x" }} onFocusApplied={applied} />);
    await waitFor(() => expect(applied).toHaveBeenCalled());
    expect(screen.queryByText("Writing for")).not.toBeInTheDocument();
  });

  test("an explicit focus leaves a held business-name draft stored for later", async () => {
    holdDraft(heldDraftScope("ai-studio", { email: "owner@example.com" }), { leadId: "lead-1", draft: "Held words.", playbook: "reengage" });
    render(<AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} initialFocus={{ leadId: "lead-1", playbook: "followup", context: "Due to rebook." }} onFocusApplied={vi.fn()} />);
    expect(await screen.findByDisplayValue("Due to rebook.")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Held words.")).not.toBeInTheDocument();
    expect(sessionStorage.getItem(heldDraftScope("ai-studio", { email: "owner@example.com" }))).not.toBeNull();
  });
});

describe("opening from the rebooking list with the dashboard clearing the request", () => {
  afterEach(() => sessionStorage.clear());

  function Host({ focus }) {
    // Mirrors CrmDashboard: the request is cleared once AI Studio applies it.
    const [initialFocus, setInitialFocus] = React.useState(focus);
    return <AiPromptsDashboard leads={[lead, { id: "lead-2", name: "Riley", email: "riley@example.com" }]} user={{ email: "owner@example.com" }}
      initialFocus={initialFocus} onFocusApplied={() => setInitialFocus(null)} />;
  }

  test("an older held draft never replaces the customer and context just requested", async () => {
    const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
    holdDraft(scope, { leadId: "lead-2", draft: "Older held words.", context: "Older context", playbook: "reengage" });
    render(<Host focus={{ leadId: "lead-1", playbook: "followup", context: "Due to rebook: last completed visit Oct 1." }} />);
    expect(await screen.findByDisplayValue("Due to rebook: last completed visit Oct 1.")).toBeInTheDocument();
    // Let the cleared request re-run every effect.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(screen.getByDisplayValue("Due to rebook: last completed visit Oct 1.")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Older held words.")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("Older context")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Follow-up/ })).toHaveClass("active");
    expect(sessionStorage.getItem(scope)).not.toBeNull();
  });

  test("without a request, a held draft is still restored as before", async () => {
    const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
    holdDraft(scope, { leadId: "lead-2", draft: "Held words.", playbook: "reengage" });
    render(<Host focus={null} />);
    expect(await screen.findByDisplayValue("Held words.")).toBeInTheDocument();
  });
});

test("a request for a customer who was removed shows that, and an unrelated held draft does not appear", async () => {
  const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
  holdDraft(scope, { leadId: "lead-1", draft: "Unrelated held words.", playbook: "reengage" });
  function Host() {
    const [initialFocus, setInitialFocus] = React.useState({ leadId: "deleted-customer", playbook: "followup", context: "Due to rebook." });
    return <AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} initialFocus={initialFocus} onFocusApplied={() => setInitialFocus(null)} />;
  }
  render(<Host />);
  expect(await screen.findByRole("heading", { name: "That client is no longer in your client list" })).toBeInTheDocument();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.queryByText("Writing for")).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue("Unrelated held words.")).not.toBeInTheDocument();
  expect(sessionStorage.getItem(scope)).not.toBeNull();
  // Choosing a customer clears the notice.
  fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
  expect(screen.queryByText("That client is no longer in your client list")).not.toBeInTheDocument();
  sessionStorage.clear();
});

test("empty studio and empty search each offer a way forward", () => {
  const open = vi.fn();
  const {rerender} = render(<AiPromptsDashboard onClients={open} />);
  fireEvent.click(screen.getByRole("button",{name:"Open clients"}));
  expect(open).toHaveBeenCalled();
  rerender(<AiPromptsDashboard leads={[lead]} />);
  fireEvent.change(screen.getByRole("textbox",{name:/Search/}),{target:{value:"xyz"}});
  fireEvent.click(screen.getByRole("button",{name:"Clear search"}));
  expect(screen.getByText("Jordan")).toBeInTheDocument();
  expect(screen.getByRole("textbox",{name:/Search/})).toHaveFocus();
});

test("Show more takes the keyboard to the first client it brought", () => {
  render(<AiPromptsDashboard leads={Array.from({ length: 45 }, (_, index) => ({ ...lead, id: `lead-${index}`, name: `Client ${index + 1}`, email: `client${index + 1}@example.com` }))} />);
  const shown = screen.getAllByRole("button", { name: /^Client / });
  const more = screen.getByRole("button", { name: "Show more" });
  more.focus();
  fireEvent.click(more);
  expect(more).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /^Client / })[shown.length]).toHaveFocus();
});

test("what a search of the clients finds is said aloud", () => {
  render(<AiPromptsDashboard leads={[lead, { ...lead, id: "lead-2", name: "Jo", email: "jo@example.com" }]} />);
  // The line is there before its words: one that arrives with them is not read.
  const said = screen.getByRole("status");
  const search = (value) => fireEvent.change(screen.getByRole("textbox", { name: /Search/ }), { target: { value } });
  expect(said).toBeEmptyDOMElement();
  search("jo");
  expect(said).toHaveTextContent("2 clients found.");
  search("jordan");
  expect(said).toHaveTextContent("1 client found.");
  search("zz");
  expect(said).toHaveTextContent("No matching clients.");
  search("");
  expect(said).toBeEmptyDOMElement();
});

describe("with the clients' visits", () => {
  const DAY = 86400e3;
  const day = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
  const visit = (id, email, ago) => ({ id: `${id}-${ago}`, lead_id: id, lead_email: email, status: "completed", appointment_time: `${day(ago)}T12:00:00Z` });
  const early = { ...lead, id: "early", name: "Early Bird", email: "early@example.test" };
  const late = { ...lead, id: "late", name: "Late Comer", email: "late@example.test", email_consent_status: "unknown" };
  const visits = [130, 100, 70].map((ago) => visit("late", late.email, ago)).concat([62, 32, 2].map((ago) => visit("early", early.email, ago)));
  const show = (props) => render(<AiPromptsDashboard leads={[early, late]} appointments={visits} timeZone="UTC" user={{ email: "owner@example.com", business: "Acme" }} {...props} />);

  test("the client longest past their usual visit is first, and the letter starts from those dates", () => {
    show();
    const rows = screen.getAllByRole("button", { pressed: false }).map((row) => row.textContent);
    expect(rows[0]).toMatch(/^Late Comer.*days late$/);
    expect(rows[1]).toMatch(/^Early Bird/);
    fireEvent.click(screen.getByRole("button", { name: /Late Comer/ }));
    expect(screen.getByLabelText("Extra context").value).toMatch(/^Due to rebook: last completed visit/);
    expect(screen.getByRole("textbox", { name: "Message draft" })).toHaveValue("");
  });

  test("the list waits for the first bookings, and lists plain names if they fail", () => {
    const props = { leads: [early, late], timeZone: "UTC", user: { email: "owner@example.com" } };
    const { rerender } = render(<AiPromptsDashboard {...props} appointments={[]} appointmentFeed={{ loading: true }} />);
    expect(screen.getByText("Loading bookings…")).toBeInTheDocument();
    expect(screen.queryByText("Early Bird")).toBeNull();
    rerender(<AiPromptsDashboard {...props} appointments={[]} appointmentFeed={{ error: "x" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not refresh bookings.");
    expect(screen.getByText("Early Bird")).toBeInTheDocument();
    rerender(<AiPromptsDashboard {...props} appointments={visits} appointmentFeed={{ updated: Date.now() }} />);
    expect(screen.getAllByRole("button", { pressed: false })[0]).toHaveTextContent("Late Comer");
  });

  const first = { ...lead, id: "first", name: "First Timer", email: "first@example.test" };
  const ahead = { id: "ahead", lead_id: "first", lead_email: first.email, status: "scheduled", appointment_time: `${day(-9)}T12:00:00Z` };

  test("someone whose first visit is still ahead is shown as booked, in the list and in the letter", () => {
    show({ leads: [first], appointments: [ahead] });
    const row = screen.getByRole("button", { name: /First Timer/ });
    expect(row).toHaveTextContent(/Booked \w+ \d+$/);
    fireEvent.click(row);
    expect(screen.queryByText("No completed visits recorded.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Extra context").value).toMatch(/^Next visit already booked for \w+ \d+\.$/);
  });

  test("the dates filled in for a follow-up do not go into a birthday or an apology", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ prompt: "A generated draft." }) });
    show();
    fireEvent.click(screen.getByRole("button", { name: /Late Comer/ }));
    const box = screen.getByLabelText("Extra context");
    const dates = box.value;
    fireEvent.click(screen.getByRole("button", { name: "Birthday" }));
    expect(box).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Apology" }));
    fireEvent.click(screen.getByRole("button", { name: "Create message" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message draft" })).toHaveValue("A generated draft."));
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({ promptType: "apology", additionalContext: "" });
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(box).toHaveValue(dates);
  });

  test("dates nobody typed are not kept as unsent work", () => {
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: /Late Comer/ }));
    view.unmount();
    expect(sessionStorage).toHaveLength(0);
  });

  test("a client without recorded permission can be opened from the letter, and nothing is sent", () => {
    const onOpenClient = vi.fn();
    const send = vi.fn();
    show({ onOpenClient, onSendAIPromptEmail: send });
    fireEvent.click(screen.getByRole("button", { name: /Late Comer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open client" }));
    expect(onOpenClient).toHaveBeenCalledWith(late);
    expect(send).not.toHaveBeenCalled();
  });
});

test("the same words are sent once; editing them makes a new message", async () => {
  const send = vi.fn().mockResolvedValue(true);
  prepareDraft(send);
  const sent = await screen.findByRole("button", { name: "Email sent" });
  fireEvent.click(sent);
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByRole("textbox", { name: "Message draft" }), { target: { value: "One more thing." } });
  fireEvent.click(screen.getByRole("button", { name: "Send email" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
});

test("choosing another kind of message keeps the extra context", () => {
  render(<AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} />);
  fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
  fireEvent.change(screen.getByLabelText("Extra context"), { target: { value: "Asked about March." } });
  fireEvent.click(screen.getByRole("button", { name: "Birthday" }));
  expect(screen.getByLabelText("Extra context")).toHaveValue("Asked about March.");
  expect(screen.getByText("Happy birthday, Jordan!")).toBeInTheDocument();
});

test("a new version can be taken back for the words it replaced", async () => {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ prompt: "A generated draft." }) });
  render(<NoticeProvider><AiPromptsDashboard leads={[lead]} user={{ email: "owner@example.com" }} /></NoticeProvider>);
  fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
  const box = screen.getByRole("textbox", { name: "Message draft" });
  fireEvent.change(box, { target: { value: "My own words." } });
  fireEvent.click(screen.getByRole("button", { name: "Generate another version" }));
  await waitFor(() => expect(box).toHaveValue("A generated draft."));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(box).toHaveValue("My own words."));
});

test("choosing another client starts from the whole list again", () => {
  render(<AiPromptsDashboard leads={[lead, { ...lead, id: "lead-2", name: "Sam", email: "sam@example.com" }]} user={{ email: "owner@example.com" }} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search clients" }), { target: { value: "jor" } });
  fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
  fireEvent.click(screen.getByRole("button", { name: "Choose another client" }));
  expect(screen.getByRole("button", { name: /Sam/ })).toBeInTheDocument();
});

describe("a letter and the screens around it", () => {
  const dana = { ...lead, id: "lead-2", name: "Dana", email: "dana@example.com" };
  const studio = (props) => <NoticeProvider><AiPromptsDashboard leads={[lead, dana]} user={{ email: "owner@example.com" }} {...props} /></NoticeProvider>;
  const elsewhere = <NoticeProvider><p>Another screen</p></NoticeProvider>;
  const box = () => screen.getByRole("textbox", { name: "Message draft" });
  const write = (name, words) => {
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.change(box(), { target: { value: words } });
  };
  const said = (text) => waitFor(() => expect(screen.getAllByRole("status").some((item) => item.textContent.includes(text))).toBe(true));

  test("what was written is still there after a visit to another screen, and goes once it is sent", async () => {
    const send = vi.fn().mockResolvedValue(true);
    const { rerender } = render(studio());
    write(/Jordan/, "See you in March?");
    rerender(elsewhere);
    rerender(studio({ onSendAIPromptEmail: send }));
    expect(box()).toHaveValue("See you in March?");
    expect(screen.getByRole("heading", { name: "Writing for Jordan" })).toBeInTheDocument();
    await said("What you wrote for Jordan is still here.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    await screen.findByRole("button", { name: "Email sent" });
    rerender(elsewhere);
    rerender(studio());
    expect(screen.queryByRole("textbox", { name: "Message draft" })).not.toBeInTheDocument();
  });

  test("what was written is still there after a reload", () => {
    render(studio());
    write(/Jordan/, "See you in March?");
    window.dispatchEvent(new Event("pagehide"));
    expect(JSON.parse(sessionStorage.getItem(sessionStorage.key(0)))).toMatchObject({ leadId: "lead-1", draft: "See you in March?" });
  });

  test("a draft that arrives after Undo stays out of the letter that came back", async () => {
    let answer;
    global.fetch = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    render(studio());
    write(/Jordan/, "For Jordan only.");
    fireEvent.click(screen.getByRole("button", { name: /Dana/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create message" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(box()).toHaveValue("For Jordan only."));
    expect(screen.getByRole("button", { name: "Generate another version" })).toHaveAttribute("aria-disabled", "false");
    await act(async () => answer({ ok: true, status: 200, json: async () => ({ prompt: "For Dana only." }) }));
    expect(box()).toHaveValue("For Jordan only.");
    expect(screen.getByRole("heading", { name: "Writing for Jordan" })).toBeInTheDocument();
  });

  test("a send that ends after the owner left says how it went, and a failed one is kept", async () => {
    let finish;
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { rerender } = render(studio({ onSendAIPromptEmail: send }));
    write(/Dana/, "First words.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    rerender(elsewhere);
    expect(sessionStorage).toHaveLength(0);
    await act(async () => finish(true));
    await said("Message sent to Dana.");
    expect(sessionStorage).toHaveLength(0);

    rerender(studio({ onSendAIPromptEmail: send }));
    write(/Dana/, "Second words.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    rerender(elsewhere);
    await act(async () => finish(false));
    expect(screen.getByText("The message to Dana was not sent. It is kept in AI Studio.")).toBeInTheDocument();
    rerender(studio());
    expect(box()).toHaveValue("Second words.");
  });

  test("a draft kept for one client never takes the place of the client chosen since", async () => {
    let finish;
    let answer;
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    global.fetch = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const { rerender } = render(studio({ onSendAIPromptEmail: send }));
    write(/Jordan/, "For Jordan only.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    rerender(elsewhere);
    rerender(studio({ onSendAIPromptEmail: send }));
    fireEvent.click(screen.getByRole("button", { name: /Dana/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create message" }));
    await act(async () => finish(false));
    // The client list is read again while the message for Dana is being written.
    rerender(studio({ onSendAIPromptEmail: send, leads: [{ ...lead }, { ...dana }] }));
    expect(screen.getByRole("heading", { name: "Writing for Dana" })).toBeInTheDocument();
    await act(async () => answer({ ok: true, status: 200, json: async () => ({ prompt: "For Dana only." }) }));
    expect(screen.getByRole("heading", { name: "Writing for Dana" })).toBeInTheDocument();
    expect(box()).toHaveValue("For Dana only.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ id: "lead-2", email: "dana@example.com" }), "For Dana only.", "Checking in, Dana", "followup");
    // Jordan's words are still kept for later.
    expect(JSON.parse(sessionStorage.getItem(sessionStorage.key(0)))).toMatchObject({ leadId: "lead-1", draft: "For Jordan only." });
    await act(async () => finish(true));
    fireEvent.click(screen.getByRole("button", { name: "Choose another client" }));
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    expect(screen.getByRole("heading", { name: "Writing for Jordan" })).toBeInTheDocument();
    expect(box()).toHaveValue("For Jordan only.");
    expect(sessionStorage).toHaveLength(0);
  });

  test("a send without an answer is not called a failure, and the same words sent again are the same send", async () => {
    global.fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: false, status: 504, json: async () => { throw new SyntaxError("not JSON"); } })
      .mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({ ok: false, sent: false, error: "This email was refused." }) })
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, sent: true }) });
    const keys = () => global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).idempotency_key);
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    const unknown = "We could not confirm that this email was sent. Check Notifications before you send it again. The same words will not go out twice.";
    const { unmount } = render(studio());
    write(/Jordan/, "Hello.");
    press();
    expect(await screen.findByRole("alert")).toHaveTextContent(unknown);
    // Another screen or a reload in between changes nothing.
    unmount();
    render(studio());
    expect(box()).toHaveValue("Hello.");
    press();
    expect(await screen.findByRole("alert")).toHaveTextContent(unknown);
    press();
    expect(await screen.findByText("This email was refused.")).toBeInTheDocument();
    press();
    await screen.findByRole("button", { name: "Email sent" });
    const [first, second, third, fourth] = keys();
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
    expect([second, third]).toEqual([first, first]);
    // The server refused that one, so this is a new send.
    expect(fourth).not.toBe(first);
  });

  describe("what is one send", () => {
    const user = { email: "owner@example.com" };
    const refused = { ok: false, status: 409, json: async () => ({ ok: false, delivery_held: true, error: "Not known." }) };
    const accepted = { ok: true, status: 200, json: async () => ({ ok: true, sent: true }) };
    const bodies = () => global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
    const send = async (fields) => {
      await sendAiEmail(user, { leadId: "lead-1", leadEmail: "jordan@example.com", subject: "Hi", promptType: "followup", ...fields }).catch(() => {});
      return bodies().at(-1).idempotency_key;
    };

    afterEach(() => vi.restoreAllMocks());

    test("words tried or sent in between do not cost an unconfirmed send its key", async () => {
      global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      const first = await send({ message: "Words one." });
      const changed = await send({ message: "Words one, changed." });
      expect(changed).not.toBe(first);
      global.fetch.mockResolvedValueOnce(accepted);
      await send({ message: "Something else." });
      expect(await send({ message: "Words one." })).toBe(first);
      expect(await send({ message: "Words one, changed." })).toBe(changed);
      // Only the one the server settles is forgotten.
      global.fetch.mockResolvedValueOnce(accepted);
      expect(await send({ message: "Words one." })).toBe(first);
      expect(await send({ message: "Words one." })).not.toBe(first);
      expect(await send({ message: "Words one, changed." })).toBe(changed);
    });

    test("a send refused before it went out is over, unless the same send went out before or is still out", async () => {
      const signedOut = { ok: false, status: 401, json: async () => ({ ok: false, error: "authentication_required" }) };
      const failed = { ok: false, status: 502, json: async () => ({ ok: false, error: "Failed to send AI message" }) };
      global.fetch = vi.fn().mockResolvedValue(signedOut);
      const first = await send({ message: "Hello." });
      expect(sessionStorage).toHaveLength(0);
      expect(await send({ message: "Hello." })).not.toBe(first);
      // An error on the server does not say how far the email got.
      global.fetch.mockResolvedValueOnce(failed);
      const broken = await send({ message: "Hello." });
      expect(await send({ message: "Hello." })).toBe(broken);
      expect(await send({ message: "Hello." })).toBe(broken);
      // Sent twice at once: the refusal of one says nothing about the other.
      let refuse;
      global.fetch.mockReturnValueOnce(new Promise((resolve) => { refuse = resolve; }))
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const one = send({ message: "Twice." });
      const other = await send({ message: "Twice." });
      refuse(signedOut);
      await one;
      expect(await send({ message: "Twice." })).toBe(other);
    });

    test("another client or another address is another send, and another subject is not", async () => {
      global.fetch = vi.fn().mockResolvedValue(refused);
      const first = await send({ message: "Hello." });
      expect(await send({ message: "Hello.", leadId: "lead-2" })).not.toBe(first);
      expect(await send({ message: "Hello.", leadEmail: "new@example.com" })).not.toBe(first);
      expect(await send({ message: "Hello.", leadEmail: "Jordan@Example.com", subject: "Another subject" })).toBe(first);
    });

    test("twenty unconfirmed sends are remembered, for twelve hours", async () => {
      global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      const start = Date.now();
      const clock = vi.spyOn(Date, "now");
      const keys = [];
      for (let index = 0; index < 21; index += 1) {
        clock.mockReturnValue(start + index);
        keys.push(await send({ message: `Words ${index}` }));
      }
      expect(sessionStorage).toHaveLength(20);
      expect(await send({ message: "Words 1" })).toBe(keys[1]);
      expect(await send({ message: "Words 0" })).not.toBe(keys[0]);
      clock.mockReturnValue(start + 13 * 60 * 60 * 1000);
      expect(await send({ message: "Words 20" })).not.toBe(keys[20]);
      expect(sessionStorage).toHaveLength(1);
    });
  });

  describe("when a client's address changes elsewhere", () => {
    const moved = { ...lead, email: "jordan.new@example.com" };
    const words = "Jordan’s email address is now jordan.new@example.com. Check it, then send.";
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    const bodies = () => global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
    const expectTo = (address) => expect(within(screen.getByRole("region", { name: /Writing for/ })).getByText(address)).toBeInTheDocument();
    const stored = "The email address saved for Jordan is jordan.new@example.com. Check it, then send.";
    const changed = { ok: false, status: 409, json: async () => ({ ok: false, sent: false, code: "client_email_changed", error: stored }) };
    const accepted = { ok: true, status: 200, json: async () => ({ ok: true, sent: true }) };

    test("the refused email keeps its words, the clients are read again, and it can go to the address now on screen", async () => {
      global.fetch = vi.fn().mockResolvedValueOnce(changed).mockResolvedValue(accepted);
      const reload = vi.fn();
      window.addEventListener("leads:changed", reload);
      const { rerender } = render(studio());
      write(/Jordan/, "Hello.");
      press();
      expect(await screen.findByRole("alert")).toHaveTextContent(stored);
      expect(reload).toHaveBeenCalledTimes(1);
      window.removeEventListener("leads:changed", reload);
      rerender(studio({ leads: [moved, dana] }));
      expectTo("jordan.new@example.com");
      expect(screen.getByRole("alert")).toHaveTextContent(words);
      expect(box()).toHaveValue("Hello.");
      press();
      await screen.findByRole("button", { name: "Email sent" });
      const [first, second] = bodies();
      expect([first.leadEmail, second.leadEmail]).toEqual(["jordan@example.com", "jordan.new@example.com"]);
      expect(second.idempotency_key).not.toBe(first.idempotency_key);
    });

    test("it is said before anything is sent, also for words kept from before", () => {
      const { rerender } = render(studio());
      write(/Jordan/, "Hello.");
      rerender(studio({ leads: [moved, dana] }));
      expect(screen.getByRole("alert")).toHaveTextContent(words);
      expectTo("jordan.new@example.com");
      rerender(elsewhere);
      rerender(studio());
      expect(box()).toHaveValue("Hello.");
      expect(screen.getByRole("alert")).toHaveTextContent("Jordan’s email address is now jordan@example.com.");
      rerender(studio({ leads: [{ ...lead, email: "" }, dana] }));
      expect(screen.getByRole("alert")).toHaveTextContent("Jordan no longer has an email address. Add one, then send.");
    });

    test("a letter refused before it was sent goes to the corrected address at the first press", async () => {
      const bounced = { ok: false, status: 409, json: async () => ({ ok: false, error: "Email isn’t reaching this client. Check the address." }) };
      global.fetch = vi.fn().mockResolvedValueOnce(bounced).mockResolvedValue(accepted);
      const { rerender } = render(studio());
      write(/Jordan/, "Hello.");
      press();
      expect(await screen.findByText("Email isn’t reaching this client. Check the address.")).toBeInTheDocument();
      rerender(elsewhere);
      rerender(studio({ leads: [moved, dana] }));
      expect(box()).toHaveValue("Hello.");
      expectTo("jordan.new@example.com");
      expect(screen.getByRole("alert")).toHaveTextContent(words);
      press();
      await screen.findByRole("button", { name: "Email sent" });
      expect(bodies().map((body) => body.leadEmail)).toEqual(["jordan@example.com", "jordan.new@example.com"]);
    });

    test("a send that may have arrived is settled at the old address first", async () => {
      global.fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(accepted);
      const { rerender } = render(studio());
      write(/Jordan/, "Hello.");
      press();
      expect(await screen.findByText(/^We could not confirm/)).toBeInTheDocument();
      rerender(studio({ leads: [moved, dana] }));
      expect(screen.getByRole("alert")).toHaveTextContent(/^We could not confirm/);
      expectTo("jordan@example.com");
      press();
      await screen.findByRole("button", { name: "Email sent" });
      const [first, second] = bodies();
      expect(second).toEqual(first);
      // What was sent still shows where it went; the next words go to the new address.
      expectTo("jordan@example.com");
      fireEvent.change(box(), { target: { value: "One more thing." } });
      expectTo("jordan.new@example.com");
      expect(screen.getByRole("alert")).toHaveTextContent(words);
    });
  });

  describe("each client's unsent words", () => {
    const choose = (name) => {
      fireEvent.click(screen.getByRole("button", { name: "Choose another client" }));
      fireEvent.click(screen.getByRole("button", { name }));
    };
    const undo = () => fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    // Opened from the client's own panel.
    const openFor = (id) => studio({ initialFocus: { leadId: id, playbook: "followup", context: "" } });

    test("are kept when another client's are written in another visit", () => {
      const { rerender } = render(studio());
      write(/Jordan/, "For Jordan.");
      rerender(elsewhere);
      rerender(openFor("lead-2"));
      fireEvent.change(box(), { target: { value: "For Dana." } });
      rerender(elsewhere);
      rerender(studio());
      expect(box()).toHaveValue("For Dana.");
      choose(/Jordan/);
      expect(box()).toHaveValue("For Jordan.");
    });

    test("come back after Undo has brought another client's back", async () => {
      const { rerender } = render(studio());
      write(/Jordan/, "For Jordan.");
      rerender(elsewhere);
      rerender(openFor("lead-2"));
      rerender(studio());
      fireEvent.change(box(), { target: { value: "For Dana." } });
      choose(/Jordan/);
      expect(box()).toHaveValue("For Jordan.");
      undo();
      await waitFor(() => expect(box()).toHaveValue("For Dana."));
      expect(screen.getByRole("heading", { name: "Writing for Dana" })).toBeInTheDocument();
      choose(/Jordan/);
      expect(box()).toHaveValue("For Jordan.");
    });

    test("typed since are not lost to Undo either", async () => {
      render(studio());
      write(/Dana/, "For Dana.");
      choose(/Jordan/);
      fireEvent.change(box(), { target: { value: "Typed for Jordan since." } });
      undo();
      await waitFor(() => expect(box()).toHaveValue("For Dana."));
      choose(/Jordan/);
      expect(box()).toHaveValue("Typed for Jordan since.");
    });

    test("are kept by Undo pressed on another screen", async () => {
      const { rerender } = render(studio());
      write(/Dana/, "For Dana.");
      choose(/Jordan/);
      rerender(elsewhere);
      undo();
      await said("What you wrote for Dana is kept in AI Studio.");
      rerender(studio());
      expect(screen.getByRole("heading", { name: "Writing for Dana" })).toBeInTheDocument();
      expect(box()).toHaveValue("For Dana.");
    });

    test("written over by a new version come back from another screen too", async () => {
      global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ prompt: "A new version." }) });
      const { rerender } = render(studio());
      write(/Dana/, "First words.");
      fireEvent.click(screen.getByRole("button", { name: "Generate another version" }));
      await waitFor(() => expect(box()).toHaveValue("A new version."));
      rerender(elsewhere);
      undo();
      await said("What you wrote for Dana is kept in AI Studio.");
      rerender(studio());
      expect(box()).toHaveValue("First words.");
    });

    test("kept after a failed send stay kept through Undo", async () => {
      let finish;
      const send = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
      const { rerender } = render(studio({ onSendAIPromptEmail: send }));
      write(/Jordan/, "For Jordan.");
      fireEvent.click(screen.getByRole("button", { name: "Send email" }));
      rerender(elsewhere);
      rerender(studio());
      write(/Dana/, "For Dana.");
      await act(async () => finish(false));
      choose(/Jordan/);
      expect(box()).toHaveValue("For Jordan.");
      undo();
      await waitFor(() => expect(box()).toHaveValue("For Dana."));
      choose(/Jordan/);
      expect(box()).toHaveValue("For Jordan.");
    });

    test("held by an earlier version of this page still come back", () => {
      holdDraft(heldDraftScope("ai-studio", { email: "owner@example.com" }), { leadId: "lead-1", playbook: "followup", draft: "From before." });
      render(studio());
      expect(box()).toHaveValue("From before.");
      expect(sessionStorage).toHaveLength(0);
    });
  });

  test("a refusal that comes before the send leaves an earlier try unknown", async () => {
    global.fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ ok: false, error: "authentication_required" }) })
      .mockResolvedValue({ ok: false, status: 409, json: async () => ({ ok: false, delivery_held: true, error: "An earlier try may have reached this client." }) });
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    render(studio());
    write(/Jordan/, "Hello.");
    press();
    expect(await screen.findByText(/^We could not confirm/)).toBeInTheDocument();
    press();
    expect(await screen.findByText(/signed out/)).toBeInTheDocument();
    press();
    expect(await screen.findByText("An earlier try may have reached this client.")).toBeInTheDocument();
    const keys = global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).idempotency_key);
    expect(new Set(keys).size).toBe(1);
  });

  test("a send whose answer is lost after the owner left says where to check", async () => {
    let lose;
    global.fetch = vi.fn(() => new Promise((_, reject) => { lose = reject; }));
    const { rerender } = render(studio());
    write(/Dana/, "Second words.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    rerender(elsewhere);
    await act(async () => lose(new TypeError("Failed to fetch")));
    expect(screen.getByText("We could not confirm that the message to Dana was sent. Check Notifications before you send it again. It is kept in AI Studio.")).toBeInTheDocument();
  });

  test("a failed draft is reported next to the button that asked for it", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    const seen = vi.fn();
    Element.prototype.scrollIntoView = seen;
    render(studio());
    fireEvent.click(screen.getByRole("button", { name: /Jordan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create message" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("RetainAI could not create a draft.");
    expect(alert.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(seen.mock.contexts).toContain(alert));
    delete Element.prototype.scrollIntoView;
  });

  test("a missing mailing address is asked for by its name", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({
      code: "business_profile_required", error: "Add your business mailing address in Settings before sending customer emails from RetainAI.",
    }) });
    render(studio());
    write(/Jordan/, "Hello.");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(await screen.findByRole("link", { name: "Add mailing address in Settings" })).toHaveAttribute("href", "/app?tab=profile");
  });

  test("a name is found without its accents", () => {
    render(studio({ leads: [lead, { ...dana, name: "Nora Bélanger" }] }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search clients" }), { target: { value: "belanger" } });
    expect(screen.getByRole("button", { name: /Nora Bélanger/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Jordan/ })).not.toBeInTheDocument();
  });

  test("with nobody to write to, the first client can be added from here", () => {
    const add = vi.fn();
    render(studio({ leads: [], onAddClient: add }));
    fireEvent.click(screen.getByRole("button", { name: "Add your first client" }));
    expect(add).toHaveBeenCalled();
  });
});

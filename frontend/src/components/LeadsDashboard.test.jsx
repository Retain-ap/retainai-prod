import { vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LeadsDashboard from "./LeadsDashboard";
import Insights from "./Insights";

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

async function openChooser(onImportLeads) {
  render(<LeadsDashboard leads={[]} onImportLeads={onImportLeads} />);
  const trigger = screen.getByRole("button", { name: "Import clients" });
  trigger.focus();
  fireEvent.click(trigger);
  return screen.findByRole("dialog", { name: "Where are your contacts?" });
}

test("Import clients asks for a source before navigating or authorizing", async () => {
  const onImportLeads = vi.fn();
  const dialog = await openChooser(onImportLeads);
  for (const label of ["Apple Contacts", "Google Contacts", "WhatsApp contacts", "Android Contacts", "Outlook / Microsoft People", "Google Sheets", "Microsoft Excel", "HubSpot", "Salesforce", "Pipedrive", "Zoho CRM", "Another service or file"]) {
    expect(within(dialog).getByRole("button", { name: label, exact: true })).toBeInTheDocument();
  }
  expect(onImportLeads).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/From your phone's address book/)).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Google Sheets", exact: true })).toHaveAccessibleDescription("Download your sheet as CSV");
  fireEvent.click(within(dialog).getByRole("button", { name: "Google Sheets", exact: true }));
  expect(onImportLeads).toHaveBeenCalledWith("sheets");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

test("Escape cancels without navigating and returns focus to Import clients", async () => {
  const onImportLeads = vi.fn();
  const dialog = await openChooser(onImportLeads);
  fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(onImportLeads).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("button", { name: "Import clients" })).toHaveFocus());
});

test("without a handler a choice still opens its import guide, never OAuth", async () => {
  const original = window.location;
  const assign = vi.fn();
  delete window.location;
  window.location = { ...original, assign, href: original.href };
  try {
    const dialog = await openChooser();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Google Contacts", exact: true }));
    expect(assign).toHaveBeenCalledWith("/app/import?source=google");
    expect(window.location.href).not.toMatch(/google\/authorize/);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  } finally {
    window.location = original;
  }
});

test("only a client contacted long ago is overdue", () => {
  render(<LeadsDashboard leads={[{id:"1",name:"New"},{id:"2",name:"Old",last_reply_at:"2026-01-05T10:00:00Z"}]} attentionOnly />);
  expect(screen.getAllByText(/^Last contact \d+ days ago$/)).toHaveLength(1);
  expect(screen.getAllByText("No contact yet")).toHaveLength(1);
  // Time since contact never makes a client past due; only their own visits do.
  expect(screen.queryByText(/late$|overdue/i)).toBeNull();
});

test("attention filter ignores stale status and includes every overdue client", () => {
  const leads = Array.from({length: 24}, (_, i) => ({id: String(i), name: "Old " + i, status: "active"}));
  leads.push({id:"25", name:"Recent", status:"cold", last_reply_at:new Date().toISOString()});
  render(<LeadsDashboard leads={leads} attentionOnly />);
  expect(screen.queryByText("Recent")).toBeNull();
  expect(screen.getAllByText("No contact yet")).toHaveLength(24);
});

test("failed client list distinguishes unknown and stale results and retries", () => {
  const reload = vi.fn();
  const feed = {error:true,reload};
  const {rerender} = render(<LeadsDashboard leads={[]} clientFeed={feed} />);
  expect(screen.queryByText(/No leads found|Add your first client/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Try again"}));
  expect(reload).toHaveBeenCalled();
  rerender(<LeadsDashboard leads={[{id:"a",name:"Ann"}]} clientFeed={{...feed,updated:Date.now()}} />);
  expect(screen.getByText(/Last updated/)).toBeInTheDocument();
  expect(screen.getByText("Ann")).toBeInTheDocument();
});

test("first client and empty search offer separate next steps", () => {
  const add = vi.fn();
  const {rerender} = render(<LeadsDashboard leads={[]} onAddLead={add} />);
  fireEvent.click(screen.getByRole("button",{name:"Add your first client"}));
  expect(add).toHaveBeenCalled();
  expect(screen.getByRole("button",{name:"Import clients"})).toBeInTheDocument();
  rerender(<LeadsDashboard leads={[{id:"a",name:"Ann"}]} />);
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"xx"}});
  fireEvent.click(screen.getByRole("button",{name:"Clear search"}));
  expect(screen.getByText("Ann")).toBeInTheDocument();
});

test("empty Insights offers clients without a health verdict", () => {
  const open = vi.fn();
  render(<Insights leads={[]} onClients={open} />);
  expect(screen.queryByText(/look healthy/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Open clients"}));
  expect(open).toHaveBeenCalled();
});

test("a name or phone saved as a number is listed with the others", () => {
  render(<LeadsDashboard leads={[{ id: "1", name: 1001 }, { id: "2", phone: 4165550117 }, { id: "3", phone: 5550117 }, { id: "4", name: "Ana" }]} />);
  expect(screen.getByRole("button", { name: "1001" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "(416) 555-0117" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "5550117" })).toBeInTheDocument();
});

test("overdue row has a plain action", () => {
  render(<LeadsDashboard leads={[{id:"a",name:"Ann"}]} attentionOnly />);
  expect(screen.getByRole("button",{name: /^Mark as contacted/ })).toBeInTheDocument();
});

test("Insights shows one attention total and keeps the same list through a failed refresh", () => {
  const leads = [{id:"old",name:"Old"}, {id:"warning",name:"Warning",last_outbound_at:new Date(Date.now()-9*86400000).toISOString()},
    {id:"recent",name:"Recent",last_contacted:"2020-02-02",last_inbound_at:new Date().toISOString()}];
  const open = vi.fn();
  const {rerender} = render(<Insights leads={leads} clientFeed={{loading:true}} />);
  expect(screen.queryByText(/had no contact/)).toBeNull();
  rerender(<Insights leads={leads} clientFeed={{error:true,updated:Date.now()}} onAttention={open} />);
  expect(screen.getByText(/Last updated/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"See these 2 clients"}));
  expect(open).toHaveBeenCalled();
  expect(screen.getAllByText(/had no contact or visit in the last 7 days/)).toHaveLength(1);
  expect(screen.queryByText("Recent")).toBeNull();
});

test("legacy visit times use the workspace clock at the seven-day boundary", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-15T14:00:00Z"));
    render(<LeadsDashboard user={{timezone:"America/Toronto"}} leads={[{id:"a",name:"A",
      appointments:[{done:true,date:"2026-12-08",time:"10:00"}]}]} />);
    expect(screen.getByRole("button",{name:"Needs attention (0)"})).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

test("Clients offers the same unsearched attention count and clears search before opening", () => {
  const open = vi.fn();
  render(<LeadsDashboard leads={[{id:"1",name:"Ellie"},{id:"2",name:"Sam",last_outbound_at:new Date().toISOString()}]} onAttention={open} />);
  fireEvent.change(screen.getByRole("textbox"),{target:{value:"Sam"}});
  fireEvent.click(screen.getByRole("button",{name:"Needs attention (1)"}));
  expect(open).toHaveBeenCalled();
  expect(screen.getByRole("textbox")).toHaveValue("");
});

test("words from quick search start the search, on this page too, and are only used once", () => {
  const started = vi.fn();
  const leads = [{ id: "1", name: "Ellie", tags: ["VIP"] }, { id: "2", name: "Sam" }];
  const page = (startSearch) => <LeadsDashboard leads={leads} startSearch={startSearch} onSearchStarted={started} />;
  const { rerender } = render(page("Sam"));
  expect(screen.getByRole("textbox")).toHaveValue("Sam");
  expect(screen.queryByText("Ellie")).toBeNull();
  expect(started).toHaveBeenCalledTimes(1);
  rerender(page(""));
  expect(screen.getByRole("textbox")).toHaveValue("Sam");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "VIP" } });
  rerender(page("Sa"));
  expect(screen.getByRole("textbox")).toHaveValue("Sa");
  expect(screen.getByText("Sam")).toBeInTheDocument();
});

describe("the list of clients", () => {
  const zone = "America/Toronto";
  const day = (offset) => new Date(Date.parse("2026-12-22T00:00:00Z") + offset * 86400000).toISOString().slice(0, 10);
  const leads = ["Zed", "Quinn", "Sol", "Wren", "Bea", "Ora", "New", "Ada"].map((name) => ({ id: name, name, email: `${name.toLowerCase()}@example.test` }));
  leads.find((lead) => lead.id === "Wren").last_outreach_at = "2026-12-20T15:00:00Z";
  leads.find((lead) => lead.id === "Zed").tags = ["VIP"];
  leads.find((lead) => lead.id === "Zed").phone = "(416) 555-0199";
  const visit = (id, offset, status = "completed") => ({ id: `${id}${offset}`, lead_id: id, status, date: day(offset), time: "10:00" });
  const every = (id, gap, last) => [3, 2, 1, 0].map((back) => visit(id, last - gap * back));
  const appointments = [
    ...every("Zed", 28, -40), ...every("Quinn", 28, -250), ...every("Sol", 28, -25), ...every("Wren", 28, -35),
    ...every("Bea", 28, -20), visit("Bea", 6, "scheduled"), visit("Ora", 4, "scheduled"), ...every("Ada", 60, -10),
  ];
  const names = () => screen.getAllByRole("listitem").map((row) => within(row).getAllByRole("button")[0].textContent);

  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-22T15:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  test("puts past due first, then due soon, waiting, and everyone else by name", () => {
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} />);
    expect(names()).toEqual(["Zed", "Quinn", "Sol", "Wren", "Ada", "Bea", "New", "Ora"]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((item) => item.textContent))
      .toEqual(["Past due", "Gone quiet", "Due this week", "Waiting to book", "Everyone else"]);
    expect(screen.getByText("12 days late")).toBeInTheDocument();
    expect(screen.getByText("No completed visits")).toBeInTheDocument();
    expect(screen.getByText("First visit")).toBeInTheDocument();
  });

  test.each([
    ["due", "Past due 1", ["Zed"]],
    ["quiet", "Gone quiet 1", ["Quinn"]],
    ["soon", "Due this week 1", ["Sol"]],
    ["waiting", "Waiting to book 1", ["Wren"]],
    // Soonest booking first: Ora in 4 days, Bea in 6.
    ["booked", "Booked 2", ["Ora", "Bea"]],
  ])("?filter=%s shows that group under its count", (filter, name, expected) => {
    const onFilter = vi.fn();
    const { rerender } = render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} onFilter={onFilter} />);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onFilter).toHaveBeenCalledWith(filter);
    rerender(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} onFilter={onFilter} filter={filter} />);
    expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    expect(names()).toEqual(expected);
  });

  test("the filters stand in the order the list is in", () => {
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} />);
    expect(within(screen.getByRole("group", { name: "Show" })).getAllByRole("button").map((item) => item.textContent))
      .toEqual(["All 8", "Past due 1", "Gone quiet 1", "Due this week 1", "Waiting to book 1", "Booked 2"]);
  });

  test("someone who turned emails off is called, not sent a draft", () => {
    const off = leads.map((lead) => (lead.id === "Zed" ? { ...lead, email_consent_status: "withdrawn" } : lead));
    render(<LeadsDashboard leads={off} appointments={appointments} user={{ timezone: zone }} onDraftFollowUp={vi.fn()} />);
    const rowOf = (name) => within(screen.getAllByRole("listitem").find((row) => within(row).queryByRole("button", { name })));
    expect(rowOf("Zed").queryByRole("button", { name: /^Draft follow-up/ })).toBeNull();
    expect(rowOf("Zed").getByRole("link", { name: /^Call/ })).toHaveAttribute("href", "tel:(416) 555-0199");
    expect(rowOf("Quinn").getByRole("button", { name: /^Draft follow-up/ })).toBeInTheDocument();
  });

  test("finds a client by phone number and by tag", () => {
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "555-0199" } });
    expect(names()).toEqual(["Zed"]);
    expect(screen.getByRole("button", { name: "Past due 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Booked 0" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "VIP" } });
    expect(names()).toEqual(["Zed"]);
  });

  test("someone whose email bounces is called, not sent a draft", () => {
    const cut = leads.map((lead) => (lead.id === "Zed" ? { ...lead, email_delivery: { reason: "Returned." } } : lead));
    render(<LeadsDashboard leads={cut} appointments={appointments} user={{ timezone: zone }} onDraftFollowUp={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Draft follow-up Zed" })).toBeNull();
    expect(screen.getByRole("link", { name: "Call Zed" })).toBeInTheDocument();
  });

  test("a name is found without its accents, and an empty search says so aloud", () => {
    const accented = leads.map((lead) => (lead.id === "Bea" ? { ...lead, name: "Zoé Bélanger" } : lead));
    render(<LeadsDashboard leads={accented} appointments={appointments} user={{ timezone: zone }} />);
    const said = within(screen.getByLabelText("Client list")).getByRole("status");
    expect(said).toBeEmptyDOMElement();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "zoe bel" } });
    expect(names()).toEqual(["Zoé Bélanger"]);
    expect(said).toHaveTextContent("1 client found.");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "ZOÉ" } });
    expect(names()).toEqual(["Zoé Bélanger"]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "zzzz" } });
    expect(said).toHaveTextContent("No matching clients.");
    expect(said).toBeInTheDocument();
  });

  test("a heading travels with the rows under it when one of them leaves", () => {
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} />);
    const headings = within(screen.getByRole("region", { name: "Client list" })).getAllByRole("heading", { level: 2 });
    expect(headings.length).toBeGreaterThan(1);
    // eslint-disable-next-line testing-library/no-node-access -- FlipScope matches by data-flip, which no role exposes
    expect(new Set(headings.map((heading) => heading.closest("[data-flip]")?.dataset.flip)).size).toBe(headings.length);
  });

  test("two clients with one name are told apart by email or phone number", () => {
    const same = leads.map((lead) => ({
      Zed: { ...lead, name: "Lily Pham" }, Sol: { ...lead, name: "lily pham ", email: "", phone: "4165550123" }, New: { ...lead, name: "Lily Pham" },
    }[lead.id] || lead));
    render(<LeadsDashboard leads={same} appointments={appointments} user={{ timezone: zone }} />);
    const rows = screen.getAllByRole("listitem");
    expect(names().slice(0, 3)).toEqual(["Lily Pham", "Quinn", "lily pham "]);
    expect(rows[0]).toHaveTextContent("zed@example.test, last in Nov 12, every 28 days");
    expect(rows[1]).not.toHaveTextContent("@");
    expect(rows[2]).toHaveTextContent("(416) 555-0123, last in Nov 27, every 28 days");
    expect(screen.getAllByText("new@example.test")).toHaveLength(1);
  });

  test("a client who is booked, not due yet or new does not need attention", () => {
    const fresh = leads.map((lead) => (lead.id === "New" ? { ...lead, createdAt: "2026-12-21T10:00:00Z" } : lead));
    render(<LeadsDashboard leads={fresh} appointments={appointments} user={{ timezone: zone }} attentionOnly />);
    // Zed is late and Quinn long gone. Sol and Ada aren't due, Bea and Ora are booked, Wren was contacted.
    expect(names()).toEqual(["Quinn", "Zed"]);
    expect(screen.getByText(/2 clients with no contact or completed visit/)).toBeInTheDocument();
  });

  test("the second half of a double-click does not reach the next client", () => {
    const onContactedLead = vi.fn(() => new Promise(() => {}));
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} onContactedLead={onContactedLead} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark as contacted Zed" }), { detail: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Mark as contacted Quinn" }), { detail: 2 });
    expect(onContactedLead).toHaveBeenCalledTimes(1);
    // The keyboard has no second half.
    fireEvent.click(screen.getByRole("button", { name: "Mark as contacted Quinn" }), { detail: 0 });
    expect(onContactedLead).toHaveBeenCalledTimes(2);
  });

  test("a search does not wait for the bookings", () => {
    render(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ loading: true }} user={{ timezone: zone }} />);
    expect(screen.queryByRole("listitem")).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "0199" } });
    expect(names()).toEqual(["Zed"]);
    expect(screen.queryByText("No completed visits")).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    expect(names()).toHaveLength(8);
  });

  test("Mark as contacted moves the client at once and back again if it is not recorded", async () => {
    let settle;
    const onContactedLead = vi.fn(() => new Promise((resolve) => { settle = resolve; }));
    render(<LeadsDashboard leads={leads} appointments={appointments} user={{ timezone: zone }} onContactedLead={onContactedLead} />);
    const zed = screen.getAllByRole("listitem").find((row) => within(row).queryByRole("button", { name: "Zed" }));
    fireEvent.click(within(zed).getByRole("button", { name: /^Mark as contacted/ }));
    expect(onContactedLead).toHaveBeenCalledWith(expect.objectContaining({ id: "Zed" }));
    expect(screen.getByRole("button", { name: "Waiting to book 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quinn" })).toHaveFocus();
    settle();
    expect(await screen.findByRole("button", { name: "Waiting to book 1" })).toBeInTheDocument();
  });

  test("after a delete the keyboard goes to the next client", async () => {
    function Page() {
      const [list, setList] = React.useState(leads);
      const [lead, setLead] = React.useState(null);
      return <LeadsDashboard leads={list} appointments={appointments} user={{ timezone: zone }} drawerLead={lead} setDrawerLead={setLead}
        onDeleteLead={async (id) => { setList((now) => now.filter((item) => item.id !== id)); return true; }} />;
    }
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Zed" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole("button", { name: "Delete client" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Quinn" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Zed" })).toBeNull();
  });

  test("waits for the first bookings, so names don't change places as they arrive", () => {
    const { rerender } = render(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ loading: true }} user={{ timezone: zone }} />);
    expect(screen.getByText("Loading bookings…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Zed" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    rerender(<LeadsDashboard leads={leads} appointments={appointments} appointmentFeed={{ updated: Date.now() }} user={{ timezone: zone }} />);
    expect(names()[0]).toBe("Zed");
    // Trying again after a failure keeps the names that are already there.
    rerender(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ error: true }} user={{ timezone: zone }} />);
    rerender(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ loading: true }} user={{ timezone: zone }} />);
    expect(screen.getByRole("button", { name: "Zed" })).toBeInTheDocument();
  });

  test("without the bookings, nothing is claimed about anyone's visits", () => {
    render(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ error: true, reload: vi.fn() }} user={{ timezone: zone }} />);
    expect(names()).toHaveLength(8);
    expect(screen.queryByText("No completed visits")).toBeNull();
    expect(screen.queryByRole("button", { name: /Past due|Needs attention/ })).toBeNull();
    // Nor by an address that asks for one of the lists.
    cleanup();
    render(<LeadsDashboard leads={leads} appointments={[]} appointmentFeed={{ error: true, reload: vi.fn() }} user={{ timezone: zone }} attentionOnly filter="attention" />);
    expect(names()).toHaveLength(8);
    expect(screen.queryByText(/no contact or completed visit/)).toBeNull();
  });
});

import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  render(<LeadsDashboard leads={[{id:"1",name:"New"},{id:"2",name:"Old",last_reply_at:"2026-01-05T10:00:00Z"}]} />);
  expect(screen.getAllByText("Overdue")).toHaveLength(1);
  expect(screen.getAllByText("No contact yet")).toHaveLength(1);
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

test("overdue row has a plain action", () => {
  render(<LeadsDashboard leads={[{id:"a",name:"Ann"}]} />);
  expect(screen.getByRole("button",{name:"Mark as contacted"})).toBeInTheDocument();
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
    expect(screen.getByText("Active")).toBeInTheDocument();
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

import { vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NoticeProvider } from "./Notices";
import RetentionCommandCenter from "./RetentionCommandCenter";
import TrialCommandBar from "./TrialCommandBar";

const user = { email: "owner@example.com", role: "owner", stripe_connected: true };
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async url => ({ok:true, json: async () =>
    url.includes("invites") ? { invites:[{}] } : url.includes("stripe") ?
      {account:{charges_enabled:true}} : {connected:true}})));
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

test("one setup card comes first, opens the right tabs and reflects actual connections", async () => {
  const open = vi.fn();
  render(<RetentionCommandCenter user={user} onSettings={open} />);
  expect(screen.getByRole("region", {name:"Set up RetainAI"})).toHaveClass("salon-setup");
  expect(screen.getAllByRole("heading",{level:2})[0]).toHaveTextContent("Set up RetainAI");
  expect(screen.getByRole("heading",{name:"Optional"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Save business details"}));
  fireEvent.click(screen.getByRole("button",{name:"Connect WhatsApp"}));
  fireEvent.click(screen.getByRole("button",{name:"Invite a teammate"}));
  expect(open.mock.calls).toEqual([["profile"],["integrations"],["team"]]);
  await waitFor(() => expect(screen.getAllByText(/^(Calendar connected|WhatsApp connected|Stripe connected|Teammate invited)$/)).toHaveLength(4));
});

test("skip and hide persist per owner and required steps alone finish setup", () => {
  const {unmount} = render(<RetentionCommandCenter user={user} />);
  fireEvent.click(screen.getByRole("button",{name:"Skip Connect calendar"}));
  expect(screen.queryByRole("button",{name:"Connect calendar"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Hide setup"}));
  expect(screen.queryByText("Bring in your bookings")).toBeNull();
  unmount();
  render(<RetentionCommandCenter user={user} />);
  expect(screen.queryByText("Bring in your bookings")).toBeNull();
});

test("Hide setup says so and can be taken back", async () => {
  render(<NoticeProvider><RetentionCommandCenter user={user} /></NoticeProvider>);
  fireEvent.click(screen.getByRole("button",{name:"Hide setup"}));
  expect(screen.getByText("Setup is hidden.")).toBeInTheDocument();
  expect(screen.queryByText("Bring in your bookings")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/^Undo/}));
  expect(await screen.findByText("Bring in your bookings")).toBeInTheDocument();
  expect(localStorage.getItem("retainai:onboarding-dismissed:" + user.email)).toBeFalsy();
});

test("Add booking opens the booking form where there is one", () => {
  const onAddBooking = vi.fn(), onOpenAppointments = vi.fn();
  const {rerender} = render(<RetentionCommandCenter user={user} onAddBooking={onAddBooking} onOpenAppointments={onOpenAppointments} />);
  fireEvent.click(screen.getByRole("button",{name:"Add booking"}));
  expect(onAddBooking.mock.calls).toEqual([[]]);
  fireEvent.click(screen.getByRole("button",{name:"Hide setup"}));
  fireEvent.click(screen.getByRole("button",{name:"Add booking"}));
  expect(onAddBooking.mock.calls).toEqual([[], []]);
  expect(onOpenAppointments).not.toHaveBeenCalled();
  rerender(<RetentionCommandCenter user={user} onOpenAppointments={onOpenAppointments} />);
  fireEvent.click(screen.getByRole("button",{name:"Add booking"}));
  expect(onOpenAppointments).toHaveBeenCalledTimes(1);
});

test("a new workspace that hid its setup can still import clients or add an appointment", () => {
  localStorage.setItem("retainai:onboarding-dismissed:" + user.email, "1");
  const onOpenImports = vi.fn(), onOpenAppointments = vi.fn();
  render(<RetentionCommandCenter user={user} onOpenImports={onOpenImports} onOpenAppointments={onOpenAppointments} />);
  expect(screen.queryByRole("region", {name:"Set up RetainAI"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Import clients"}));
  fireEvent.click(screen.getByRole("button",{name:"Add booking"}));
  expect(onOpenImports).toHaveBeenCalledTimes(1);
  expect(onOpenAppointments).toHaveBeenCalledTimes(1);
});

test("completed workspaces have no setup checklist", () => {
  render(<RetentionCommandCenter user={{...user,business:"Shop",businessType:"Salon"}} leads={[{id:"a"}]} appointments={[{lead_id:"a",date:"2026-10-10"}]} />);
  expect(screen.queryByText("Bring in your bookings")).toBeNull();
});


test.each([true,false])("trial uses the correct billing action with profile %s", async hasBillingProfile => {
  const trial = {...user, trialActive:true, trialEndsAt:"2027-01-15T16:00:00Z", trialDaysRemaining:8, hasBillingProfile};
  const {rerender} = render(<TrialCommandBar user={trial} />);
  expect(screen.getByText(/Free trial until/)).toHaveTextContent(hasBillingProfile ? /Then C\$20 a month plus tax/ : /Free trial until [^.]+\.$/);
  fireEvent.click(screen.getByRole("button",{name:hasBillingProfile?"Manage plan":"Choose plan"}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining(hasBillingProfile?"billing/portal":"billing/checkout"),expect.objectContaining({method:"POST"}));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button",{name:"Dismiss for today"}));
  expect(screen.queryByRole("complementary")).toBeNull();
  rerender(<TrialCommandBar user={{...trial,trialDaysRemaining:3,cancelAtPeriodEnd:true}} />);
  expect(screen.getByText(/Your trial ends on .* and won't renew/)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Dismiss for today"})).toBeNull();
  rerender(<TrialCommandBar user={{...trial,trialDaysRemaining:2,role:"member"}} />);
  expect(screen.queryByRole("complementary")).toBeNull();
});

test("the trial's last day and a dismissal follow the workspace's time zone, not the browser's", () => {
  vi.useFakeTimers({ toFake:["Date"], now:new Date("2027-01-07T10:30:00Z") });
  try {
    // One instant: January 14 in Los Angeles, January 15 in Auckland.
    const bar = zone => <TrialCommandBar timeZone={zone} user={{...user,trialActive:true,trialEndsAt:"2027-01-15T04:00:00Z",trialDaysRemaining:8}} />;
    const {rerender} = render(bar("America/Los_Angeles"));
    expect(screen.getByText(/Free trial until/)).toHaveTextContent(/14/);
    rerender(bar("Pacific/Auckland"));
    expect(screen.getByText(/Free trial until/)).toHaveTextContent(/15/);
    // 11:30 pm on January 7 in Auckland: an hour later is another day there, and only there.
    fireEvent.click(screen.getByRole("button",{name:"Dismiss for today"}));
    vi.setSystemTime(new Date("2027-01-07T10:50:00Z"));
    rerender(bar("Pacific/Auckland"));
    expect(screen.queryByRole("complementary")).toBeNull();
    vi.setSystemTime(new Date("2027-01-07T11:30:00Z"));
    rerender(bar("Pacific/Auckland"));
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

test("the trial bar says one date from the start and stays away once dismissed, before the time zone is loaded", () => {
  vi.useFakeTimers({ toFake:["Date"], now:new Date("2027-01-01T20:00:00Z") });
  try {
    // January 4 in Toronto; January 5 where the browser may be.
    const bar = zone => <TrialCommandBar timeZone={zone} user={{...user,trialActive:true,trialEndsAt:"2027-01-05T03:00:00Z",trialDaysRemaining:4}} />;
    const {rerender, unmount} = render(bar(""));
    expect(screen.getByText("Free trial for 4 more days.")).toBeInTheDocument();
    expect(screen.getByText("Free for 4 days")).toBeInTheDocument();
    rerender(bar("America/Toronto"));
    expect(screen.getByText(/^Free trial until Jan\.? 4\.$/)).toBeInTheDocument();
    unmount();
    // The zone is remembered for the next visit.
    const again = () => { cleanup(); return render(bar("")); };
    again();
    expect(screen.getByText(/^Free trial until Jan\.? 4\.$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Dismiss for today"}));
    again();
    expect(screen.queryByRole("complementary")).toBeNull();
    // A bar dismissed before the zone was remembered waits until the day is known.
    localStorage.removeItem("retainai:trial-zone:" + user.email);
    const {rerender:loaded} = again();
    expect(screen.queryByRole("complementary")).toBeNull();
    vi.setSystemTime(new Date("2027-01-02T20:00:00Z"));
    loaded(bar("America/Toronto"));
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

test("the trial bar never drops the keyboard", async () => {
  render(<main className="crm-main-content"><TrialCommandBar user={{...user,trialActive:true,trialEndsAt:"2027-01-15T16:00:00Z",trialDaysRemaining:8}} /><h1>Today</h1></main>);
  const plan = screen.getByRole("button",{name:"Choose plan"});
  plan.focus();
  fireEvent.click(plan);
  fireEvent.click(plan);
  expect(plan).toBeEnabled();
  await screen.findByRole("alert");
  expect(plan).toHaveFocus();
  expect(fetch.mock.calls.filter(([url]) => url.includes("billing/checkout"))).toHaveLength(1);
  fireEvent.click(screen.getByRole("button",{name:"Dismiss for today"}));
  expect(screen.getByRole("heading",{name:"Today"})).toHaveFocus();
});

test("a failed payment asks the owner for a new card and can't be dismissed", async () => {
  render(<TrialCommandBar user={{...user,paymentProblem:true,hasBillingProfile:true}} />);
  expect(screen.getByText(/last payment didn't go through/)).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Dismiss for today"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Update card"}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("billing/portal"),expect.objectContaining({method:"POST"}));
  await screen.findByRole("alert");
});

test("returning from a cancelled checkout confirms nothing was charged", () => {
  window.history.pushState({}, "", "/app?billing=canceled");
  try {
    render(<TrialCommandBar user={{...user,trialActive:true,trialEndsAt:"2027-01-15T16:00:00Z",trialDaysRemaining:8}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("haven't been charged");
  } finally { window.history.pushState({}, "", "/"); }
});

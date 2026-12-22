import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MyDay from "./MyDay.jsx";
import { applyLeadChanges, diffLeads } from "../leadSync";
import { bookingSummary, clientSummary, moneySummary, withoutNewRequestTag } from "./myDay";

const NOW = new Date("2026-12-12T15:00:00Z");
const ZONE = "America/Toronto"; // 10:00 local

const appointments = [
  { id: "a1", date: "2026-12-12", time: "09:00", lead: { name: "Early Ann" }, done: true },
  { id: "a2", date: "2026-12-12", time: "14:00", lead: { name: "Bea" }, title: "Deep clean" },
  { id: "a3", date: "2026-12-12", time: "16:00", lead: { name: "Gone" }, status: "cancelled" },
  { id: "a4", date: "2026-12-15", time: "10:00", lead: { name: "Cy" } },
  { id: "a5", date: "2026-12-30", time: "10:00", lead: { name: "Later" } },
  { id: "a6", date: "2026-12-01", time: "10:00", lead: { name: "Past" } },
];

const leads = [
  { id: "l1", name: "Bea", email: "bea@example.com", createdAt: "2026-12-02T12:00:00Z" },
  { id: "l2", name: "Web Wendy", phone: "416 555 0100", tags: ["website", "new request"], createdAt: "2026-12-11T12:00:00Z",
    notes: "Website request 2026-12-11 | Service: Move-out clean | Preferred date: Friday" },
  { id: "l3", name: "Old Olly", createdAt: "2026-10-02T12:00:00Z" },
];

const sec = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const invoices = [
  { id: "in1", status: "paid", currency: "cad", amount_paid: 120, amount_total: 120, paid_at: sec("2026-12-05T12:00:00Z") },
  { id: "in2", status: "paid", currency: "cad", amount_paid: 80, amount_total: 80, paid_at: sec("2026-11-20T12:00:00Z") },
  { id: "in3", status: "open", currency: "cad", amount_due: 150, due_date: sec("2026-12-01T12:00:00Z") },
  { id: "in4", status: "open", currency: "cad", amount_due: 50, due_date: sec("2026-12-20T12:00:00Z") },
  { id: "in5", status: "draft", currency: "cad", amount_due: 999 },
];

describe("myDay summaries", () => {
  it("lists today's live bookings in time order and counts the next seven days", () => {
    const s = bookingSummary(appointments, ZONE, NOW);
    expect(s.today.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(s.remainingToday).toBe(1);
    expect(s.weekCount).toBe(3);
    expect(s.next.id).toBe("a4");
  });

  it.each([{ done: true }, { status: "completed" }])("does not show a finished visit as next (%o)", (finished) => {
    const first = bookingSummary(appointments, ZONE, NOW).next;
    const later = { ...first, id: "later", date: "2027-01-20" };
    const list = [...appointments.map((a) => (a.id === first.id ? { ...a, ...finished } : a)), later];
    expect(bookingSummary(list, ZONE, NOW).next.id).not.toBe(first.id);
    expect(bookingSummary(list, ZONE, NOW).next).toBeTruthy();
  });

  it("counts clients, new this month and open website requests", () => {
    const s = clientSummary(leads, NOW);
    expect(s.total).toBe(3);
    expect(s.newThisMonth).toBe(2);
    expect(s.requests.map((l) => l.id)).toEqual(["l2"]);
  });

  it("prioritizes fresh requests even for long-standing contacts", () => {
    const repeat = { ...leads[2], tags: ["new request"], website_requests: [{ at: NOW.toISOString() }] };
    expect(clientSummary([...leads, repeat], NOW).requests[0]).toBe(repeat);
  });

  it("does not close a newer request or overwrite unrelated tags during a save retry", () => {
    const before = { ...leads[1], website_requests: [{ at: "2026-12-11T12:00:00Z" }] };
    const done = { ...before, ...withoutNewRequestTag(before, NOW) };
    const changes = diffLeads([before], [done]);
    const tagged = { ...before, tags: [...before.tags, "weekly"] };
    const newer = { ...tagged, website_requests: [{ at: NOW.toISOString() }, ...before.website_requests] };
    expect(applyLeadChanges([newer], changes).leads).toEqual([newer]);
    expect(applyLeadChanges([tagged], changes).leads[0].tags).toEqual(["website", "weekly"]);
    expect(applyLeadChanges([], changes).leads).toEqual([]);
  });

  it("uses the workspace month and never treats a zero payment as full revenue", () => {
    const now = new Date("2026-12-01T03:30:00Z");
    const rows = [
      { status: "paid", paid_at: sec("2026-11-20T12:00:00Z"), amount_paid: 40 },
      { status: "paid", paid_at: sec(now), amount_paid: 0, amount_total: 800 },
      { status: "paid", created: sec(now), amount_paid: 90 },
    ];
    const m = moneySummary(rows, now, ZONE);
    expect(m.paidThisMonth).toBe(40);
    expect(m.missingPaidAt).toBe(1);
    expect(clientSummary(leads, now, ZONE).newThisMonth).toBe(0);
    expect(clientSummary(leads, now, "Asia/Kolkata").newThisMonth).toBe(2);
  });

  it("adds money paid this month and what is still owed", () => {
    const m = moneySummary(invoices, NOW);
    expect(m.currency).toBe("CAD");
    expect(m.paidThisMonth).toBe(120);
    expect(m.waiting).toBe(200);
    expect(m.waitingCount).toBe(2);
    expect(m.overdue.map((i) => i.id)).toEqual(["in3"]);
  });

  it("never adds amounts in different currencies together", () => {
    const m = moneySummary([
      ...invoices,
      { id: "usd1", status: "open", currency: "usd", amount_due: 100, due_date: sec("2026-12-20T12:00:00Z") },
    ], NOW);
    expect(m.currency).toBe("CAD");
    expect(m.waiting).toBe(200);
    expect(m.otherCurrencies).toEqual(["USD"]);
    expect(m.partial).toBe(false);
  });

  it("counts only the unpaid balance of a partly paid invoice", () => {
    const m = moneySummary([{ id: "p", status: "open", currency: "cad", amount_due: 100, amount_paid: 40 }], NOW);
    expect(m.waiting).toBe(60);
  });

  it("marking a request handled removes only the new-request tag", () => {
    expect(withoutNewRequestTag(leads[1], NOW)).toEqual({ tags: ["website"], request_handled_at: NOW.toISOString() });
  });
});

describe("MyDay screen", () => {
  let calls;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    calls = [];
    global.fetch = vi.fn(async (url, options = {}) => {
      calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
      if (String(url).includes("/api/stripe/invoices")) return { ok: true, status: 200, json: async () => ({ invoices }) };
      if (String(url).includes("/api/intake/settings") && options.method === "POST") {
        return { ok: true, status: 200, json: async () => ({ enabled: true, form_id: "f".repeat(24), endpoint: "https://api.example/api/intake/ffffffffffffffffffffffff" }) };
      }
      if (String(url).includes("/api/intake/settings")) return { ok: true, status: 200, json: async () => ({ enabled: false }) };
      return { ok: false, status: 404, json: async () => ({}) };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete global.fetch;
  });

  const owner = { email: "owner@example.com", name: "Jordan Lee", business: "Example Services", role: "owner", stripe_connected: true };

  it("shows today's bookings, website requests and money for the owner", async () => {
    const onUpdateLead = vi.fn();
    render(<MyDay user={owner} leads={leads} appointments={appointments} timeZone={ZONE} onUpdateLead={onUpdateLead} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Good");
    expect(screen.getByText("Example Services")).toBeInTheDocument();
    const today = screen.getByRole("region", { name: "Today's bookings" });
    expect(within(today).getByText("Bea")).toBeInTheDocument();
    expect(within(today).queryByText("Gone")).not.toBeInTheDocument();
    expect(within(today).getByText("2 today")).toBeInTheDocument();

    const requests = screen.getByRole("region", { name: "New requests from your website" });
    expect(within(requests).getByText("Web Wendy")).toBeInTheDocument();
    expect(within(requests).getByText(/Move-out clean/)).toBeInTheDocument();
    expect(within(requests).getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:416 555 0100");
    fireEvent.click(within(requests).getByRole("button", { name: "Done" }));
    expect(onUpdateLead).toHaveBeenCalledWith(
      expect.objectContaining({ id: "l2", tags: ["website"] }),
      expect.objectContaining({ tags: ["website"] })
    );

    expect(await screen.findByText("Paid this month")).toBeInTheDocument();
    expect(screen.getByText("1 overdue")).toBeInTheDocument();
  });

  it("uses the latest submitted name and phone for a returning client", () => {
    const repeat = { ...leads[1], website_requests: [
      { at: NOW.toISOString(), name: "Wen", phone: "4165552222", note: "Service: Windows" },
    ] };
    render(<MyDay user={owner} leads={[repeat]} appointments={[]} timeZone={ZONE} />);
    const requests = within(screen.getByRole("region", { name: "New requests from your website" }));
    expect(requests.getByText("Wen")).toBeInTheDocument();
    expect(requests.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:4165552222");
  });

  it("shows the latest request without needing to replace long contact notes", async () => {
    const repeat = { ...leads[1], notes: "Private owner notes", website_requests: [
      { at: NOW.toISOString(), note: "Website request 2026-12-12 | Service: Windows" },
    ] };
    const onUpdateLead = vi.fn().mockRejectedValue(new Error("offline"));
    render(<MyDay user={owner} leads={[repeat]} appointments={[]} timeZone={ZONE} onUpdateLead={onUpdateLead} />);
    expect(screen.getByText("Service: Windows")).toBeInTheDocument();
    expect(screen.queryByText("Private owner notes")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't mark/i);
  });

  it("lets the owner see pending requests beyond the first five", async () => {
    const many = Array.from({ length: 6 }, (_, id) => ({ ...leads[1], id: String(id), name: "Test " + id }));
    render(<MyDay user={owner} leads={many} appointments={[]} timeZone={ZONE} />);
    fireEvent.click(screen.getByRole("button", { name: "Show all 6 requests" }));
    expect(screen.getAllByRole("button", { name: "Done" })).toHaveLength(6);
    await screen.findByText("Paid this month");
  });

  it("reloads contacts and invoices when the app returns to the foreground", async () => {
    const reloads = vi.fn();
    const bookingReloads = vi.fn();
    window.addEventListener("leads:changed", reloads);
    window.addEventListener("appointments:changed", bookingReloads);
    const { unmount } = render(<MyDay user={owner} leads={[]} appointments={[]} timeZone={ZONE} />);
    expect(reloads).toHaveBeenCalledTimes(1);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(reloads).toHaveBeenCalledTimes(2);
    expect(bookingReloads).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(calls.filter((c) => c.url.includes("/api/stripe/invoices"))).toHaveLength(2));
    unmount();
    window.removeEventListener("leads:changed", reloads);
    window.removeEventListener("appointments:changed", bookingReloads);
  });

  it("does not offer to enable a form whose status failed to load", async () => {
    global.fetch.mockRejectedValueOnce(new Error("offline"));
    render(<MyDay user={{ ...owner, stripe_connected: false }} leads={[]} appointments={[]} timeZone={ZONE} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't check/i);
    expect(screen.queryByRole("button", { name: "Turn on" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Turn on" })).toBeInTheDocument();
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("turns on the website form link", async () => {
    render(<MyDay user={owner} leads={[]} appointments={[]} timeZone={ZONE} />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByText(/api\/intake\/f+/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST").body).toEqual({ action: "enable" });
  });

  it("asks to connect Stripe when it isn't connected", async () => {
    render(<MyDay user={{ ...owner, stripe_connected: false }} leads={[]} appointments={[]} timeZone={ZONE} />);
    expect(await screen.findByRole("button", { name: "Turn on" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Stripe" })).toHaveAttribute("href", "/app?tab=integrations");
    expect(calls.some((c) => c.url.includes("/api/stripe/invoices"))).toBe(false);
    expect(screen.getByText(/Nothing booked today/)).toBeInTheDocument();
  });

  it("hides money and the form link from team members", () => {
    render(<MyDay user={{ email: "helper@example.com", role: "member", org_id: owner.email }} leads={leads} appointments={appointments} timeZone={ZONE} />);
    expect(screen.queryByText("Paid this month")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New invoice" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("greeting", () => {
  it("uses the workspace time zone", async () => {
    const { greeting } = await import("./myDay");
    expect(greeting(NOW, ZONE)).toBe("Good morning");
    expect(greeting(NOW, "Asia/Kolkata")).toBe("Good evening");
  });
});

test("a slow or failed booking feed never claims today is empty, retry keeps stale results", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  try {
    const reload = vi.fn();
    const view = feed => <MyDay user={{role:"member"}} leads={[]} appointments={feed.updated ? appointments : []} appointmentFeed={{reload,...feed}} timeZone={ZONE} />;
    const {rerender} = render(view({loading:true}));
    expect(screen.getByText(/Loading appointments/)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing booked/)).toBeNull();
    rerender(view({error:"failure"}));
    expect(screen.queryByText(/Nothing booked/)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Try again"}));
    expect(reload).toHaveBeenCalled();
    rerender(view({updated:NOW}));
    expect(screen.getByText("Early Ann")).toBeInTheDocument();
    rerender(view({error:"failure",updated:NOW}));
    expect(screen.getByText(/Last updated/)).toBeInTheDocument();
    expect(screen.getByText("Early Ann")).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

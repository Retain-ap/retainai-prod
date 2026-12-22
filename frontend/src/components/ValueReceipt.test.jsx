import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ValueReceipt, { formatMinor } from "./ValueReceipt";

const receipt = {
  totals: { cad: { linked_verified_minor: 12000, linked_owner_recorded_minor: 8000, paid_verified_minor: 20000, paid_owner_recorded_minor: 8000, linked_count: 2, payment_count: 3 } },
  items: [
    { id: "stripe:in_1", source: "stripe", verification: "provider_verified", currency: "cad", amount_minor: 12000, refunded_minor: 0, net_minor: 12000,
      paid_at: "2026-10-12T15:00:00Z", invoice_number: "N-1", customer_name: "Ana", linked: true, reason: "",
      followup: { channel: "email", sent_at: "2026-10-05T09:00:00Z", evidence: "follow-up log" },
      confirmation: { kind: "invoice", at: "2026-10-10T10:00:00Z", label: "Invoice N-1" } },
    { id: "manual:k1", source: "manual", verification: "owner_recorded", currency: "cad", amount_minor: 8000, refunded_minor: 0, net_minor: 8000,
      paid_at: "2026-10-20T18:00:00Z", customer_name: "Ben", reference: "Cash", linked: true, reason: "",
      followup: { channel: "whatsapp", sent_at: "2026-10-14T12:00:00Z", evidence: "WhatsApp message record" },
      confirmation: { kind: "booking", at: "2026-10-15T12:00:00Z", label: "Booking (completed)" } },
    { id: "stripe:in_2", source: "stripe", verification: "provider_verified", currency: "cad", amount_minor: 8000, refunded_minor: 0, net_minor: 8000,
      paid_at: "2026-10-22T10:00:00Z", customer_name: "Cleo", linked: false, reason: "No booking or invoice before the payment", followup: null, confirmation: null },
    { id: "stripe:in_3", source: "stripe", verification: "unconfirmed", settlement: "no_charge", settlement_text: "Stripe shows paid with no charge (credit balance, minimum amount or other settlement)",
      currency: "cad", amount_minor: 5000, refunded_minor: 0, net_minor: 5000, paid_at: "2026-10-23T10:00:00Z", customer_name: "Dee", linked: false,
      reason: "Payment not confirmed: Stripe shows paid with no charge", followup: null, confirmation: null },
  ],
  rules: { linked_means: "A RetainAI follow-up was sent…", not_causal: "It does not prove the follow-up caused the payment.", excluded: "RetainAI membership charges, test-mode payments and refunded amounts are never counted." },
  stripe_connected: true,
  sync: { last_synced_at: "2026-11-01T10:00:00Z", complete: true, not_refreshed: 0, stale_items: 0 },
};

let calls;
function mockApi({ status = 200, body = receipt } = {}) {
  calls = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes("/value-receipt/payments")) return { ok: true, status: 201, json: async () => ({ ok: true, created: true }) };
    if (String(url).includes("/value-receipt/sync")) return { ok: true, status: 200, json: async () => ({ ok: true, read: 2, added: 1, updated: 1 }) };
    return { ok: status < 400, status, json: async () => (status < 400 ? body : { error: "owner_required" }) };
  });
}

afterEach(() => { delete global.fetch; });

test("keeps Stripe-verified and owner-recorded revenue apart and shows the evidence chain", async () => {
  mockApi();
  render(<ValueReceipt leads={[{ id: "a", name: "Ana" }]} />);
  const total = await screen.findByTestId("value-total-cad");
  expect(within(total).getByText(formatMinor(12000, "cad"))).toBeInTheDocument();
  expect(within(total).getByText("Linked, verified by Stripe")).toBeInTheDocument();
  expect(within(total).getByText(formatMinor(8000, "cad"))).toBeInTheDocument();
  expect(within(total).getByText("Linked, owner-recorded")).toBeInTheDocument();
  expect(screen.getByText("Verified by Stripe")).toBeInTheDocument();
  expect(screen.getByText("Owner-recorded")).toBeInTheDocument();
  expect(screen.getByText(/Follow-up by email on/)).toBeInTheDocument();
  // The number is in one piece of its own, so the step is read as a whole.
  expect(screen.getByText("Invoice N-1")).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").filter((step) => /^Invoice N-1\s+on\s/.test(step.textContent))).toHaveLength(1);
  expect(screen.getByText(/does not prove/)).toBeInTheDocument();
  expect(screen.queryByText("Cleo")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Not linked" }));
  expect(screen.getByText("Cleo")).toBeInTheDocument();
  expect(screen.getByText(/Not counted: No booking or invoice before the payment/)).toBeInTheDocument();
  expect(screen.getByText("Payment not confirmed")).toBeInTheDocument();
  expect(screen.getByText(/credit balance, minimum amount/)).toBeInTheDocument();
});

test("says when the last Stripe update was partial and which refunds were not re-checked", async () => {
  mockApi({ body: { ...receipt, totals: { cad: { ...receipt.totals.cad, paid_unconfirmed_minor: 5000 } },
                    sync: { last_synced_at: "2026-11-01T10:00:00Z", complete: false, not_refreshed: 2, stale_items: 1 } } });
  render(<ValueReceipt leads={[]} />);
  expect(await screen.findByText(/The last Stripe update was partial: refunds for 1 payment shown here were not re-checked/)).toBeInTheDocument();
  expect(screen.getByText(/shown as paid by Stripe without a confirmed charge \(not counted\)/)).toBeInTheDocument();
});

test("records an owner payment with an idempotency key and reads Stripe on request", async () => {
  mockApi();
  const appointments = [
    { _backend: { id: "appt-a", lead_id: "a", status: "completed" }, lead: { id: "a" }, date: "2026-11-01", time: "10:00", title: "Cut" },
    { _backend: { id: "appt-x", lead_id: "x", status: "completed" }, lead: { id: "a" }, date: "2026-11-01", time: "11:00", title: "Other customer" },
    { _backend: { id: "appt-c", lead_id: "a", status: "cancelled" }, lead: { id: "a" }, date: "2026-11-02", time: "10:00", title: "Cancelled" },
  ];
  render(<ValueReceipt leads={[{ id: "a", name: "Ana" }]} appointments={appointments} />);
  fireEvent.click(await screen.findByRole("button", { name: "Record a payment" }));
  const form = screen.getByRole("form", { name: "Record a payment" });
  const client = within(form).getByLabelText("Client");
  expect(client).toHaveValue("");
  expect(client).toBeRequired();
  expect(within(form).getAllByRole("option", { name: /booking/i })).toHaveLength(1);
  fireEvent.change(client, { target: { value: "a" } });
  fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "80.00" } });
  const booking = within(form).getByLabelText("Booking this payment is for (optional)");
  expect(within(booking).getAllByRole("option").map((option) => option.value)).toEqual(["", "appt-a"]); // only this customer's live bookings
  fireEvent.change(booking, { target: { value: "appt-a" } });
  fireEvent.change(within(form).getByLabelText("Time received (optional)"), { target: { value: "16:30" } });
  expect(within(form).getByText(/a booking made the same day can't be linked/)).toBeInTheDocument();
  fireEvent.click(within(form).getByRole("button", { name: "Save payment" }));
  expect(await screen.findByText(/shown as owner-recorded, not verified/)).toBeInTheDocument();
  const posted = calls.find((call) => call.url.endsWith("/value-receipt/payments")).body;
  expect(posted).toMatchObject({ lead_id: "a", amount: "80.00", currency: "cad", paid_time: "16:30", appointment_id: "appt-a" });
  expect(posted.idempotency_key.length).toBeGreaterThanOrEqual(8);

  fireEvent.click(screen.getByRole("button", { name: "Update from Stripe" }));
  expect(await screen.findByText(/Read 2 paid Stripe invoices: 1 new, 1 updated/)).toBeInTheDocument();
  expect(calls.some((call) => call.url.endsWith("/value-receipt/sync") && call.method === "POST")).toBe(true);
});

test("a payment that isn't linked is shown in the list that holds it", async () => {
  const cash = { ...receipt.items[1], id: "manual:new", customer_name: "Fay", linked: false, reason: "No booking selected for this payment", followup: null, confirmation: null };
  let body = receipt;
  let record = cash;
  global.fetch = vi.fn(async (url) => {
    if (!String(url).endsWith("/value-receipt/payments")) return { ok: true, status: 200, json: async () => body };
    if (record === cash) body = { ...receipt, items: [cash, ...receipt.items] };
    return { ok: true, status: 201, json: async () => ({ ok: true, created: true, record: { id: record.id } }) };
  });
  render(<ValueReceipt leads={[{ id: "f", name: "Fay" }]} />);
  const save = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Record a payment" }));
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "f" } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "80.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save payment" }));
  };
  await save();
  expect(await screen.findByRole("heading", { name: "Fay" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Not linked" })).toHaveAttribute("aria-pressed", "true");
  // Received before the period on screen: it is in neither list, so that is said.
  record = { id: "manual:old" };
  await waitFor(() => expect(screen.getByRole("button", { name: "Record a payment" })).toBeEnabled());
  await save();
  expect(await screen.findByText("Payment recorded. Its date is outside the period shown here.")).toBeInTheDocument();
});

test("tells team members that revenue is owner-only", async () => {
  mockApi({ status: 403 });
  render(<ValueReceipt leads={[]} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Only the workspace owner can see revenue.");
});

test("requests the chosen period and formats currencies without mixing them", async () => {
  mockApi();
  render(<ValueReceipt leads={[]} />);
  await screen.findByTestId("value-total-cad");
  fireEvent.change(screen.getByLabelText("Period"), { target: { value: "30" } });
  await waitFor(() => expect(calls.filter((call) => call.url.includes("/value-receipt?")).length).toBe(2));
  expect(calls[calls.length - 1].url).toMatch(/since=\d{4}-\d{2}-\d{2}&until=\d{4}-\d{2}-\d{2}/);
  expect(formatMinor(5000, "jpy")).toMatch(/5,000/);
  expect(formatMinor(12345, "usd")).toMatch(/123\.45/);
});

const paidStep = () => screen.getAllByRole("listitem").map((step) => step.textContent).find((text) => text.startsWith("Paid"));

test("the period, the form and the dates go by the workspace's day, not the browser's", async () => {
  // 15:00 UTC on December 22 is already the morning of December 23 in Auckland.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
  try {
    const cash = { ...receipt.items[1], paid_precision: "day", confirmation: null, followup: null };
    mockApi({ body: { ...receipt, items: [{ ...cash, paid_at: "2026-12-21T11:00:00Z" }], // midnight in Auckland
                      sync: { ...receipt.sync, last_synced_at: "2026-12-22T14:00:00Z" } } });
    render(<ValueReceipt leads={[{ id: "a", name: "Ana" }]} timeZone="Pacific/Auckland" />);
    expect(await screen.findByText(/^Stripe last read Dec\s23,\s2026\.$/)).toBeInTheDocument();
    expect(calls[0].url).toMatch(/since=2026-09-25&until=2026-12-23$/);
    expect(paidStep()).toMatch(/on\sDec\s22,\s2026/);
    fireEvent.click(screen.getByRole("button", { name: "Record a payment" }));
    expect(screen.getByLabelText("Date received")).toHaveValue("2026-12-23");
    expect(screen.getByLabelText("Date received")).toHaveAttribute("max", "2026-12-23");
  } finally {
    vi.useRealTimers();
  }
});

test("a payment recorded for a day keeps that day after the workspace moves west", async () => {
  const cash = { ...receipt.items[1], paid_precision: "day", confirmation: null, followup: null };
  mockApi({ body: { ...receipt, items: [{ ...cash, paid_at: "2026-12-18T05:00:00Z" }] } }); // midnight in Toronto
  render(<ValueReceipt leads={[]} timeZone="America/Vancouver" />);
  await screen.findByText(/^Stripe last read/);
  expect(paidStep()).toMatch(/on\sDec\s18,\s2026/);
});

test("a payment recorded for a day shows the day the server kept, in any time zone", async () => {
  // Midnight in Auckland: its noon in Vancouver is still December 17.
  const cash = { ...receipt.items[1], paid_precision: "day", paid_on: "2026-12-18", paid_at: "2026-12-17T11:00:00Z", confirmation: null, followup: null };
  mockApi({ body: { ...receipt, items: [cash] } });
  render(<ValueReceipt leads={[]} timeZone="America/Vancouver" />);
  await screen.findByText(/^Stripe last read/);
  expect(paidStep()).toMatch(/on\sDec\s18,\s2026/);
});

test("a period chosen while Stripe is being read is the one that stays", async () => {
  mockApi();
  const working = global.fetch;
  let finish;
  global.fetch = vi.fn((url, options) => (String(url).includes("/value-receipt/sync")
    ? new Promise((resolve) => { finish = () => resolve(working(url, options)); })
    : working(url, options)));
  render(<ValueReceipt leads={[]} />);
  await screen.findByTestId("value-total-cad");
  fireEvent.click(screen.getByRole("button", { name: "Update from Stripe" }));
  fireEvent.change(screen.getByLabelText("Period"), { target: { value: "30" } });
  const region = screen.getByRole("region", { name: "Verified revenue" });
  await waitFor(() => expect(region).toHaveAttribute("aria-busy", "false"));
  finish();
  expect(await screen.findByText(/Read 2 paid Stripe invoices/)).toBeInTheDocument();
  const reads = () => calls.filter((call) => call.url.includes("/value-receipt?")).map((call) => call.url);
  await waitFor(() => expect(reads()).toHaveLength(3));
  expect(reads()[2]).toBe(reads()[1]);
  await waitFor(() => expect(region).toHaveAttribute("aria-busy", "false"));
});

test("Escape does not throw away a payment that is being typed", async () => {
  mockApi();
  render(<ValueReceipt leads={[{ id: "a", name: "Ana" }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Record a payment" }));
  const form = screen.getByRole("form", { name: "Record a payment" });
  fireEvent.change(within(form).getByLabelText("Amount"), { target: { value: "80.00" } });
  fireEvent.keyDown(within(form).getByLabelText("Amount"), { key: "Escape" });
  expect(screen.getByLabelText("Amount")).toHaveValue("80.00");
  fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("form", { name: "Record a payment" })).not.toBeInTheDocument();
});

test("links to Stripe setup from the empty view", async () => {
  mockApi({ body: { ...receipt, stripe_connected: false } });
  render(<ValueReceipt />);
  expect(await screen.findByRole("link", { name: "Connect Stripe" })).toHaveAttribute("href", "/app?tab=integrations");
});

test("a refund and a removal are asked for in the row, not in a browser prompt", async () => {
  mockApi();
  render(<ValueReceipt leads={[{ id: "a", name: "Ana" }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Record refund" }));
  const refund = screen.getByRole("form", { name: "Record a refund for Ben" });
  const amount = within(refund).getByLabelText("Total refunded, in CAD");
  expect(amount).toHaveFocus();
  fireEvent.change(amount, { target: { value: "ten" } });
  fireEvent.click(within(refund).getByRole("button", { name: "Save" }));
  expect(await within(refund).findByRole("alert")).toHaveTextContent("Enter an amount such as 20.00, or 0 for none.");
  expect(calls.some((call) => call.url.includes("/refund"))).toBe(false);
  fireEvent.change(amount, { target: { value: "20.00" } });
  fireEvent.click(within(refund).getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Refund saved. The totals are updated.")).toBeInTheDocument();
  expect(calls.find((call) => call.url.endsWith("/payments/manual%3Ak1/refund"))).toMatchObject({ method: "POST", body: { refunded_amount: "20.00" } });

  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  expect(screen.getByText(/This can't be undone/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove payment" }));
  await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith("/payments/manual%3Ak1"))).toBe(true));
  expect(await screen.findByText("Removed the payment from Ben.")).toBeInTheDocument();
});

test("a receipt that could not be read offers another try", async () => {
  mockApi();
  const working = global.fetch;
  global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "The receipt could not be read." }) }));
  render(<ValueReceipt leads={[]} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("The receipt could not be read.");
  global.fetch = working;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByTestId("value-total-cad")).toBeInTheDocument();
});

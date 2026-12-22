import { groupInvoices, invoiceWords, owedTotals } from "./invoiceWords";

const zone = "America/Toronto";
const now = new Date("2026-12-22T15:00:00Z");
const at = (iso) => Date.parse(iso) / 1000;
const open = (extra) => ({ status: "open", amount_due: 100, amount_remaining: 100, currency: "cad", ...extra });

test("an open invoice says how long it has, in the reader's own days", () => {
  expect(invoiceWords(open({ due_date: at("2026-12-14T15:00:00Z") }), zone, now)).toBe("8 days overdue");
  expect(invoiceWords(open({ due_date: at("2026-12-21T15:00:00Z") }), zone, now)).toBe("1 day overdue");
  expect(invoiceWords(open({ due_date: at("2026-12-22T20:00:00Z") }), zone, now)).toBe("Due today");
  expect(invoiceWords(open({ due_date: at("2026-12-22T14:00:00Z") }), zone, now)).toBe("Was due earlier today");
  // 03:00 UTC on the 24th is still the 23rd in Toronto.
  expect(invoiceWords(open({ due_date: at("2026-12-24T03:00:00Z") }), zone, now)).toBe("Due tomorrow");
  expect(invoiceWords(open({ due_date: at("2026-12-28T15:00:00Z") }), zone, now)).toBe("Due in 6 days");
  expect(invoiceWords(open({ due_date: null }), zone, now)).toBe("Not paid yet");
});

test("every other state has its own words", () => {
  expect(invoiceWords({ status: "paid", paid_at: at("2026-12-04T15:00:00Z") }, zone, now)).toBe("Paid Dec 4");
  expect(invoiceWords({ status: "paid", paid_at: at("2025-12-04T15:00:00Z") }, zone, now)).toBe("Paid Dec 4, 2025");
  expect(invoiceWords({ status: "paid" }, zone, now)).toBe("Paid");
  expect(invoiceWords({ status: "draft" }, zone, now)).toBe("Draft, not sent");
  expect(invoiceWords({ status: "void" }, zone, now)).toBe("Cancelled");
  expect(invoiceWords({ status: "uncollectible" }, zone, now)).toBe("Written off");
  expect(invoiceWords({ status: "something_new" }, zone, now)).toBe("State not known");
});

test("unpaid invoices come first, the longest overdue at the top", () => {
  const groups = groupInvoices([
    { id: "void", status: "void" },
    { id: "paid-old", status: "paid", paid_at: 10 },
    open({ id: "later", due_date: 300 }),
    { id: "paid-new", status: "paid", paid_at: 20 },
    open({ id: "no-date", due_date: null }),
    open({ id: "overdue", due_date: 100 }),
  ]);
  expect(groups.map((group) => [group.title, group.rows.map((row) => row.id)])).toEqual([
    ["Unpaid", ["overdue", "later", "no-date"]],
    ["Paid", ["paid-new", "paid-old"]],
    ["Drafts and cancelled", ["void"]],
  ]);
});

test("what is owed counts only the open balance and never adds two currencies", () => {
  expect(owedTotals([
    open({ amount_due: 240, amount_remaining: 140 }),
    open({ amount_remaining: 0.1 }),
    open({ amount_remaining: 0.2 }),
    open({ amount_remaining: 45, currency: "usd" }),
    { status: "paid", amount_total: 500, amount_remaining: 0, currency: "cad" },
  ])).toEqual([{ currency: "cad", amount: 140.3 }, { currency: "usd", amount: 45 }]);
});

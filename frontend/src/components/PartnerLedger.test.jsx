import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";
import PartnerLedger from "./PartnerLedger";

const now = Math.floor(Date.now() / 1000);
const ledger = {
  livemode: true,
  partners: [{ code: "maple-studio", name: "Maple Studio", email: "hello@maple.example", active: true }, { code: "north-coach", name: "North Coaching", email: "team@north.example", active: false }],
  referrals: [{ customerId: "cus_1", code: "maple-studio", firstPaidAt: now - 86400, syncedAt: now, error: "" }, { customerId: "cus_2", code: "north-coach", firstPaidAt: null, syncedAt: now - 9000, error: "" }],
  balances: [{ code: "maple-studio", currency: "cad", amountMinor: 1200 }, { code: "north-coach", currency: "cad", amountMinor: 600 }],
  invoices: [{ invoiceId: "in_1", code: "maple-studio", commissionMinor: 600, currency: "cad", status: "pending", holdUntil: now - 60, reason: "" }],
  payouts: [],
};
const reply = (body, ok = true) => Promise.resolve({ ok, json: async () => body });

test("the ledger only lets a freshly checked balance be recorded, with its reference", async () => {
  global.fetch = vi.fn(() => reply(ledger));
  render(<PartnerLedger endpoint="/api/owner/partners" linkBase="https://example.test/r/" />);
  expect(await screen.findByText("Live accounting")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "https://example.test/r/maple-studio" })).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Invoice ledger" })).getByText("available")).toBeInTheDocument();

  // North Coaching was last checked over five minutes ago, so its payment stays held back.
  expect(screen.getByRole("button", { name: /Record .*6\.00 already sent/ })).toBeDisabled();
  const record = screen.getByRole("button", { name: /Record .*12\.00 already sent/ });
  expect(record).toBeEnabled();
  fireEvent.change(screen.getAllByLabelText("External payment reference")[0], { target: { value: "E-transfer 1042" } });
  fireEvent.click(record);
  expect(await screen.findByText("External payment recorded. No money was transferred by this app.")).toBeInTheDocument();
  expect(JSON.parse(global.fetch.mock.calls.at(-1)[1].body)).toEqual({ op: "record", code: "maple-studio", currency: "cad", amountMinor: 1200, reference: "E-transfer 1042" });

  global.fetch.mockImplementation(() => reply({ message: "That link could not be paused." }, false));
  fireEvent.click(screen.getByRole("button", { name: "Pause link for Maple Studio" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That link could not be paused."));
});

import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import StripeConnectCard from "./StripeConnectCard";

const base = { email: "owner@example.test" };
beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 500, statusText: "", headers: { get: () => "application/json" }, text: async () => "{}" }));
});

test.each([
  ["Not connected", {}, "Connect Stripe"],
  ["Finish setup", { stripe_account_id: "acct_1", stripe_status: "pending" }, "Resume setup"],
  ["Connected", { stripe_account_id: "acct_1", stripe_connected: true }, "Open Stripe"],
  ["Status unknown", { stripe_account_id: "acct_1", stripe_status: "unknown" }, "Check again with Stripe"],
])("%s is said in words, with one next step", (word, user, action) => {
  render(<StripeConnectCard user={{ ...base, ...user }} />);
  expect(screen.getByText(word)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: action })).toBeInTheDocument();
});

test("connecting offers an account they have or a new one, and says when Stripe cannot be reached", async () => {
  render(<StripeConnectCard user={base} />);
  fireEvent.click(screen.getByRole("button", { name: "Connect Stripe" }));
  expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Link existing account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Stripe");
  expect(global.fetch.mock.calls[0][0]).toContain("stripe/oauth/connect");
});

test("disconnecting asks first and keeps a failure in the dialog", async () => {
  render(<StripeConnectCard user={{ ...base, stripe_account_id: "acct_1", stripe_connected: true }} />);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect Stripe" }));
  expect(await screen.findByRole("dialog", { name: "Disconnect Stripe?" })).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Could not reach Stripe"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

import React from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import PrivacyPolicy from "./PrivacyPolicy";
import RefundPolicy from "./RefundPolicy";
import TermsOfService from "./TermsOfService";
import { PRIVACY_VERSION, TERMS_VERSION } from "../policyVersions";

const textOf = (page) => {
  const { container, unmount } = render(<MemoryRouter>{page}</MemoryRouter>);
  const text = container.textContent;
  unmount();
  return text;
};

// Each claim below is pinned to what the code does (Dec 7, 2026):
// app_account.py cancels subscriptions immediately before deleting a workspace,
// the live Stripe portal cancels at period end, there is no analytics code, and
// clientCache.js clears the cached contact list on logout.

test("terms and refund policy describe how deletion and cancellation really affect billing", () => {
  for (const text of [textOf(<TermsOfService />), textOf(<RefundPolicy />)]) {
    expect(text).toMatch(/cancels any active subscription immediately, before removing data/);
    expect(text).toMatch(/does not refund the rest of the current period automatically/);
    expect(text).not.toMatch(/separate from cancel/i);
  }
  expect(textOf(<RefundPolicy />)).toMatch(/takes effect at the end of the current paid period \(or at the end of the trial\)/);
});

test("sign-up records the dates the terms and the privacy policy show", () => {
  expect([TERMS_VERSION, PRIVACY_VERSION]).toEqual(["2026-12-11", "2026-12-22"]);
  expect(textOf(<TermsOfService />)).toContain("Effective August 21, 2026 · Updated December 11, 2026");
  expect(textOf(<PrivacyPolicy />)).toContain("Effective August 21, 2026 · Updated December 22, 2026 (what the data export contains)");
});

test("the terms carry no drafting notes", () => {
  expect(textOf(<TermsOfService />)).not.toMatch(/qualified counsel|should be confirmed/i);
});

test("customer email disclosures distinguish marketing, bookings and Stripe invoices", () => {
  for (const page of [<TermsOfService />, <PrivacyPolicy />]) {
    const text = textOf(page).replace(/\s+/g, " ");
    expect(text).toMatch(/workspace email address/i);
    expect(text).toMatch(/unsubscribe stops marketing email/i);
    expect(text).toMatch(/(?:recording a booking|business records a booking).*?booking confirmation/i);
    expect(text).toMatch(/Stripe sends the initial invoice/i);
    expect(text).not.toMatch(/to every customer email|each email RetainAI sends for a business/i);
  }
  expect(textOf(<PrivacyPolicy />)).toMatch(/resend an invoice, SendGrid delivers that email/i);
  expect(textOf(<TermsOfService />)).toMatch(/only for bookings the recipient agreed to/i);
});

test("the privacy policy describes only the cookies and storage RetainAI uses", () => {
  const text = textOf(<PrivacyPolicy />);
  expect(text).toMatch(/We do not use advertising or analytics cookies/);
  expect(text).not.toMatch(/if enabled/);
  expect(text).toMatch(/Logging out, or an expired session, removes them/);
  expect(text).toMatch(/does not upload it to RetainAI/);
  expect(text).toMatch(/Render \(servers, stored data and service logs, in Oregon, United States\)/);
  expect(text).toMatch(/Settings → Data & Account/);
  expect(text).not.toMatch(/does not constitute legal advice/);
});

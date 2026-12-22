import React from "react";
import LegalPage from "./LegalPage";

export default function RefundPolicy() {
  return (
    <LegalPage title="Refund & Cancellation Policy" dates="Effective August 21, 2026 · Updated December 7, 2026">
      <p>This policy explains how RetainAI trials, renewals, cancellations, and refund requests work.</p>

      <h2>1. Free trial</h2>
      <p>Eligible new customers receive the trial period displayed at checkout. A payment method may be required. Unless cancelled before the displayed trial end, the paid subscription starts automatically and the payment method is charged. Introductory trial eligibility is limited to one per person or business unless RetainAI approves an exception.</p>

      <h2>2. Recurring billing</h2>
      <p>Paid plans automatically renew at the price, tax, currency, and billing interval shown at checkout until cancelled. Your renewal date is based on when paid service begins.</p>

      <h2>3. Cancellation</h2>
      <p>Cancel from Settings → Billing, which opens the Stripe billing portal. Cancelling there stops future renewals and takes effect at the end of the current paid period (or at the end of the trial), and you keep access until then. Deleting a workspace cancels its subscription. When you delete it now, or when a scheduled deletion&apos;s 14-day recovery window ends, RetainAI cancels any active subscription immediately, before removing data, and stops the deletion if the subscription cannot be cancelled. Cancelling this way ends access right away and does not refund the rest of the current period automatically. To keep access until the period ends, cancel in the billing portal first.</p>

      <h2>4. Refunds</h2>
      <p>Charges are generally non-refundable after a billing period begins. RetainAI will review timely requests involving:</p>
      <ul>
        <li>a duplicate RetainAI charge;</li>
        <li>an incorrect amount caused by a RetainAI billing error; or</li>
        <li>a verified service failure that materially prevented use of the paid service.</li>
      </ul>
      <p>Submit requests within 14 days of the charge. Approval is not guaranteed and does not limit non-waivable rights under applicable law. Approved refunds return to the original payment method; processing time depends on the financial institution.</p>

      <h2>5. Billing help</h2>
      <p>Email <a href="mailto:owner@retainai.ca">owner@retainai.ca</a> with the account email, charge date, and last four card digits. Never send a complete card number, password, or verification code.</p>

      <nav aria-label="Legal pages">
        <a href="/privacy-policy">Privacy Policy</a>
        <a href="/terms-of-service">Terms of Service</a>
        <a href="/">Return home</a>
      </nav>
    </LegalPage>
  );
}

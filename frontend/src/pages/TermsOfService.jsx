// src/pages/TermsOfService.jsx
import React from "react";

export default function TermsOfService() {
  return (
    <div className="min-h-screen bg-[#181a1b] text-gray-100">
      <div className="max-w-3xl mx-auto pt-16 pb-20 px-4">
        <h1 className="text-3xl md:text-4xl font-bold text-yellow-400 mb-7">Terms of Service</h1>

        <p className="text-sm text-gray-400 mb-8">
          Effective August 21, 2026 · Updated December 11, 2026
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">1. Acceptance of Terms</h2>
        <p className="mb-6">
          By using RetainAI, you agree to these Terms of Service and our{" "}
          <a href="/privacy-policy" className="text-yellow-300 underline">Privacy Policy</a>.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">2. Use of Service</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>You must provide accurate registration information.</li>
          <li>You are responsible for all activity on your account.</li>
          <li>Do not use RetainAI for unlawful, abusive, or harmful purposes.</li>
          <li>Do not send spam, impersonate others, bypass consent requirements, upload malicious code, probe the Service, or use it to make unlawful high-impact decisions.</li>
          <li>You are responsible for your contact data, message content, customer notices, and compliance with applicable privacy, telemarketing, anti-spam, and messaging-platform rules.</li>
          <li>For marketing follow-ups, record each recipient&apos;s permission and keep evidence of the consent you rely on under Canada&apos;s Anti-Spam Legislation (CASL). RetainAI requires a business name and mailing address for marketing email. The footer includes both, an unsubscribe link and your saved contact information. If you leave the contact field blank, it shows the workspace email address.</li>
          <li>A marketing unsubscribe stops marketing email from your business. Recording a booking can still trigger a booking confirmation. Send confirmations only for bookings the recipient agreed to. An invoice for an existing transaction may also arrive. Keep those messages limited to the transaction. Stripe sends the initial invoice using your connected account&apos;s invoice settings. Review the sender identity and contact information in that account before issuing invoices.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">3. Payment & Subscription</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>Plans are billed at the price, currency, taxes, and interval displayed at checkout.</li>
          <li>Eligible new customers receive the trial period displayed at checkout; a payment method may be required.</li>
          <li>Cancel anytime from your dashboard; cancellations take effect at the end of the current billing cycle.</li>
          <li>Trials, renewals, refunds, and billing corrections are governed by our <a href="/refund-policy" className="text-yellow-300 underline">Refund &amp; Cancellation Policy</a>.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">4. AI-Assisted Features</h2>
        <p className="mb-6">RetainAI may generate drafts, summaries, scores, or recommendations. AI output can be incomplete or incorrect and is not professional advice. You must review output before sending or acting on it and remain responsible for customer communications and business decisions.</p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">5. Data & Privacy</h2>
        <p className="mb-6">
          We handle your data according to our{" "}
          <a href="/privacy-policy" className="text-yellow-300 underline">Privacy Policy</a>.
        </p>
        <p className="mb-2">
          <b>Information about your clients.</b> You control the contact and message information you add about your own clients, and
          RetainAI processes it on your behalf. RetainAI will:
        </p>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>use it only to provide, secure and support the Service for you, never to sell it or advertise to your clients;</li>
          <li>keep it confidential, protect it with the safeguards described in the Privacy Policy, and share it only with the service providers listed there, for the features you use;</li>
          <li>tell you without undue delay if a breach of security safeguards affects it, and help you meet your own notification duties;</li>
          <li>help you answer your clients&apos; access, correction and deletion requests; and</li>
          <li>delete it from the live service when you delete your workspace, with backup copies removed as backups rotate.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">6. Connected Services</h2>
        <p className="mb-6">Optional integrations are also governed by their providers, including Meta/WhatsApp, Google, Stripe, and SendGrid. RetainAI is not responsible for third-party outages, policy changes, suspensions, or actions outside our control.</p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">7. Service Availability</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>We strive for high uptime but service may be interrupted for maintenance or unforeseen events.</li>
          <li>RetainAI is not liable for losses resulting from service interruptions.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">8. Account Suspension, Cancellation & Deletion</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>We may suspend or terminate accounts that violate these terms or abuse the service.</li>
          <li>You may export or delete workspace data using available account controls, subject to identity verification, backup rotation, legal retention, and any displayed recovery period.</li>
          <li>Deleting a workspace cancels its subscription. When you delete it now, or when a scheduled deletion&apos;s 14-day recovery window ends, RetainAI cancels any active subscription immediately, before removing data, and stops the deletion if the subscription cannot be cancelled. Cancelling this way ends access right away and does not refund the rest of the current period automatically. To keep access until the period ends, cancel in the billing portal first.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">9. Intellectual Property</h2>
        <p className="mb-6">RetainAI and its software, branding, and original content remain our property. You retain ownership of content you submit and grant RetainAI the limited rights needed to host, process, transmit, and protect it while providing the Service.</p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">10. Disclaimers & Liability</h2>
        <p className="mb-6">To the maximum extent permitted by law, the Service is provided “as is” and “as available.” RetainAI does not guarantee particular revenue, retention, delivery, or AI results. Nothing in these Terms excludes liability or consumer rights that cannot legally be excluded.</p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">11. Updates to Terms</h2>
        <p className="mb-6">
          These Terms may be updated periodically. We will notify users of significant changes via email or in-app notices.
        </p>

        <div className="mt-12 text-gray-400 text-sm pb-10">
          Questions? Email{" "}
          <a href="mailto:owner@retainai.ca" className="text-yellow-300 underline">
            owner@retainai.ca
          </a>
        </div>
      </div>
    </div>
  );
}

// src/pages/PrivacyPolicy.jsx
import React from "react";

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-[#181a1b] text-gray-100">
      <div className="max-w-3xl mx-auto pt-16 pb-20 px-4">
        <h1 className="text-3xl md:text-4xl font-bold text-yellow-400 mb-7">Privacy Policy</h1>

        <p className="text-sm text-gray-400 mb-8">
          Effective August 21, 2026 · Updated December 11, 2026 (customer email delivery)
        </p>

        <p className="mb-6">
          This Privacy Policy explains how RetainAI (“we”, “us”, “our”) collects, uses, and safeguards
          your information when you use our website and services (the “Service”). By using RetainAI,
          you agree to the practices described below.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">Partner referrals</h2>
        <p className="mb-6">Following an approved referral link sets a signed, first-party cookie for up to 60 days. If you create a new account in that browser, we record the partner code and reconcile membership invoices, refunds and commissions. Partners do not receive your contacts, messages or account email through this program. Referral accounting records use a hashed account identifier and Stripe references and may be retained after deletion for reconciliation and to prevent repeat referral claims. You can clear the cookie in your browser.</p>
        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">1. Information We Collect</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li><b>Account & Profile Data:</b> name, email, password (hashed), business details (e.g., business name, logo).</li>
          <li><b>Lead & Customer Data:</b> names, emails, phone numbers, tags/notes you add, message history, and appointment info.</li>
          <li><b>Usage Data:</b> app interactions, device/browser info, IP address, and diagnostic logs to improve performance.</li>
          <li><b>Cookies & Similar Tech:</b> only essential cookies: a sign-in session cookie that lasts up to 30 days, and the optional partner referral cookie described above (up to 60 days). We do not use advertising or analytics cookies. Google sign-in and Stripe payment pages load their own scripts, which may set cookies under Google&apos;s and Stripe&apos;s policies.</li>
          <li><b>Browser storage:</b> so your workspace opens quickly, the app keeps a copy of your contact list and your profile in your browser&apos;s local storage while you are signed in. Logging out, or an expired session, removes them; display preferences such as a remembered login email stay on that device. The free lost revenue scan reads your file inside your browser and does not upload it to RetainAI.</li>
          <li><b>Browser notifications:</b> if you allow notifications, we store your browser&apos;s push subscription (an endpoint address and encryption keys) with your workspace. It is deleted with your workspace, and you can withdraw permission in your browser settings at any time.</li>
          <li><b>Connected Services:</b> identifiers, authorization status, and event data needed for integrations you enable, such as WhatsApp, Google Calendar, email, Stripe, and booking tools (Calendly or Square Appointments).</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">2. How We Use Information</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>Provide and maintain the Service (e.g., login, messaging, automations, appointments).</li>
          <li>Improve features, performance, and user experience.</li>
          <li>Communicate with you about updates, security alerts, and support.</li>
          <li>Process payments and invoicing if you subscribe.</li>
          <li>Generate AI-assisted drafts, recommendations, relationship summaries, and workflow suggestions that you review before use, or that automations you turn on send for you.</li>
          <li>Detect fraud, abuse, security incidents, failed automations, and service errors.</li>
          <li>Comply with legal obligations and enforce our terms.</li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">3. Legal Basis (EEA/UK)</h2>
        <p className="mb-6">
          Where applicable, we process data under legitimate interests (operating and improving the Service),
          contract necessity (providing subscribed features), and consent (e.g., marketing where required).
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">4. Sharing & Processors</h2>
        <p className="mb-3">
          We do not sell your personal data. We may share data with trusted service providers who process it on our behalf:
        </p>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li><b>Payments:</b> Stripe (subscription billing, invoices).</li>
          <li><b>Email:</b> SendGrid delivers transactional emails, notifications, and customer follow-up and marketing emails on behalf of businesses using RetainAI.</li>
          <li><b>Calendars:</b> Google Calendar (optional user-connected feature).</li>
          <li>
            <b>Bookings:</b> Calendly or Square Appointments (optional, connected by the workspace owner, read-only). RetainAI
            reads scheduled bookings and their status, and uses each booking's customer email (Square: email or phone) only to
            match contacts the business already has. It does not store booking-form answers, create contacts, record consent or
            write anything back to those services.
          </li>
          <li><b>Messaging:</b> Meta/WhatsApp Cloud API (optional messaging feature).</li>
          <li>
            <b>AI drafting:</b> OpenRouter, which passes each AI request to one fixed model, OpenAI&apos;s GPT-4.1 mini, run only
            by OpenAI. See “AI Features” below.
          </li>
          <li><b>Hosting:</b> Render (servers, stored data and service logs, in Oregon, United States).</li>
        </ul>
        <p className="mb-6">
          We require processors to protect data and use it only as instructed by us.
          We may disclose information if required by law or to protect rights, safety, and security.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">AI Features</h2>
        <p className="mb-3">
          RetainAI&apos;s AI drafts and suggestions are produced by sending a request through{" "}
          <a href="https://openrouter.ai/privacy" className="text-yellow-300 underline" target="_blank" rel="noreferrer">OpenRouter</a>{" "}
          to one fixed model, OpenAI&apos;s GPT-4.1 mini (<code>openai/gpt-4.1-mini</code>), processed only by{" "}
          <a href="https://openai.com/policies/privacy-policy/" className="text-yellow-300 underline" target="_blank" rel="noreferrer">OpenAI</a>.
          RetainAI does not use OpenRouter&apos;s automatic model selection, and fallback to other providers or models is turned
          off. If OpenAI can&apos;t take a request, the AI feature says it is unavailable and the request is not sent anywhere
          else; writing and sending messages yourself keeps working. OpenRouter and OpenAI process each request under their own
          policies.
        </p>
        <p className="mb-3">Depending on the feature, a request can include:</p>
        <ul className="list-disc ml-6 mb-3 space-y-2">
          <li>
            When you ask for a message draft: the customer&apos;s name, tags and notes (up to 800 characters, or up to 1,600
            characters for AI Studio playbooks), up to eight recent conversation messages (up to 500 characters each),
            relationship status, the last contact date, birthday timing, and anything you type as extra context.
          </li>
          <li>
            When you turn on an automation that uses AI drafting: the customer&apos;s first name, your business name, your booking
            link and the reason the automation ran. These requests run without a separate click each time.
          </li>
        </ul>
        <p className="mb-3">
          This information can include data you imported from Google Contacts, such as a contact&apos;s name and notes. Where a
          contact has no name, their email address is used as the name. Notes and other free text can contain whatever was
          written in them, including contact details.
        </p>
        <p className="mb-6">
          RetainAI asks OpenRouter to route only to providers that do not collect request data, and the training and
          data-sharing options on RetainAI&apos;s OpenRouter account are turned off. Zero-data-retention routing is not currently
          enabled, so OpenAI may keep a request for a limited time under its own policy, for example to detect abuse. RetainAI does not
          use your data or Google user data to train AI models. You review AI drafts before you send them, except for messages
          sent by automations you turn on.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">5. Google User Data</h2>
        <p className="mb-3">
          If you connect Google, RetainAI requests read-only access to the Google data needed for the feature you choose:
          your calendar list and calendar events for the calendar view, and your contacts for contact import. We use this data
          only to provide and improve those user-facing RetainAI features, including AI drafting when you use it, as described
          in “AI Features” above. RetainAI does not use Google user data for advertising,
          sell it, or allow people to read it except when needed to provide support or security with your permission, to comply
          with law, or through service providers acting under our instructions.
        </p>
        <p className="mb-6">
          Authorization credentials and synchronized data are retained only as needed to keep the integration working.
          Authorization credentials are encrypted at the application layer, and synchronized data is protected by tenant access
          controls and our hosting and storage safeguards. You can disconnect a Google integration in RetainAI settings,
          revoke RetainAI in your Google Account permissions, delete imported contacts, or delete your RetainAI account. These
          actions remove the active connection and associated stored credentials, subject to limited backup, legal, fraud-prevention,
          and security retention described below. RetainAI&apos;s use and transfer of information received from Google APIs complies
          with the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="text-yellow-300 underline"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including its Limited Use requirements.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">6. Customer Responsibilities</h2>
        <p className="mb-6">
          RetainAI customers decide which contacts and messages they place in the Service and are responsible for having a lawful basis,
          required consent, and appropriate notices for customer communications. Do not upload payment-card data, government identifiers,
          health records, account passwords, or other sensitive information unless RetainAI expressly supports that use in writing.
        </p>
        <p className="mb-6">
          For the information customers place in RetainAI about their own clients, the customer is responsible for it and RetainAI
          processes it on the customer&apos;s behalf, as described in the Terms of Service. Marketing follow-ups identify the business
          and include its mailing address, contact information and an unsubscribe link. If the business leaves its contact field blank,
          the workspace email address appears in the footer. An unsubscribe stops marketing email from that business to that address.
        </p>
        <p className="mb-6">
          When a business records a booking, its booking confirmation can still arrive after a marketing unsubscribe. It includes the business&apos;s sender details
          and a link for marketing email preferences. Invoices for an existing transaction are separate from marketing follow-ups.
          Stripe sends the initial invoice using the business&apos;s connected account and its invoice settings.
          When a business uses RetainAI to resend an invoice, SendGrid delivers that email.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">7. Data Retention</h2>
        <p className="mb-6">
          We retain personal data for as long as your account is active or as needed to provide the Service.
          Workspace data is deleted or de-identified after a valid deletion request and any displayed recovery period, subject to backup
          rotation and records we must retain for legal, accounting, fraud-prevention, dispute, or security purposes.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">8. Security</h2>
        <p className="mb-6">
          We use administrative, technical, and organizational safeguards including access controls, hashed passwords, session protection,
          encrypted provider connections, backups, monitoring, and incident procedures. No system is completely secure. If a breach creates
          a real risk of significant harm, RetainAI will investigate and provide legally required notices.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">9. Your Choices & Rights</h2>
        <ul className="list-disc ml-6 mb-6 space-y-2">
          <li>Access, correct, or delete profile data from your account settings or by contacting support. The workspace owner can download a copy of the workspace (profile, team, contacts, payment records, follow-up log and booking connection details, without credentials) from Settings → Data &amp; Account, and can delete the workspace there.</li>
          <li>Ask us in writing for access to, or correction of, the personal information we hold about you. We answer within 30 days, as Canada&apos;s privacy law requires, and tell you if we need more time.</li>
          <li>If you are a client of a business that uses RetainAI, contact that business first: it decides what it keeps about you. We will help it answer your request.</li>
          <li>Unsubscribe from marketing communications (where applicable) using provided links.</li>
          <li>EEA/UK residents may have additional rights (e.g., objection, restriction, portability).</li>
          <li>
            If you are not satisfied with our answer, you can complain to the{" "}
            <a href="https://www.priv.gc.ca/en/report-a-concern/" className="text-yellow-300 underline" target="_blank" rel="noreferrer">Office of the Privacy Commissioner of Canada</a>
            {" "}or, in Quebec, the{" "}
            <a href="https://www.cai.gouv.qc.ca/" className="text-yellow-300 underline" target="_blank" rel="noreferrer">Commission d&apos;accès à l&apos;information</a>.
          </li>
        </ul>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">10. Where Information Is Processed</h2>
        <p className="mb-6">
          RetainAI is operated from Canada. Its servers and stored data are hosted by Render in Oregon, United States, and the service
          providers named in section 4 (including Stripe, SendGrid, Google, OpenRouter and OpenAI) may process information in the United
          States or other countries. Information processed outside Canada is subject to the laws of those countries and may be accessible
          to their courts, law enforcement and national security authorities. We choose providers with written privacy and security
          commitments, share only what each feature needs, and use appropriate safeguards (such as standard contractual clauses) for
          transfers from the EEA or UK.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">11. Children’s Privacy</h2>
        <p className="mb-6">
          RetainAI is not directed to children under 13 (or minimum age in your region). We do not knowingly collect data from children.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">12. Changes to this Policy</h2>
        <p className="mb-6">
          We may update this policy from time to time. We’ll notify you of material changes by email or in-app notices.
        </p>

        <h2 className="text-2xl font-bold text-yellow-300 mt-8 mb-2">13. Contact and Privacy Officer</h2>
        <p className="mb-6">
          RetainAI&apos;s owner is the person responsible for protecting personal information (our Privacy Officer).
          Privacy questions, access/correction requests, or complaints may be sent to{" "}
          <a href="mailto:owner@retainai.ca" className="text-yellow-300 underline">owner@retainai.ca</a>.
        </p>

      </div>
    </div>
  );
}

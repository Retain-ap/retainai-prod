import React from "react";
import { LuPlus } from "react-icons/lu";
import publicContent from "../publicContent.json";
import { ExampleList, HowItWorks, TryCompleting, TryContacting } from "./ExampleLines";
import { MarketingFooter, MarketingNav } from "./MarketingFrame";
import { CustomerProof, OwnerBlock, ProductCapture, SourcedProof } from "./MarketingProof";
import "./LandingPage.css";

export { MarketingFooter, MarketingNav };
export const BOOKING_URL = publicContent.bookingUrl;
export const faqs = publicContent.faqs;

export const useCases = [
  ["Salons and studios", "Turn first visits into repeat bookings with reminders and personal rebooking prompts."],
  ["Home services", "Keep estimates, scheduled visits, missed calls and follow-ups from slipping through."],
  ["Coaches and consultants", "Stay in touch with warm leads while keeping every message personal."],
  ["Local service teams", "Give the whole team one clear client history and a shared next action."],
];

// What the rest of the workspace holds, beside the visit lines.
const WORKSPACE = [
  ["WhatsApp", "Read and answer client conversations with their history beside you. It connects through Meta’s WhatsApp Business platform, with an account of your own."],
  ["Bookings", "Keep appointments, reminders and client records together on one calendar."],
  ["Automations", "Win-back, reminder, review and no-response messages. Each one shows its trigger and its actions before you turn it on."],
  ["Invoices", "Create an invoice, see whether it has been paid, and follow up from the same client record."],
  ["Import", "Bring in a CSV or vCard file, or Google Contacts. Check matches and duplicates before anything is saved."],
  ["Your data", "Export your workspace, or close your account, from Settings."],
];

export function FAQSection() {
  return (
    <section className="lp-section lp-split lp-faq" id="faq" aria-labelledby="faq-title">
      <div className="lp-split-head">
        <h2 id="faq-title">Know exactly what you’re signing up for.</h2>
        <a className="ui-link" href={BOOKING_URL}>Still unsure? Book a walkthrough</a>
      </div>
      <div className="lp-faq-list">
        {faqs.map(([question, answer], index) => (
          <details key={question} aria-label={question} open={index === 0}>
            <summary><span>{question}</span><LuPlus aria-hidden="true" /></summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** What the product does, shown with rows and words taken from it. */
export function ProductTour() {
  return (
    <section className="lp-section lp-product" id="product" aria-labelledby="product-title">
      <h2 id="product-title">What you do with the list</h2>

      <div className="lp-row lp-split">
        <div className="lp-split-head">
          <h3>Write to a client</h3>
          <p>RetainAI drafts a follow-up from the client’s visits, your notes and the tone you prefer. Change any word, or write your own. Write only to clients who have agreed to hear from you.</p>
        </div>
        <figure className="lp-letter">
          <figcaption>Example draft to Lily Pham, 23 days late</figcaption>
          <blockquote>Hi Lily, it’s Riley at Northside Hair. It’s been about 7 weeks since your last trim, so you’re due for a visit. Would you like me to find you a time this week?</blockquote>
          <p>A draft goes out only when you press Send.</p>
        </figure>
      </div>

      <div className="lp-row lp-split">
        <div className="lp-split-head">
          <h3>Complete a visit</h3>
          <p>The visit joins the client’s line and the next expected date moves with it. Press Complete to see it happen.</p>
        </div>
        <TryCompleting />
      </div>

      <div className="lp-row lp-split">
        <div className="lp-split-head">
          <h3>Keep track of who you reached</h3>
          <p>Omar unsubscribed from email, so his row offers no draft. Call him, mark him as contacted, and he leaves the list. If he has not booked in a week, he is back on it.</p>
        </div>
        <TryContacting />
      </div>

      <ProductCapture />

      <div className="lp-index">
        <h3>Also in the workspace</h3>
        <dl>
          {WORKSPACE.map(([name, copy]) => <div key={name}><dt>{name}</dt><dd>{copy}</dd></div>)}
        </dl>
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <div className="lp-page">
      <a className="lp-skip" href="#main-content">Skip to content</a>
      <MarketingNav home />

      <main id="main-content">
        <section className="lp-hero" aria-labelledby="hero-title">
          <div className="lp-hero-top">
            <h1 id="hero-title">See which regulars are due for a visit</h1>
            <p className="lp-lead">
              RetainAI works out how often each client comes in from their completed visits, then
              shows you who has gone past it and has not rebooked. You decide who to write to.
            </p>
            <div className="lp-hero-actions">
              <div>
                <a className="product-button primary lp-big-button" href="/signup">Start your 14-day trial</a>
                <a className="product-button lp-big-button" href="/lost-revenue-scan">Try the free revenue scan</a>
              </div>
              <p>Card required. $20 CAD per month after the trial. <a href={BOOKING_URL}>Book a 10-minute walkthrough</a></p>
            </div>
          </div>
          <ExampleList />
          <SourcedProof />
        </section>

        <HowItWorks />
        <ProductTour />
        <CustomerProof />
        <OwnerBlock walkthrough />

        <section className="lp-section lp-band" id="pricing" aria-labelledby="pricing-title">
          <PricingCard />
        </section>

        <FAQSection />
      </main>

      <MarketingFooter />
    </div>
  );
}

export function PricingCard() {
  return (
    <div className="lp-pricing">
      <div className="lp-pricing-main">
        <h2 id="pricing-title">One complete <span className="lp-whole">customer-retention</span> workspace.</h2>
        <div className="lp-price"><strong>$20</strong><span>CAD<br />per month</span></div>
        <p className="lp-price-anchor">Less than C$1 a day for RetainAI, billed C$20 monthly.</p>
        <p>One monthly plan, no annual commitment or separate feature tiers. Taxes and any connected-service charges are separate. Confirm your total at checkout.</p>
        <ol className="lp-trial">
          <li><strong>Today</strong> Your trial starts</li>
          <li><strong>After 14 days</strong> Your subscription begins unless you cancel</li>
        </ol>
      </div>
      <div className="lp-pricing-plan">
        <h3>RetainAI Standard</h3>
        <p>Contacts, conversations, appointments, insights, automations, invoices, team tools, and owner controls.</p>
        <ul>
          {["14-day trial", "Guided onboarding", "WhatsApp Business connection", "AI-assisted messaging", "Retention insights", "Cancel and export controls"].map((item) => <li key={item}>{item}</li>)}
        </ul>
        <a className="product-button primary lp-big-button" href="/signup">Start your trial</a>
        <p>Paid by card through Stripe. Cancel anytime, export your data.</p>
        <p>Payment method required. Subscription begins after the trial unless cancelled.</p>
      </div>
    </div>
  );
}

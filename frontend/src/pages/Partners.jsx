import React, { useMemo } from "react";
import { LuPlus } from "react-icons/lu";
import { MarketingFooter, MarketingNav } from "../components/LandingPage";
import { localToday, sampleScan } from "../lostRevenueScan";
import publicContent from "../publicContent.json";
import ScanLines from "./ScanLines";
import "./PublicPage.css";
import "./Partners.css";

const enquiry = `mailto:owner@retainai.ca?subject=${encodeURIComponent("RetainAI partnership enquiry")}&body=${encodeURIComponent("Hi RetainAI,\n\nI’m interested in a partnership.\n\nName and business:\nWebsite or public profile:\nTypes of businesses I work with:\nHow I’d introduce RetainAI:\n\nThank you!")}`;

const MONTHS = Array.from({ length: 12 }, (_, month) => month + 1);

function Question({ ask, children }) {
  return <details className="pg-fold"><summary>{ask} <LuPlus aria-hidden="true" /></summary><p>{children}</p></details>;
}

export default function Partners() {
  const today = useMemo(() => localToday(), []);
  const guests = useMemo(() => sampleScan(today).lapsedRegulars.slice(0, 3), [today]);

  return (
    <div className="lp-page pg rp-page">
      <a className="lp-skip" href="#partner-main">Skip to content</a>
      <MarketingNav secondaryTrial />
      <main id="partner-main" className="pg-main" tabIndex={-1}>
        <section className="rp-hero" aria-labelledby="partner-title">
          <div>
            <h1 className="pg-title" id="partner-title">Help your clients keep more customers</h1>
            <p className="pg-lead">Bring customer follow-up into the services you already offer. Introduce RetainAI to local businesses that need a clearer way to manage relationships, rebooking and the next conversation.</p>
            <div className="pg-actions">
              <a className="product-button primary" href="#partner-contact">Discuss a partnership</a>
              <a className="product-button" href="/#product">Explore the product</a>
            </div>
            <p className="pg-quiet">For agencies, business coaches and trusted advisors.</p>
          </div>
          <figure className="rp-share" aria-labelledby="partner-share">
            <figcaption id="partner-share"><b>30%</b> of each qualifying payment, for 12 months</figcaption>
            {/* Twelve monthly payments; the filled part is the partner's. */}
            <div className="rp-months" aria-hidden="true">{MONTHS.map((month) => <i key={month} />)}</div>
            <div className="rp-months-ends" aria-hidden="true"><span>First payment</span><span>12 months</span></div>
            <p>{publicContent.partners.terms}</p>
          </figure>
        </section>

        <section className="pg-section rp-example" aria-labelledby="partner-example">
          <div className="rp-split">
            <h2 className="pg-heading" id="partner-example">A great first visit. What happens next?</h2>
            <p className="pg-lead">A salon owner wants to follow up with guests who haven’t booked again. RetainAI shows who is past their usual visit, and by how long.</p>
          </div>
          <ScanLines clients={guests} today={today} labelledBy="partner-example" dates worth={false} />
          <p className="pg-quiet">Example workflow with invented clients.</p>
          <ol className="rp-three">
            <li><h3>Find the next conversation</h3><p>Review customer history and follow-up priorities.</p></li>
            <li><h3>Make the message personal</h3><p>Review and edit an AI-assisted draft before sending.</p></li>
            <li><h3>Keep the next step visible</h3><p>Track the reply, appointment or follow-up in one workspace.</p></li>
          </ol>
        </section>

        <section className="pg-section pg-band rp-split" aria-labelledby="partner-today-title">
          <h2 className="pg-heading" id="partner-today-title">What your clients get today</h2>
          <ul className="rp-benefits">{publicContent.partners.benefits.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>

        <section className="pg-section" aria-labelledby="partner-fit-title">
          <h2 className="pg-heading rp-fit" id="partner-fit-title">A useful next step for the clients you already serve</h2>
          <div className="rp-three">
            <article><h3>Marketing agencies</h3><p><b>Keep the conversation going after the campaign.</b> Introduce a follow-up workspace alongside the leads and attention you help generate.</p></article>
            <article><h3>Business coaches</h3><p><b>Turn good advice into a daily routine.</b> Help owners build a repeatable habit around customer history, rebooking and timely replies.</p></article>
            <article><h3>Consultants &amp; advisors</h3><p><b>Recommend a system for the next step.</b> Connect clients with a practical place for contacts, appointments, invoices and follow-up.</p></article>
          </div>
        </section>

        <section className="pg-section pg-band rp-split" id="how-it-works" aria-labelledby="partner-process-title">
          <div>
            <h2 className="pg-heading" id="partner-process-title">A small pilot, then a clear way forward</h2>
            <p>We’re welcoming referral partners who understand the everyday needs of service businesses.</p>
            <p><a className="pg-link" href="/#pricing">See current customer pricing</a></p>
          </div>
          <ol className="rp-steps">
            <li><h3>Tell us who you help</h3><p>Share your business, public website and the types of clients you work with. No client list is needed.</p></li>
            <li><h3>Find a useful introduction</h3><p>Discuss a real use case and how you would show RetainAI to a suitable business.</p></li>
            <li><h3>Agree the offer, then promote</h3><p>Accepted partners receive a tracked link and written terms: 30% of qualifying membership payments for 12 months, with clear attribution and refund rules.</p></li>
          </ol>
        </section>

        <section className="pg-section rp-split" aria-labelledby="partner-faq-title">
          <h2 className="pg-heading" id="partner-faq-title">Know what you’re recommending</h2>
          <div>
            <Question ask="Is this a paid affiliate program?">Yes. Approved partners earn 30% of qualifying membership payments for the first 12 months. Apply below; we confirm the partnership and activate your personal link after written acceptance. An enquiry alone does not enrol you.</Question>
            <Question ask="What could I earn?">Earn 30% of qualifying base membership payments for 12 months from a referred customer’s first successful payment. Commission is calculated after discounts, before tax; add-ons, free trials and unpaid invoices do not earn commission. Refunds reduce commission and disputes put it on hold. At the current CA$20 monthly base price, a full-price payment earns CA$6 before any later refund adjustment.</Question>
            <Question ask="How are referrals tracked?">Your approved link credits the first valid referral for a new account created within 60 days on the same browser. Existing accounts, self-referrals and duplicate accounts are excluded. Clearing cookies or changing browsers can prevent attribution. The 12-month window does not restart after cancellation or rejoining.</Question>
            <Question ask="When are commissions paid?">Commissions have a 30-day hold and are reviewed monthly. We reconcile payments and refunds before paying; later refunds are deducted from future balances. Accepted partners confirm payment details in writing. No purchase is needed to apply, and earnings are not guaranteed.</Question>
            <Question ask="What should I show a potential customer?">Start with one follow-up they struggle to keep track of. Show how customer history, an editable message draft and a visible next action fit that workflow. Use demo data or information the business has agreed to share. <a className="pg-link" href="/#product">See the product overview.</a></Question>
            <Question ask="Can I explore it before recommending it?">Yes. Review the <a className="pg-link" href="/#product">product overview</a> and <a className="pg-link" href="/#pricing">current pricing and trial terms</a>, or email us about your use case before signing up. A paid account is not required to enquire about a partnership.</Question>
            <Question ask="How should I explain the partnership?">Clearly disclose any payment, free access or other benefit alongside your recommendation. Use your honest experience and avoid guarantees about revenue, bookings or customer results.</Question>
          </div>
        </section>

        <section className="pg-section pg-band rp-contact" id="partner-contact" aria-labelledby="partner-contact-title">
          <div>
            <h2 className="pg-heading" id="partner-contact-title">Who could you help follow up better?</h2>
            <p className="pg-lead">Tell us about your business and the clients you support. We’ll explore whether a partnership is a good fit.</p>
            <ul>
              <li>Start with your existing expertise</li>
              <li>Agree the terms before you promote</li>
              <li>Keep the recommendation honest</li>
            </ul>
          </div>
          <div>
            <a className="product-button primary" href={enquiry}>Email your interest</a>
            <p>Opens a draft in your email app for you to review and send. Or write to <a className="pg-link" href="mailto:owner@retainai.ca">owner@retainai.ca</a>.</p>
            <p className="pg-small">Share public work links only; please leave out client records and private account details. <a className="pg-link" href="/privacy-policy">Privacy policy</a></p>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </div>
  );
}

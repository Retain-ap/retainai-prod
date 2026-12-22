import React from "react";
import publicContent from "../publicContent.json";
import { ExampleList, RhythmFigure } from "../components/ExampleLines";
import { BOOKING_URL, FAQSection, MarketingFooter, MarketingNav, PricingCard, ProductTour, useCases } from "../components/LandingPage";
import { CustomerProof, OwnerBlock, SourcedProof } from "../components/MarketingProof";

const CATEGORY = "/retention-crm-for-service-businesses";
const GUIDE = "/find-customers-who-stopped-rebooking";

const RELATED = [
  ["/features", "Explore the features"],
  ["/pricing", "See pricing and trial terms"],
  ["/about", "Meet the owner"],
  [CATEGORY, "Retention CRM for service businesses"],
  [GUIDE, "Guide: find customers who stopped rebooking"],
  ["/lost-revenue-scan", "Free lost revenue scan"],
];

// A heading of two sentences breaks between them before it breaks inside one.
// The page served before the app starts does the same (seo/routeHtml.js).
const sentences = (heading) => heading.match(/[^.?!]+[.?!]*/g).map((part) => part.trim());

export default function MarketingPage({ path }) {
  const page = publicContent.pages[path];
  return (
    <div className="lp-page">
      <a className="lp-skip" href="#main-content">Skip to content</a>
      <MarketingNav current={path} />
      <main id="main-content">
        <header className="lp-hero-top lp-route-top">
          <h1>{sentences(page.heading).map((part, index) => <React.Fragment key={part}>{index ? " " : ""}<span>{part}</span></React.Fragment>)}</h1>
          <p className="lp-lead">{page.intro}</p>
          <div className="lp-hero-actions">
            <div>
              <a className="product-button primary lp-big-button" href="/signup">Start your 14-day trial</a>
              <a className="product-button lp-big-button" href={BOOKING_URL}>Book a 10-minute walkthrough</a>
            </div>
          </div>
        </header>

        {path === GUIDE && <RhythmFigure />}
        {path === CATEGORY && <ExampleList large={false} />}

        {page.sections.length > 0 && (
          <div className="lp-section lp-articles">
            {page.sections.map((section) => (
              <section key={section.heading} className="lp-row lp-split">
                <h2>{section.heading}</h2>
                <p>{section.copy}</p>
              </section>
            ))}
          </div>
        )}

        {path === GUIDE && (
          <section className="lp-section lp-band lp-callout">
            <h2>Skip the spreadsheet work.</h2>
            <p>Drop a bookings or customer export into the free lost revenue scan. It does steps 2 to 4 in seconds, in your browser, and gives you a win-back list.</p>
            <a className="product-button primary lp-big-button" href="/lost-revenue-scan">Run the free scan</a>
          </section>
        )}
        {path === "/about" && <OwnerBlock />}
        {path === "/features" && <ProductTour />}
        {(path === "/customers" || path === CATEGORY) && (
          <section className="lp-section lp-articles" aria-labelledby="use-cases-title">
            <h2 id="use-cases-title">Find your day-to-day work.</h2>
            {useCases.map(([title, copy]) => <div key={title} className="lp-row lp-split"><h3>{title}</h3><p>{copy}</p></div>)}
          </section>
        )}
        {path === "/customers" && <><CustomerProof /><SourcedProof /></>}
        {(path === "/pricing" || path === CATEGORY) && (
          <section className="lp-section lp-band" aria-labelledby="pricing-title"><PricingCard /></section>
        )}
        {path === "/pricing" && <FAQSection />}

        <nav className="lp-section lp-related" aria-label="Explore RetainAI">
          <div className="lp-row lp-split">
            <h2>Read next</h2>
            <ul>{RELATED.filter(([href]) => href !== path).map(([href, label]) => <li key={href}><a className="ui-link" href={href}>{label}</a></li>)}</ul>
          </div>
        </nav>
      </main>
      <MarketingFooter />
    </div>
  );
}

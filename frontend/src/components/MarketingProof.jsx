import React from "react";
import publicContent from "../publicContent.json";
import proofContent from "../proofContent.json";

// Empty evidence stays out of the public page. See docs/HEYCATCH_EVIDENCE.md
// for the required source, permission and date before publishing a claim.
export function CustomerProof({ proof = proofContent }) {
  const quotes = proof.testimonials.filter((item) => item.approved === true &&
    item.name && item.quote && item.business && item.location && item.photo && item.source && item.approvedOn);
  if (!quotes.length) return null;
  return (
    <section className="lp-section lp-proof" aria-labelledby="customer-proof-title">
      <h2 id="customer-proof-title">In their own words.</h2>
      {quotes.map((quote) => (
        <figure key={`${quote.name}-${quote.business}`} className="lp-row lp-split">
          <figcaption>
            <img src={quote.photo} alt={quote.name} width="64" height="64" loading="lazy" />
            <span><strong>{quote.name}</strong><span>{quote.business}, {quote.location}</span></span>
          </figcaption>
          <blockquote>{quote.quote}</blockquote>
        </figure>
      ))}
    </section>
  );
}

export function SourcedProof({ proof = proofContent }) {
  const { usage, externalMention: mention } = proof;
  const showUsage = usage?.approved === true && usage.label && usage.source && usage.updatedOn && Number.isFinite(usage.count) && usage.count > 0;
  const showMention = mention?.approved === true && mention.title && mention.url?.startsWith("https://") && mention.publishedOn;
  if (!showUsage && !showMention) return null;
  return (
    <aside className="lp-sourced" aria-label="Verified RetainAI evidence">
      {showUsage && <p><strong>{usage.count.toLocaleString("en-CA")} {usage.label}</strong><span>Source: {usage.source}. Updated <time dateTime={usage.updatedOn}>{usage.updatedOn}</time>.</span></p>}
      {showMention && <p><a href={mention.url}>{mention.title}</a><span>Published <time dateTime={mention.publishedOn}>{mention.publishedOn}</time>.</span></p>}
    </aside>
  );
}

/** `walkthrough` adds the booking link, for pages that don't already show it. */
export function OwnerBlock({ proof = proofContent, walkthrough = false }) {
  const { owner } = proof;
  return (
    <section className="lp-section lp-split lp-owner" id="owner" aria-labelledby="owner-title">
      <div className="lp-split-head">
        {owner.photo && <img src={owner.photo} alt={owner.name} width="240" height="240" loading="lazy" />}
        <h2 id="owner-title">{owner.name}</h2>
        <p>{owner.role}</p>
      </div>
      <div className="lp-owner-words">
        {owner.whyBuilt && <p>{owner.whyBuilt}</p>}
        <p>Questions about setup, the product or your subscription? Contact Mateo directly at <a href={`mailto:${owner.email}`}>{owner.email}</a>.</p>
        {(walkthrough || owner.profileUrl) && (
          <p className="lp-owner-actions">
            {walkthrough && <a className="product-button" href={publicContent.bookingUrl}>Book a 10-minute walkthrough</a>}
            {owner.profileUrl && <a className="ui-link" href={owner.profileUrl}>Meet Mateo</a>}
          </p>
        )}
      </div>
    </section>
  );
}

const inWords = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * The real workspace, photographed. `productCapture.phone` (src, alt, width,
 * height) is optional: with it, phones get the phone picture at a size they
 * can read and wider screens show both side by side.
 */
export function ProductCapture({ proof = proofContent }) {
  const capture = proof.productCapture;
  if (!capture?.src || !capture.alt || !capture.capturedOn) return null;
  const phone = capture.phone?.src && capture.phone.alt ? capture.phone : null;
  return (
    <figure className={`lp-capture${phone ? " has-phone" : ""}`} aria-label="RetainAI workspace with example data">
      <a className="lp-capture-wide" href={capture.src} aria-label="Open the RetainAI workspace screenshot at full size">
        <img src={capture.src} alt={capture.alt} width={capture.width} height={capture.height} loading="lazy" decoding="async" />
      </a>
      {phone && (
        <a className="lp-capture-phone" href={phone.src} aria-label="Open the RetainAI phone screenshot at full size">
          <img src={phone.src} alt={phone.alt} width={phone.width} height={phone.height} loading="lazy" decoding="async" />
        </a>
      )}
      <figcaption><strong>Actual RetainAI workspace with example data</strong><span>Captured <time dateTime={capture.capturedOn}>{inWords(capture.capturedOn)}</time>. Open the image to see the details.</span></figcaption>
    </figure>
  );
}

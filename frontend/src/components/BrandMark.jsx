import React from "react";

/**
 * RetainAI's mark: three visits on a line and the next one, still open. It is
 * the same drawing the product uses for a client's rhythm. It reads at 24px.
 */
export default function BrandMark({ size = 28, className = "" }) {
  return (
    <svg className={`brand-mark ${className}`} width={size * 1.5} height={size} viewBox="0 0 48 32" fill="none" aria-hidden="true" focusable="false">
      <path d="M5 16h30" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="6" cy="16" r="4.5" fill="currentColor" />
      <circle cx="18" cy="16" r="4.5" fill="currentColor" />
      <circle cx="30" cy="16" r="4.5" fill="currentColor" />
      <circle cx="41" cy="16" r="5" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

/** The mark with the name beside it, in the heading font. */
export function Wordmark({ size = 24, className = "" }) {
  return (
    <span className={`wordmark ${className}`}>
      <BrandMark size={size} />
      <span>RetainAI</span>
    </span>
  );
}

import React from "react";

export default function StripeSetupLink({ status }) {
  return (
    <a className="product-button" href="/app?tab=integrations"
      style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>
      {status === "unknown" ? "Check Stripe status" : status === "pending" ? "Finish setup" : "Connect Stripe"}
    </a>
  );
}

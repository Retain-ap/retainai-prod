import React from "react";

export default function StripeSetupLink({ status }) {
  return (
    <a className="product-button" href="/app?tab=integrations">
      {status === "unknown" ? "Check Stripe status" : status === "pending" ? "Finish setup" : "Connect Stripe"}
    </a>
  );
}

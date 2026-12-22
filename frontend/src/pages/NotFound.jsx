import React from "react";
import { Wordmark } from "../components/BrandMark";
import "./PublicPage.css";
import "./NotFound.css";

export default function NotFound() {
  return (
    <div className="lp-page pg">
      <main className="pg-main nf-page">
        <Wordmark size={26} />
        <h1 className="pg-title">Page not found</h1>
        <p className="pg-lead">This page doesn't exist or has moved. Check the address, or continue from one of these pages.</p>
        <nav className="pg-actions" aria-label="Helpful pages">
          <a className="product-button primary" href="/">RetainAI home</a>
          <a className="product-button" href="/pricing">Pricing</a>
          <a className="product-button" href="/signup">Start your trial</a>
          <a className="product-button" href="/login">Log in</a>
        </nav>
      </main>
    </div>
  );
}

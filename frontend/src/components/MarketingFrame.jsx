import React, { useEffect, useRef, useState } from "react";
import { LuMenu, LuX } from "react-icons/lu";
import { Wordmark } from "./BrandMark";
import useBackToClose, { leavingPage } from "./useBackToClose";
import "./LandingPage.css";

// The header and footer that every public page shares.

const SECTIONS = [
  ["how-it-works", "How it works"],
  ["product", "Product"],
  ["pricing", "Pricing"],
  ["faq", "FAQ"],
];

/**
 * home     the page is the home page, so section links stay on it
 * current  the path being shown, to mark it in the menu
 */
export function MarketingNav({ home = false, current = "", trialHref = "/signup", onTrialClick }) {
  const menuRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useBackToClose(menuOpen, () => {
    menuRef.current.open = false;
    setMenuOpen(false);
  });
  // The section named in the address exists only once the page has been drawn.
  useEffect(() => {
    const name = window.location.hash.slice(1);
    if (name) document.getElementById(name)?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, []);
  useEffect(() => {
    const menu = menuRef.current;
    const closeOutside = (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, []);

  const section = (id) => `${home ? "" : "/"}#${id}`;
  const here = (path) => (current === path ? "page" : undefined);

  return (
    <header className="lp-head">
      <a className="lp-brand" href="/" aria-label="RetainAI home"><Wordmark size={24} /></a>
      <nav className="lp-nav" aria-label="Main navigation">
        <div className="lp-nav-links">
          {SECTIONS.map(([id, label]) => <a key={id} href={section(id)}>{label}</a>)}
          <a href="/customers" aria-current={here("/customers")}>Who it’s for</a>
        </div>
        <a className="lp-login" href="/login">Log in</a>
        <a className="product-button lp-head-trial" href={trialHref} onClick={onTrialClick}>Start free trial</a>
        <details
          className="lp-menu"
          aria-label="Site sections"
          ref={menuRef}
          onToggle={(event) => setMenuOpen(event.currentTarget.open)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !event.currentTarget.open) return;
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary").focus();
          }}
        >
          <summary aria-label="Explore">
            <span>Explore</span>
            <LuMenu className="lp-menu-closed" aria-hidden="true" />
            <LuX className="lp-menu-opened" aria-hidden="true" />
          </summary>
          <div className="lp-menu-panel" onClick={(event) => {
            if (!event.target.closest("a")) return;
            leavingPage();
            menuRef.current.open = false;
          }}>
            {SECTIONS.map(([id, label]) => <a key={id} href={section(id)}>{label}</a>)}
            <a href="/customers" aria-current={here("/customers")}>Who it’s for</a>
            <a href="/lost-revenue-scan" aria-current={here("/lost-revenue-scan")}>Free revenue scan</a>
            <a href="/about" aria-current={here("/about")}>About</a>
          </div>
        </details>
      </nav>
    </header>
  );
}

const FOOTER = [
  ["Product", [
    ["/#product", "Product"],
    ["/#pricing", "Pricing"],
    ["/lost-revenue-scan", "Free lost revenue scan"],
    ["/find-customers-who-stopped-rebooking", "Rebooking guide"],
    ["/login", "Log in"],
  ]],
  ["Company", [
    ["/customers", "Who it’s for"],
    ["/retention-crm-for-service-businesses", "Service business CRM"],
    ["/about", "About Mateo & RetainAI"],
    ["/partners", "Partner with RetainAI"],
  ]],
  ["Legal and support", [
    ["/privacy-policy", "Privacy"],
    ["/terms-of-service", "Terms"],
    ["/refund-policy", "Refunds & cancellations"],
    ["mailto:owner@retainai.ca", "Support"],
  ]],
];

export function MarketingFooter() {
  return (
    <footer className="lp-foot">
      <div className="lp-foot-brand">
        <Wordmark size={24} />
        <p>Mateo Zufic, owner of RetainAI</p>
      </div>
      {FOOTER.map(([name, links]) => (
        <nav key={name} aria-label={name}>
          {links.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
        </nav>
      ))}
      <p className="lp-foot-legal">© {new Date().getFullYear()} RetainAI. All rights reserved.</p>
    </footer>
  );
}

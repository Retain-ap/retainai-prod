import React, { useEffect, useMemo, useState } from "react";
import { LuPlus } from "react-icons/lu";
import { MarketingFooter, MarketingNav } from "../components/LandingPage";
import "./PublicPage.css";
import "./LegalPage.css";

function textOf(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return React.isValidElement(node) ? textOf(node.props.children) : "";
}

// "4. Sharing & Processors" becomes "sharing-processors", so a link keeps
// working if the sections are renumbered.
const slug = (title) => title.toLowerCase().replace(/^\d+\.\s*/, "").replace(/[’']/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The page a legal document is set on. The document is written as plain
 * headings, paragraphs and lists; each h2 gets an address and an entry in the
 * contents list.
 */
export default function LegalPage({ title, dates, children }) {
  const { sections, body } = useMemo(() => {
    const found = [];
    const marked = React.Children.map(children, (child) => {
      if (!React.isValidElement(child) || child.type !== "h2") return child;
      const name = textOf(child);
      const id = slug(name);
      found.push({ id, name });
      return React.cloneElement(child, { id });
    });
    return { sections: found, body: marked };
  }, [children]);
  // Beside the text the list stays open; above it, on a small screen, it waits to be asked.
  const [open] = useState(() => window.matchMedia?.("(min-width: 1000px)")?.matches ?? true);

  // The section named in the address exists only once this page has been drawn.
  useEffect(() => {
    const name = window.location.hash.slice(1);
    if (name) document.getElementById(name)?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, []);

  return (
    <div className="lp-page pg">
      <a className="lp-skip" href="#legal-main">Skip to content</a>
      <MarketingNav secondaryTrial />
      <main id="legal-main" className="pg-main legal-page" tabIndex={-1}>
        <header>
          <h1 className="pg-title">{title}</h1>
          <p>{dates}</p>
        </header>
        <nav aria-label="Contents">
          <details open={open}>
            <summary>Contents <LuPlus aria-hidden="true" /></summary>
            <ul>{sections.map(({ id, name }) => <li key={id}><a href={`#${id}`}>{name}</a></li>)}</ul>
          </details>
        </nav>
        <article>{body}</article>
      </main>
      <MarketingFooter />
    </div>
  );
}

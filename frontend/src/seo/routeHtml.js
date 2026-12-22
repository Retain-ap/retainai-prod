// Builds each public route's initial HTML from the homepage build output, so a
// crawler gets the route's own title, description, canonical URL and summary
// before JavaScript runs (Google advises against relying on JavaScript to change
// an initial canonical). CommonJS so scripts/prerender-routes.js (Node) and Jest
// can both load it. Every replacement must match exactly once, or the build fails.

const SITE = "https://www.retainai.ca";
const publicContent = require("../publicContent.json");
const defaultPreview = require("../routeMeta.json")["/"].preview;

// Indexable public pages, and pages that must never be indexed.
const PUBLIC_ROUTES = ["/partners", "/lost-revenue-scan", "/signup", "/privacy-policy", "/terms-of-service", "/refund-policy", ...Object.keys(publicContent.pages)];
const PRIVATE_ROUTES = ["/login", "/accept-invite"];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function countMatches(html, pattern) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return (html.match(new RegExp(pattern.source, flags)) || []).length;
}

function replaceOnce(html, pattern, replace, label) {
  const found = countMatches(html, pattern);
  if (found !== 1) throw new Error(`prerender: expected exactly one ${label}, found ${found}`);
  return html.replace(pattern, replace);
}

function setAttribute(html, tagPattern, attribute, value, label) {
  const attr = new RegExp(`\\s${attribute}="[^"]*"`);
  return replaceOnce(html, tagPattern, (tag) => {
    if (!attr.test(tag)) throw new Error(`prerender: ${label} has no ${attribute}`);
    return tag.replace(attr, () => ` ${attribute}="${escapeHtml(value)}"`);
  }, label);
}

// What a page shows before React takes over, or without JavaScript. It uses the
// public pages' own classes (LandingPage.css, in the main stylesheet), so the
// header and the first screen stay where they are when the app starts.
const link = (href, label) => `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
const button = (href, label, primary = false) => `<a class="product-button${primary ? " primary" : ""} lp-big-button" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
const row = (heading, copy) => `<section class="lp-row lp-split"><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(copy)}</p></section>`;
// As in MarketingPage.jsx: a heading of two sentences breaks between them.
const headline = (text) => text.match(/[^.?!]+[.?!]*/g).map((part) => `<span>${escapeHtml(part.trim())}</span>`).join(" ");
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M5 12h14M12 5v14" /></svg>';
const EXPLORE = [
  ["/features", "Features"],
  ["/pricing", "Pricing"],
  ["/about", "About Mateo & RetainAI"],
  ["/retention-crm-for-service-businesses", "Retention CRM for service businesses"],
  ["/find-customers-who-stopped-rebooking", "Find customers who stopped rebooking"],
  ["/lost-revenue-scan", "Free lost revenue scan"],
];

function exploreFallback(path) {
  return `<nav class="lp-section lp-related" aria-label="Explore RetainAI"><div class="lp-row lp-split"><h2>Read next</h2><ul>${EXPLORE.filter(([href]) => href !== path)
    .map(([href, label]) => `<li><a class="ui-link" href="${href}">${escapeHtml(label)}</a></li>`).join("")}</ul></div></nav>`;
}

function fallbackContent(meta, path) {
  const page = publicContent.pages[path];
  const rows = page ? page.sections.map((section) => row(section.heading, section.copy)).join("") : "";
  const actions = page
    ? button("/signup", "Start your 14-day trial", true) + button(publicContent.bookingUrl, "Book a 10-minute walkthrough")
    : path === "/signup" ? button("/signup", "Start a 14-day trial", true) : button("/", "RetainAI home");
  return (
    `<main><header class="lp-hero-top lp-route-top"><h1>${page ? headline(page.heading) : escapeHtml(meta.title)}</h1>` +
    `<p class="lp-lead">${escapeHtml(page?.intro || meta.description)}</p>` +
    `<div class="lp-hero-actions"><div>${actions}</div></div></header>` +
    (rows ? `<div class="lp-section lp-articles">${rows}</div>` : "") +
    (path === "/about" ? '<section class="lp-section"><p>Mateo Zufic, owner of RetainAI. <a href="mailto:owner@retainai.ca">Contact Mateo</a>.</p></section>' : "") +
    (path === "/pricing" ? faqFallback() : "") +
    (path === "/partners" ? partnerFallback() : "") +
    (path === "/lost-revenue-scan" ? `<section class="lp-section lp-articles"><p>The scan runs in your browser with JavaScript; your file is never uploaded. ${link("/find-customers-who-stopped-rebooking", "Read the guide to finding customers who stopped rebooking")}, or ${link("/signup", "start a 14-day trial")}.</p></section>` : "") +
    (page ? exploreFallback(path) : "") +
    "</main>"
  );
}

// The partner terms and live product benefits, shared with the Partners page so
// crawlers and no-JavaScript readers see the same offer.
function partnerFallback() {
  const partners = publicContent.partners;
  return `<div class="lp-section lp-articles" role="group" aria-label="Partner terms">${row("Partner terms", partners.terms)}` +
    `<section class="lp-row lp-split"><h2>What your clients get today</h2><ul>${partners.benefits.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>` +
    '<p><a href="mailto:owner@retainai.ca?subject=RetainAI%20partnership%20enquiry">Email your interest</a>. An enquiry alone does not enrol you; earnings are not guaranteed.</p></div>';
}

function faqFallback() {
  return '<section class="lp-section lp-split lp-faq" id="faq" aria-label="Questions, answered"><h2>Know exactly what you’re signing up for.</h2><div class="lp-faq-list">' +
    publicContent.faqs.map(([question, answer], index) => `<details${index === 0 ? " open" : ""}><summary><span>${escapeHtml(question)}</span>${PLUS}</summary><p>${escapeHtml(answer)}</p></details>`).join("") + "</div></section>";
}

function faqSchema() {
  return { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: publicContent.faqs.map(([question, answer]) => ({ "@type": "Question", name: question, acceptedAnswer: { "@type": "Answer", text: answer } })) };
}

/**
 * @param {string} html  the built homepage HTML
 * @param {string} path  a key of routeMeta, e.g. "/partners"
 * @param {{title: string, description: string, preview?: {url: string, alt: string}}} meta
 * @param {{indexable: boolean}} options
 */
function renderRouteHtml(html, path, meta, { indexable }) {
  if (!meta || !meta.title || !meta.description) throw new Error(`prerender: no metadata for ${path}`);
  const canonical = indexable ? `${SITE}${path === "/" ? "/" : path}` : `${SITE}/`;
  const preview = meta.preview ?? defaultPreview;
  if (!preview?.url || !preview.alt?.trim()) throw new Error(`prerender: incomplete preview for ${path}`);
  let out = html;
  out = replaceOnce(out, /<title>[^<]*<\/title>/, () => `<title>${escapeHtml(meta.title)}</title>`, "<title>");
  const tags = [
    [/<meta name="description"[^>]*>/, "content", meta.description, "description"],
    [/<meta name="robots"[^>]*>/, "content", indexable ? "index,follow,max-image-preview:large" : "noindex,nofollow", "robots"],
    [/<link rel="canonical"[^>]*>/, "href", canonical, "canonical"],
    [/<meta property="og:title"[^>]*>/, "content", meta.title, "og:title"],
    [/<meta property="og:description"[^>]*>/, "content", meta.description, "og:description"],
    [/<meta property="og:url"[^>]*>/, "content", canonical, "og:url"],
    [/<meta property="og:image"[^>]*>/, "content", preview.url, "og:image"],
    [/<meta property="og:image:alt"[^>]*>/, "content", preview.alt, "og:image:alt"],
    [/<meta name="twitter:image"[^>]*>/, "content", preview.url, "twitter:image"],
    [/<meta name="twitter:image:alt"[^>]*>/, "content", preview.alt, "twitter:image:alt"],
    [/<meta name="twitter:title"[^>]*>/, "content", meta.title, "twitter:title"],
    [/<meta name="twitter:description"[^>]*>/, "content", meta.description, "twitter:description"],
  ];
  for (const [pattern, attribute, value, label] of tags) {
    out = setAttribute(out, pattern, attribute, value, label);
  }
  if (path !== "/") {
    out = replaceOnce(out, /<main>[\s\S]*<\/main>/, () => fallbackContent(meta, path), "root fallback");
  } else {
    out = replaceOnce(out, /<\/main>/, () => `${faqFallback()}${exploreFallback(path)}</main>`, "homepage summary");
  }
  if (path === "/" || path === "/pricing") {
    out = replaceOnce(out, /<\/head>/, () => `<script id="retainai-faq-schema" type="application/ld+json">${JSON.stringify(faqSchema()).replace(/</g, "\\u003c")}</script></head>`, "head close");
  }
  return out;
}

module.exports = { PUBLIC_ROUTES, PRIVATE_ROUTES, SITE, renderRouteHtml, escapeHtml };

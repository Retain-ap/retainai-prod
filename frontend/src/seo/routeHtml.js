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

function fallbackContent(meta, path) {
  const page = publicContent.pages[path];
  const title = escapeHtml(page?.heading || meta.title);
  const description = escapeHtml(page?.intro || meta.description);
  const action = path === "/signup"
    ? '<a href="/signup" style="color:#17573f">Start a 14-day trial</a>'
    : '<a href="/" style="color:#17573f">RetainAI home</a>';
  return (
    '<main style="min-height:100vh;background:#fff;color:#12211b;padding:64px 7%;font-family:system-ui,sans-serif">' +
    `<h1 style="font-size:40px;line-height:1.1">${title}</h1>` +
    `<p style="font-size:19px;line-height:1.6;color:#4c5c54;max-width:760px">${description}</p>` +
    (page ? page.sections.map((section) => `<section><h2>${escapeHtml(section.heading)}</h2><p>${escapeHtml(section.copy)}</p></section>`).join("") : "") +
    (path === "/about" ? '<p>Mateo Zufic — Owner, RetainAI. <a href="mailto:owner@retainai.ca">Contact Mateo</a>.</p>' : "") +
    (path === "/pricing" ? faqFallback() : "") +
    (path === "/partners" ? partnerFallback() : "") +
    (path === "/lost-revenue-scan" ? '<p>The scan runs in your browser with JavaScript; your file is never uploaded. <a href="/find-customers-who-stopped-rebooking">Read the guide to finding customers who stopped rebooking</a> · <a href="/signup">Start a 14-day trial</a></p>' : "") +
    (page ? `<p><a href="/signup">Start your 14-day trial</a> · <a href="${escapeHtml(publicContent.bookingUrl)}">Book a 10-minute walkthrough</a></p><nav aria-label="Explore RetainAI"><a href="/features">Features</a> · <a href="/pricing">Pricing</a> · <a href="/about">About</a> · <a href="/retention-crm-for-service-businesses">Retention CRM for service businesses</a> · <a href="/find-customers-who-stopped-rebooking">Find customers who stopped rebooking</a> · <a href="/lost-revenue-scan">Free lost revenue scan</a></nav>` : "") +
    `<p>${action}</p></main>`
  );
}

// The partner terms and live product benefits, shared with the Partners page so
// crawlers and no-JavaScript readers see the same offer.
function partnerFallback() {
  const partners = publicContent.partners;
  return `<section aria-label="Partner terms"><h2>Partner terms</h2><p>${escapeHtml(partners.terms)}</p>` +
    `<h2>What your clients get today</h2><ul>${partners.benefits.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` +
    '<p><a href="mailto:owner@retainai.ca?subject=RetainAI%20partnership%20enquiry">Email your interest</a> · An enquiry alone does not enrol you; earnings are not guaranteed.</p></section>';
}

function faqFallback() {
  return '<section aria-label="Questions, answered"><h2>Know exactly what you’re signing up for.</h2>' +
    publicContent.faqs.map(([question, answer], index) => `<details${index === 0 ? " open" : ""}><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`).join("") + "</section>";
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
    out = replaceOnce(
      out,
      /<div id="root">[\s\S]*<\/div>(\s*<\/body>)/,
      (_match, bodyClose) => `<div id="root">${fallbackContent(meta, path)}</div>${bodyClose}`,
      "root fallback"
    );
  } else {
    out = replaceOnce(out, /<\/main>/, () => `${faqFallback()}<p><a href="/retention-crm-for-service-businesses">Customer retention CRM for Canadian service businesses</a> · <a href="/pricing">Pricing</a> · <a href="/about">About Mateo &amp; RetainAI</a></p></main>`, "homepage summary");
  }
  if (path === "/" || path === "/pricing") {
    out = replaceOnce(out, /<\/head>/, () => `<script id="retainai-faq-schema" type="application/ld+json">${JSON.stringify(faqSchema()).replace(/</g, "\\u003c")}</script></head>`, "head close");
  }
  return out;
}

module.exports = { PUBLIC_ROUTES, PRIVATE_ROUTES, SITE, renderRouteHtml, escapeHtml };

#!/usr/bin/env node
// Read-only post-deploy check. Browser hydration can conceal a missing Render
// rewrite by correcting the title after the server has sent the homepage HTML.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const meta = require("../frontend/src/routeMeta.json");
const { PUBLIC_ROUTES, PRIVATE_ROUTES, SITE, escapeHtml } = require("../frontend/src/seo/routeHtml");

function attribute(tag, name) {
  return tag.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
}

function singleTag(html, name, key, value) {
  const tags = [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))]
    .map(([tag]) => tag).filter((tag) => attribute(tag, key) === value);
  assert.equal(tags.length, 1, `expected one ${name}[${key}=${value}], found ${tags.length}`);
  return tags[0];
}

async function get(url, type) {
  const response = await fetch(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(20_000) });
  assert.equal(response.status, 200, `HTTP ${response.status}`);
  assert.equal(response.headers.get("content-type")?.split(";")[0].trim().toLowerCase(), type, "unexpected content type");
  return response;
}

function checkPage(html, route) {
  // Only real tags in the initial head count. The build also emits JSON-LD.
  const head = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1];
  assert.ok(head, "missing head");
  const titles = [...head.matchAll(/<title>([^<]*)<\/title>/gi)];
  assert.equal(titles.length, 1, "expected one title");
  const { title, description, preview = meta["/"].preview } = meta[route];
  const indexable = !PRIVATE_ROUTES.includes(route);
  const canonical = indexable ? SITE + route : SITE + "/";
  assert.equal(titles[0][1], escapeHtml(title), "initial title differs from route metadata");
  assert.equal(attribute(singleTag(head, "link", "rel", "canonical"), "href"), canonical, "initial canonical differs");
  const expected = {
    description,
    robots: indexable ? "index,follow,max-image-preview:large" : "noindex,nofollow",
    "og:url": canonical,
    "og:title": title,
    "og:description": description,
    "og:site_name": "RetainAI",
    "og:type": "website",
    "og:image": preview.url,
    "og:image:alt": preview.alt,
    "og:image:type": "image/png",
    "og:image:width": "1200",
    "og:image:height": "630",
    "twitter:card": "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": preview.url,
    "twitter:image:alt": preview.alt,
  };
  for (const [field, value] of Object.entries(expected)) {
    const key = field.startsWith("og:") ? "property" : "name";
    const tag = singleTag(head, "meta", key, field);
    assert.equal(attribute(tag, "content"), escapeHtml(value), field + " differs");
  }
}

async function checkImage(base, url) {
  // Fetch only a first-party file named by local metadata, never an arbitrary
  // URL from the HTML. In a local test even these requests stay on loopback.
  const { pathname } = new URL(url);
  assert.match(pathname, /^\/og-[a-z0-9-]+\.png$/);
  assert.equal(url, SITE + pathname);
  const expected = fs.readFileSync(path.join(__dirname, "../frontend/public", pathname.slice(1)));
  assert.equal(expected.subarray(0, 16).toString("hex"), "89504e470d0a1a0a0000000d49484452", "invalid PNG header");
  assert.equal(expected.readUInt32BE(16), 1200, "wrong PNG width");
  assert.equal(expected.readUInt32BE(20), 630, "wrong PNG height");
  const response = await get(new URL(pathname, base), "image/png");
  // Checking bytes catches an old or generic card even at the right dimensions.
  let offset = 0;
  for await (const chunk of response.body) {
    assert.ok(expected.subarray(offset, offset + chunk.length).equals(chunk), "PNG differs from the release");
    offset += chunk.length;
  }
  assert.equal(offset, expected.length, "truncated PNG");
}

async function main() {
  const base = new URL(process.argv[2] || SITE);
  assert.ok(["http:", "https:"].includes(base.protocol), "base URL must use HTTP or HTTPS");
  assert.ok(!base.username && !base.password && !base.search && !base.hash && base.pathname === "/", "use a base origin without credentials, path, query or fragment");
  const paths = ["/", ...PUBLIC_ROUTES, ...PRIVATE_ROUTES];
  let passed = 0;
  const failures = [];
  // Sequential requests keep this small verification from creating a traffic burst.
  for (const path of paths) {
    for (const requestPath of path === "/" ? [path] : [path, `${path}/`]) {
      try {
        const response = await get(new URL(requestPath, base), "text/html");
        checkPage(await response.text(), path);
        console.log(`PASS ${requestPath}`);
        passed++;
      } catch (error) {
        failures.push({ path: requestPath, reason: error.message });
        console.error(`FAIL ${requestPath}: ${error.message}`);
      }
    }
  }
  const images = new Set(paths.map((route) => (meta[route].preview ?? meta["/"].preview).url));
  const imageFailures = [];
  for (const url of images) {
    try {
      await checkImage(base, url);
      console.log("PASS image", url);
    } catch (error) {
      imageFailures.push({ url, reason: error.message });
      console.error("FAIL image", url, error.message);
    }
  }
  console.log(JSON.stringify({
    base: base.origin, checkedAtUtc: new Date().toISOString(), passed, failed: failures.length, failures,
    imagesPassed: images.size - imageFailures.length, imagesFailed: imageFailures.length, imageFailures,
  }));
  if (failures.length || imageFailures.length) process.exitCode = 1;
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { checkPage, checkImage };

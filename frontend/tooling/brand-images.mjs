// Draws every icon and link preview from one place. Run it after changing the
// mark or the colours:  node tooling/brand-images.mjs
// It needs Playwright with Chromium, like browser-smoke.mjs, and writes to public/.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const font = (name) => `url(data:font/woff2;base64,${readFileSync(join(root, "src/assets/fonts", name)).toString("base64")})`;
const token = (name) => readFileSync(join(root, "src/tokens.css"), "utf8").match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`))[1];
const [page, ink, ink2, line, action, due] = ["--ui-page", "--ui-ink", "--ui-ink-2", "--ui-line", "--ui-action", "--ui-due"].map(token);

// The mark in components/BrandMark.jsx cut down to what fits a square: the last
// visit and the next one, still open. Four marks in a row are lost at 16px.
const icon = (size, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="#fff">
  <rect width="16" height="16" fill="${action}" stroke="none"/>
  <g transform="translate(8 8) scale(${scale})"><path d="M-3.6 0h4.4" stroke-width="1.5"/><circle cx="-3.7" r="2.5" fill="#fff" stroke="none"/><circle cx="3.6" r="2.7" stroke-width="1.7"/></g></svg>`;

const wordmark = `<div class="mark"><svg width="66" height="44" viewBox="0 0 48 32" fill="none" stroke="${action}"><path d="M5 16h30" stroke-width="2.5"/><g fill="${action}" stroke="none"><circle cx="6" cy="16" r="4.5"/><circle cx="18" cy="16" r="4.5"/><circle cx="30" cy="16" r="4.5"/></g><circle cx="41" cy="16" r="5" stroke-width="2.5"/></svg>RetainAI</div>`;

// One client's line, to scale: `days` between visits, and how many days late.
const TODAY = 900;
const row = ({ y, name, days, late, words, count, px, scale = 1 }) => {
  const expected = TODAY - late * px;
  const visits = Array.from({ length: count }, (_, index) => expected - days * px * (count - index));
  const bar = 34 * scale;
  return `<text x="72" y="${scale > 1 ? y - 48 : y + 10}" class="name" style="font-size:${scale > 1 ? 34 : 30}px">${name}</text>
    <path d="M${visits[0]} ${y}H${visits.at(-1)}" stroke="${ink}" stroke-width="3"/>
    <path d="M${visits.at(-1)} ${y}H${expected}" stroke="${ink}" stroke-width="3" stroke-dasharray="3 8"/>
    <rect x="${expected}" y="${y - bar / 2}" width="${late * px}" height="${bar}" fill="${due}" stroke="${ink}" stroke-width="2.5"/>
    ${visits.map((x) => `<circle cx="${x}" cy="${y}" r="${11 * scale}" fill="${ink}"/>`).join("")}
    <circle cx="${expected}" cy="${y}" r="${15 * scale}" fill="${due}" stroke="${ink}" stroke-width="4"/>
    <text x="${TODAY + 22}" y="${y + 12 * scale}" class="late" style="font-size:${34 * scale}px">${words}</text>`;
};
const preview = (title, words, lines, top) => `<!doctype html><style>
  @font-face { font-family: Head; font-weight: 400 700; src: ${font("radio-canada-big-latin-wght-normal.woff2")}; }
  @font-face { font-family: Text; font-weight: 300 700; src: ${font("radio-canada-latin-wdth-normal.woff2")}; }
  body { margin: 0; width: 1200px; height: 630px; position: relative; overflow: hidden; background: ${page}; color: ${ink}; font-family: Text; }
  .mark { position: absolute; left: 70px; top: 46px; display: flex; align-items: center; gap: 16px; font: 700 40px Head; letter-spacing: -0.03em; }
  h1 { position: absolute; left: 70px; top: 122px; margin: 0; font: 700 88px/0.98 Head; letter-spacing: -0.045em; }
  p { position: absolute; left: 72px; top: 318px; margin: 0; font-size: 30px; color: ${ink2}; }
  svg.lines { position: absolute; inset: 0; } .name { font: 650 26px Head; fill: ${ink}; } .late { font: 700 32px Head; letter-spacing: -0.02em; fill: ${ink}; }
</style>${wordmark}<h1>${title}</h1>${words ? `<p>${words}</p>` : ""}<svg class="lines" width="1200" height="630" fill="none"><path d="M${TODAY} ${top}V630" stroke="${ink}" stroke-width="4"/><text x="${TODAY}" y="${top - 12}" text-anchor="middle" class="name" style="font-size:24px">Today</text>${lines}</svg>`;

const browser = await chromium.launch();
const tab = await browser.newPage();
const shoot = async (html, width, height = width) => {
  await tab.setViewportSize({ width, height });
  await tab.setContent(html.startsWith("<svg") ? `<style>body{margin:0}svg{display:block}</style>${html}` : html);
  await tab.evaluate(() => document.fonts.ready);
  return tab.screenshot({ type: "png" });
};
const save = (name, data) => writeFileSync(join(root, "public", name), data);

// Installed icons may be cut to a circle, so theirs stays inside the safe zone.
for (const [name, size, scale] of [
  ["favicon-48.png", 48, 1], ["favicon.png", 512, 1], ["apple-touch-icon.png", 180, 0.92],
  ["icons/icon-192.png", 192, 0.86], ["icons/icon-512.png", 512, 0.86], ["logo192.png", 192, 0.92], ["logo512.png", 512, 0.92],
]) save(name, await shoot(icon(size, scale), size));

// favicon.ico: a small file header, then the three PNG pictures as they are.
const pictures = [];
for (const size of [16, 32, 48]) pictures.push([size, await shoot(icon(size, 1.05), size)]);
const head = Buffer.alloc(6 + 16 * pictures.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pictures.length, 4);
let at = head.length;
pictures.forEach(([size, data], index) => {
  const entry = 6 + 16 * index;
  head.writeUInt8(size, entry);
  head.writeUInt8(size, entry + 1);
  head.writeUInt16LE(1, entry + 4);
  head.writeUInt16LE(24, entry + 6);
  head.writeUInt32LE(data.length, entry + 8);
  head.writeUInt32LE(at, entry + 12);
  at += data.length;
});
save("favicon.ico", Buffer.concat([head, ...pictures.map(([, data]) => data)]));

save("og-retainai.png", await shoot(preview(
  "See which regulars<br>are due for a visit", "",
  row({ y: 500, name: "Lily Pham", days: 28, late: 23, words: "23 days late", count: 7, px: 4.1, scale: 1.35 }), 384), 1200, 630));
save("og-lost-revenue-scan.png", await shoot(preview(
  "Who stopped<br>rebooking?", "Free lost revenue scan. No signup required.", [
    row({ y: 478, name: "Marcus", days: 35, late: 61, words: "2 months late", count: 4, px: 3 }),
    row({ y: 566, name: "Priya", days: 42, late: 49, words: "7 weeks late", count: 4, px: 3 }),
  ].join(""), 420), 1200, 630));
await browser.close();
console.log("Icons and link previews drawn in public/.");

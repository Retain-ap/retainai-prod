const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { crc32, deflateSync } = require("node:zlib");
const { pixels, MAX_BYTES } = require("./preview-png.cjs");
const { checkPage, checkImage } = require("./check-public-route-html.cjs");
const { PUBLIC_ROUTES, PRIVATE_ROUTES, SITE, renderRouteHtml } = require("../frontend/src/seo/routeHtml");
const meta = require("../frontend/src/routeMeta.json");

const template = fs.readFileSync(path.join(__dirname, "../frontend/public/index.html"), "utf8");
const scan = "/lost-revenue-scan";
const routes = ["/", ...PUBLIC_ROUTES, ...PRIVATE_ROUTES];
const render = (route) => renderRouteHtml(template, route, meta[route], { indexable: !PRIVATE_ROUTES.includes(route) });
const html = render(scan);
const png = fs.readFileSync(path.join(__dirname, "../frontend/public/og-lost-revenue-scan.png"));
const generic = fs.readFileSync(path.join(__dirname, "../frontend/public/og-retainai.png"));

test("the scan has a distinct card and other routes retain their original card", () => {
  assert.notEqual(meta[scan].preview.alt, meta["/"].preview.alt);
  assert.ok(!png.equals(generic));
  for (const route of routes) {
    const page = render(route);
    checkPage(page, route);
    const expected = route === scan ? "/og-lost-revenue-scan.png" : "/og-retainai.png";
    assert.ok(page.includes('property="og:image" content="' + SITE + expected + '"'));
    assert.ok(page.includes('name="twitter:image" content="' + SITE + expected + '"'));
  }
  assert.throws(() => checkPage(render("/"), scan), /initial title/);
});

for (const field of [
  "og:url", "og:type", "og:site_name", "og:title", "og:description", "og:image",
  "og:image:width", "og:image:height", "og:image:type", "og:image:alt",
  "twitter:card", "twitter:title", "twitter:description", "twitter:image", "twitter:image:alt",
]) {
  test(field + " cannot be stale, absent, commented out, duplicated or in the body", () => {
    const tag = html.match(new RegExp('<meta (?:name|property)="' + field + '"[^>]*>'))[0];
    const stale = tag.replace(/content="[^"]*"/, 'content="stale"');
    const problem = new RegExp(field);
    for (const replacement of [stale, "", "<!--" + tag + "-->", tag + tag]) {
      assert.throws(() => checkPage(html.replace(tag, replacement), scan), problem);
    }
    assert.throws(() => checkPage(html.replace(tag, "").replace("</body>", tag + "</body>"), scan), problem);
  });
}

test("the right title and URL cannot hide a homepage image", () => {
  const stale = html.replace(meta[scan].preview.url, meta["/"].preview.url);
  assert.throws(() => checkPage(stale, scan), /og:image differs/);
});

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return "http://127.0.0.1:" + server.address().port;
}

// Re-encode the shipped image with different filters and a single IDAT chunk.
function reencode(rgb, filter = 0) {
  const stride = 1200 * 3;
  const rows = Buffer.alloc(630 * (stride + 1));
  for (let y = 0; y < 630; y++) {
    const offset = y * (stride + 1);
    rows[offset] = filter;
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const left = filter === 1 && x >= 3 ? rgb[i - 3] : 0;
      rows[offset + 1 + x] = rgb[i] - left;
    }
  }
  const body = deflateSync(rows, { level: 1 });
  const chunk = Buffer.alloc(body.length + 12);
  chunk.writeUInt32BE(body.length);
  chunk.write("IDAT", 4);
  body.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(-12)]);
}

test("the same pixels pass after CDN filtering, but one changed channel fails", async (t) => {
  const rgb = pixels(png);
  let body = reencode(rgb, 1);
  assert.ok(!png.equals(body));
  const base = await listen(t, (req, res) => res.writeHead(200, { "Content-Type": "image/png" }).end(body));
  await checkImage(base, meta[scan].preview.url);
  rgb[rgb.length - 1] ^= 1;
  body = reencode(rgb);
  await assert.rejects(checkImage(base, meta[scan].preview.url), /PNG differs/);
});

test("preview decoder rejects corruption, unsupported filters, oversized and incomplete files", () => {
  const badCRC = Buffer.from(png);
  badCRC[45] ^= 1;
  assert.throws(() => pixels(badCRC), /checksum/);
  assert.throws(() => pixels(reencode(pixels(png), 5)), /row filter/);
  assert.throws(() => pixels(Buffer.alloc(MAX_BYTES + 1)), /size limit/);
  assert.throws(() => pixels(png.subarray(0, -12)), /truncated/);
});

test("a valid image URL cannot conceal HTML, a redirect, a stale image or a truncated PNG", async (t) => {
  const url = meta[scan].preview.url;
  let reply;
  const base = await listen(t, (req, res) => reply(res));
  for (const [status, mime, body, expected] of [
    [200, "text/html", html, /content type/],
    [302, "image/png", "", /HTTP 302/],
    [404, "text/html", "", /HTTP 404/],
    [200, "image/png", generic, /PNG differs/],
    [200, "image/png", png.subarray(0, 24), /truncated PNG/],
  ]) {
    reply = (res) => res.writeHead(status, { "Content-Type": mime, Location: "/" }).end(body);
    await assert.rejects(checkImage(base, url), expected);
  }
  await assert.rejects(checkImage(base, "https://example.org/og-retainai.png"), assert.AssertionError);
});

test("CLI separates page, redirect and image failures across both URL forms", async (t) => {
  let fault;
  const hits = [];
  const base = await listen(t, (req, res) => {
    hits.push(req.url);
    if (req.url.endsWith(".png")) {
      const useGeneric = req.url === "/og-retainai.png" || fault === "image";
      res.writeHead(200, { "Content-Type": "image/png" }).end(useGeneric ? generic : png);
      return;
    }
    if (fault === "redirect" && req.url === scan) {
      res.writeHead(301, { Location: scan + "/" }).end();
      return;
    }
    const route = req.url.replace(/\/$/, "") || "/";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(render(fault === "rewrite" && req.url === scan ? "/" : route));
  });
  const run = () => promisify(execFile)(process.execPath, [path.join(__dirname, "check-public-route-html.cjs"), base]);
  const summary = (result) => JSON.parse(result.stdout.trim().split("\n").at(-1));
  const ok = summary(await run());
  assert.equal(ok.passed, 2 * routes.length - 1);
  assert.equal(ok.imagesPassed, 2);
  assert.deepEqual(hits, [...routes.flatMap((p) => p === "/" ? [p] : [p, p + "/"]), "/og-retainai.png", "/og-lost-revenue-scan.png"]);
  for (const mode of ["rewrite", "redirect"]) {
    fault = mode;
    await assert.rejects(run(), (error) => {
      assert.equal(error.code, 1);
      const result = summary(error);
      assert.equal(result.passed, ok.passed - 1);
      assert.deepEqual(result.failures.map((f) => f.path), [scan]);
      assert.match(result.failures[0].reason, mode === "redirect" ? /HTTP 301/ : /title/);
      assert.equal(result.imagesFailed, 0);
      return true;
    });
  }
  fault = "image";
  await assert.rejects(run(), (error) => {
    assert.equal(error.code, 1);
    const result = summary(error);
    assert.equal(result.passed, ok.passed);
    assert.equal(result.imagesFailed, 1);
    assert.equal(result.imageFailures[0].url, meta[scan].preview.url);
    return true;
  });
});

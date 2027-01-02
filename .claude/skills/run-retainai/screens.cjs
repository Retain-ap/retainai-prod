#!/usr/bin/env node
/*
 * Screenshot the locally running RetainAI (started by start.sh): the public
 * home page, the login page and the main signed-in screens, at phone, tablet
 * and desktop sizes. It signs in through the real login form as the seeded
 * fictional owner.
 *
 *   node screens.cjs [--out DIR] [--screens a,b] [--viewports phone,desktop]
 *                    [--max-frames N] [--list]
 *
 * The signed-in app scrolls inside its own container, so a "full page"
 * screenshot would only show the first screenful. Each screen is therefore
 * saved as numbered frames: the script finds whatever scrolls (the page or the
 * app's inner container) and scrolls it one screenful at a time.
 *
 * Exit code 1 when any screen shows the login page, an error or a loading
 * state, is blank, lacks the seeded content it should show, or when the local
 * backend answers one of its requests with a server error. Screenshots and
 * manifest.json are written either way. When the data was seeded on an earlier
 * day, or records no seed date, a note says so first, because "today" screens
 * then show less of it.
 *
 * Needs: Node 18 or newer and the `playwright` package with its Chromium
 * (preinstalled in Claude cloud containers). Requests to any host other than
 * this machine are blocked, so nothing leaves it.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const VIEWPORTS = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
};

// `expect` names a list in run.json ("seeded"); at least one of its entries
// must be visible, which proves the screen shows the seeded data and not an
// empty state. Screens without `expect` are only checked for login/error/blank.
// `dated` marks a screen whose seeded content depends on the day: a failure
// there on older data says so. My day shows today's visits only on the day the
// data was seeded, so on older data the check looks for `expectWhenStale`
// instead: the new website request, which My day lists on any day.
const SCREENS = [
  { id: 'home', path: '/', signedIn: false },
  { id: 'login', path: '/login', signedIn: false, isLogin: true },
  { id: 'overview', path: '/app', expect: 'owner_first_name' },
  { id: 'my-day', path: '/app?section=myday', expect: 'clients_today', expectWhenStale: 'clients_new_request', dated: true },
  { id: 'clients', path: '/app?section=dashboard', expect: 'clients' },
  { id: 'calendar', path: '/app?section=calendar' },
  { id: 'appointments', path: '/app?section=calendar&view=appointments', expect: 'clients' },
  { id: 'insights', path: '/app?section=analytics' },
  { id: 'notifications', path: '/app?section=notifications', expect: 'notification_subjects', dated: true },
  { id: 'automations', path: '/app?section=automations', expect: 'automations' },
  { id: 'invoices', path: '/app?section=invoices' },
  { id: 'settings', path: '/app?tab=profile', expect: 'business' },
];

// Server errors the local backend gives only because no outside provider is
// configured. Each entry is one exact path with its reason. Every other 5xx
// from the local backend fails the run: a 500 on a data route empties a screen
// without showing any error text.
const EXPECTED_WITHOUT_PROVIDERS = {
  '/api/automations/wa/templates': 'WhatsApp is not configured locally, so its template list is unavailable (503)',
};

// Text that means the screen failed or never finished loading.
const TROUBLE = [
  /your workspace couldn.t open/i,
  /we could not reach your workspace/i,
  /something went wrong/i,
  /unexpected application error/i,
  /internal server error/i,
  /loading your workspace/i,
  /securing your workspace/i,
  /page not found/i,
];

function fail(message) {
  console.error(`screens.cjs: ${message}`);
  process.exit(2);
}

function options() {
  const args = process.argv.slice(2);
  const result = { out: '', screens: null, viewports: null, maxFrames: 4, list: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = () => {
      i += 1;
      if (args[i] === undefined) fail(`${arg} needs a value`);
      return args[i];
    };
    if (arg === '--out') result.out = value();
    else if (arg === '--screens') result.screens = value().split(',').filter(Boolean);
    else if (arg === '--viewports') result.viewports = value().split(',').filter(Boolean);
    else if (arg === '--max-frames') result.maxFrames = Math.max(1, Number(value()) || 1);
    else if (arg === '--list') result.list = true;
    else fail(`unknown option ${arg}. Options: --out DIR --screens a,b --viewports a,b --max-frames N --list`);
  }
  for (const name of result.screens || []) {
    if (!SCREENS.some((screen) => screen.id === name)) fail(`unknown screen "${name}". Known: ${SCREENS.map((s) => s.id).join(', ')}`);
  }
  for (const name of result.viewports || []) {
    if (!VIEWPORTS[name]) fail(`unknown viewport "${name}". Known: ${Object.keys(VIEWPORTS).join(', ')}`);
  }
  return result;
}

function loadRun(stateDir) {
  const file = path.join(stateDir, 'run.json');
  if (!fs.existsSync(file)) fail(`${file} not found. Start the app first with start.sh (same RETAINAI_LOCAL_DIR).`);
  const run = JSON.parse(fs.readFileSync(file, 'utf8'));
  const seeded = run.seeded || {};
  seeded.owner_first_name = [String(seeded.owner_name || '').split(' ')[0]].filter(Boolean);
  seeded.business = [seeded.business].filter(Boolean);
  return { ...run, seeded };
}

// The seed dates everything relative to the day it ran. Once that day is over
// in the workspace's timezone (servers left up past midnight, or a later
// start.sh --keep-data), screens that show today or this week hold less of the
// seeded data. This returns one sentence saying so, or '' while the data is
// current; start.sh --keep-data prints the same sentence.
function staleDataHint(seeded, now = new Date()) {
  if (!seeded.seeded_on) return '';
  const zone = seeded.timezone || 'America/Toronto';
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${part.year}-${part.month}-${part.day}`;
  if (today === seeded.seeded_on) return '';
  return `the data was seeded on ${seeded.seeded_on} and today is ${today} in ${zone}, `
    + 'so screens that show today or this week no longer match it. '
    + 'For current dates, stop and start again without --keep-data.';
}

// For data seeded before the seed recorded its date: its age is unknown.
const UNDATED_HINT = 'this data has no seed date, so it may be from an earlier day. '
  + 'For current dates, stop and start again without --keep-data.';

// What is wrong with a screen's seeded content, as a list of problems. On a
// dated screen a missing entry carries the reason when the data is older than
// today (or has no date at all), so it is not read as an app fault. Everywhere
// else a missing entry is a fault on any day and says nothing about dates.
function seededProblems(screen, seeded, haystack, now = new Date()) {
  if (!screen.expect) return [];
  const stale = staleDataHint(seeded, now);
  const name = stale && screen.expectWhenStale ? screen.expectWhenStale : screen.expect;
  const expected = seeded[name] || [];
  if (!expected.length) return [`run.json has no seeded "${name}" to look for`];
  if (expected.some((item) => haystack.includes(item))) return [];
  const why = !screen.dated ? '' : stale || (seeded.seeded_on ? '' : UNDATED_HINT);
  return [`seeded content is not visible (looked for: ${expected.slice(0, 4).join(', ')})${why ? `; ${why}` : ''}`];
}

// Runs in the page: what is visible, and what scrolls.
function readPage() {
  const visible = (element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && box.width > 0 && box.height > 0;
  };
  const fields = [...document.querySelectorAll('input, textarea, select')]
    .filter(visible).map((field) => field.value || '').join('\n');
  return {
    path: location.pathname + location.search,
    text: document.body.innerText || '',
    fields,
    passwordField: [...document.querySelectorAll('input[type="password"]')].some(visible),
    viteOverlay: Boolean(document.querySelector('vite-error-overlay')),
  };
}

// Runs in the page: tag the element that scrolls and report its size.
function findScroller() {
  document.querySelectorAll('[data-run-retainai-scroller]').forEach((el) => el.removeAttribute('data-run-retainai-scroller'));
  const root = document.scrollingElement || document.documentElement;
  if (root.scrollHeight - window.innerHeight > 24) {
    return { kind: 'page', label: 'the page', view: window.innerHeight, total: root.scrollHeight };
  }
  let best = null;
  let bestArea = 0;
  for (const element of document.querySelectorAll('body *')) {
    if (element.scrollHeight - element.clientHeight <= 24) continue;
    const style = getComputedStyle(element);
    if (!/(auto|scroll|overlay)/.test(style.overflowY) || style.visibility === 'hidden') continue;
    if (element.closest('[inert], [aria-hidden="true"]')) continue;
    const box = element.getBoundingClientRect();
    // The main pane, not a sidebar or a small list inside a card.
    if (box.width < window.innerWidth * 0.5 || box.height < window.innerHeight * 0.4) continue;
    if (box.right <= 0 || box.left >= window.innerWidth) continue;
    if (box.width * box.height > bestArea) {
      best = element;
      bestArea = box.width * box.height;
    }
  }
  if (!best) return { kind: 'none', label: 'nothing (fits one screen)', view: window.innerHeight, total: window.innerHeight };
  best.setAttribute('data-run-retainai-scroller', '');
  const name = best.tagName.toLowerCase() + (best.id ? '#' + best.id : '')
    + (best.className && typeof best.className === 'string' && best.className.trim()
      ? '.' + best.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
  return { kind: 'inner', label: `inner container ${name}`, view: best.clientHeight, total: best.scrollHeight };
}

function scrollTo(top) {
  const inner = document.querySelector('[data-run-retainai-scroller]');
  if (inner) inner.scrollTo({ top, behavior: 'instant' });
  else window.scrollTo({ top, behavior: 'instant' });
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  // Wait until the visible text stops changing (data has arrived and rendered).
  let last = -1;
  let steady = 0;
  for (let i = 0; i < 40 && steady < 3; i += 1) {
    const size = await page.evaluate(() => (document.body.innerText || '').length).catch(() => -1);
    steady = size === last ? steady + 1 : 0;
    last = size;
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true)).catch(() => {});
}

async function main() {
  const opts = options();
  if (opts.list) {
    console.log(`screens:   ${SCREENS.map((s) => s.id).join(', ')}`);
    console.log(`viewports: ${Object.entries(VIEWPORTS).map(([k, v]) => `${k} ${v.width}x${v.height}`).join(', ')}`);
    return;
  }
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch (error) {
    fail('the "playwright" package was not found. Claude cloud containers ship it with Chromium; elsewhere install Playwright and its Chromium yourself, then run this again.');
  }
  // With HOME set to nothing, os.homedir() is empty: use the account's home folder, as the shell scripts do.
  const stateDir = process.env.RETAINAI_LOCAL_DIR
    || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir() || os.userInfo().homedir, '.cache'), 'retainai-local');
  const run = loadRun(stateDir);
  const stale = staleDataHint(run.seeded) || (run.seeded.seeded_on ? '' : UNDATED_HINT);
  if (stale) console.log(`note: ${stale}\n`);
  const outDir = path.resolve(opts.out || path.join(stateDir, 'screenshots'));
  const screens = SCREENS.filter((screen) => !opts.screens || opts.screens.includes(screen.id) || screen.id === 'login');
  const viewportNames = Object.keys(VIEWPORTS).filter((name) => !opts.viewports || opts.viewports.includes(name));
  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  const manifest = {
    app_url: run.app_url, started_at: new Date().toISOString(), device_scale_factor: 2,
    blocked_hosts: {}, api_errors: [], expected_provider_errors: {}, shots: [], problems: [],
  };
  const began = Date.now();
  const browser = await chromium.launch();
  try {
    for (const viewportName of viewportNames) {
      const viewport = VIEWPORTS[viewportName];
      const dir = path.join(outDir, viewportName);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const context = await browser.newContext({
        viewport, deviceScaleFactor: 2, reducedMotion: 'reduce', serviceWorkers: 'block',
        locale: 'en-CA', timezoneId: run.seeded.timezone || 'America/Toronto',
      });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (localHosts.has(url.hostname) || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
        manifest.blocked_hosts[url.host] = (manifest.blocked_hosts[url.host] || 0) + 1;
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      let current = null;
      page.on('pageerror', (error) => current && current.pageErrors.push(String(error.message).slice(0, 300)));
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (!current || !url.pathname.startsWith('/api/') || response.status() < 400) return;
        const entry = `${response.status()} ${response.request().method()} ${url.pathname}`;
        manifest.api_errors.push({ viewport: viewportName, screen: current.id, response: entry });
        if (response.status() >= 500) {
          if (EXPECTED_WITHOUT_PROVIDERS[url.pathname]) manifest.expected_provider_errors[entry] = EXPECTED_WITHOUT_PROVIDERS[url.pathname];
          else current.serverErrors.push(entry);
        }
      });

      let signedIn = false;
      let number = 0;
      for (const screen of screens) {
        number += 1;
        current = { id: screen.id, pageErrors: [], serverErrors: [] };
        const problems = [];
        const wanted = !opts.screens || opts.screens.includes(screen.id);
        try {
          if (screen.signedIn !== false && !signedIn) throw new Error('not signed in (the login step failed)');
          await page.goto(run.app_url + screen.path, { waitUntil: 'domcontentloaded' });
          await settle(page);
          const seen = await page.evaluate(readPage);
          const haystack = `${seen.text}\n${seen.fields}`;

          if (screen.isLogin) {
            if (!seen.passwordField) problems.push('the login form is missing');
          } else if (screen.signedIn !== false && (seen.passwordField || seen.path.startsWith('/login'))) {
            problems.push('shows the login page instead of the signed-in screen');
          }
          if (seen.viteOverlay) problems.push('shows the Vite error overlay');
          const trouble = TROUBLE.map((pattern) => (seen.text.match(pattern) || [])[0]).filter(Boolean);
          if (trouble.length) problems.push(`shows an error or loading state: "${trouble[0]}"`);
          if (seen.text.replace(/\s+/g, '').length < 40) problems.push('is blank (almost no visible text)');
          problems.push(...seededProblems(screen, run.seeded, haystack));

          if (wanted) {
            const scroller = await page.evaluate(findScroller);
            const step = Math.max(200, scroller.view - 96); // overlap so nothing hides under a sticky bar
            const last = Math.max(0, scroller.total - scroller.view);
            const tops = [];
            for (let top = 0; top < last && tops.length < opts.maxFrames; top += step) tops.push(top);
            if (tops.length < opts.maxFrames) tops.push(last);
            else if (!tops.length) tops.push(0);
            const truncated = tops[tops.length - 1] < last;
            for (let frame = 0; frame < tops.length; frame += 1) {
              await page.evaluate(scrollTo, tops[frame]);
              await page.waitForTimeout(350);
              const file = path.join(dir, `${String(number).padStart(2, '0')}-${screen.id}-${frame + 1}.png`);
              await page.screenshot({ path: file });
              manifest.shots.push({
                file: path.relative(outDir, file), viewport: viewportName, screen: screen.id,
                frame: frame + 1, frames: tops.length, scroll_top: tops[frame], scrolls: scroller.label,
                more_below_last_frame: truncated,
              });
            }
            await page.evaluate(scrollTo, 0);
          }

          if (screen.isLogin) {
            // Sign in through the real form; the next screens need the session.
            await page.locator('input[type="email"]').first().fill(run.owner_email);
            await page.locator('input[type="password"]').first().fill(run.owner_password);
            await page.locator('input[type="password"]').first().press('Enter');
            try {
              await page.waitForURL((url) => url.pathname.startsWith('/app'), { timeout: 30000 });
              signedIn = true;
            } catch (error) {
              problems.push('sign-in did not reach the app within 30 s (wrong password in run.json, or the backend is not answering)');
            }
          }
        } catch (error) {
          problems.push(`could not be captured: ${String(error.message).split('\n')[0].slice(0, 200)}`);
        }
        for (const entry of current.serverErrors) problems.push(`the local backend answered ${entry}`);
        for (const entry of current.pageErrors) problems.push(`uncaught page error: ${entry}`);
        for (const problem of problems) manifest.problems.push({ viewport: viewportName, screen: screen.id, problem });
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${viewportName.padEnd(7)} ${screen.id.padEnd(13)} ${problems.join('; ')}`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  manifest.seconds = Math.round((Date.now() - began) / 100) / 10;
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const blocked = Object.keys(manifest.blocked_hosts);
  console.log(`\n${manifest.shots.length} screenshots in ${outDir} (${manifest.seconds} s); details in manifest.json`);
  if (blocked.length) console.log(`blocked requests to outside hosts: ${blocked.join(', ')}`);
  for (const [entry, reason] of Object.entries(manifest.expected_provider_errors)) console.log(`not counted as a failure: ${entry} (${reason})`);
  if (manifest.problems.length) {
    console.log(`${manifest.problems.length} problem(s) found; see the FAIL lines above.`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});

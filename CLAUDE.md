# RetainAI

CRM for small businesses. Owner account: `owner@retainai.ca` (GitHub `Retain-ap`).

When a task needs session history, search `chats/README.md` by topic and open
the matching session summary. The index covers both RetainAI and Closet Muse.
At the end of a session, add a file to `chats/` and a row to `chats/README.md`.

## How it ships

- `deploy` is the production branch. Render auto-deploys it to two services:
  - Backend `retainai-app` (Flask + gunicorn, `backend/`) at `https://api.retainai.ca`
  - Frontend `retainai-prod-1-frontend` (React with Vite, `frontend/`) at `https://www.retainai.ca`
- Work on a branch, open a pull request into `deploy`, merge when CI is green.
  Add `[skip render]` to commit messages that change only docs or workflows.
- `deploy` is also the GitHub default branch. The old branches (`main`,
  `signup-fix`, `test-deployment`, `deploy'`, `codex/*`, `fix/*`) were deleted
  on 2026-11-02; delete feature branches once merged.

## Checks before merging

While iterating on the frontend, run the affected Vitest file from `frontend/`,
for example `npm test -- src/components/Calendar.test.jsx` for Calendar changes.

`.github/workflows/ci.yml` runs on every pull request; `PRODUCTION_CHECKLIST.md`
lists the same commands for running locally. Backend tests need Python 3.11 or 3.12
(not 3.13) with `backend/requirements.txt`.

`backend/app.py` mixes CRLF and LF line endings. Edit it without normalizing them,
or the diff becomes the whole file.

## Frontend layout rules

- Do not add `isolation`, `transform` or a `z-index` stacking context to
  `.crm-main-content`: it traps drawers and dialogs under the fixed mobile header
  (z 190) and sidebar (z 200). Full-screen overlays use z-index 1100 or higher.
- Inline `gridTemplateColumns` collapse to one column only on phones (≤620px).
  Add `className="ra-keep-grid"` to small fixed rows that must keep columns.
- Test layout changes against the real backend at iPad portrait (820px), phone
  and desktop. The app reads its API address from `window.__ENV__` at runtime;
  build-time `REACT_APP_API_BASE` is ignored because `process` is undefined in
  the browser.

## Live status

- `.github/workflows/uptime.yml` checks RetainAI and Closet Muse readiness; a
  failure emails the owner. Its cron asks for every 15 minutes, but GitHub runs
  schedules best-effort: from Oct 24 to Nov 11, 2026 it ran 3–6 times a day, with
  gaps of 3–8 hours. Treat it as an occasional check, not 15-minute coverage.
  Render separately alerts on "a running service becomes unhealthy" (backend
  `/healthz`, Closet Muse `/api/health`) if the workspace notification default is
  on; that covers process health only, not readiness or the static frontend.
- `.github/workflows/public-route-html.yml` runs `tools/check-public-route-html.cjs`
  once a day (best-effort, like the uptime cron): it reads every public page without JavaScript, with and without a
  trailing slash, and fails (emailing the owner) if one serves another page's
  title, canonical or social URL. A new public route needs its own Rewrite on the
  Render frontend (`/route` to `/route/index.html`, above the `/*` catch-all);
  the rules exist only in the Render dashboard.
- Launch checks done 2026-11-02: `retainai.ca` redirects to www; SendGrid
  birthday and AI follow-up templates carry `{{unsubscribe_url}}`; real test
  signups passed on both apps (renewals cancelled, Closet Muse CA$9.99 refunded).
- Stripe Connect returns to `STRIPE_REDIRECT_URI=https://api.retainai.ca/api/stripe/oauth/callback`
  (set on Render and registered in Stripe). The full Connect round trip has not
  been completed yet; the onrender.com URI is also still registered.
- Rate limits for login, reset and signup are shared across the 2 gunicorn
  workers through SQLite on the data disk (`backend/rate_limit.py`) and key on
  `CF-Connecting-IP`, which Render's Cloudflare edge sets.
- The Render connector is connected for both workspaces (RetainAI and Closet
  Muse): use it for logs, metrics, deploys and environment variables. It cannot
  manage custom domains.

## Related app

Closet Muse (`Retain-ap/closet-muse`, `https://closetmuse.ca`) is a separate app
on its own Render service. See its `PROJECT_HANDOFF.md`. Keep the two apps' code,
accounts and credentials separate.

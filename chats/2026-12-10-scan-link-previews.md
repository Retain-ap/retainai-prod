# Scan link previews and a daily page check (2026-12-08 to 12-10)

## What was asked

Compare the HTML a link-preview crawler receives at `/lost-revenue-scan`, the same
address with a trailing slash, and the homepage; recommend the smallest durable fix.

## What was found

- 2026-12-08, `deploy` at `28c7192`: `https://www.retainai.ca/lost-revenue-scan`
  returned the homepage's initial HTML (homepage title), while
  `/lost-revenue-scan/` returned the scan page's own. The build was correct; the
  Render frontend had no Rewrite for the route added in PR #95, so the `/*`
  catch-all answered. Shared links to the scan showed the homepage card.
- 2026-12-10: a fresh read of the address without the slash returned the scan
  page's own title and summary, so the Rewrite appears to be in place now. This
  was read through a third-party fetcher (titles and text, not raw tags), because
  the cloud session cannot reach `www.retainai.ca` directly.

## What changed

- `.github/workflows/public-route-html.yml`: runs `tools/check-public-route-html.cjs`
  once a day and on manual dispatch. It checks every public route in both URL
  forms and fails if a page serves another page's title, description, canonical,
  social URL or indexing directive. One failed pass is retried after seven
  minutes, so a deploy in progress or Cloudflare's five-minute cache does not
  send an email. It is separate from `uptime.yml`, which is unchanged.
- Verified locally against the production build behind a stand-in for Render's
  rules: 29 of 29 pass with every rule present; removing the scan's rule gives
  exactly one failure, `/lost-revenue-scan`.

## Still open

- Every new public route needs its Rewrite added in the Render dashboard
  (`/route` to `/route/index.html`, above `/*`). The daily check reports a missing one.

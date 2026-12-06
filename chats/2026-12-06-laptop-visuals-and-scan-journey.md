# 2026-12-06 · Laptop visuals and the scan → signup journey

Mateo said RetainAI "doesn't look good on a laptop". The app was run locally
(Flask on :5000, Vite on :3000, seeded salon workspace of 48 clients and 72
visits) and screenshotted at 1280, 1440, 820 and 390 wide.

## Found at laptop widths
- The trial banner was `position: fixed` at the top centre and covered every
  page's eyebrow and title (Overview, Contacts, Insights, Calendar...).
- Overview's seven tabs ran off the right edge with no scroll cue.
- Insights KPI labels were cut off ("Upcoming bookin…"), the trend chart had no
  legend, and "Where contacts come from" was one giant bar with no number.
- Calendar month grid was squeezed into the narrower column.
- Backend: `/api/leads` returned 500 ("can't subtract offset-naive and
  offset-aware datetimes") if any stored date had an offset like `+00:00`,
  which empties Contacts. Fixed in `_lead_status_from_dates`.

## Changed (PR from `claude/project-thread-49bbvq`)
- Trial banner now sits in the page flow above the page header.
- Tabs wrap on ≥621px; Insights tiles wrap labels; legend added; sources are
  labelled bars with counts and shares; calendar gets the wider column.
- Scan page: an example result card beside the hero; after a scan the CTA says
  how much is at risk and links to `/signup?from=scan&lapsed=N&value=V` (numbers
  only, no client data); signup shows "Your scan found N regulars worth $V a year".

## Local verification recipe
Seed users/leads with `storage.save_users` / `save_user_leads` (DATA_ROOT,
USE_SQLITE=true), create appointments through the API with
`Origin: http://localhost:3000` (127.0.0.1 is not in the allowlist), open the
app at http://localhost:3000 with `window.__ENV__ = {API_BASE: location.origin}`.
The app scrolls inside a container, so Playwright `fullPage` only captures the
viewport: scroll that container for lower frames.

# Legal review, account-data fix and release status — 5 December 2026

Mateo asked Claude to carry on alone for four hours with no questions:
- bring the legal pages and services up to date;
- get everything going;
- review RetainAI as well;
- summarize at the end.

No merges, deploys, App Store submissions or workflow runs were made. A dispatch of the Closet Muse release-check workflow was refused by the session's safety check, and Claude did not retry it.

## Live status (checked 5 December)

- **Closet Muse**
  - Production runs `ccf9e6b` (#87, the free iPhone closet and planner).
  - The production smoke check passed 17/17.
- **App Store**
  - 1.0.4 (build 17) is `READY_FOR_SALE`.
  - 1.0.5 (build 18) was uploaded on 3 December (run 47030438832) but **not submitted**. The hand-off is in `docs/RELEASE_STATUS_20261205.md` in closet-muse.
- **RetainAI**
  - `api.retainai.ca/healthz` and the website return 200.
  - The uptime monitor is green on every December run.
- **AI models**
  - Closet Muse's default `gemini-3.5-flash-lite` is listed by Google as stable, with no shutdown date.
  - RetainAI's `openai/gpt-4.1-mini` is still offered on OpenRouter, with no expiry.

## Closet Muse: [PR #88](https://github.com/Retain-ap/closet-muse/pull/88), open for review

- **Privacy gap fixed:** website members without an active membership were sent to `/subscribe`, which had no way to download or delete their account. The page now has both.
- **Apple acknowledgement:** the web delete form never sent the Apple-subscription acknowledgement the delete route requires, so accounts with an App Store purchase could not be deleted on the web. One shared `DeleteAccount` component now handles it for Profile and the membership page.
- **Terms**, dated 5 December:
  - age 13+ with guardian permission;
  - the free and paid split from #87;
  - AI features, the 3D Studio, shopping links and commissions;
  - acceptable use, suspension, the liability cap with consumer rights kept, 30 days' notice of changes, and governing law.
- **Privacy Policy:** cookies and browser storage, checked against the code; children; how long information is kept; and Ask Muse named as a provider.
- **Dependencies:** development-only audit fixes and google-auth-library 11.3.4. The production audit is 0. Next 16.5.0 (2 December) was deliberately left for later.
- **Checks on Node 24.19.0:**
  - `npm run check:release`: 906 tests, build, and 241 + 251 HTTP checks;
  - the pinned gitleaks scan of history and tree is clean;
  - a browser check of the new card at 1280px and 390px, where the download returns 200.

## RetainAI: [PR #93](https://github.com/Retain-ap/retainai-prod/pull/93), CI green, open for review

- **Terms section 10** showed an internal drafting note ("should be confirmed by qualified counsel") on the public page. It now states a liability limit, plus:
  - customers must be 18+ and authorized for the business;
  - owners are responsible for team members they invite;
  - 30 days' notice of significant changes;
  - new section 12, governing law.
- **Privacy Policy:**
  - It claimed "optional analytics (if enabled)", but the code has no analytics. It now lists the actual cookies.
  - Stored browser push subscriptions are disclosed.
  - Render is named as the host.
  - The "not legal advice" footer is removed.
- **Checks:**
  - frontend: 337 tests (all 333 baseline cases kept), lint, build, production audit 0;
  - backend: 447 tests on Python 3.12, pip-audit clean.
- **Not fixed:** 14 moderate development-only findings in the ESLint 8 toolchain. Fixing them needs ESLint 10, and CI gates development tools at critical only.

## Owner decisions and items still open

- **Legal choices** to review before merging #88 and #93:
  - Closet Muse: minimum age 13; refund of unused prepaid web time if Closet Muse closes an account without a breach.
  - RetainAI: the liability caps are 12 months of fees.
  - Both apps: 30 days' notice of changes.
- **Closet Muse 1.0.5:** update the App Store description for the free tier, then run the App Review workflow (`check`, then `submit`, version 1.0.5, build 18). The text is ready in `docs/RELEASE_STATUS_20261205.md`.
- **Carried over:**
  - turn on Render failure notifications;
  - save the recovery keys in a password manager;
  - finish nightly backups;
  - the iOS 27 SDK is required from April 2027;
  - the Cloudflare retainai.ca zone and the "Developer Portal Production" GitHub OAuth app (from 23 November).
- **Not recorded:** the 26 November to 3 December work (closet-muse #86 and #87, retainai-prod #91 and #92) has no chat file of its own; its commit messages describe it.

# RetainAI finish pass for new customers (2026-12-22)

## What was asked

Finish RetainAI head to toe so a brand-new customer can use it, with Claude
directing and Codex working alongside. Merging and deploying was authorized for
this pass once checks pass. Ad spend, customer outreach and new prices were not.

## What changed

- [PR #128](https://github.com/Retain-ap/retainai-prod/pull/128): a customer whose
  trial or plan ended can sign in and pay; trial, billing and account saves recover.
- [PR #129](https://github.com/Retain-ap/retainai-prod/pull/129): cancelled and
  unpaid plans close, and trials start, even if a Stripe webhook is missed. An
  hourly check compares each stored plan with Stripe.
- [PR #130](https://github.com/Retain-ap/retainai-prod/pull/130): invoices,
  bookings, messages, automations and every screen. Codex built five parts in
  separate worktrees; Claude reviewed, joined and browser-tested them. Five
  reviewers then ran the old and new code side by side; two of their findings
  would have hit existing accounts at once (repeated after-visit messages, and
  STOP replies dropped on the shared WhatsApp number). All were fixed before the
  merge, each with a test that fails without the fix. Codex then reviewed the
  fixes and found 18 more edge cases; the realistic ones were fixed too.
- Stripe: one live webhook (`we_1UpOgkLKkR3ZKFQy9NuqhkPV`) sends the seven events
  in `PRODUCTION_CHECKLIST.md` to `/api/stripe/webhook`. Its signing key is on
  Render. A correctly signed test got 200 and a wrong signature 400.

## Findings worth keeping

- PR #129 could end free days the owner had granted, when an old plan closed.
  Fixed in #130 with `trial_granted_until`. No customer was affected: live Stripe
  held no unpaid or expired plan, and its four cancelled plans were test or owner
  accounts.
- Page-level overflow checks miss content cut off inside a box. "Remove member"
  was off screen on most laptops for that reason.
- A new workspace must connect its own WhatsApp number before WhatsApp sends.
  Workspaces that wrote from the shared number before keep it.
- Rolling back past #130: first pause every completed-visit and no-show
  automation, and keep each one paused until the visits this version handled are
  outside its own window (up to 90 days for completed visits, 7 for no-shows;
  steps in `PRODUCTION_CHECKLIST.md`). The older engine does not know
  the `visit-…` runs and would write to those clients again. Before deploying
  #130 again, remove `visits_taken_over` from `automations_state.json`, so visits
  the older engine handled in between are recorded as covered.
- An automation message that waited more than three days is closed, not sent.
- An older email step whose text box holds HTML now shows the tags.
- OpenAI's content filter stopped the Codex audit of billing and access. Claude
  did that review instead.
- The backend is down for about 30 seconds on each deploy.
- Two Codex reviews of the finished fixes were worth their few minutes: each found
  real cases that 672 passing tests had missed. Give it one commit, name the kinds
  of fault that matter, and ask for a concrete sequence of events.

## Live state at the end

Frontend and backend both run `826319f` (#130), backend since 5:12 AM Toronto on
2026-12-22. Readiness passes. The previous live commit is `0ec3fef` (#129).

## Still open

- The first real delivery from Stripe's webhook. Next expected: a renewal on
  2026-12-31, or any new signup.
- A Stripe Connect round trip, Calendly production approval, and live Square,
  Meta and SendGrid behaviour after #130.
- The visible unsubscribe link in a newly delivered customer email.

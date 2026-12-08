# 2026-11-27 to 12-08 · Legal pass, profit plan, free closet and the annual plan

Apps: RetainAI and Closet Muse. This continues the session in
[2026-11-23-closet-muse-3d-fixes-and-1.0.4.md](2026-11-23-closet-muse-3d-fixes-and-1.0.4.md).

## Asked
- Get both apps legally ready "head to toe" (Canadian privacy, anti-spam, consumer and App Store rules).
- A plan to make both apps profitable, then "do it all".
- Make Closet Muse free to start on iPhone, then add an annual plan and a 7-day free trial.

## Done
- **Legal, RetainAI (PR #91, `e038d73`, live).**
  - Customer emails (birthday, AI follow-up, automations) need the business's mailing address and contact, as Canada's anti-spam law (CASL) requires. Sending pauses until Settings has them.
  - The privacy policy now names a privacy officer and lists where data is processed. It covers 30-day access requests and complaints.
  - The terms cover customers' CASL duties.
  - Added `docs/PRIVACY_BREACH_PROCEDURE.md`.
- **Email templates, RetainAI (PR #92, `25a5387`, live).** Owner Console → System Health → "Customer email templates" adds the address and contact footer to the SendGrid templates. The owner declined to share the SendGrid key, so this runs on the server. The PR also updated `cross-spawn` for the npm audit.
- **Legal, Closet Muse (PR #86, `b94f05d`, live).** The privacy page covers where data is processed, access and complaints, breaches and the privacy officer. Shop, wishlist and gift links show an affiliate disclosure. Added a breach procedure.
- **Free closet on iPhone (PR #87, `ccf9e6b`, live on the server).** Signed-in non-members get Closet and Planner, plus boards, wishlist and trips. Try-on, styling, Ask Muse, Shop, imports, Gift Circle and Friends stay paid. Shipped in 1.0.5; the Dec 6 session's TestFlight build 20 includes it.
- **Annual plan setup tooling (Closet Muse PR #112, `4f780ee`).** The manual workflow "Closet Muse App Store subscriptions" (`check` or `apply`) uses the App Store Connect key. `apply` adds:
  - `ca.closetmuse.membership.annual` at CA$59.99, at the same group level as monthly;
  - Apple's equal prices wherever monthly is sold;
  - a one-week free trial on both plans.

  It never edits existing prices or offers and never submits anything.
- **Docs:** [legal readiness](https://claude.ai/artifact/EbiZLPcLB6m6i3BfLSj2u7) and [profit plan](https://claude.ai/artifact/Jr6EugTywtMp7UhqxiFKAw). The profit plan covers the 90-day targets, a customer email, salon outreach scripts and a creator message.

## In progress
- **Closet Muse annual plan in the app (PR "Offer the annual plan and 7-day free trial", branch `claude/annual-plan-app`).**
  - The Membership screen shows Annual first, with its saving against monthly, then Monthly.
  - When Apple says someone is eligible, it shows "7 days free, then …" and a "Start 7-day free trial" button.
  - The server accepts both products. The Terms mention yearly billing and the trial.
  - `npm run check:release` passed. The Swift side is not compiled yet: it needs the Mac check.

## Blocked: GitHub Actions billing on closet-muse
Since Dec 7 about 18:00 UTC, every closet-muse job fails before starting with:
"recent account payments have failed or your spending limit needs to be increased".
retainai-prod jobs still run. Once the owner fixes billing:
1. Run the subscriptions workflow in `check` mode, then in `apply` mode.
2. Run the Mac check on `claude/annual-plan-app`. Take `review-01-subscription` (iPhone, light) from its evidence and commit it as `native/ios/review/annual-membership.png`.
3. Merge the PR. Run the release and native checks on main, then TestFlight build **21** (version 1.0.5).
4. Run `apply` again. This uploads the annual plan's review screenshot.
5. When the owner says "submit", send 1.0.5 (21) for review together with the annual subscription. The old `subscriptionSubmissions` endpoint is deprecated; review submissions now take a `subscriptionVersion` item.

## Owner to-dos
- Fix GitHub billing or raise the Actions spending limit.
- In the RetainAI Owner Console → System Health, click Check templates, then Update templates.
- Send the "add your mailing address" email to existing customers. The text is in the profit plan.
- Start outreach, give the legal business name and mailing address, and decide on Quebec.

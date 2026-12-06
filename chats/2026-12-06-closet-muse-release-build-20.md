# Closet Muse Dec 6 release: Studio/Shop fixes, Awin feed, build 20

Date: 2026-12-06. App: Closet Muse. PR: Retain-ap/closet-muse#98, merged as 500a4e8.

## What changed for members
- iPhone 3D Studio: the camera controls wrap on compact widths. "Reset view" is never truncated, and the MakeHuman credit and card margins stay on screen. An empty "Not supported yet (0)" list explains itself.
- Shop product sizes wrap instead of clipping (the L · Black chip). A Shop save appears in Saved wishes.
- Awin feed (still inactive in production): feed stock and sizes are kept, with unknown values left unknown. Listings are priced in the market currency. Other-currency or unpriced sizes never show another size's price. Listing ids survive reordering, sell-outs and a vanished lowest row. Each size and the in-stock signal expire with their own rows. A 6-hourly refresh runs from start.mjs only with approved credentials.

## Verified
- 966/966 Node tests, tsc and `npm run check:release` (Node 24). Release check on main passed.
- Native simulator checks on iPhone 17 Pro and iPad Pro 13: branch run 47698909247 and main run 47704715789. The UI tests assert side margins, the full credit, 44-point targets, and a touch-only Shop search, save, reopen and Saved wishes journey.
- Render is live on 500a4e8. Production smoke passed 17/17 with a matching release.
- TestFlight 1.0.5 (20) was uploaded from 500a4e8 (run 47708720262) and given to "ClosetMuse Owner Testing". The next build is 21.

## Gotchas
- On iPad, returning to Shop restores the active search, which hides Back. Tap the visible "Clear text" (Close/Cancel on iPhone). Don't use the keyboard or Escape.
- `.fixedSize()` on a label inside an HStack can widen a whole SwiftUI card past the screen. Use `ViewThatFits` for compact widths.
- A squash merge copies "[skip render]" from branch commits. Write the squash message by hand.

## Open, owner only
Awin publisher enrollment, advertiser approval and a private feed. After that, set COMMERCE_PROVIDER=awin, COMMERCE_AWIN_FEED_URL, COMMERCE_IMAGE_HOSTS and COMMERCE_AWIN_MARKET=CA on Render, then run the first import manually. Shop stays visibly pending until then.

Evidence (fixture data only): project files `closet-muse/release-2026-12-06/` (before-after, iphone-b9d8f5e, ipad-74a89de).

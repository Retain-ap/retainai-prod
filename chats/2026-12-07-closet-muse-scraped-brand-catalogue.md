# Closet Muse: six scraped brand catalogues live in Shop (Dec 7, 2026)

## Asked

Use the Ultimate Web Scraper MCP to fill the Closet Muse Shop with real clothing from the add-clothing brand list,
so members can add a piece to their closet, try it on or save it to their wishlist. Products never appear in My Products.
Mateo approved the scraper credits, showing six brands to members, linking (never copying) brand photos, merging and deploying.

## What changed

- Closet Muse PR 101 (importer for scraper exports) merged into PR 100 (brand catalogue refresh), then PR 100 into
  `main` as `cf5a218`. Render deployed it at 05:51 UTC.
- Live brands: Canada Goose, Club Monaco, Everlane, Frank And Oak, Kotn and Roots (4,512 clothing items). Photos load
  from `cdn.shopify.com` and `www.roots.com`. Render now has `SHOP_SOURCES` and `COMMERCE_IMAGE_HOSTS` for them.
- Snapshots ship in `data/shop-seed/` and `scripts/start.mjs` installs them on the data disk at start.
- The owner backup capture now skips the root `catalog/` directory: the release check caught that the new files made
  capture refuse to run.
- The scheduled crawler stays off for all 27 brands. Skipped: Aritzia, Zara, H&M, COS, Massimo Dutti (403), lululemon,
  Uniqlo, Reformation, SSENSE, Simons, Levi's (refused), Gap group (no product pages), J.Crew, Madewell (403),
  Nike (no Canadian pages), Arc'teryx (would need a paid bot bypass; Mateo said skip).

## Checks

- `npm run check:release` with Node 24.19.0 passed (492 HTTP checks).
- Real-data browser check at 1366, 820 and 390 px: 39/39 (photos from brand hosts, wishlist, add to closet with the
  member's own photo, piece offered in Photo try-on, no brand photo stored).
- Live: release smoke 17/17 on `cf5a218` from Mateo's PC; the page's image policy lists both brand hosts; the start log
  shows all six catalogues installed.

## Open

- Listings hide 9 days after import unless the scraper exports are re-run, re-imported and redeployed (credits each time).
- Everlane and Club Monaco feeds are in USD, so those items show no price.
- The signed-in live Shop was not opened from the cloud (no member sign-in here); the same build passed locally.
- No brand has given written permission; Mateo accepted that risk.

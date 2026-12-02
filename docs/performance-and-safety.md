# Performance, Ad Hiding & Account Safety

← [Back to Main README](../README.md)

## Strict `x.com`-Only Execution Scope

Caro never runs on non-X tabs:

* `manifest.json` restricts `content_scripts` and `host_permissions` to `https://x.com/*` (`twitter.com` is excluded).
* `src/interceptor.js` and `src/content.js` exit immediately if `window.location.hostname !== 'x.com'`.
* `src/background.js` verifies `sender.tab.url` starts with `https://x.com/` before processing any save request.
* The MV3 Offscreen Document (`offscreen/offscreen.html`) is created only when saving in ZIP mode and closed automatically as soon as downloads complete or fail.

---

## CPU & Memory Optimizations

* **GraphQL String Pre-Filtering:** `interceptor.js` checks response text for `"extended_entities"`, `"unified_card"`, `"promotedMetadata"`, `"promoted_metadata"`, or `"Boosted"` before calling `JSON.parse()`, skipping non-media GraphQL calls with zero heap allocation.
* **Idle-Time Parsing:** JSON parsing and traversal run via `requestIdleCallback` so X's own UI rendering stays unblocked.
* **Pruned Recursive Traversal:** `graphql-parser.js` skips known non-tweet subtrees (`clientEventInfo`, `feedbackInfo`, `user_results`, `mediaStats`, `edit_control`, `views`, etc.).
* **Filtered & Coalesced DOM Observer:** `content.js` ignores text-only mutations, video player ticks, and Caro's own nodes, coalescing rapid scroll mutations in an `80ms` window.
* **Zero Forced Reflows:** `injectButtons()` reads all DOM state and sibling `getBoundingClientRect()` measurements in Pass 1 before applying DOM updates in Pass 2, and uses `peekCachedPayload()` so passive scans don't churn the 500-post LRU cache.
* **Fast ZIP Hashing:** `zip-store.js` uses an 8-table Slicing-by-8 CRC-32 implementation for ~5× faster hashing on large video buffers.

---

## Optional Ad Hiding & Account Safety

When **Hide Promoted Ads** is enabled (default `On`):

* **Detection:** Combines GraphQL `promotedMetadata` / `Boosted` `socialContext` IDs (`extractAdPostIdsFromGraphQL`) with DOM detection of `[data-testid="socialContext"]` (`Boosted`, `Ad`, `Promoted`, `Promoted by ...`, `Boosted by ...`) and non-body header spans (`Ad`, `Promoted`, `Boosted`).
* **Recycled DOM Safety:** Ad checks are cached per `postId` on the `<article>` element so when X's virtualized timeline recycles a hidden ad container for an organic tweet, `caro-hidden-ad` is automatically removed.
* **Account Safety:** Hiding uses local CSS (`display: none !important` on the inner `<article>`) without removing React's virtualized row wrapper or blocking/forging network requests. Caro makes zero automated X API actions (no likes, follows, blocks, or background scraping), so ad hiding is undetectable by X and safe for your account.

---

## Known Limitations

* **HLS-Only Videos (`.m3u8`):** If X serves only an `.m3u8` stream with no `.mp4` variant, Caro flags `requiresHls: true` and preserves the `.m3u8` URL in `metadata.json` (in Subfolder mode) rather than remuxing HLS in the browser.
* **In-Memory Session Cache:** `content.js` holds up to the 500 most recently loaded posts in RAM; scrolling back after loading >500 posts or reloading without re-triggering GraphQL may require scrolling/refreshing that post.

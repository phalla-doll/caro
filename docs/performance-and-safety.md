# Performance, Ad Hiding & Account Safety

← [Back to Main README](../README.md)

## Site Access

* The X content scripts run on `https://x.com/*`. The service worker verifies the X tab before processing a post save.
* Instagram content scripts run on `https://www.instagram.com/*`. Caro matches feed cards to their Reel links using data already loaded on the page. It requests additional Reel data and checks MP4 URLs only when you click the download button. These checks omit cookies.
* TikTok content scripts run on `https://www.tiktok.com/*`. The download action appears in the feed and on individual video pages. It checks the available playback files when you click it.
* The MV3 Offscreen Document (`offscreen/offscreen.html`) is created only when saving in ZIP mode and closed automatically as soon as downloads complete or fail.

---

## CPU & Memory Optimizations

* **GraphQL String Pre-Filtering:** `interceptor.js` checks response text for `"extended_entities"`, `"unified_card"`, `"promotedMetadata"`, `"promoted_metadata"`, or `"Boosted"` before calling `JSON.parse()`, skipping non-media GraphQL calls with zero heap allocation.
* **Idle-Time Parsing:** JSON parsing and traversal run via `requestIdleCallback` so X's own UI rendering stays unblocked.
* **Pruned Recursive Traversal:** `graphql-parser.js` skips known non-tweet subtrees (`clientEventInfo`, `feedbackInfo`, `user_results`, `mediaStats`, `edit_control`, `views`, etc.).
* **Filtered & Coalesced DOM Observer:** `content.js` ignores text-only mutations, video player ticks, and Caro's own nodes, coalescing rapid scroll mutations in an `80ms` window.
* **Scoped Instagram Observer:** Caro watches the feed for changes to Reel links and action buttons. Caption text updates and changes outside the feed do not trigger a feed scan. Reel-viewer scroll checks are throttled, and Caro aborts pending media checks when a card is recycled.
* **On-Demand TikTok Downloads:** Route changes drive button placement. After the button mounts, the observer watches its ancestor chain for replacement. The feed reuses a single button as you scroll and checks which video is visible when you click. Caro parses post data and fetches media only on click, tries one media URL at a time, and saves the MP4 bytes directly.
* **Zero Forced Reflows:** `injectButtons()` reads all DOM state and sibling `getBoundingClientRect()` measurements in Pass 1 before applying DOM updates in Pass 2, and uses `peekCachedPayload()` so passive scans don't churn the 500-post LRU cache.
* **Fast ZIP Hashing:** `zip-store.js` uses an 8-table Slicing-by-8 CRC-32 implementation for ~5× faster hashing on large video buffers.

---

## Optional Ad Hiding & Account Safety

**Hide Promoted Ads** is enabled by default and applies only to X.

* **Detection:** Combines GraphQL `promotedMetadata` / `Boosted` `socialContext` IDs (`extractAdPostIdsFromGraphQL`) with DOM detection of `[data-testid="socialContext"]` (`Boosted`, `Ad`, `Promoted`, `Promoted by ...`, `Boosted by ...`) and non-body header spans (`Ad`, `Promoted`, `Boosted`).
* **Recycled DOM Safety:** Ad checks are cached per `postId` on the `<article>` element so when X's virtualized timeline recycles a hidden ad container for an organic tweet, `caro-hidden-ad` is automatically removed.
* **Local Ad Hiding:** Caro uses CSS on X and keeps the original DOM nodes. Ad hiding sends no requests.

---

## Known Limitations

* **HLS-Only Videos (`.m3u8`):** If X serves only an `.m3u8` stream with no `.mp4` variant, Caro flags `requiresHls: true` and preserves the `.m3u8` URL in `metadata.json` (in Subfolder mode) rather than remuxing HLS in the browser.
* **Instagram:** Reel downloads require a complete MP4. Private Reels, explicit download restrictions, and Reels served only as separate streams are ineligible.
* **TikTok:** Downloads require a public video with a complete MP4. Quality depends on the renditions TikTok serves to the current tab.
* **In-Memory Session Cache:** `content.js` holds up to the 500 most recently loaded posts in RAM; scrolling back after loading >500 posts or reloading without re-triggering GraphQL may require scrolling/refreshing that post.

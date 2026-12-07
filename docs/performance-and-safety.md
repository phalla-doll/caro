# Performance, Ad Hiding & Account Safety

← [Back to Main README](../README.md)

## Site Access

* The X content scripts run on `https://x.com/*`. The service worker verifies the X tab before processing a post save.
* Instagram content scripts run on `https://www.instagram.com/*`. Caro matches feed cards to post permalinks. It requests additional post data and checks the media URLs when you click the download button. These checks omit cookies.
* TikTok content scripts run on `https://www.tiktok.com/*`. The download action appears in the feed and on individual video pages. It checks the available playback files when you click it.
* Caro opens the offscreen document only for ZIP saves. It closes when the build queue is empty and Chrome has finished with every archive.

---

## CPU & Memory Optimizations

* **X network interception.** Caro checks matching response text for media, quotes, and promoted-post markers before parsing. One scheduled idle callback handles the queue. A single tree walk collects the relevant fields and skips known unrelated branches.
* **X feed updates.** DOM changes queue affected tweets in an 80 ms window. GraphQL results and settings changes can trigger a full reconciliation. Caro batches button measurements before changing the DOM and updates cache recency on saves and incoming payloads.
* **Instagram feed updates.** Caro rechecks cards when post links or action buttons change. It handles feed replacement and disconnects the observers when both Instagram download settings are disabled. Scroll checks run on Reel routes. Recycling a card cancels its pending media checks.
* **TikTok downloads.** After the button mounts, Caro watches the ancestors of its action bar for replacement. It resolves the active video on click, fetches one candidate MP4 at a time, and hands the Blob URL to Chrome.
* **ZIP builds.** One archive builds at a time across tabs, with at most three media fetches. Failed builds cancel remaining fetches. The archive uses STORE mode and Slicing-by-8 CRC-32. Caro tracks active Blob URLs across service-worker restarts so they can be revoked when Chrome finishes with them. Chrome gives `BLOBS` offscreen documents no automatic lifetime limit, so Caro handles closing them. [Chrome Offscreen API](https://developer.chrome.com/docs/extensions/reference/api/offscreen#reasons)
* **Popup and service worker.** Both respond to events and user actions without a recurring polling loop.

## Chromium audit

The unpacked extension ran in a clean Chromium profile against controlled feeds. The X and Instagram fixtures each mounted 100 cards and replayed 40 bursts roughly 100 ms apart. Every fourth burst changed one card. The others changed surrounding page controls. CPU figures are approximate extension-attributed samples over the replay.

| Site | Card inspections before → after | Sampled CPU time before → after |
| --- | ---: | ---: |
| X | 4,000 → 10 | 27 ms → 6 ms |
| Instagram | 4,100 → 10 | 169 ms → 2 ms |
| TikTok | 0 → 0 | Under 1 ms in both runs |

One-second idle captures showed zero card inspections and no sampled extension CPU on all three sites. A separate 336 KB Node fixture with media, ads, and quote links produced identical results and reduced median parse-and-extract time from 3.16 ms to 1.81 ms across 120 measured iterations per version.

The browser fixtures covered X permalink recycling, action-bar replacement, ad toggles, Instagram feed replacement and Reel navigation, and TikTok action-bar replacement and route cleanup. Chromium also downloaded two ZIP archives requested together. Both passed `unzip -t` and the offscreen document closed. CPU use on signed-in feeds and memory use for large real downloads depend on the pages and files served.

---

## Optional Ad Hiding & Account Safety

**Hide Promoted Ads** is enabled by default and applies only to X.

* **Detection:** Combines GraphQL `promotedMetadata` / `Boosted` `socialContext` IDs (`extractAdPostIdsFromGraphQL`) with DOM detection of `[data-testid="socialContext"]` (`Boosted`, `Ad`, `Promoted`, `Promoted by ...`, `Boosted by ...`) and non-body header spans (`Ad`, `Promoted`, `Boosted`).
* **Recycled DOM Safety:** Ad checks are cached per `postId` on the `<article>` element so when X's virtualized timeline recycles a hidden ad container for an organic tweet, `caro-hidden-ad` is automatically removed.
* **Local Ad Hiding:** Caro uses CSS on X and keeps the original DOM nodes. Ad hiding sends no requests.

---

## Known Limitations

* **HLS-Only Videos (`.m3u8`):** If X serves only an `.m3u8` stream with no `.mp4` variant, Caro flags `requiresHls: true` and preserves the `.m3u8` URL in `metadata.json` (in Subfolder mode) rather than remuxing HLS in the browser.
* **Instagram:** Photo downloads require public post data with a usable image for each photo slide. Reel downloads require a public Reel with a complete MP4. Caro respects explicit download restrictions reported in the post data.
* **TikTok:** Downloads require a public video with a complete MP4. Quality depends on the renditions TikTok serves to the current tab.
* **In-Memory Session Cache:** `content.js` holds up to the 500 most recently loaded posts in RAM; scrolling back after loading >500 posts or reloading without re-triggering GraphQL may require scrolling/refreshing that post.
* **Large responses and archives.** X response text is copied from the intercepted response and each `JSON.parse()` still runs synchronously. An active ZIP build buffers its media and hashes every byte before the file can be saved.

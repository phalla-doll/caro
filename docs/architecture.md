# System Architecture & Permissions

← [Back to Main README](../README.md)

## X Download Pipeline

```text
[x.com GraphQL API]
        │ (fetch / XHR JSON responses)
        ▼
┌────────────────────────────────────────────────────────┐
│ MAIN World (document_start)                            │
│ src/graphql-parser.js + src/interceptor.js             │
│ Extracts media payloads & promoted ad IDs via idle JSON│
└────────────────────────────────────────────────────────┘
        │ window.postMessage()
        ▼
┌────────────────────────────────────────────────────────┐
│ ISOLATED World                                         │
│ src/content.js + src/styles.css                        │
│ 500-post LRU cache, ad hiding, button injection        │
└────────────────────────────────────────────────────────┘
        │ chrome.runtime.sendMessage (CARO_SAVE_POST)
        ▼
┌────────────────────────────────────────────────────────┐
│ MV3 Service Worker (src/background.js)                 │
│ • Subfolder: chrome.downloads + onDeterminingFilename  │
│ • ZIP: offscreen/offscreen.js + src/zip-store.js       │
│ • Cloud: POST /api/carousels                           │
└────────────────────────────────────────────────────────┘
```

### Media Resolution Rules

* **Photos (`pbs.twimg.com`):** Upgrades URLs to `?name=orig` and extracts accurate file extensions (`jpg`, `png`, `webp`) from both `format=` query parameters and URL pathnames.
* **Videos & GIFs:** Selects the highest-bitrate `video/mp4` variant from `video_info.variants`. If only an HLS stream (`application/x-mpegURL`) exists, marks `requiresHls: true` with extension `m3u8`.
* **Nested Tweets & Cards:** Pairs `quoted_status_result` and `retweeted_status_result` media with each tweet's own `rest_id` and author (`user.core` and `user.legacy`), handles `TweetWithVisibilityResults` and `note_tweet` long-form captions, and supports `unified_card` carousels as a fallback.

## Instagram Download Flow

1. The isolated content script runs at `document_idle`. It identifies posts by their permalinks and places the download button alongside the feed or viewer action controls.
2. On click, Caro reads embedded post data and fetches the public post page when it needs fresh links. For photos, it reads image candidates for each photo slide in the carousel. For Reels, it checks complete MP4 candidates in order of resolution and bitrate.
3. The content script sends the chosen CDN URLs to the service worker. The worker validates the top-level Instagram sender, the setting and post shortcode, and the CDN links before saving through `chrome.downloads`.

## TikTok Video Download Flow

1. Caro adds a save button to the TikTok feed and individual video pages. The feed shares one action bar across posts. On click, Caro reads the post ID from the visible player and the author from the action bar.
2. On click, Caro reads the matching public post from TikTok's embedded JSON and ranks its playback MP4s by resolution, bitrate, and frame rate. If playback data is missing or the top URL fails, it fetches fresh post data before trying the remaining renditions. When the feed lookup returns no sources, Caro opens the post in a temporary tab to read its playback data, then closes the tab and returns to the feed. The dedicated download and explicitly watermarked renditions serve as fallbacks.
3. The content script fetches the complete MP4 in the TikTok tab and hands its blob URL to the service worker. The worker verifies the sender, post ID, and blob origin, then saves the file through `chrome.downloads`.

---

## Project Layout

| Path | Role |
| :--- | :--- |
| `manifest.json` | MV3 manifest, permissions, and content script registration. |
| `src/graphql-parser.js` | Single-pass GraphQL extraction for media, ad IDs, and quote links, with a `unified_card` fallback. |
| `src/interceptor.js` | Wraps `window.fetch` and `XMLHttpRequest` on `x.com` GraphQL endpoints at `document_start`, pre-filtering before idle JSON parsing. |
| `src/content.js` | Bounded 500-post LRU cache, DOM-to-`postId` matching, `postId`-keyed ad hiding, action-bar button injection, and batched layout reads. |
| `src/styles.css` | Action-bar button, spinner, checkmark, error, badge, and `.caro-hidden-ad` styles using CSS variables synced to sibling buttons. |
| `src/instagram-photos.js`, `src/instagram-reels.js`, `src/instagram-content.js`, `src/instagram.css` | Match post permalinks, select photo and Reel assets, and place the download button. |
| `src/tiktok-videos.js`, `src/tiktok-content.js`, `src/tiktok.css` | Match TikTok post IDs, rank playback MP4s, and handle the video download action. |
| `src/background.js` | Download orchestration, `onDeterminingFilename` path lock, offscreen lifecycle cleanup, and Phase 2 cloud sync. |
| `src/zip-store.js` | Zero-dependency STORE-mode `.zip` archive builder (`createZipBlob`, `createZipUint8Array`) with Slicing-by-8 CRC-32. |
| `offscreen/offscreen.html` & `offscreen/offscreen.js` | Builds one ZIP at a time with up to three concurrent slide fetches and creates downloadable `blob:` URLs. |
| `popup/popup.html`, `popup.css`, `popup.js` | Neutral monochrome settings popup with segmented controls, live output path preview, and two-step history clear. |
| `icons/icon16.png`, `icon48.png`, `icon128.png` | Transparent Layered Deck + X Cutout icons (plus `icons/logo-preview.html`). |
| `phase2/schema.sql` | Reference PostgreSQL/Supabase schema (`posts` and `media_slides` tables). |
| `tests/graphql-parser.test.js`, `tests/instagram-photos.test.js`, `tests/instagram-reels.test.js`, `tests/zip-store.test.js` | Cover X GraphQL parsing, Instagram photo selection and carousel downloads, Reel eligibility and MP4 ranking, and ZIP generation. |

---

## Permissions Explained

* `downloads` — Saves media, metadata, and ZIP files to their respective folders in Chrome's `Downloads/` directory. `onDeterminingFilename` preserves the requested paths.
* `storage` — Persists user settings and `savedPostIds` checkmark history in `chrome.storage.local`.
* `offscreen` — Runs a short-lived Offscreen Document during ZIP builds so `URL.createObjectURL(zipBlob)` works in MV3, then closes it automatically once downloads finish.
* `host_permissions` — Supports content scripts on X, Instagram, and TikTok, and media fetching from `https://*.twimg.com/*` for ZIP packaging. TikTok MP4 requests use the TikTok tab's browser session.
* `optional_host_permissions` (`https://*/*`, `http://localhost/*`) — Allows Caro to request the configured Cloud Sync API origin when needed.

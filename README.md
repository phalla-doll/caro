<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Caro — X Carousel Saver logo" />
</p>

<h1 align="center">Caro — X Carousel Saver</h1>

**Caro** is a lightweight, zero-build-step **Manifest V3** browser extension for Chromium browsers (Chrome, Edge, Brave) that saves X (Twitter) organic media carousels (photos, videos, and animated GIFs) in their highest available quality with one click—preserving slide order, creator-based folder organization, and post metadata.

---

## Key Features

* **Passive GraphQL Network Interception:** Captures X's internal `fetch` and `XMLHttpRequest` GraphQL responses (`HomeTimeline`, `UserTweets`, `UserMedia`, `TweetDetail`, `Bookmarks`, `SearchTimeline`, etc.) at `document_start` instead of relying on fragile DOM scraping or `blob:` video elements.
* **Highest-Quality Media Resolution:**
  * **Photos:** Upgrades `pbs.twimg.com` URLs to `?name=orig` and accurately detects extensions (`jpg`, `png`, `webp`) via both `format=` query parameters and pathnames.
  * **Videos & GIFs:** Picks the highest-bitrate `video/mp4` variant from `video_info.variants`, and flags HLS-only streams (`.m3u8`, `requiresHls: true`) in `metadata.json`.
  * **Quote & Repost Isolation:** Pairs nested `quoted_status_result` / `retweeted_status_result` media with each tweet's own `rest_id` and author (`user.core` and `user.legacy`), and extracts `unified_card` carousels as a fallback.
* **Native Action-Bar Integration:** Injects a Save Carousel button directly into each qualifying post's bottom action bar, dynamically matching sibling button dimensions (`syncActionBarSizing`), with slide count badge, live progress (`2/5`, `ZIP`, `Sync`), saved checkmark persistence, and error retry tooltips.
* **Creator-Grouped Output:** Organizes downloads by author handle and post ID so every saved file traces cleanly back to its source post (`https://x.com/{handle}/status/{postId}`).
* **Two Local Download Modes (Phase 1):**
  * **Subfolder Mode:** Saves individual slides (`01.jpg`, `02.mp4`, ...) and optional `metadata.json` into `Downloads/X_Carousels/{handle}/{postId}/`.
  * **Single `.zip` Mode:** Bundles slides and `metadata.json` into `Downloads/X_Carousels/{handle}/{postId}.zip` using a zero-dependency STORE-mode ZIP builder inside an MV3 Offscreen Document.
* **Strict `x.com`-Only Scope & Low-CPU Overhead:** Content scripts (`MAIN` and `ISOLATED`) are injected **only** on `https://x.com/*` tabs (guarded by `manifest.json` `matches`, hostname checks, and `https://x.com/` sender validation in the service worker), so non-X tabs incur zero CPU or memory overhead. On `x.com`, Caro pre-filters non-media GraphQL payloads before `JSON.parse`, defers parsing to `requestIdleCallback`, filters irrelevant DOM mutations, coalesces scroll scans (`80ms`), batches layout reads before DOM writes, hashes ZIP archives with Slicing-by-8 CRC-32, and closes its offscreen document once ZIP downloads finish.
* **Optional Ad Hiding (Local CSS Only):** Optionally hides promoted and boosted ad posts on `x.com` locally (`display: none` on the inner `<article>`) using GraphQL `promotedMetadata` / `Boosted` context (`extractAdPostIdsFromGraphQL`) and DOM `"Ad"`, `"Promoted"`, and `"Boosted"` badge detection, keyed by `postId` so recycled virtualized tweet elements never stay hidden on organic posts. Because hiding is strictly local CSS with zero automated API calls or extra network requests, it stays safe for your X account.
* **Optional Cloud Sync (Phase 2):** Sends the normalized JSON payload to your personal backend (`POST /api/carousels`) alongside or instead of local downloads, backed by a PostgreSQL/Supabase schema.

---

## Tech Stack

* **Extension Runtime:** Chromium Manifest V3 (Service Worker, `MAIN` + `ISOLATED` Content Scripts, Offscreen Document)
* **Frontend & Logic:** Vanilla JavaScript (ES Modules + UMD shared helpers), HTML5, CSS3 — no bundler or build step required
* **ZIP Packaging:** Custom zero-dependency STORE-mode ZIP writer (`src/zip-store.js`) with CRC-32 and UTF-8 filename support
* **Testing & Verification:** Node.js built-in test runner (`node:test`) + `unzip` integrity verification
* **Phase 2 Reference Database:** PostgreSQL / Supabase (`phase2/schema.sql`)

---

## Installation (Load Unpacked)

1. Clone or open the repository directory (`/Users/phalla/Documents/codes/caro`).
2. Open `chrome://extensions` in Chrome, Brave, or Edge.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the project root directory.
5. Open `https://x.com` — posts matching your slide threshold (2+ slides by default) will display the Caro Save button in their action bar.

> **Tip for Subfolder Mode:** Disable Chrome's *"Ask where to save each file before downloading"* setting in `chrome://settings/downloads` so multi-slide posts save silently into `Downloads/X_Carousels/{handle}/{postId}/` without prompting per file (or switch to **Single .zip Archive** in the popup).

---

## Popup Configuration

Click the **Caro** icon in the browser toolbar to configure settings (stored in `chrome.storage.local`):

| Setting | Options / Default | Description |
| :--- | :--- | :--- |
| **Download Mode** | `Individual Files in Subfolder` (default) / `Single .zip Archive` | Choose between direct files in a subfolder or a single `.zip` archive per post. |
| **Base Folder** | `X_Carousels` | Root folder created inside Chrome's `Downloads/` directory. |
| **Minimum Media Slides** | `Carousels only (2+ slides)` (default) / `All media posts (1+ slide)` | Controls which posts show the Caro Save button. |
| **Include `metadata.json`** | `On` (default) / `Off` | Saves full post metadata (author, caption, timestamps, original URLs) alongside media. |
| **Hide Promoted Ads** | `On` (default) / `Off` | Locally hides promoted ad posts on `x.com` timelines via CSS. |
| **Save Destination** | `Local Only` (default) / `Local + Cloud` / `Cloud Only` | Enables Phase 2 backend syncing. |
| **Backend API Endpoint URL** | URL (optional) | Target endpoint for Phase 2 sync; Caro requests optional host permission on save. |
| **Personal API Key** | Secret token (optional) | Sent as both `Authorization: Bearer <key>` and `X-API-Key: <key>`. |
| **Clear History** | Action button | Clears the local `savedPostIds` set used for green checkmarks. |

---

## Output Structure & Metadata

### Local Filesystem Layout

**Subfolder Mode:**
```text
Downloads/
└── X_Carousels/
    └── {author_handle}/
        └── {postId}/
            ├── 01.jpg
            ├── 02.mp4
            ├── 03.mp4
            └── metadata.json
```

**ZIP Mode:**
```text
Downloads/
└── X_Carousels/
    └── {author_handle}/
        └── {postId}.zip   (contains 01.jpg, 02.mp4, ..., metadata.json)
```

### Normalized Payload (`metadata.json` & Cloud API Body)

```json
{
  "postId": "1894520193847562001",
  "postUrl": "https://x.com/handle_name/status/1894520193847562001",
  "author": {
    "handle": "handle_name",
    "displayName": "Display Name",
    "userId": "123456789"
  },
  "caption": "Full text of the post...",
  "createdAt": "2026-12-01T14:22:00.000Z",
  "savedAt": "2026-12-02T07:30:00.000Z",
  "slideCount": 3,
  "slides": [
    {
      "index": 1,
      "type": "photo",
      "url": "https://pbs.twimg.com/media/Example1.jpg?name=orig",
      "extension": "jpg",
      "width": 2048,
      "height": 1365
    },
    {
      "index": 2,
      "type": "video",
      "url": "https://video.twimg.com/ext_tw_video/1/vid/1080x1920/high.mp4",
      "extension": "mp4",
      "bitrate": 2176000
    }
  ]
}
```

---

## Architecture & Project Layout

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

| Path | Role |
| :--- | :--- |
| `manifest.json` | MV3 manifest, permissions, and `MAIN` / `ISOLATED` content script registration. |
| `src/graphql-parser.js` | Recursive GraphQL parser (`extractCarouselsFromGraphQL`), promoted ad ID extractor (`extractAdPostIdsFromGraphQL`), media resolver, and `unified_card` fallback. |
| `src/interceptor.js` | Wraps `window.fetch` and `XMLHttpRequest` on `x.com` GraphQL endpoints at `document_start`, pre-filtering before idle JSON parsing. |
| `src/content.js` | Bounded 500-post LRU cache, DOM-to-`postId` matching, `postId`-keyed ad hiding (safe for recycled DOM nodes), action-bar button injection, and batched layout reads. |
| `src/styles.css` | Action-bar button, spinner, checkmark, error, badge, and `.caro-hidden-ad` styles using CSS variables synced to sibling buttons. |
| `src/background.js` | Download orchestration, filename determination lock, offscreen lifecycle cleanup, and Phase 2 cloud sync. |
| `src/zip-store.js` | Zero-dependency STORE-mode `.zip` archive builder (`createZipBlob`, `createZipUint8Array`) with Slicing-by-8 CRC-32. |
| `offscreen/offscreen.html` & `offscreen/offscreen.js` | Fetches slide media concurrently (max 3) and creates downloadable `blob:` URLs for ZIP mode. |
| `popup/popup.html`, `popup.css`, `popup.js` | Neutral monochrome settings popup with segmented controls, live output path preview, instant toggle auto-save, and two-step history clear. |
| `icons/icon16.png`, `icon48.png`, `icon128.png` | Transparent Layered Deck + X Cutout toolbar & extension icons (plus `icons/logo-preview.html`). |
| `phase2/schema.sql` | Reference PostgreSQL/Supabase schema (`posts` and `media_slides` tables). |
| `tests/graphql-parser.test.js` & `tests/zip-store.test.js` | Automated unit tests for GraphQL parsing and `.zip` generation. |

---

## Permissions Explained

* `downloads` — Saves slides, `metadata.json`, and `.zip` archives into Chrome's Downloads directory and preserves `{baseFolder}/{handle}/{postId}` paths via `onDeterminingFilename`.
* `storage` — Persists user settings and `savedPostIds` checkmark history in `chrome.storage.local`.
* `offscreen` — Runs a short-lived Offscreen Document during ZIP builds so `URL.createObjectURL(zipBlob)` works reliably in MV3, then closes it automatically once downloads finish.
* `host_permissions` (`https://x.com/*`, `https://*.twimg.com/*`) — Restricts script injection and background save requests strictly to `https://x.com/*` tabs (no scripts run on any other site) and enables CORS-free media fetching from `*.twimg.com` for ZIP packaging.
* `optional_host_permissions` (`https://*/*`, `http://localhost/*`) — Requested on demand only when configuring a Phase 2 Cloud Sync API endpoint.

---

## Known Limitations

* **HLS-Only Videos (`.m3u8`):** If X serves only an `.m3u8` stream with no `.mp4` variant, Caro flags `requiresHls: true` and preserves the `.m3u8` URL inside `metadata.json` (in Subfolder mode) rather than remuxing HLS in the browser.
* **In-Memory Session Cache:** `content.js` keeps up to the 500 most recently loaded posts in RAM; scrolling back up after loading >500 posts or reloading the page without scrolling past a tweet may require re-triggering its GraphQL load.

---

## Development & Testing

Run the unit test suite and syntax checks using Node.js:

```bash
# Run unit tests (GraphQL parser + STORE ZIP verified with system `unzip -t`)
node --test tests/*.test.js

# Verify JavaScript syntax across all extension scripts
for f in src/*.js offscreen/*.js popup/*.js; do node --check "$f"; done
```

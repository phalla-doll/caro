# Caro — X Carousel Saver

Lightweight personal Manifest V3 browser extension for one-click saving of X (Twitter) organic media carousels in highest available quality, preserving slide order and metadata.

## Load in Chrome / Brave / Edge (Unpacked)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** and select `/Users/phalla/Documents/codes/caro`
4. Open `x.com` and browse any post with 2+ media items (or toggle **1+ slide** in the Caro popup).

> **Tip for Subfolder Mode:** Disable Chrome's *"Ask where to save each file before downloading"* setting (`chrome://settings/downloads`) so multi-slide saves don't open multiple Save As prompts—or switch to **Single .zip Archive** in the Caro popup.

## Architecture

* **`src/graphql-parser.js` + `src/interceptor.js`** (`MAIN` world at `document_start`): Hooks `window.fetch` and `XMLHttpRequest` on X GraphQL endpoints, recursively extracts `extended_entities.media` (and `unified_card` fallback) paired with each tweet's own `rest_id` and author, and posts normalized payloads to the content script.
* **`src/content.js` + `src/styles.css`** (`ISOLATED` world): Caches payloads in a bounded 500-item LRU map, injects the Save Carousel button into the tweet action bar with live progress, saved checkmark persistence, and error retry states.
* **`src/background.js`** (MV3 Service Worker): Handles concurrent Subfolder downloads (`Downloads/X_Carousels/{handle}/{postId}/`) via `chrome.downloads`, ZIP mode (`Downloads/X_Carousels/{handle}/{postId}.zip`) via the Offscreen Document, and Phase 2 Cloud Sync (`POST /api/carousels`).
* **`offscreen/offscreen.js` + `src/zip-store.js`**: Fetches media concurrently (max 3), builds uncompressed STORE-mode `.zip` archives cleanly inside an MV3 Offscreen Document where `URL.createObjectURL` is supported, and revokes blob URLs once download finishes.
* **`phase2/schema.sql`**: PostgreSQL / Supabase schema for Phase 2 cloud archiving.

## Run Tests

```bash
node --test tests/*.test.js
```

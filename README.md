<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Caro — X Carousel Saver logo" />
</p>

<h1 align="center">Caro — X Carousel Saver</h1>

**Caro** is a lightweight, zero-build-step **Manifest V3** Chromium extension for one-click saving of X (`x.com`) organic media carousels (photos, videos, and animated GIFs) in highest quality—preserving slide order, creator-grouped folders, and metadata.

---

## Highlights

* **Highest-Quality Capture:** Passive `MAIN`-world GraphQL interception resolves photos (`?name=orig`), highest-bitrate `.mp4` videos/GIFs, `unified_card` carousels, and `.m3u8` HLS flags.
* **Creator-Grouped Output:** Saves to `Downloads/X_Carousels/{handle}/{postId}/` (or `{postId}.zip`) with optional `metadata.json` so every file traces back to its source post.
* **`x.com`-Only & Low CPU:** Runs exclusively on `https://x.com/*` tabs with idle JSON parsing, coalesced DOM scans, batched layout reads, and Slicing-by-8 CRC-32.
* **Optional Ad Hiding & Cloud Sync:** Locally hides promoted and `Boosted` posts via CSS (zero extra network requests), plus optional Phase 2 sync (`POST /api/carousels`).

---

## Quick Start (Unpacked)

1. Open `chrome://extensions` in Chrome, Brave, or Edge and enable **Developer mode**.
2. Click **Load unpacked** and select this repository folder (`/Users/phalla/Documents/codes/caro`).
3. Open `https://x.com` — qualifying posts show the Caro download button in their bottom action bar.

> **Tip:** For Subfolder mode, disable Chrome's *"Ask where to save each file before downloading"* in `chrome://settings/downloads` (or switch to **ZIP Archive** in the Caro popup).

---

## Documentation

| Guide | Contents |
| :--- | :--- |
| [Configuration & Output](docs/configuration.md) | Popup settings, Subfolder vs ZIP directory layouts, `metadata.json` contract, and [Phase 2 SQL schema](phase2/schema.sql). |
| [Architecture & Permissions](docs/architecture.md) | 3-layer MV3 interception pipeline, media resolution rules, project file table, and Chrome permissions explained. |
| [Performance, Ad Hiding & Safety](docs/performance-and-safety.md) | `x.com`-only scope, CPU/reflow optimizations, promoted/`Boosted` ad filtering, account safety, and known limitations. |
| [Development & Testing](docs/development.md) | Tech stack, `node:test` & syntax checks, extension reload steps, and [icon preview](icons/logo-preview.html). |

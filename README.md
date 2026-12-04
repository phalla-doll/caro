<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Caro — X Carousel Saver logo" />
</p>

<h1 align="center">Caro — X Carousel Saver</h1>

**Caro** is a lightweight **Manifest V3** Chromium extension for one-click downloads from X and Instagram. It saves X media carousels, single photos, and single videos with creator-grouped folders and optional metadata. It also saves eligible public Instagram Reels as MP4 files.

---

## Highlights

* **Highest-Quality Capture:** Passive `MAIN`-world GraphQL interception resolves photos (`?name=orig`), highest-bitrate `.mp4` videos/GIFs, `unified_card` carousels, and `.m3u8` HLS flags.
* **Creator-Grouped Output:** Saves to `Downloads/X_Carousels/{handle}/{postId}/` (or `{postId}.zip`) with optional `metadata.json` so every file traces back to its source post.
* **Instagram Reels:** Saves the highest-quality complete MP4 available for eligible public Reels, with a download button in the action bar.
* **Low CPU:** Uses idle JSON parsing, coalesced DOM scans, batched layout reads, and Slicing-by-8 CRC-32.
* **Ad Hiding & Cloud Sync:** Hides promoted posts on X with local CSS. Optional Phase 2 sync uses `POST /api/carousels`.

---

## Quick Start (Unpacked)

1. Open `chrome://extensions` in Chrome, Brave, or Edge and enable **Developer mode**.
2. Click **Load unpacked** and select the cloned `caro` project root directory.
3. Open `https://x.com` or `https://www.instagram.com`. Look for the Caro download icon in the action bar of a supported X post or an Instagram Reel in the feed or Reels viewer.

> **Tip:** For Subfolder mode, disable Chrome's *"Ask where to save each file before downloading"* in `chrome://settings/downloads` (or switch to **ZIP Archive** in the Caro popup).

Instagram Reel downloads are enabled by default and start with one click when a complete MP4 is available. To turn them off, open **Instagram → Download Reels** in the Caro popup.

---

## Documentation

| Guide | Contents |
| :--- | :--- |
| [Configuration & Output](docs/configuration.md) | Popup settings, X and Instagram download paths, `metadata.json` contract, and [Phase 2 SQL schema](phase2/schema.sql). |
| [Architecture & Permissions](docs/architecture.md) | X and Instagram download flows, media selection, and Chrome permissions. |
| [Performance, Ad Hiding & Safety](docs/performance-and-safety.md) | Site access, scroll performance, X promoted ad filtering, and known limitations. |
| [Development & Testing](docs/development.md) | Tech stack, `node:test` & syntax checks, extension reload steps, and [icon preview](icons/logo-preview.html). |

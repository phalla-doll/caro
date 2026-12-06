<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Caro logo" />
</p>

<h1 align="center">Caro — Media Saver</h1>

**Caro** is a lightweight **Manifest V3** Chromium extension for one-click downloads from X, Instagram, and TikTok. It saves X media with optional metadata, eligible public Instagram Reels, and eligible public TikTok videos.

---

## Highlights

* **Highest-Quality Capture:** Passive `MAIN`-world GraphQL interception resolves photos (`?name=orig`), highest-bitrate `.mp4` videos/GIFs, `unified_card` carousels, and `.m3u8` HLS flags.
* **Creator-Grouped Output:** Saves to `Downloads/X_Carousels/{handle}/{postId}/` (or `{postId}.zip`) with optional `metadata.json` so every file traces back to its source post.
* **Instagram Reels:** Saves the highest-quality complete MP4 available for eligible public Reels, with a download button in the action bar.
* **TikTok Videos:** Saves the highest-quality available watermark-free MP4 from public videos in the feed and on individual video pages. Falls back to TikTok's regular video when needed.
* **Low CPU:** Uses idle JSON parsing, coalesced DOM scans, batched layout reads, and Slicing-by-8 CRC-32.
* **Ad Hiding & Cloud Sync:** Hides promoted posts on X with local CSS. Optional Phase 2 sync uses `POST /api/carousels`.

---

## Quick Start (Unpacked)

1. Open `chrome://extensions` in Chrome, Brave, or Edge and enable **Developer mode**.
2. Click **Load unpacked** and select the cloned `caro` project root directory.
3. Open a supported X post, Instagram Reel, or public TikTok video. Look for the Caro download icon in the action bar, including on TikTok's feed.

> **Tip:** For Subfolder mode, disable Chrome's *"Ask where to save each file before downloading"* in `chrome://settings/downloads` (or switch to **ZIP Archive** in the Caro popup).

Instagram Reel downloads are enabled by default and start with one click when a complete MP4 is available. To turn them off, open **Instagram → Download Reels** in the Caro popup.

---

## Documentation

| Guide | Contents |
| :--- | :--- |
| [Configuration & Output](docs/configuration.md) | Popup settings, download paths, `metadata.json` contract, and [Phase 2 SQL schema](phase2/schema.sql). |
| [Architecture & Permissions](docs/architecture.md) | Download flows, media selection, and Chrome permissions. |
| [Performance, Ad Hiding & Safety](docs/performance-and-safety.md) | Site access, scroll performance, X promoted ad filtering, and known limitations. |
| [Development & Testing](docs/development.md) | Tech stack, `node:test` & syntax checks, extension reload steps, and [icon preview](icons/logo-preview.html). |

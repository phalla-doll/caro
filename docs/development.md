# Development & Testing

← [Back to Main README](../README.md)

## Tech Stack

* **Runtime:** Chromium Manifest V3 (Service Worker, `MAIN` + `ISOLATED` Content Scripts, Offscreen Document)
* **Code:** Vanilla JavaScript (ES Modules + UMD shared helpers), HTML5, CSS3 — zero build step
* **ZIP Builder:** Custom zero-dependency STORE-mode writer (`src/zip-store.js`)
* **Test Runner:** Node.js built-in `node:test` + system `unzip` verification

---

## Running Tests & Syntax Checks

```bash
# Run all unit tests (GraphQL parser, Boosted/Ad extraction, Slicing-by-8 CRC-32, and `unzip -t` ZIP verification)
node --test tests/*.test.js

# Validate manifest.json
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest.json valid')"

# Check JavaScript syntax across all extension scripts
for f in src/*.js offscreen/*.js popup/*.js; do node --check "$f" && echo "OK $f"; done
```

---

## Reloading After Local Changes

1. Open `chrome://extensions`.
2. Click **Reload** on **Caro — X Carousel Saver**.
3. Refresh any open `https://x.com` tab so the `MAIN` and `ISOLATED` content scripts re-attach cleanly.

---

## Icon Assets

The toolbar and extension icons (`icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`) use the transparent **Layered Deck + X Cutout** design. You can inspect the SVG concepts at multiple sizes in [icons/logo-preview.html](../icons/logo-preview.html).

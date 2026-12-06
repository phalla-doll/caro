(function () {
  'use strict';

  const CONCURRENCY = 3;

  async function fetchSlidesWithLimit(slides, onProgress) {
    const controller = new AbortController();
    const results = new Array(slides.length);
    let completed = 0;
    let nextIndex = 0;

    async function worker() {
      while (nextIndex < slides.length) {
        const current = nextIndex;
        nextIndex += 1;
        const slide = slides[current];

        const response = await fetch(slide.url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Failed slide ${slide.index}: HTTP ${response.status}`);
        }
        const buffer = await response.arrayBuffer();
        results[current] = {
          name: slide.filename,
          data: new Uint8Array(buffer)
        };
        completed += 1;
        onProgress(completed, slides.length);
      }
    }

    const workers = [];
    const count = Math.min(CONCURRENCY, slides.length);
    for (let i = 0; i < count; i += 1) {
      workers.push(worker());
    }
    try {
      await Promise.all(workers);
    } catch (error) {
      controller.abort();
      await Promise.allSettled(workers);
      throw error;
    }
    return results;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') return false;

    if (message.type === 'CARO_REVOKE_BLOB_URL') {
      if (message.blobUrl) {
        try {
          URL.revokeObjectURL(message.blobUrl);
        } catch {
          // Ignore invalid URL.
        }
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'CARO_BUILD_ZIP') {
      const { postId, tabId, slides, metadataJson } = message;

      (async () => {
        try {
          const entries = await fetchSlidesWithLimit(slides, (done, total) => {
            chrome.runtime
              .sendMessage({
                type: 'CARO_ZIP_PROGRESS',
                postId,
                tabId,
                done,
                total
              })
              .catch(() => {});
          });

          if (typeof metadataJson === 'string' && metadataJson.length > 0) {
            entries.push({
              name: 'metadata.json',
              data: metadataJson
            });
          }

          chrome.runtime
            .sendMessage({
              type: 'CARO_ZIP_PROGRESS',
              postId,
              tabId,
              label: 'ZIP'
            })
            .catch(() => {});

          const zipBlob = globalThis.CaroZip.createZipBlob(entries);
          const blobUrl = URL.createObjectURL(zipBlob);
          sendResponse({ ok: true, blobUrl, byteSize: zipBlob.size });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || 'ZIP build failed' });
        }
      })();

      return true;
    }

    return false;
  });
})();

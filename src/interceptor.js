(function () {
  'use strict';

  if (window.location.hostname !== 'x.com') {
    return;
  }

  if (window.__CARO_INTERCEPTOR_INSTALLED__) {
    return;
  }
  window.__CARO_INTERCEPTOR_INSTALLED__ = true;

  const MESSAGE_SOURCE = 'caro-interceptor';
  const idleJobs = [];
  let idleScheduled = false;

  function isTargetGraphQLUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    return (
      url.includes('/i/api/graphql/') ||
      url.includes('/graphql/') ||
      url.includes('/i/api/2/timeline/')
    );
  }

  function requestIdleSlot() {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(runIdleJobs, { timeout: 500 });
    } else {
      setTimeout(runIdleJobs, 0);
    }
  }

  function runIdleJobs(deadline) {
    do {
      idleJobs.shift()();
    } while (idleJobs.length && deadline?.timeRemaining() > 3);
    if (idleJobs.length) requestIdleSlot();
    else idleScheduled = false;
  }

  function scheduleIdle(job) {
    idleJobs.push(job);
    if (idleScheduled) return;
    idleScheduled = true;
    requestIdleSlot();
  }

  function processJsonText(text) {
    if (typeof text !== 'string' || !text) return;
    scheduleIdle(() => {
      const media = text.includes('"extended_entities"') || text.includes('"unified_card"');
      const quotes = text.includes('"quoted_status_result"') || text.includes('"quoted_status_id_str"');
      const ads = text.includes('"promotedMetadata"') || text.includes('"promoted_metadata"') || text.includes('"Boosted"');
      if (!media && !quotes && !ads) return;
      try {
        processJsonPayload(JSON.parse(text), { media, quotes, ads });
      } catch {
        // Ignore parse errors.
      }
    });
  }

  function processJsonPayload(jsonData, features) {
    try {
      const parser = window.CaroParser;
      if (!parser) return;
      const { payloads, adPostIds, quoteLinks } = parser.extractGraphQLData(jsonData, features);
      const hasQuoteLinks = Object.keys(quoteLinks).length > 0;
      if (payloads.length > 0 || adPostIds.length > 0 || hasQuoteLinks) {
        window.postMessage(
          {
            source: MESSAGE_SOURCE,
            type: 'CARO_PAYLOADS',
            payloads,
            adPostIds,
            quoteLinks
          },
          window.location.origin
        );
      }
    } catch {
      // Never interfere with host page execution.
    }
  }

  // Hook window.fetch
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const requestInfo = args[0];
      const url = typeof requestInfo === 'string' ? requestInfo : requestInfo?.url || requestInfo?.href;
      const result = originalFetch.apply(this, args);
      if (!isTargetGraphQLUrl(url)) return result;

      return result.then((response) => {
        if (response?.ok) {
          try {
            response.clone().text().then(processJsonText).catch(() => {});
          } catch {
            // Ignore clone/parse errors.
          }
        }
        return response;
      });
    };
  }

  // Hook XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const requestUrls = new WeakMap();

  function readXhrResponse() {
    try {
      if (this.status < 200 || this.status >= 300) return;
      if (this.responseType === 'json' && this.response && typeof this.response === 'object') {
        const payload = this.response;
        scheduleIdle(() => processJsonPayload(payload));
      } else if (this.responseType === '' || this.responseType === 'text') {
        processJsonText(this.responseText);
      }
    } catch {
      // Ignore parse errors.
    }
  }

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.removeEventListener('loadend', readXhrResponse);
    requestUrls.set(this, typeof url === 'string' ? url : String(url || ''));
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (isTargetGraphQLUrl(requestUrls.get(this))) this.addEventListener('loadend', readXhrResponse, { once: true });
    return originalSend.apply(this, args);
  };
})();

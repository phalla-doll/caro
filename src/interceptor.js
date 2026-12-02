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

  function isTargetGraphQLUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    return (
      url.includes('/i/api/graphql/') ||
      url.includes('/graphql/') ||
      url.includes('/i/api/2/timeline/')
    );
  }

  function scheduleIdle(fn) {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(fn, { timeout: 500 });
    } else {
      setTimeout(fn, 0);
    }
  }

  function hasMediaKeys(text) {
    return text.includes('"extended_entities"') || text.includes('"unified_card"');
  }

  function processJsonText(text) {
    if (typeof text !== 'string' || !text || !hasMediaKeys(text)) {
      return;
    }
    scheduleIdle(() => {
      try {
        processJsonPayload(JSON.parse(text));
      } catch {
        // Ignore parse errors.
      }
    });
  }

  function processJsonPayload(jsonData) {
    try {
      const parser = window.CaroParser;
      if (!parser || typeof parser.extractCarouselsFromGraphQL !== 'function') {
        return;
      }
      const payloads = parser.extractCarouselsFromGraphQL(jsonData);
      if (payloads.length > 0) {
        window.postMessage(
          {
            source: MESSAGE_SOURCE,
            type: 'CARO_PAYLOADS',
            payloads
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
    window.fetch = async function (...args) {
      const requestInfo = args[0];
      const url = typeof requestInfo === 'string' ? requestInfo : requestInfo?.url || '';
      const response = await originalFetch.apply(this, args);

      if (isTargetGraphQLUrl(url) && response && response.ok) {
        try {
          const cloned = response.clone();
          cloned
            .text()
            .then(processJsonText)
            .catch(() => {});
        } catch {
          // Ignore clone/parse errors.
        }
      }

      return response;
    };
  }

  // Hook XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__caroUrl = typeof url === 'string' ? url : String(url || '');
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (isTargetGraphQLUrl(this.__caroUrl)) {
      this.addEventListener('load', function () {
        try {
          if (this.status < 200 || this.status >= 300) return;
          if (this.responseType === 'json' && this.response && typeof this.response === 'object') {
            const payload = this.response;
            scheduleIdle(() => processJsonPayload(payload));
          } else if (
            (this.responseType === '' || this.responseType === 'text') &&
            typeof this.responseText === 'string'
          ) {
            processJsonText(this.responseText);
          }
        } catch {
          // Ignore parse errors.
        }
      });
    }
    return originalSend.apply(this, args);
  };
})();

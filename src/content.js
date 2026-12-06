(function () {
  'use strict';

  if (window.location.hostname !== 'x.com') {
    return;
  }

  const MESSAGE_SOURCE = 'caro-interceptor';
  const tweetSelector = 'article[data-testid="tweet"]';
  const ignoredMutationSelector = '.caro-action-slot, [data-testid="videoPlayer"]';
  const MAX_CACHE_SIZE = 500;
  const MAX_QUOTE_LINKS = 1000;
  const MAX_DIRTY_ARTICLES = 250;

  // Bounded LRU cache: Map preserves insertion order; re-insert on read/write.
  const payloadCache = new Map();
  const quoteLinkCache = new Map();
  const adPostIds = new Set();
  let savedPostIds = new Set();
  let minSlides = 2;
  let includeSinglePhotos = true;
  let includeSingleVideos = true;
  let hideAds = true;
  let scanTimerId = null;
  let scanRafId = null;
  let fullScanPending = false;
  const dirtyArticles = new Set();
  const domAdChecks = new WeakMap();

  // Track active save button states by postId so re-renders preserve UI feedback.
  const activeStates = new Map();

  function setCachedPayload(payload) {
    if (!payload || !payload.postId) return;
    if (payloadCache.has(payload.postId)) {
      payloadCache.delete(payload.postId);
    }
    payloadCache.set(payload.postId, payload);
    if (payloadCache.size > MAX_CACHE_SIZE) {
      const oldestKey = payloadCache.keys().next().value;
      payloadCache.delete(oldestKey);
    }
  }

  function peekCachedPayload(postId) {
    return payloadCache.get(postId) || null;
  }

  function getCachedPayload(postId) {
    if (!payloadCache.has(postId)) return null;
    const item = payloadCache.get(postId);
    payloadCache.delete(postId);
    payloadCache.set(postId, item);
    return item;
  }

  function setQuoteLink(postId, quotedPostId) {
    if (!postId || !quotedPostId || postId === quotedPostId) return;
    if (quoteLinkCache.has(postId)) {
      quoteLinkCache.delete(postId);
    }
    quoteLinkCache.set(postId, quotedPostId);
    if (quoteLinkCache.size > MAX_QUOTE_LINKS) {
      const oldestKey = quoteLinkCache.keys().next().value;
      quoteLinkCache.delete(oldestKey);
    }
  }

  async function hydrateStorage() {
    try {
      const data = await chrome.storage.local.get({
        savedPostIds: [],
        settings: { minSlides: 2, includeSinglePhotos: true, includeSingleVideos: true, hideAds: true }
      });
      savedPostIds = new Set(Array.isArray(data.savedPostIds) ? data.savedPostIds : []);
      minSlides = Number(data.settings?.minSlides) === 1 ? 1 : 2;
      includeSinglePhotos = data.settings?.includeSinglePhotos !== false;
      includeSingleVideos = data.settings?.includeSingleVideos !== false;
      hideAds = data.settings?.hideAds !== false;
      scheduleScan(true);
    } catch {
      // Extension context may be invalidated during hot-reload.
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.savedPostIds) {
      const next = changes.savedPostIds.newValue;
      savedPostIds = new Set(Array.isArray(next) ? next : []);
      refreshAllButtons();
    }
    if (changes.settings) {
      const nextSettings = changes.settings.newValue || {};
      const nextMin = Number(nextSettings.minSlides) === 1 ? 1 : 2;
      const nextIncludeSinglePhotos = nextSettings.includeSinglePhotos !== false;
      const nextIncludeSingleVideos = nextSettings.includeSingleVideos !== false;
      const nextHideAds = nextSettings.hideAds !== false;
      if (
        nextMin !== minSlides ||
        nextIncludeSinglePhotos !== includeSinglePhotos ||
        nextIncludeSingleVideos !== includeSingleVideos ||
        nextHideAds !== hideAds
      ) {
        minSlides = nextMin;
        includeSinglePhotos = nextIncludeSinglePhotos;
        includeSingleVideos = nextIncludeSingleVideos;
        hideAds = nextHideAds;
        scheduleScan(true);
      }
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== MESSAGE_SOURCE || data.type !== 'CARO_PAYLOADS') {
      return;
    }
    const payloads = Array.isArray(data.payloads) ? data.payloads : [];
    for (const payload of payloads) {
      setCachedPayload(payload);
    }
    const incomingAds = Array.isArray(data.adPostIds) ? data.adPostIds : [];
    for (const adId of incomingAds) {
      if (adPostIds.size >= MAX_CACHE_SIZE) {
        const oldest = adPostIds.values().next().value;
        adPostIds.delete(oldest);
      }
      adPostIds.add(adId);
    }
    const quoteLinks = data.quoteLinks && typeof data.quoteLinks === 'object' ? data.quoteLinks : null;
    let addedQuoteLinks = false;
    if (quoteLinks) {
      for (const [quotingId, quotedId] of Object.entries(quoteLinks)) {
        if (quotingId && quotedId) {
          setQuoteLink(String(quotingId), String(quotedId));
          addedQuoteLinks = true;
        }
      }
    }
    if (payloads.length > 0 || (hideAds && incomingAds.length > 0) || addedQuoteLinks) {
      scheduleScan(true);
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'CARO_PROGRESS') return;
    const { postId, state, label, error } = message;
    if (!postId) return;

    if (state === 'saved') {
      activeStates.delete(postId);
      savedPostIds.add(postId);
    } else if (state === 'error') {
      activeStates.set(postId, { state: 'error', label: '', error: error || 'Save failed' });
    } else if (state === 'saving') {
      activeStates.set(postId, { state: 'saving', label: label || '', error: '' });
    } else {
      activeStates.delete(postId);
    }

    updateButtonsForPost(postId);
  });

  function getPrimaryStatusId(article, link) {
    if (!article.contains(link)) return null;

    // Quote cards are clickable containers inside the article. The permalink
    // itself or the article and its ancestors can also have role="link".
    const container = link.parentElement.closest('[role="link"], [data-testid="tweetText"]');
    if (container !== article && article.contains(container)) return null;

    return link.getAttribute('href')?.match(/\/status\/(\d+)/)?.[1] ?? null;
  }

  /**
   * Extract the primary tweet's postId from an <article data-testid="tweet"> element.
   * Prefer the timestamp permalink to other status links in the article.
   */
  function extractPrimaryPostId(article) {
    const timeEls = article.querySelectorAll('time');
    for (const timeEl of timeEls) {
      const postId = getPrimaryStatusId(article, timeEl.closest('a[href*="/status/"]'));
      if (postId) return postId;
    }

    // Fallback for detail view or edge layouts without <time> inside a link.
    const statusLinks = article.querySelectorAll('a[href*="/status/"]');
    for (const link of statusLinks) {
      const postId = getPrimaryStatusId(article, link);
      if (postId) return postId;
    }
    return null;
  }

  /**
   * Locate the main tweet's bottom action bar ([role="group"]).
   */
  function findActionBar(article) {
    const groups = article.querySelectorAll('[role="group"]');
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      const group = groups[i];
      if (
        group.querySelector('[data-testid="reply"], [data-testid="retweet"], [data-testid="like"], [data-testid="bookmark"]')
      ) {
        return group;
      }
    }
    return null;
  }

  function getButtonVisualState(postId) {
    const active = activeStates.get(postId);
    if (active) return active;
    if (savedPostIds.has(postId)) {
      return { state: 'saved', label: '', error: '' };
    }
    return { state: 'idle', label: '', error: '' };
  }

  function createIconSvg(state) {
    if (state === 'saving') {
      return `
        <svg viewBox="0 0 24 24" class="caro-icon caro-spin" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="42 18" stroke-linecap="round"></circle>
        </svg>
      `;
    }
    if (state === 'saved') {
      return `
        <svg viewBox="0 0 24 24" class="caro-icon" aria-hidden="true">
          <path fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" d="M20.5 6.5L9 18l-5.5-5.5"></path>
        </svg>
      `;
    }
    if (state === 'error') {
      return `
        <svg viewBox="0 0 24 24" class="caro-icon" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2"></circle>
          <path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M12 7v6m0 3.75h.01"></path>
        </svg>
      `;
    }
    // Idle: full-bleed carousel card stack with download arrow matching X sibling icon footprint
    return `
      <svg viewBox="0 0 24 24" class="caro-icon" aria-hidden="true">
        <rect x="2.5" y="3" width="15" height="17" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.9"></rect>
        <path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M21 6.5v11.5a3 3 0 0 1-3 3H7.5"></path>
        <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M10 7.5v7.5m0 0-3-3m3 3 3-3"></path>
      </svg>
    `;
  }

  function getSingleMediaType(payload) {
    if (payload?.slideCount !== 1 || !Array.isArray(payload.slides)) return;
    return payload.slides[0]?.type;
  }

  function isEligiblePayload(payload) {
    if (!payload) return false;
    if (payload.slideCount >= minSlides) return true;
    const type = getSingleMediaType(payload);
    return (includeSinglePhotos && type === 'photo') || (includeSingleVideos && type === 'video');
  }

  /**
   * Resolve the media payload for a post, falling back through quoted posts when
   * the outer tweet has no eligible media of its own.
   */
  function resolveEligiblePayload(postId) {
    if (!postId) return null;

    const ownPayload = peekCachedPayload(postId);
    if (isEligiblePayload(ownPayload)) {
      return { payload: ownPayload, targetPostId: postId, isQuoted: false };
    }

    if (!quoteLinkCache.has(postId)) return null;
    let currentId = postId;
    const seen = new Set([currentId]);
    for (let depth = 0; depth < 3; depth += 1) {
      const quotedId = quoteLinkCache.get(currentId);
      if (!quotedId || seen.has(quotedId)) break;
      seen.add(quotedId);

      const quotedPayload = peekCachedPayload(quotedId);
      if (isEligiblePayload(quotedPayload)) {
        return { payload: quotedPayload, targetPostId: quotedId, isQuoted: true };
      }
      currentId = quotedId;
    }

    return null;
  }

  function applyButtonState(button, postId, payload) {
    const { state, label, error } = getButtonVisualState(postId);
    button.dataset.caroState = state;
    button.className = `caro-save-btn caro-state-${state}`;

    const slideCount = payload?.slideCount || 0;
    const hasHlsOnly = Boolean(payload?.slides?.some((s) => s.requiresHls));
    const type = getSingleMediaType(payload);
    const singleMediaLabel = type === 'photo' || type === 'video' ? type : '';
    const isQuoted = button.dataset.caroQuoted === '1';
    const quotedAuthorSuffix =
      isQuoted && payload?.author?.handle && payload.author.handle !== 'unknown'
        ? ` (@${payload.author.handle})`
        : '';

    let title;
    if (state === 'saving') {
      title = `Saving ${singleMediaLabel || 'carousel'} (${label || 'working'})...`;
    } else if (state === 'saved') {
      title = 'Saved with Caro (click to save again)';
    } else if (state === 'error') {
      title = `Caro error: ${error} (click to retry)`;
    } else {
      if (singleMediaLabel) {
        title = isQuoted
          ? `Save quoted ${singleMediaLabel}${quotedAuthorSuffix} with Caro`
          : `Save ${singleMediaLabel} with Caro`;
      } else if (slideCount === 1) {
        title = isQuoted
          ? `Save quoted slide${quotedAuthorSuffix} with Caro`
          : 'Save 1 slide with Caro';
      } else if (slideCount > 1) {
        title = isQuoted
          ? `Save ${slideCount} quoted slides${quotedAuthorSuffix} with Caro`
          : `Save ${slideCount} slides with Caro`;
      } else {
        title = 'Save carousel with Caro';
      }
      if (hasHlsOnly) {
        title += ' (contains HLS-only video; .m3u8 URL will be saved to metadata)';
      }
    }

    button.title = title;
    button.setAttribute('aria-label', title);

    const badgeText =
      state === 'saving' && label
        ? label
        : state === 'idle' && slideCount > 1
          ? String(slideCount)
          : '';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'caro-icon-wrap';
    iconWrap.innerHTML = createIconSvg(state);

    if (badgeText) {
      const badge = document.createElement('span');
      badge.className = 'caro-badge';
      badge.textContent = badgeText;
      button.replaceChildren(iconWrap, badge);
    } else {
      button.replaceChildren(iconWrap);
    }
  }

  function updateButtonsForPost(postId) {
    const payload = peekCachedPayload(postId);
    const buttons = document.querySelectorAll(`.caro-save-btn[data-caro-post-id="${postId}"]`);
    for (const btn of buttons) {
      applyButtonState(btn, postId, payload);
    }
  }

  function refreshAllButtons() {
    const buttons = document.querySelectorAll('.caro-save-btn[data-caro-post-id]');
    for (const btn of buttons) {
      const postId = btn.dataset.caroPostId;
      const payload = peekCachedPayload(postId);
      applyButtonState(btn, postId, payload);
    }
  }

  async function handleSaveClick(event, postId) {
    event.preventDefault();
    event.stopPropagation();

    const currentState = getButtonVisualState(postId).state;
    if (currentState === 'saving') return;

    if (currentState === 'saved') {
      const proceed = window.confirm('This post was already saved by Caro. Save it again?');
      if (!proceed) return;
    }

    const payload = getCachedPayload(postId);
    if (!payload) {
      activeStates.set(postId, {
        state: 'error',
        label: '',
        error: 'Post metadata expired from cache; scroll or reload post.'
      });
      updateButtonsForPost(postId);
      return;
    }

    activeStates.set(postId, { state: 'saving', label: `0/${payload.slideCount}`, error: '' });
    updateButtonsForPost(postId);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'CARO_SAVE_POST',
        payload
      });

      if (!response || !response.ok) {
        throw new Error(response?.error || 'Unknown extension error');
      }

      activeStates.delete(postId);
      savedPostIds.add(postId);
      updateButtonsForPost(postId);
    } catch (err) {
      activeStates.set(postId, {
        state: 'error',
        label: '',
        error: err?.message || 'Save failed'
      });
      updateButtonsForPost(postId);
    }
  }

  function readActionBarSizing(actionBar) {
    const siblingBtn = actionBar.querySelector(
      'button[data-testid="bookmark"], button[data-testid="like"], button[data-testid="reply"], button'
    );
    if (!siblingBtn) return null;

    let btnSize = null;
    let iconSize = null;

    const btnRect = siblingBtn.getBoundingClientRect();
    if (btnRect.height >= 28 && btnRect.height <= 48) {
      btnSize = `${Math.round(btnRect.height)}px`;
    }

    const siblingSvg = siblingBtn.querySelector('svg');
    if (siblingSvg) {
      const svgRect = siblingSvg.getBoundingClientRect();
      if (svgRect.height >= 16 && svgRect.height <= 28) {
        iconSize = `${svgRect.height}px`;
      }
    }

    return { btnSize, iconSize };
  }

  function isDomAdTweet(article) {
    const socialContext = article.querySelector('[data-testid="socialContext"]');
    if (socialContext) {
      const ctxText = socialContext.textContent?.trim();
      if (
        ctxText === 'Boosted' ||
        ctxText === 'Ad' ||
        ctxText === 'Promoted' ||
        ctxText?.startsWith('Promoted by ') ||
        ctxText?.startsWith('Boosted by ')
      ) {
        return true;
      }
    }

    const spans = article.querySelectorAll('span');
    for (let i = 0; i < spans.length; i += 1) {
      const span = spans[i];
      if (span.childElementCount > 0) continue;
      const text = span.textContent?.trim();
      if (text !== 'Ad' && text !== 'Promoted' && text !== 'Boosted') continue;
      if (
        span.closest(
          '[data-testid="tweetText"], [data-testid="User-Name"], [role="group"], [data-testid="card.wrapper"]'
        )
      ) {
        continue;
      }
      return true;
    }
    return false;
  }

  function injectButtons() {
    scanRafId = null;
    const articles = fullScanPending ? document.querySelectorAll(tweetSelector) : Array.from(dirtyArticles);
    fullScanPending = false;
    dirtyArticles.clear();
    const toHide = [];
    const toUnhide = [];
    const toRemove = [];
    const toRecycle = [];
    const toInsert = [];

    // Pass 1: Read DOM and layout measurements without mutating DOM (avoids forced reflows).
    for (const article of articles) {
      if (!article.isConnected) continue;
      const postId = extractPrimaryPostId(article);
      const isMarkedAd = article.classList.contains('caro-hidden-ad');

      let domIsAd = false;
      if (hideAds) {
        const checked = domAdChecks.get(article);
        if (postId && checked?.postId === postId) {
          domIsAd = checked.isAd;
        } else {
          domIsAd = isDomAdTweet(article);
          if (postId) domAdChecks.set(article, { postId, isAd: domIsAd });
        }
      }

      const isAd = hideAds && ((postId && adPostIds.has(postId)) || domIsAd);
      if (isAd) {
        if (!isMarkedAd) toHide.push(article);
        continue;
      }
      if (isMarkedAd) {
        toUnhide.push(article);
      }

      const resolved = resolveEligiblePayload(postId);
      const existingBtn = article.querySelector('.caro-save-btn');

      if (!resolved) {
        if (existingBtn) {
          toRemove.push(existingBtn.closest('.caro-action-slot'));
        }
        continue;
      }

      const { payload, targetPostId, isQuoted } = resolved;

      if (existingBtn) {
        const prevIsQuoted = existingBtn.dataset.caroQuoted === '1';
        if (existingBtn.dataset.caroPostId !== targetPostId || prevIsQuoted !== isQuoted) {
          toRecycle.push({ existingBtn, postId: targetPostId, payload, isQuoted });
        }
        continue;
      }

      const actionBar = findActionBar(article);
      if (!actionBar) continue;

      const sizing = readActionBarSizing(actionBar);
      toInsert.push({ actionBar, postId: targetPostId, payload, sizing, isQuoted });
    }

    // Pass 2: Apply all DOM mutations in a single batch.
    for (const article of toHide) {
      article.classList.add('caro-hidden-ad');
    }

    for (const article of toUnhide) {
      article.classList.remove('caro-hidden-ad');
    }

    for (const slot of toRemove) {
      slot?.remove();
    }

    for (const { existingBtn, postId, payload, isQuoted } of toRecycle) {
      existingBtn.dataset.caroPostId = postId;
      existingBtn.dataset.caroQuoted = isQuoted ? '1' : '0';
      applyButtonState(existingBtn, postId, payload);
    }

    for (const { actionBar, postId, payload, sizing, isQuoted } of toInsert) {
      const slot = document.createElement('div');
      slot.className = 'caro-action-slot';
      if (sizing?.btnSize) {
        slot.style.setProperty('--caro-btn-size', sizing.btnSize);
      }
      if (sizing?.iconSize) {
        slot.style.setProperty('--caro-icon-size', sizing.iconSize);
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.caroPostId = postId;
      button.dataset.caroQuoted = isQuoted ? '1' : '0';
      applyButtonState(button, postId, payload);
      button.addEventListener('click', (e) => handleSaveClick(e, button.dataset.caroPostId));

      slot.appendChild(button);
      actionBar.appendChild(slot);
    }
  }

  function scheduleScan(immediate = false) {
    if (immediate) {
      fullScanPending = true;
      dirtyArticles.clear();
      if (scanTimerId !== null) {
        clearTimeout(scanTimerId);
        scanTimerId = null;
      }
      if (scanRafId === null) {
        scanRafId = requestAnimationFrame(injectButtons);
      }
      return;
    }

    if (scanTimerId !== null || scanRafId !== null) return;
    scanTimerId = setTimeout(() => {
      scanTimerId = null;
      scanRafId = requestAnimationFrame(injectButtons);
    }, 80);
  }

  function queueArticle(article) {
    dirtyArticles.add(article);
    if (dirtyArticles.size >= MAX_DIRTY_ARTICLES) {
      // A background tab may defer animation frames while mutations continue.
      fullScanPending = true;
      dirtyArticles.clear();
    }
  }

  function queueMutations(mutations) {
    for (const { type, target, addedNodes, removedNodes } of mutations) {
      if (fullScanPending) return;
      if (target.closest(ignoredMutationSelector)) continue;
      const article = target.closest(tweetSelector);
      if (type === 'attributes') {
        if (article && target.matches('a')) queueArticle(article);
        continue;
      }
      if (hideAds && article && target.closest('[data-testid="socialContext"]')) {
        domAdChecks.delete(article);
        queueArticle(article);
      }
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || node.matches(ignoredMutationSelector)) continue;
        if (article) queueArticle(article);
        if (fullScanPending) return;
        if (node.matches(tweetSelector)) queueArticle(node);
        if (fullScanPending) return;
        if (node.childElementCount) {
          for (const tweet of node.querySelectorAll(tweetSelector)) {
            queueArticle(tweet);
            if (fullScanPending) return;
          }
        }
      }
      if (!article) continue;
      for (const node of removedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !node.matches(ignoredMutationSelector)) {
          queueArticle(article);
          break;
        }
      }
    }
  }

  const observer = new MutationObserver((mutations) => {
    if (fullScanPending || (!hideAds && payloadCache.size === 0)) return;
    queueMutations(mutations);
    if (fullScanPending || dirtyArticles.size > 0) scheduleScan();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: ['href']
  });

  hydrateStorage();
})();

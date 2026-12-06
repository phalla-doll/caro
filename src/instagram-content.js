(function () {
  'use strict';

  if (globalThis.CaroInstagramContentActive) return;
  globalThis.CaroInstagramContentActive = true;
  const instanceId = crypto.randomUUID();
  const instanceAttribute = 'data-caro-instagram-instance';
  document.documentElement.setAttribute(instanceAttribute, instanceId);
  document.querySelectorAll('.caro-instagram-download').forEach((button) => button.remove());

  const { findPublicReel, getFeedReelShortcode, getReelShortcode } = globalThis.CaroInstagramReels;
  const actionIconSelectors = [
    [
      'svg[aria-label="Share"]',
      'svg[aria-label="Share post"]',
      'svg[aria-label="Share reel"]',
      'svg:has(> path[d^="M13.973 20.046 21.77 6.928"])'
    ].join(', '),
    'svg[aria-label="Repost"], svg:has(> path[d^="M19.998 9.497a1"])',
    'svg[aria-label="Comment"], svg:has(> path[d^="M20.656 17.008a9.993"])',
    'svg[aria-label="Like"], svg[aria-label="Unlike"]'
  ];
  const downloadIcon = '<path d="M12 3v12m-5-5 5 5 5-5M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>';
  const checkIcon = '<path d="m5 12 4 4L19 6"/>';
  const retryIcon = '<path d="M12 8v5m0 3h.01"/><circle cx="12" cy="12" r="9"/>';
  const spinnerIcon = '<path d="M21 12a9 9 0 1 1-9-9"/>';
  const buttonSelector = '.caro-instagram-download';
  const reelActionSelector = actionIconSelectors.join(', ');
  const reelStructureSelector = `article, time, video, a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], ${reelActionSelector}`;

  let reelsEnabled = false;
  let main = null;
  let scanFrame = null;
  let viewerScrollTimer = null;
  let activeShortcode = null;
  let scanAllCards = false;
  const dirtyCards = new Set();
  const reelsByCard = new Map();
  const pageObserver = new MutationObserver((mutations) => {
    if (!main?.isConnected) {
      observeFeed();
      return;
    }
    for (const { removedNodes } of mutations) {
      for (const node of removedNodes) {
        if (node.contains(main)) {
          observeFeed();
          return;
        }
      }
    }
  });
  const feedObserver = new MutationObserver((mutations) => {
    if (scanAllCards) return;
    let scanViewer = false;
    for (const mutation of mutations) {
      const card = mutation.target.closest('article');
      if (card || activeShortcode) {
        if (affectsFeed(mutation)) {
          if (card) dirtyCards.add(card);
          scanViewer ||= Boolean(activeShortcode);
        }
      }
      if (mutation.type === 'childList') {
        collectCards(mutation.addedNodes);
        collectCards(mutation.removedNodes);
      }
      if (dirtyCards.size >= 250) {
        scanAllCards = true;
        dirtyCards.clear();
        break;
      }
    }
    if (scanAllCards || dirtyCards.size || scanViewer) scheduleScan();
  });

  function collectCards(nodes) {
    for (const node of nodes) {
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(buttonSelector)) continue;
      if (node.matches('article')) dirtyCards.add(node);
      if (node.childElementCount) {
        for (const card of node.querySelectorAll('article')) dirtyCards.add(card);
      }
    }
  }

  function clearState(card, removedButtons) {
    const state = reelsByCard.get(card);
    state?.downloadRequest?.abort();
    if (state?.button) removedButtons.push(state.button);
    reelsByCard.delete(card);
  }

  function getCardShortcode(card) {
    if (!card.querySelector('video')) return null;
    const reelLinks = Array.from(card.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"]'), (link) => link.href);
    for (const permalink of card.querySelectorAll('a:has(time)')) {
      const shortcode = getFeedReelShortcode(permalink.href, reelLinks);
      if (shortcode) return shortcode;
    }
    return null;
  }

  function isCurrent(state) {
    if (!reelsEnabled || reelsByCard.get(state.card) !== state) return false;
    return state.card
      ? state.card.isConnected && getCardShortcode(state.card) === state.shortcode
      : getReelShortcode(location.href) === state.shortcode && state.action.isConnected &&
        (!getViewerActionGroup(state.action) || isInViewport(state.action));
  }

  function getViewerActionGroup(action) {
    const parent = action.parentElement;
    return parent && getComputedStyle(parent).flexDirection === 'column' ? parent : null;
  }

  function isInViewport(element) {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 &&
      box.top >= 0 && box.bottom <= window.innerHeight &&
      box.left >= 0 && box.right <= window.innerWidth;
  }

  function findReelAction(container, shortcode) {
    for (const selector of actionIconSelectors) {
      const buttons = Array.from(container.querySelectorAll(selector), (icon) =>
        icon.closest('button, [role="button"]')
      ).filter((button) => button?.getClientRects().length);

      if (!shortcode) {
        if (buttons.length === 1) return buttons[0];
        continue;
      }
      const matching = buttons.find((button) => {
        const post = button.closest('article') || button.closest('section')?.parentElement;
        return Array.from(post?.querySelectorAll('a:has(time)') || []).some((link) =>
          getFeedReelShortcode(link.href, [`/reel/${shortcode}/`]) === shortcode
        );
      });
      if (matching) return matching;
      if (buttons.length === 1 && !buttons[0].closest('article')?.querySelector('a:has(time)') &&
          (!getViewerActionGroup(buttons[0]) || isInViewport(buttons[0]))) return buttons[0];

      // The full-screen viewer renders neighboring Reels without timestamp permalinks.
      const visible = buttons.filter((button) => !button.closest('article') &&
        getViewerActionGroup(button) && isInViewport(button));
      if (visible.length === 1) return visible[0];
    }
    return null;
  }

  function getMediaScripts(doc) {
    const sources = [];
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent;
      if (text.includes('"video_versions"')) sources.push({ text });
    }
    return sources;
  }

  function readPageData(sources, shortcode) {
    for (const source of sources) {
      if (!source.text.includes(shortcode)) continue;
      if (source.data === undefined) {
        try {
          source.data = JSON.parse(source.text);
        } catch {
          // Ignore malformed page data.
          source.data = null;
        }
      }
      const reel = findPublicReel(source.data, shortcode);
      if (reel) return reel;
    }
    return null;
  }

  async function readPublicPage(state, signal) {
    // App navigation may load a Reel without adding JSON scripts to the current page.
    try {
      const response = await fetch(`/reel/${state.shortcode}/`, {
        credentials: 'omit',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      });
      if (!response.ok || !isCurrent(state) || getReelShortcode(response.url) !== state.shortcode) return null;
      const html = await response.text();
      if (!isCurrent(state)) return null;
      const page = document.createElement('template');
      page.innerHTML = html;
      return readPageData(getMediaScripts(page.content), state.shortcode);
    } catch {
      return null;
    }
  }

  function setButtonState(button, state, label) {
    const icons = { idle: downloadIcon, saving: spinnerIcon, saved: checkIcon, error: retryIcon };
    button.dataset.caroState = state;
    button.disabled = state === 'saving';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML =
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[state]}</svg>`;
  }

  async function selectDownloadUrl(state, urls, downloadSignal) {
    const signal = AbortSignal.any([downloadSignal, AbortSignal.timeout(12000)]);
    for (const url of urls) {
      if (signal.aborted || !isCurrent(state)) return null;
      const response = await fetch(url, {
        method: 'HEAD',
        credentials: 'omit',
        redirect: 'error',
        signal
      }).catch(() => null);
      if (response?.status === 200 && !response.headers.has('content-range') &&
          response.headers.get('content-length') !== '0' &&
          response.headers.get('content-type')?.split(';')[0].toLowerCase() === 'video/mp4') {
        return url;
      }
    }
    return null;
  }

  async function downloadReel(state) {
    const { button } = state;
    if (!isCurrent(state) || button.disabled) return;
    const request = new AbortController();
    state.downloadRequest = request;
    setButtonState(button, 'saving', 'Checking Reel download…');
    try {
      // Feed cards often have no embedded media data. Resolve only the Reel the user clicked.
      const cachedReel = state.reel || readPageData(getMediaScripts(document), state.shortcode);
      let reel = cachedReel || await readPublicPage(state, request.signal);
      if (!isCurrent(state)) return;
      state.reel = reel;
      const unavailable = 'This Reel does not have an available public download.';
      if (!reel || reel.downloadAllowed === false) {
        throw new Error(unavailable);
      }

      let videoUrl = await selectDownloadUrl(state, reel.videoUrls, request.signal);
      if (!videoUrl && cachedReel && isCurrent(state)) {
        // Instagram's signed media URLs can expire while the feed is open.
        const refreshed = await readPublicPage(state, request.signal);
        if (!isCurrent(state)) return;
        if (refreshed) {
          const triedUrls = new Set(reel.videoUrls);
          reel = refreshed;
          state.reel = reel;
          if (reel.downloadAllowed === false) throw new Error(unavailable);
          const freshUrls = reel.videoUrls.filter((url) => !triedUrls.has(url));
          videoUrl = await selectDownloadUrl(state, freshUrls, request.signal);
        }
      }

      if (!isCurrent(state)) return;
      if (!videoUrl) throw new Error('Complete MP4 unavailable. Refresh the Reel to try again.');

      setButtonState(button, 'saving', 'Starting Reel download…');
      const result = await chrome.runtime.sendMessage({
        type: 'CARO_SAVE_REEL',
        reel: { shortcode: reel.shortcode, username: reel.username, downloadAllowed: reel.downloadAllowed, videoUrl }
      });
      if (!result?.ok) throw new Error(result?.error || 'Download did not start. Click to retry.');
      setButtonState(button, 'saved', 'Reel download started');
    } catch (error) {
      setButtonState(button, 'error', error?.message || 'Download did not start. Click to retry.');
    } finally {
      state.downloadRequest = null;
      if (button.dataset.caroState === 'saving') setButtonState(button, 'idle', 'Download Reel');
    }
  }

  function measureButtonPlacement(state, action) {
    const viewerGroup = state.card ? null : getViewerActionGroup(action);
    const wrapper = state.card && action.parentElement.matches('span:not([role])') ? action.parentElement : action;
    // Keep each native icon and any separate count together.
    const sibling = wrapper.nextElementSibling;
    const count = sibling?.matches('span[role="button"]') && !sibling.querySelector('svg') &&
      /\p{Decimal_Number}/u.test(sibling.textContent);
    const anchor = viewerGroup || (count ? sibling : wrapper);
    if (state.button?.previousElementSibling === anchor) return null;
    return { state, anchor, size: (viewerGroup || action).getBoundingClientRect() };
  }

  function insertButton({ state, anchor, size }) {
    if (!state.button) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'caro-instagram-download';
      setButtonState(button, 'idle', 'Download Reel');
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        downloadReel(state);
      });
      state.button = button;
    }
    const button = state.button;
    if (size.width >= 24 && size.width <= 48) {
      button.style.setProperty('--caro-ig-button-width', `${size.width}px`);
    }
    if (size.height >= 24 && size.height <= 48) {
      button.style.setProperty('--caro-ig-button-height', `${size.height}px`);
    }
    anchor.after(button);
  }

  function renderReel(card, shortcode, action, readInlineReel, removedButtons) {
    let state = reelsByCard.get(card);
    if (state?.shortcode !== shortcode) {
      clearState(card, removedButtons);
      state = { card, shortcode, reel: readInlineReel(shortcode), button: null };
      reelsByCard.set(card, state);
    }

    state.action = action;
    return state.reel?.downloadAllowed === false ? null : measureButtonPlacement(state, action);
  }

  function containsRelevantElement(nodes) {
    for (const node of nodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !node.matches(buttonSelector) &&
          (node.matches(reelStructureSelector) || node.querySelector(reelStructureSelector))) return true;
    }
    return false;
  }

  function affectsFeed(mutation) {
    const target = mutation.target;
    if (target.closest(`${buttonSelector}, video`)) return false;

    if (mutation.type === 'attributes') {
      return mutation.attributeName === 'href' ? target.matches('a') : target.matches(reelActionSelector);
    }

    return containsRelevantElement(mutation.addedNodes) || containsRelevantElement(mutation.removedNodes);
  }

  function observeFeed() {
    const nextMain = document.querySelector('main, [role="main"]');
    pageObserver.disconnect();
    if (nextMain) {
      // Monitor ancestor child lists for a replaced feed without observing the
      // rest of the site's subtree during normal use.
      for (let parent = nextMain.parentElement; parent; parent = parent.parentElement) {
        pageObserver.observe(parent, { childList: true });
      }
    } else {
      pageObserver.observe(document.documentElement, { childList: true, subtree: true });
    }

    if (main === nextMain) return;
    feedObserver.disconnect();
    main = nextMain;
    if (main) {
      feedObserver.observe(main, {
        childList: true, subtree: true, attributeFilter: ['href', 'aria-label']
      });
    }
    scanAllCards = true;
    dirtyCards.clear();
    scheduleScan();
  }

  function handleNavigation() {
    activeShortcode = getReelShortcode(location.href);
    if (activeShortcode) window.addEventListener('scroll', scanViewerOnScroll, { capture: true, passive: true });
    else window.removeEventListener('scroll', scanViewerOnScroll, true);
    observeFeed();
    scheduleScan();
  }

  function scan() {
    scanFrame = null;
    if (!reelsEnabled) return;
    if (scanAllCards) {
      dirtyCards.clear();
      for (const card of main?.querySelectorAll('article') || []) dirtyCards.add(card);
      for (const card of reelsByCard.keys()) {
        if (card) dirtyCards.add(card);
      }
      scanAllCards = false;
    }
    const placements = [];
    const removedButtons = [];
    let mediaScripts;
    const readInlineReel = (code) => readPageData(mediaScripts ||= getMediaScripts(document), code);
    for (const card of dirtyCards) {
      const shortcode = main?.contains(card) && getCardShortcode(card);
      const action = shortcode && findReelAction(card);
      if (!action) {
        clearState(card, removedButtons);
        continue;
      }
      const placement = renderReel(card, shortcode, action, readInlineReel, removedButtons);
      if (placement) placements.push(placement);
    }
    dirtyCards.clear();

    const hasActiveCard = activeShortcode && Array.from(reelsByCard.values()).some(
      (state) => state.card && state.shortcode === activeShortcode
    );
    const viewerAction = main && activeShortcode && !hasActiveCard && findReelAction(main, activeShortcode);
    const viewerCard = viewerAction && viewerAction.closest('article');
    if (viewerAction && (!viewerCard || !reelsByCard.has(viewerCard))) {
      const placement = renderReel(null, activeShortcode, viewerAction, readInlineReel, removedButtons);
      if (placement) placements.push(placement);
    } else {
      clearState(null, removedButtons);
    }
    for (const button of removedButtons) button.remove();
    for (const placement of placements) insertButton(placement);
  }

  function scheduleScan() {
    if (document.documentElement.getAttribute(instanceAttribute) !== instanceId || !chrome.runtime?.id) {
      setReelsEnabled(false);
      return;
    }
    if (reelsEnabled && scanFrame === null) scanFrame = requestAnimationFrame(scan);
  }

  function scanViewerOnScroll() {
    if (viewerScrollTimer !== null) return;
    viewerScrollTimer = setTimeout(() => {
      viewerScrollTimer = null;
      if (activeShortcode && !main?.querySelector('article')) scheduleScan();
    }, 80);
  }

  function setReelsEnabled(enabled) {
    if (enabled === reelsEnabled) return;
    reelsEnabled = enabled;
    if (enabled) {
      window.navigation?.addEventListener('currententrychange', handleNavigation);
      handleNavigation();
      return;
    }

    window.navigation?.removeEventListener('currententrychange', handleNavigation);
    window.removeEventListener('scroll', scanViewerOnScroll, true);
    if (viewerScrollTimer !== null) clearTimeout(viewerScrollTimer);
    viewerScrollTimer = null;
    pageObserver.disconnect();
    feedObserver.disconnect();
    main = null;
    activeShortcode = null;
    scanAllCards = false;
    dirtyCards.clear();
    if (scanFrame !== null) cancelAnimationFrame(scanFrame);
    scanFrame = null;
    const removedButtons = [];
    for (const card of reelsByCard.keys()) clearState(card, removedButtons);
    for (const button of removedButtons) button.remove();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.instagramReelsEnabled) {
      setReelsEnabled(changes.instagramReelsEnabled.newValue !== false);
    }
  });
  chrome.storage.local.get({ instagramReelsEnabled: true })
    .then(({ instagramReelsEnabled }) => setReelsEnabled(instagramReelsEnabled !== false))
    .catch(() => {});
})();

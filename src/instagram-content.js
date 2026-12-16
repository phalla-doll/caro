(function () {
  'use strict';

  if (globalThis.CaroInstagramContentActive) return;
  globalThis.CaroInstagramContentActive = true;
  const instanceId = crypto.randomUUID();
  const instanceAttribute = 'data-caro-instagram-instance';
  document.documentElement.setAttribute(instanceAttribute, instanceId);
  document.querySelectorAll('.caro-instagram-download').forEach((button) => button.remove());

  const { findPublicReel, getFeedReelShortcode, getReelShortcode } = globalThis.CaroInstagramReels;
  const { findPublicPhotoPost, getPhotoPostShortcode, getPhotoExtension } = globalThis.CaroInstagramPhotos;
  const reelType = {
    label: 'Download Reel', path: 'reel', mediaKey: '"video_versions"',
    getShortcode: getReelShortcode, findMedia: findPublicReel,
    getExtension: (mime) => mime === 'video/mp4' ? 'mp4' : null
  };
  const photoType = {
    label: 'Download Photos', path: 'p', mediaKey: '"image_versions2"',
    getShortcode: getPhotoPostShortcode, findMedia: findPublicPhotoPost, getExtension: getPhotoExtension
  };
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
  const actionSelector = actionIconSelectors.join(', ');
  const structureSelector = `article, time, video, a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], ${actionSelector}`;
  const dialogSelector = '[role="dialog"], dialog[open]';

  let reelsEnabled = false;
  let photosEnabled = false;
  let main = null;
  let observedFeed = null;
  let scanFrame = null;
  let viewerScrollTimer = null;
  let activePost = null;
  let scanAllCards = false;
  const dirtyCards = new Set();
  const postsByCard = new Map();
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
      if (card || activePost) {
        if (affectsFeed(mutation)) {
          if (card) dirtyCards.add(card);
          scanViewer ||= Boolean(activePost);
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
    const state = postsByCard.get(card);
    state?.downloadRequest?.abort();
    if (state?.button) removedButtons.push(state.button);
    postsByCard.delete(card);
  }

  function getCardPost(card) {
    const reelLinks = card.querySelector('video')
      ? Array.from(card.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"]'), (link) => link.href)
      : null;
    let photoCode = null;
    for (const permalink of card.querySelectorAll('a:has(time)')) {
      const reelCode = reelLinks && getFeedReelShortcode(permalink.href, reelLinks);
      if (reelCode) return { type: reelType, shortcode: reelCode };
      if (!photoCode) photoCode = getPhotoPostShortcode(permalink.href);
    }
    return photoCode ? { type: photoType, shortcode: photoCode } : null;
  }

  function isEnabled(type) {
    return type === reelType ? reelsEnabled : photosEnabled;
  }

  function isCurrent(state) {
    if (!isEnabled(state.type) || postsByCard.get(state.card) !== state || !state.action.isConnected) return false;
    if (state.card) {
      const post = state.card.isConnected && getCardPost(state.card);
      return post?.type === state.type && post.shortcode === state.shortcode;
    }
    return getLocationShortcode() === state.shortcode &&
      (state.type !== reelType || !getViewerActionGroup(state.action) || isInViewport(state.action));
  }

  function getLocationShortcode() {
    return getReelShortcode(location.href) || getPhotoPostShortcode(location.href);
  }

  // A Reel opened from a profile grid shows at /p/<shortcode>/, so a /p/ page
  // can hold a Reel or photos. Its permalink tells the two apart.
  function getViewerPosts(container) {
    if (activePost?.type !== photoType) return activePost ? [activePost] : [];
    const { shortcode } = activePost;
    // One selector query skips the full Reel search on photo posts.
    const hasReelLink = reelsEnabled &&
      container.querySelector(`a[href*="/reel/${shortcode}/"], a[href*="/reels/${shortcode}/"]`);
    return [
      hasReelLink && { type: reelType, shortcode },
      photosEnabled && activePost
    ].filter(Boolean);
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

  function findPostAction(container, post, requirePermalink = false) {
    for (const selector of actionIconSelectors) {
      const buttons = Array.from(container.querySelectorAll(selector), (icon) =>
        icon.closest('button, [role="button"]')
      ).filter((button) => button?.getClientRects().length);

      if (!post) {
        if (buttons.length === 1) return buttons[0];
        continue;
      }
      const matching = buttons.find((button) => {
        const scope = button.closest('article') || button.closest('section')?.parentElement;
        return Array.from(scope?.querySelectorAll('a:has(time)') || []).some((link) => {
          const shortcode = post.type === reelType
            ? getFeedReelShortcode(link.href, [`/reel/${post.shortcode}/`])
            : getPhotoPostShortcode(link.href);
          return shortcode === post.shortcode;
        });
      });
      if (matching) return matching;
      if (requirePermalink) continue;
      if (post.type === photoType) {
        const hasPostLink = Array.from(container.querySelectorAll('a:has(time)')).some((link) =>
          getPhotoPostShortcode(link.href) || getReelShortcode(link.href)
        );
        if (buttons.length === 1 && !hasPostLink) return buttons[0];
        continue;
      }
      if (buttons.length === 1 && !buttons[0].closest('article')?.querySelector('a:has(time)') &&
          (!getViewerActionGroup(buttons[0]) || isInViewport(buttons[0]))) return buttons[0];

      // The full-screen viewer renders neighboring Reels without timestamp permalinks.
      const visible = buttons.filter((button) => !button.closest('article') &&
        getViewerActionGroup(button) && isInViewport(button));
      if (visible.length === 1) return visible[0];
    }
    return null;
  }

  function getMediaScripts(doc, type) {
    const sources = [];
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      const text = script.textContent;
      if (text.includes(type.mediaKey)) sources.push({ text });
    }
    return sources;
  }

  function readPageData(sources, { type, shortcode }) {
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
      const media = type.findMedia(source.data, shortcode);
      if (media) return media;
    }
    return null;
  }

  async function readPublicPage(state, signal) {
    const { type, shortcode } = state;
    // App navigation may load a post without adding JSON scripts to the current page.
    try {
      const response = await fetch(`/${type.path}/${shortcode}/`, {
        credentials: 'omit',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      });
      if (!response.ok || !isCurrent(state) || type.getShortcode(response.url) !== shortcode) return null;
      const html = await response.text();
      if (!isCurrent(state)) return null;
      const page = document.createElement('template');
      page.innerHTML = html;
      return readPageData(getMediaScripts(page.content, type), state);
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
          response.headers.get('content-length') !== '0') {
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (state.type.getExtension(mime)) return { url, mime };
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
      const cachedReel = state.reel || readPageData(getMediaScripts(document, reelType), state);
      let reel = cachedReel || await readPublicPage(state, request.signal);
      if (!isCurrent(state)) return;
      state.reel = reel;
      const unavailable = 'This Reel does not have an available public download.';
      if (!reel || reel.downloadAllowed === false) {
        throw new Error(unavailable);
      }

      let video = await selectDownloadUrl(state, reel.videoUrls, request.signal);
      if (!video && cachedReel && isCurrent(state)) {
        // Instagram's signed media URLs can expire while the feed is open.
        const refreshed = await readPublicPage(state, request.signal);
        if (!isCurrent(state)) return;
        if (refreshed) {
          const triedUrls = new Set(reel.videoUrls);
          reel = refreshed;
          state.reel = reel;
          if (reel.downloadAllowed === false) throw new Error(unavailable);
          const freshUrls = reel.videoUrls.filter((url) => !triedUrls.has(url));
          video = await selectDownloadUrl(state, freshUrls, request.signal);
        }
      }

      if (!isCurrent(state)) return;
      if (!video) throw new Error('Complete MP4 unavailable. Refresh the Reel to try again.');

      setButtonState(button, 'saving', 'Starting Reel download…');
      const result = await chrome.runtime.sendMessage({
        type: 'CARO_SAVE_REEL',
        reel: { shortcode: reel.shortcode, username: reel.username, downloadAllowed: reel.downloadAllowed, videoUrl: video.url }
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

  async function selectPhotoFiles(state, post, signal) {
    if (!post) return null;
    const remaining = post.slides.filter(({ index }) => !state.startedPhotoIndexes.has(index));
    const files = await Promise.all(remaining.map(async ({ index, urls }) => {
      const photo = await selectDownloadUrl(state, urls, signal);
      return photo && { index, ...photo };
    }));
    return files.every(Boolean) ? files : null;
  }

  async function downloadPhotos(state) {
    const { button } = state;
    if (!isCurrent(state) || button.disabled) return;
    const request = new AbortController();
    state.downloadRequest = request;
    setButtonState(button, 'saving', 'Checking photo downloads…');
    try {
      const inlinePost = readPageData(getMediaScripts(document, photoType), state);
      let post = inlinePost || await readPublicPage(state, request.signal);
      let files = await selectPhotoFiles(state, post, request.signal);
      if (!files && inlinePost && isCurrent(state)) {
        // Refresh expired CDN links before starting any files in this batch.
        post = await readPublicPage(state, request.signal);
        files = await selectPhotoFiles(state, post, request.signal);
      }
      if (!isCurrent(state)) return;
      if (!post) throw new Error('No downloadable public photos found for this post.');
      if (!files) throw new Error('Some photos are unavailable. Click to retry.');

      let label = 'Photos downloaded';
      if (files.length) {
        setButtonState(button, 'saving', 'Downloading photos…');
        const result = await chrome.runtime.sendMessage({
          type: 'CARO_SAVE_INSTAGRAM_PHOTOS',
          post: { shortcode: post.shortcode, username: post.username, slideCount: post.slideCount, files }
        });
        for (const index of result?.startedIndexes || []) state.startedPhotoIndexes.add(index);
        if (!result?.ok) throw new Error(result?.error || 'Download did not start. Click to retry.');
        label = result.complete ? (post.slides.length === 1 ? 'Photo downloaded' : label) : 'Photo downloads started';
      }
      state.startedPhotoIndexes.clear();
      setButtonState(button, 'saved', label);
    } catch (error) {
      setButtonState(button, 'error', error?.message || 'Download did not start. Click to retry.');
    } finally {
      state.downloadRequest = null;
      if (button.dataset.caroState === 'saving') setButtonState(button, 'idle', photoType.label);
    }
  }

  function measureButtonPlacement(state, action) {
    const viewerGroup = !state.card && state.type === reelType ? getViewerActionGroup(action) : null;
    const wrapper = !viewerGroup && action.parentElement.matches('span:not([role])') ? action.parentElement : action;
    // Keep each native icon and any separate count together.
    const sibling = wrapper.nextElementSibling;
    const count = sibling?.matches('span[role="button"]') && !sibling.querySelector('svg') &&
      /\p{Decimal_Number}/u.test(sibling.textContent);
    const anchor = viewerGroup || (count ? sibling : wrapper);
    if (state.button?.previousElementSibling === anchor) return null;
    // Read the layout size: Instagram scales dialogs while they open, and a
    // transformed box would size the button too large.
    const measured = viewerGroup || action;
    return { state, anchor, size: { width: measured.offsetWidth, height: measured.offsetHeight } };
  }

  function insertButton({ state, anchor, size }) {
    if (!state.button) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'caro-instagram-download';
      setButtonState(button, 'idle', state.type.label);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (state.type === reelType) downloadReel(state);
        else downloadPhotos(state);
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

  function renderPost(card, post, action, readInlineReel, removedButtons) {
    let state = postsByCard.get(card);
    if (state?.shortcode !== post.shortcode || state.type !== post.type) {
      clearState(card, removedButtons);
      state = { ...post, card, button: null };
      if (post.type === reelType) state.reel = readInlineReel(post);
      else state.startedPhotoIndexes = new Set();
      postsByCard.set(card, state);
    }

    state.action = action;
    return state.reel?.downloadAllowed === false ? null : measureButtonPlacement(state, action);
  }

  function containsRelevantElement(nodes) {
    for (const node of nodes) {
      if (node.nodeType === Node.ELEMENT_NODE && !node.matches(buttonSelector) &&
          (node.matches(structureSelector) || node.querySelector(structureSelector))) return true;
    }
    return false;
  }

  function affectsFeed(mutation) {
    const target = mutation.target;
    if (target.closest(`${buttonSelector}, video`)) return false;

    if (mutation.type === 'attributes') {
      return mutation.attributeName === 'href' ? target.matches('a') : target.matches(actionSelector);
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

    // Instagram can mount a post dialog outside the main feed after profile navigation.
    const nextObservedFeed = activePost?.type === photoType ? document.documentElement : nextMain;
    if (main === nextMain && observedFeed === nextObservedFeed) return;
    feedObserver.disconnect();
    main = nextMain;
    observedFeed = nextObservedFeed;
    if (observedFeed) {
      feedObserver.observe(observedFeed, {
        childList: true, subtree: true, attributeFilter: ['href', 'aria-label']
      });
    }
    scanAllCards = true;
    dirtyCards.clear();
    scheduleScan();
  }

  function handleNavigation() {
    const reelCode = reelsEnabled && getReelShortcode(location.href);
    const photoCode = (reelsEnabled || photosEnabled) && getPhotoPostShortcode(location.href);
    activePost = reelCode ? { type: reelType, shortcode: reelCode } : null;
    if (photoCode) activePost = { type: photoType, shortcode: photoCode };
    if (reelCode) window.addEventListener('scroll', scanViewerOnScroll, { capture: true, passive: true });
    else window.removeEventListener('scroll', scanViewerOnScroll, true);
    observeFeed();
    scheduleScan();
  }

  function scan() {
    scanFrame = null;
    if (!reelsEnabled && !photosEnabled) return;
    if (scanAllCards) {
      dirtyCards.clear();
      for (const card of main?.querySelectorAll('article') || []) dirtyCards.add(card);
      for (const card of postsByCard.keys()) {
        if (card) dirtyCards.add(card);
      }
      scanAllCards = false;
    }
    const placements = [];
    const removedButtons = [];
    let mediaScripts;
    const readInlineReel = (post) => readPageData(mediaScripts ||= getMediaScripts(document, reelType), post);
    for (const card of dirtyCards) {
      const post = main?.contains(card) && getCardPost(card);
      const action = post && isEnabled(post.type) && findPostAction(card);
      if (!action) {
        clearState(card, removedButtons);
        continue;
      }
      const placement = renderPost(card, post, action, readInlineReel, removedButtons);
      if (placement) placements.push(placement);
    }
    dirtyCards.clear();

    let viewerAction;
    let viewerPost;
    if (activePost?.type === photoType) {
      dialogs: for (const dialog of document.querySelectorAll(dialogSelector)) {
        if (main?.contains(dialog)) continue;
        for (const post of getViewerPosts(dialog)) {
          viewerAction = findPostAction(dialog, post, true);
          viewerPost = post;
          if (viewerAction) break dialogs;
        }
      }
    }
    if (!viewerAction && activePost && main) {
      const hasActiveCard = Array.from(postsByCard.values()).some((state) =>
        state.card && state.shortcode === activePost.shortcode
      );
      for (const post of hasActiveCard ? [] : getViewerPosts(main)) {
        // On a /p/ page, accept a Reel only when its permalink matches.
        viewerAction = findPostAction(main, post, post.type !== activePost.type);
        viewerPost = post;
        if (viewerAction) break;
      }
    }
    const viewerCard = viewerAction && viewerAction.closest('article');
    if (viewerAction && (!viewerCard || !postsByCard.has(viewerCard))) {
      const placement = renderPost(null, viewerPost, viewerAction, readInlineReel, removedButtons);
      if (placement) placements.push(placement);
    } else {
      clearState(null, removedButtons);
    }
    for (const button of removedButtons) button.remove();
    for (const placement of placements) insertButton(placement);
  }

  function scheduleScan() {
    if (document.documentElement.getAttribute(instanceAttribute) !== instanceId || !chrome.runtime?.id) {
      setDownloadSettings(false, false);
      return;
    }
    if ((reelsEnabled || photosEnabled) && scanFrame === null) scanFrame = requestAnimationFrame(scan);
  }

  function scanViewerOnScroll() {
    if (viewerScrollTimer !== null) return;
    viewerScrollTimer = setTimeout(() => {
      viewerScrollTimer = null;
      if (activePost?.type === reelType && !main?.querySelector('article')) scheduleScan();
    }, 80);
  }

  function setDownloadSettings(nextReels, nextPhotos) {
    if (nextReels === reelsEnabled && nextPhotos === photosEnabled) return;
    reelsEnabled = nextReels;
    photosEnabled = nextPhotos;
    if (reelsEnabled || photosEnabled) {
      scanAllCards = true;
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
    observedFeed = null;
    activePost = null;
    scanAllCards = false;
    dirtyCards.clear();
    if (scanFrame !== null) cancelAnimationFrame(scanFrame);
    scanFrame = null;
    const removedButtons = [];
    for (const card of postsByCard.keys()) clearState(card, removedButtons);
    for (const button of removedButtons) button.remove();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    setDownloadSettings(
      changes.instagramReelsEnabled ? changes.instagramReelsEnabled.newValue !== false : reelsEnabled,
      changes.instagramPhotosEnabled ? changes.instagramPhotosEnabled.newValue !== false : photosEnabled
    );
  });
  chrome.storage.local.get({ instagramReelsEnabled: true, instagramPhotosEnabled: true })
    .then(({ instagramReelsEnabled, instagramPhotosEnabled }) =>
      setDownloadSettings(instagramReelsEnabled !== false, instagramPhotosEnabled !== false)
    )
    .catch(() => {});
})();

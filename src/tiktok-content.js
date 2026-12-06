(function () {
  'use strict';

  const { getTikTokPost, getTikTokFeedPost, isTikTokFeed, getTikTokVideoSources, mergeTikTokVideoSources } = globalThis.CaroTikTokVideos;
  const hydrationId = '__UNIVERSAL_DATA_FOR_REHYDRATION__';
  const hydrationScript = /<script\b[^>]*\sid\s*=\s*["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script\s*>/i;
  const controlsSelector = '[id^="xgwrapper-"], [data-e2e="share-icon"]';
  const feedChromeSelector = '[data-e2e="anchoring-chrome-host"]';
  const shareSelector = '[data-e2e="share-icon"]';
  const readyLabel = 'Save TikTok video';
  const icons = {
    ready: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    saving: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    saved: '<path d="m5 12 4 4L19 6"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/>'
  };

  let post = null;
  let feed = false;
  let route = null;
  let action = null;
  let request = null;
  let frame = null;

  const observer = new MutationObserver((records) => {
    if (frame !== null || action?.isConnected) return;
    if (action || records.some(({ addedNodes }) => Array.from(addedNodes).some((node) =>
      node.nodeType === Node.ELEMENT_NODE && (node.matches(controlsSelector) || node.querySelector(controlsSelector))
    ))) {
      frame = requestAnimationFrame(mountButton);
    }
  });

  function setButtonState(button, state, label) {
    button.disabled = state === 'saving';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.querySelector('svg').innerHTML = icons[state];
    const status = button.nextElementSibling;
    status.dataset.state = state;
    status.hidden = state === 'ready';
    status.textContent = state === 'ready' ? '' : label;
  }

  function getActiveFeedPost() {
    const list = document.getElementById('column-list-container');
    if (!list) return null;
    const viewport = list.getBoundingClientRect();
    const card = document.elementFromPoint(viewport.left + 10, viewport.top + viewport.height / 2)
      ?.closest('article[data-scroll-index]');
    // TikTok shares one action bar across cards. Require the feed to be snapped to a video.
    if (!card || !list.contains(card) || Math.abs(card.getBoundingClientRect().top - viewport.top) > 4) return null;

    const player = card.querySelector('[id^="xgwrapper-"]:has(video)');
    const host = document.querySelector(feedChromeSelector);
    const authorUrl = host?.querySelector('a[data-e2e="video-author-avatar"]')?.href;
    return getTikTokFeedPost(player?.id, authorUrl);
  }

  function resetFeedAction(button) {
    delete button.dataset.postId;
    setButtonState(button, 'ready', readyLabel);
  }

  function onFeedScrollEnd(event) {
    const button = action?.firstElementChild;
    if (event.target.id === 'column-list-container' && !request && button?.dataset.postId !== undefined &&
        button.dataset.postId !== getActiveFeedPost()?.id) {
      resetFeedAction(button);
    }
  }

  function showResult(button, video, state, label) {
    if (!button.isConnected) return;
    if (feed && getActiveFeedPost()?.id !== video.id) resetFeedAction(button);
    else setButtonState(button, state, label);
  }

  function readVideoSources(json, video) {
    if (!json) return null;
    try {
      return getTikTokVideoSources(JSON.parse(json), video.id, video.username);
    } catch {
      return null;
    }
  }

  async function readPublicPage(video, signal) {
    try {
      const response = await fetch(video.path, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
      });
      if (!response.ok || getTikTokPost(response.url)?.id !== video.id) return null;
      const html = await response.text();
      return readVideoSources(html.match(hydrationScript)?.[1], video);
    } catch {
      return null;
    }
  }

  async function fetchMp4(url, signal) {
    const connection = new AbortController();
    const connectTimeout = setTimeout(() => connection.abort(), 10000);
    try {
      // TikTok serves these URLs in its browser session. Fetch one whole file at a time.
      const response = await fetch(url, {
        credentials: 'include',
        redirect: 'error',
        signal: AbortSignal.any([signal, connection.signal])
      });
      clearTimeout(connectTimeout);
      if (response.status !== 200 || response.headers.has('content-range') ||
          response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
        await response.body?.cancel();
        return null;
      }
      const blob = await response.blob();
      const signature = await blob.slice(4, 8).text();
      return signature === 'ftyp' ? blob : null;
    } catch {
      return null;
    } finally {
      clearTimeout(connectTimeout);
    }
  }

  async function getVideoBlob(video, signal) {
    const loaded = readVideoSources(document.getElementById(hydrationId)?.textContent, video);

    const firstUrl = loaded?.cleanUrls[0];
    if (firstUrl) {
      const blob = await fetchMp4(firstUrl, signal);
      if (blob) return { blob, regular: false };
      signal.throwIfAborted();
    }

    // Refresh missing or stale playback URLs before trying the regular video.
    const fresh = await readPublicPage(video, signal);
    const sources = mergeTikTokVideoSources(fresh, loaded);
    const clean = sources?.cleanUrls ?? [];
    const regular = sources?.regularUrls ?? [];
    for (const url of clean) {
      signal.throwIfAborted();
      if (url === firstUrl && !fresh?.cleanUrls.includes(url)) continue;
      const blob = await fetchMp4(url, signal);
      if (blob) return { blob, regular: false };
    }
    for (const url of regular) {
      signal.throwIfAborted();
      const blob = await fetchMp4(url, signal);
      if (blob) return { blob, regular: true };
    }
    signal.throwIfAborted();
    if (!firstUrl && !clean.length && !regular.length) throw new Error('TikTok did not provide a downloadable MP4 for this video.');
    throw new Error('Could not fetch a complete video from TikTok. Click to retry.');
  }

  async function saveVideo(video, button) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]);
    request = controller;
    button.dataset.postId = video.id;
    setButtonState(button, 'saving', 'Saving TikTok video…');
    let blobUrl;
    let keepBlob = false;
    try {
      const { blob, regular } = await getVideoBlob(video, signal);
      if (controller.signal.aborted) return;
      signal.throwIfAborted();

      blobUrl = URL.createObjectURL(blob);
      const result = await chrome.runtime.sendMessage({ type: 'CARO_SAVE_TIKTOK', postPath: video.path, blobUrl });
      if (!result?.ok) throw new Error(result?.error || 'TikTok download did not start. Click to retry.');
      keepBlob = !result.complete;
      const savedLabel = regular ? 'Regular TikTok video saved' : 'TikTok video saved';
      showResult(button, video, 'saved', result.complete ? savedLabel : 'Download started. Check Chrome downloads.');
    } catch (error) {
      if (!controller.signal.aborted) {
        showResult(button, video, 'error', signal.aborted ? 'Download timed out. Click to retry.' : error.message);
      }
    } finally {
      if (blobUrl && keepBlob) setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      else if (blobUrl) URL.revokeObjectURL(blobUrl);
      if (request === controller) request = null;
    }
  }

  function observePath(node, subtree = false) {
    observer.observe(node, { childList: true, subtree });
    for (let parent = node.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
      observer.observe(parent, { childList: true });
    }
  }

  function mountButton() {
    frame = null;
    if (!route || action?.isConnected) return;
    action = null;
    const container = feed ? document.querySelector(feedChromeSelector)
      : document.querySelector(`[id^="xgwrapper-"][id$="-${post.id}"]`)?.closest('article');
    const share = container?.querySelector(shareSelector);
    const bar = share?.closest('section');

    observer.disconnect();
    if (!bar) {
      const playerColumn = feed ? document.querySelector('[data-e2e="anchoring-player-column"]')
        : document.getElementById('column-list-container');
      const scope = container ?? playerColumn ?? document.getElementById('app');
      observePath(scope ?? document.body, true);
      return;
    }

    action = document.createElement('div');
    action.className = 'caro-tiktok-action';
    action.innerHTML = `<button type="button" class="caro-tiktok-download">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg>
      </button><span class="caro-tiktok-status" role="status"></span>`;
    const button = action.firstElementChild;
    setButtonState(button, 'ready', readyLabel);
    button.addEventListener('click', (event) => {
      if (!event.isTrusted || request) return;
      const video = post ?? getActiveFeedPost();
      if (video) void saveVideo(video, button);
      else {
        button.dataset.postId = '';
        setButtonState(button, 'error', 'Open a feed video or wait for scrolling to finish.');
      }
    });
    bar.append(action);

    // Once mounted, only watch the path to the action bar for replacement.
    observePath(bar);
  }

  function updateRoute() {
    const next = getTikTokPost(location.href);
    const nextFeed = isTikTokFeed(location.href);
    const nextRoute = next?.path ?? (nextFeed ? location.pathname : null);
    if (nextRoute === route) return;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    observer.disconnect();
    request?.abort();
    request = null;
    action?.remove();
    action = null;
    if (feed) document.removeEventListener('scrollend', onFeedScrollEnd, true);
    post = next;
    feed = nextFeed;
    route = nextRoute;
    if (feed) document.addEventListener('scrollend', onFeedScrollEnd, true);
    mountButton();
  }

  window.navigation?.addEventListener('currententrychange', updateRoute);
  updateRoute();
})();

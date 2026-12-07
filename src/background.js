import './instagram-reels.js';
import './instagram-photos.js';
import './tiktok-videos.js';

const { getReelShortcode, getReelVideoUrl } = globalThis.CaroInstagramReels;
const { getPhotoPostShortcode, getInstagramPhotoUrl, getPhotoExtension, maxPhotoSlides } = globalThis.CaroInstagramPhotos;
const { origin: tiktokOrigin, getTikTokPost, isTikTokFeed, isTikTokBlobUrl } = globalThis.CaroTikTokVideos;

const DEFAULT_SETTINGS = {
  downloadMode: 'subfolder', // 'subfolder' | 'zip'
  includeMetadata: true,
  includeSingleVideos: true,
  hideAds: true,
  baseFolder: 'X_Carousels',
  minSlides: 2,
  syncMode: 'local', // 'local' | 'cloud' | 'both'
  apiUrl: '',
  apiKey: ''
};

// Track blob URLs created in offscreen document so we revoke them after download completes.
const pendingBlobDownloads = new Map();
const zipDownloadStorageKey = 'pendingZipDownloads';
const pendingDownloadStates = new Map();
const pendingPhotoPosts = new Set();
const pendingTikTokLookups = new Map();
// Ensure Chrome preserves Caro's author/post subfolder path during filename determination.
const expectedPathsByUrl = new Map();
let zipQueue = Promise.resolve();
let queuedZipBuilds = 0;
let offscreenClosing = null;
let offscreenUsed = false;
let zipDownloadsLoaded = null;
let savedHistoryWrite = Promise.resolve();

function sanitizePathSegment(value, fallback = 'item') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '');
  return cleaned || fallback;
}

function padSlideIndex(index, total) {
  const width = Math.max(2, String(total).length);
  return String(index).padStart(width, '0');
}

function buildSlideFilename(slide, total) {
  const ext = sanitizePathSegment(slide.extension || 'bin', 'bin');
  return `${padSlideIndex(slide.index, total)}.${ext}`;
}

async function getSettings() {
  const stored = await chrome.storage.local.get({ settings: DEFAULT_SETTINGS });
  return { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

function markPostSaved(postId) {
  const write = savedHistoryWrite.then(async () => {
    const { savedPostIds } = await chrome.storage.local.get({ savedPostIds: [] });
    const ids = Array.isArray(savedPostIds) ? savedPostIds : [];
    if (!ids.includes(postId)) await chrome.storage.local.set({ savedPostIds: [...ids, postId] });
  });
  savedHistoryWrite = write.catch(() => {});
  return write;
}

function notifyTabProgress(tabId, postId, state, label = '', error = '') {
  if (typeof tabId !== 'number') return;
  chrome.tabs
    .sendMessage(tabId, {
      type: 'CARO_PROGRESS',
      postId,
      state,
      label,
      error
    })
    .catch(() => {});
}

function forgetExpectedPath(url, entry) {
  const entries = expectedPathsByUrl.get(url);
  if (!entries) return;
  entries.delete(entry);
  if (!entries.size) expectedPathsByUrl.delete(url);
}

function downloadViaChrome(options) {
  const { url, filename } = options;
  let entry;
  if (url && filename) {
    // Distinct carousel slides can share the same CDN URL.
    entry = { filename };
    const entries = expectedPathsByUrl.get(url) || new Set();
    entries.add(entry);
    expectedPathsByUrl.set(url, entries);
    setTimeout(() => forgetExpectedPath(url, entry), 30000);
  }
  return new Promise((resolve, reject) => {
    chrome.downloads.download(options, (downloadId) => {
      if (chrome.runtime.lastError) {
        if (entry) forgetExpectedPath(url, entry);
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!downloadId) {
        if (entry) forgetExpectedPath(url, entry);
        reject(new Error('Chrome did not start download'));
      } else {
        resolve(downloadId);
      }
    });
  });
}

function waitForDownloadState(id) {
  return new Promise((resolve) => {
    function finish(state) {
      clearTimeout(timeout);
      pendingDownloadStates.delete(id);
      resolve(state);
    }

    function onState(state) {
      if (state === 'complete' || state === 'interrupted') finish(state);
    }

    const timeout = setTimeout(() => finish('in_progress'), 20000);
    pendingDownloadStates.set(id, onState);
    // A small download may finish before Chrome returns the download ID.
    chrome.downloads.search({ id }).then(([item]) => onState(item?.state)).catch(() => {});
  });
}

function getPhotoFiles(post) {
  const { shortcode, slideCount, files } = post || {};
  if (typeof shortcode !== 'string' || getPhotoPostShortcode(`/p/${shortcode}/`) !== shortcode ||
      !Number.isInteger(slideCount) || slideCount < 1 || slideCount > maxPhotoSlides ||
      !Array.isArray(files) || !files.length || files.length > slideCount) return null;

  const photos = new Map();
  for (const file of files) {
    const index = file?.index;
    const url = getInstagramPhotoUrl(file?.url);
    const extension = getPhotoExtension(file?.mime);
    if (!url || !extension || !Number.isInteger(index) || index < 1 || index > slideCount || photos.has(index)) return null;
    photos.set(index, { index, url, extension });
  }
  return Array.from(photos.values()).sort((left, right) => left.index - right.index);
}

async function saveInstagramPhotos(post, photos) {
  if (pendingPhotoPosts.has(post.shortcode)) {
    return { ok: false, error: 'This post is already downloading.' };
  }
  pendingPhotoPosts.add(post.shortcode);
  try {
    const { instagramPhotosEnabled } = await chrome.storage.local.get({ instagramPhotosEnabled: true });
    if (instagramPhotosEnabled === false) return { ok: false, error: 'Enable photo downloads in Caro settings.' };

    const author = sanitizePathSegment(post.username, 'unknown');
    const base = `Instagram_Photos/${author}/${post.shortcode}`;
    const downloads = [];
    for (const photo of photos) {
      const filename = post.slideCount === 1
        ? `${base}.${photo.extension}`
        : `${base}/${buildSlideFilename(photo, post.slideCount)}`;
      try {
        const id = await downloadViaChrome({ url: photo.url, filename, conflictAction: 'uniquify', saveAs: false });
        downloads.push(waitForDownloadState(id).then((state) => ({ index: photo.index, state })));
      } catch {
        downloads.push({ index: photo.index, state: 'interrupted' });
      }
    }
    const results = await Promise.all(downloads);
    const startedIndexes = results.filter(({ state }) => state !== 'interrupted').map(({ index }) => index);
    const failedCount = photos.length - startedIndexes.length;
    const failedLabel = failedCount === 1 ? 'photo' : 'photos';
    return {
      ok: failedCount === 0,
      startedIndexes,
      complete: results.every(({ state }) => state === 'complete'),
      error: failedCount ? `Could not save ${failedCount} ${failedLabel}. Click to retry.` : ''
    };
  } finally {
    pendingPhotoPosts.delete(post.shortcode);
  }
}

async function closeTikTokLookupTab(tabId, openerId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.active) await chrome.tabs.update(openerId, { active: true }).catch(() => {});
  await chrome.tabs.remove(tabId).catch(() => {});
}

function resolveTikTokPage(post, token, opener) {
  return new Promise((resolve) => {
    const lookup = { post, openerId: opener.id, tabId: null, finish };
    const timeout = setTimeout(() => finish(null, 'TikTok’s video page took too long to open.'), 15000);
    pendingTikTokLookups.set(token, lookup);

    function finish(sources, error = '') {
      if (pendingTikTokLookups.get(token) !== lookup) return;
      clearTimeout(timeout);
      pendingTikTokLookups.delete(token);
      if (lookup.tabId === null) {
        resolve({ sources, error });
        return;
      }
      closeTikTokLookupTab(lookup.tabId, opener.id)
        .finally(() => resolve({ sources, error }));
    }

    chrome.tabs.create({
      active: opener.active !== false,
      windowId: opener.windowId,
      url: `${tiktokOrigin}${post.path}#caro-tiktok=${token}`
    }).then((tab) => {
      if (pendingTikTokLookups.get(token) !== lookup) {
        // A fast page can send its sources before Chrome returns the new tab.
        if (lookup.tabId !== tab.id) return closeTikTokLookupTab(tab.id, opener.id);
        return;
      }
      lookup.tabId = tab.id;
      return chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
    }).catch((error) => finish(null, error.message || 'Could not open TikTok’s video page.'));
  });
}

async function ensureOffscreenDocument() {
  await offscreenClosing;
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['BLOBS'],
      justification: 'Build ZIP archives from fetched media blobs and create downloadable object URLs.'
    });
  }
  offscreenUsed = true;
}

function closeOffscreenIfIdle() {
  if (queuedZipBuilds || pendingBlobDownloads.size || !offscreenUsed) return;
  offscreenUsed = false;
  offscreenClosing = chrome.offscreen.closeDocument().catch(() => {}).finally(() => {
    offscreenClosing = null;
  });
}

function loadPendingZipDownloads() {
  zipDownloadsLoaded ??= chrome.storage.session.get({ [zipDownloadStorageKey]: [] }).then((stored) => {
    for (const [id, blobUrl] of stored[zipDownloadStorageKey]) pendingBlobDownloads.set(id, blobUrl);
    offscreenUsed ||= pendingBlobDownloads.size > 0;
  }).catch(() => {});
  return zipDownloadsLoaded;
}

function storePendingZipDownloads() {
  return chrome.storage.session.set({ [zipDownloadStorageKey]: [...pendingBlobDownloads] }).catch(() => {});
}

function revokeZipBlob(blobUrl) {
  return chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'CARO_REVOKE_BLOB_URL',
    blobUrl
  }).catch(() => {});
}

async function finishZipDownload(downloadId, state) {
  if (state !== 'complete' && state !== 'interrupted') return;
  await loadPendingZipDownloads();
  const blobUrl = pendingBlobDownloads.get(downloadId);
  if (!blobUrl) return;
  pendingBlobDownloads.delete(downloadId);
  await Promise.all([storePendingZipDownloads(), revokeZipBlob(blobUrl)]);
  closeOffscreenIfIdle();
}

async function saveSubfolderMode(payload, settings, tabId) {
  const base = sanitizePathSegment(settings.baseFolder, 'X_Carousels');
  const handle = sanitizePathSegment(payload.author?.handle, 'unknown');
  const postId = sanitizePathSegment(payload.postId, 'post');
  const folderPrefix = `${base}/${handle}/${postId}`;

  const downloadableSlides = payload.slides.filter((s) => !s.requiresHls && s.url);
  const total = downloadableSlides.length;

  const CONCURRENCY = 3;
  let completed = 0;
  let nextIdx = 0;

  async function downloadWorker() {
    while (nextIdx < downloadableSlides.length) {
      const slide = downloadableSlides[nextIdx];
      nextIdx += 1;

      const filename = `${folderPrefix}/${buildSlideFilename(slide, payload.slideCount)}`;
      await downloadViaChrome({
        url: slide.url,
        filename,
        conflictAction: 'uniquify',
        saveAs: false
      });

      completed += 1;
      notifyTabProgress(tabId, payload.postId, 'saving', `${completed}/${total}`);
    }
  }

  if (total > 0) {
    const workers = [];
    for (let i = 0; i < Math.min(CONCURRENCY, total); i += 1) {
      workers.push(downloadWorker());
    }
    await Promise.all(workers);
  }

  if (settings.includeMetadata) {
    const jsonString = JSON.stringify(payload, null, 2);
    const dataUrl = `data:application/json;charset=utf-8,${encodeURIComponent(jsonString)}`;
    await downloadViaChrome({
      url: dataUrl,
      filename: `${folderPrefix}/metadata.json`,
      conflictAction: 'uniquify',
      saveAs: false
    });
  }

  if (total === 0 && payload.slides.some((s) => s.requiresHls)) {
    throw new Error('Only HLS (.m3u8) video found; metadata.json saved with stream URL.');
  }
}

function saveZipMode(payload, settings, tabId) {
  queuedZipBuilds += 1;
  const job = zipQueue.then(() => buildZipDownload(payload, settings, tabId)).finally(() => {
    queuedZipBuilds -= 1;
    closeOffscreenIfIdle();
  });
  zipQueue = job.catch(() => {});
  return job;
}

async function buildZipDownload(payload, settings, tabId) {
  const downloadable = payload.slides.filter((s) => !s.requiresHls && s.url);
  if (downloadable.length === 0) {
    if (payload.slides.some((s) => s.requiresHls)) {
      throw new Error('Only HLS (.m3u8) video found; switch to Subfolder mode with metadata.json to save stream URL.');
    }
    throw new Error('No downloadable media slides found in this post.');
  }

  await loadPendingZipDownloads();
  await ensureOffscreenDocument();

  const base = sanitizePathSegment(settings.baseFolder, 'X_Carousels');
  const handle = sanitizePathSegment(payload.author?.handle, 'unknown');
  const postId = sanitizePathSegment(payload.postId, 'post');

  const slidesWithNames = downloadable.map((slide) => ({
    ...slide,
    filename: buildSlideFilename(slide, payload.slideCount)
  }));

  const metadataJson = settings.includeMetadata ? JSON.stringify(payload, null, 2) : '';

  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'CARO_BUILD_ZIP',
    postId: payload.postId,
    tabId,
    slides: slidesWithNames,
    metadataJson
  });

  if (!response || !response.ok || !response.blobUrl) {
    throw new Error(response?.error || 'Failed to build ZIP archive');
  }

  try {
    const downloadId = await downloadViaChrome({
      url: response.blobUrl,
      filename: `${base}/${handle}/${postId}.zip`,
      conflictAction: 'uniquify',
      saveAs: false
    });
    pendingBlobDownloads.set(downloadId, response.blobUrl);
    const stored = storePendingZipDownloads();
    // A small local archive can finish before Chrome returns the download ID.
    chrome.downloads.search({ id: downloadId }).then(([item]) =>
      finishZipDownload(downloadId, item?.state)
    ).catch(() => {});
    await stored;
  } catch (error) {
    await revokeZipBlob(response.blobUrl);
    throw error;
  }
}

async function syncToCloud(payload, settings) {
  const rawUrl = (settings.apiUrl || '').trim();
  if (!rawUrl) {
    throw new Error('Cloud API URL is not configured in Caro settings.');
  }

  const endpoint = rawUrl.endsWith('/api/carousels')
    ? rawUrl
    : `${rawUrl.replace(/\/+$/, '')}/api/carousels`;

  const headers = {
    'Content-Type': 'application/json'
  };
  if (settings.apiKey) {
    headers['Authorization'] = `Bearer ${settings.apiKey}`;
    headers['X-API-Key'] = settings.apiKey;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Cloud sync failed (${response.status}): ${errText || response.statusText}`);
  }
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (!item || item.byExtensionId !== chrome.runtime.id) return;
  const entry = expectedPathsByUrl.get(item.url)?.values().next().value;
  if (!entry) return;
  forgetExpectedPath(item.url, entry);
  suggest({ filename: entry.filename, conflictAction: 'uniquify' });
});

chrome.downloads.onChanged.addListener((delta) => {
  const state = delta.state?.current;
  if (!state) return;
  pendingDownloadStates.get(delta.id)?.(state);
  void finishZipDownload(delta.id, state);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const lookup of pendingTikTokLookups.values()) {
    if (tabId === lookup.openerId || tabId === lookup.tabId) lookup.finish(null);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return false;

  if (message.type === 'CARO_RESOLVE_TIKTOK') {
    const post = getTikTokPost(message.postPath);
    const { token } = message;
    if (sender.frameId !== 0 || sender.origin !== tiktokOrigin || !isTikTokFeed(sender.url) ||
        !sender.tab || !post || typeof token !== 'string' || !/^[a-f0-9-]{36}$/i.test(token) ||
        pendingTikTokLookups.has(token)) {
      sendResponse({ sources: null });
      return false;
    }
    resolveTikTokPage(post, token, sender.tab).then(sendResponse);
    return true;
  }

  if (message.type === 'CARO_TIKTOK_PAGE_SOURCES' || message.type === 'CARO_CANCEL_TIKTOK_LOOKUP') {
    const lookup = pendingTikTokLookups.get(message.token);
    if (!lookup || sender.frameId !== 0 || sender.origin !== tiktokOrigin) return false;
    if (message.type === 'CARO_CANCEL_TIKTOK_LOOKUP' && sender.tab?.id === lookup.openerId) lookup.finish(null);
    const helperId = sender.tab?.id;
    if (message.type === 'CARO_TIKTOK_PAGE_SOURCES' && typeof helperId === 'number' &&
        (lookup.tabId === null || helperId === lookup.tabId) &&
        getTikTokPost(sender.url)?.path === lookup.post.path) {
      lookup.tabId = helperId;
      lookup.finish(message.sources ?? null, message.sources ? '' : 'TikTok’s video page did not expose its playback data.');
    }
    return false;
  }

  if (message.type === 'CARO_SAVE_TIKTOK') {
    const post = getTikTokPost(message.postPath);
    const pagePost = getTikTokPost(sender.url);
    if (sender.frameId !== 0 || sender.origin !== tiktokOrigin || !post ||
        (pagePost ? pagePost.path !== post.path : !isTikTokFeed(sender.url)) ||
        !isTikTokBlobUrl(message.blobUrl)) {
      sendResponse({ ok: false, error: 'This TikTok video could not be verified for download.' });
      return false;
    }

    (async () => {
      try {
        const author = sanitizePathSegment(post.username, 'unknown');
        const downloadId = await downloadViaChrome({
          url: message.blobUrl,
          filename: `TikTok/${author}/${post.id}.mp4`,
          conflictAction: 'uniquify',
          saveAs: false
        });
        const state = await waitForDownloadState(downloadId);
        sendResponse(state === 'interrupted'
          ? { ok: false, error: 'TikTok download interrupted. Click to retry.' }
          : { ok: true, complete: state === 'complete' });
      } catch {
        sendResponse({ ok: false, error: 'TikTok download did not start. Click to retry.' });
      }
    })();
    return true;
  }

  if (message.type === 'CARO_SAVE_REEL') {
    const { reel } = message;
    const shortcode = reel?.shortcode;
    const url = getReelVideoUrl(reel?.videoUrl);
    if (
      sender.frameId !== 0 || sender.origin !== 'https://www.instagram.com' ||
      !shortcode || getReelShortcode(`/reel/${shortcode}/`) !== shortcode || !url ||
      (reel.downloadAllowed !== true && reel.downloadAllowed !== null)
    ) {
      sendResponse({ ok: false, error: 'This Reel could not be verified for download.' });
      return false;
    }

    (async () => {
      try {
        const { instagramReelsEnabled } = await chrome.storage.local.get({ instagramReelsEnabled: true });
        if (instagramReelsEnabled === false) throw new Error('Enable Reel downloads in Caro settings.');
        const author = sanitizePathSegment(reel.username, 'unknown');
        await downloadViaChrome({
          url,
          filename: `Instagram_Reels/${author}/${shortcode}.mp4`,
          conflictAction: 'uniquify',
          saveAs: false
        });
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || 'Download did not start. Click to retry.' });
      }
    })();
    return true;
  }

  if (message.type === 'CARO_SAVE_INSTAGRAM_PHOTOS') {
    const { post } = message;
    const photos = sender.frameId === 0 && sender.origin === 'https://www.instagram.com' && getPhotoFiles(post);
    if (!photos) {
      sendResponse({ ok: false, error: 'These Instagram photos could not be verified for download.' });
      return false;
    }
    saveInstagramPhotos(post, photos).then(sendResponse, () => {
      sendResponse({ ok: false, error: 'Photo downloads did not start. Click to retry.' });
    });
    return true;
  }

  if (message.type === 'CARO_ZIP_PROGRESS') {
    const label = message.label || `${message.done}/${message.total}`;
    notifyTabProgress(message.tabId, message.postId, 'saving', label);
    return false;
  }

  if (message.type === 'CARO_SAVE_POST') {
    const tabId = sender?.tab?.id;
    const senderUrl = sender?.tab?.url || '';
    const rawPayload = message.payload;

    (async () => {
      try {
        if (!senderUrl.startsWith('https://x.com/')) {
          throw new Error('Caro only accepts saves from x.com tabs.');
        }
        if (!rawPayload || !rawPayload.postId || !Array.isArray(rawPayload.slides)) {
          throw new Error('Invalid carousel payload');
        }

        const settings = await getSettings();
        const payload = {
          ...rawPayload,
          savedAt: new Date().toISOString()
        };

        const doLocal = settings.syncMode === 'local' || settings.syncMode === 'both';
        const doCloud = settings.syncMode === 'cloud' || settings.syncMode === 'both';

        if (doLocal) {
          if (settings.downloadMode === 'zip') {
            await saveZipMode(payload, settings, tabId);
          } else {
            await saveSubfolderMode(payload, settings, tabId);
          }
        }

        if (doCloud) {
          notifyTabProgress(tabId, payload.postId, 'saving', 'Sync');
          await syncToCloud(payload, settings);
        }

        await markPostSaved(payload.postId);
        notifyTabProgress(tabId, payload.postId, 'saved');
        sendResponse({ ok: true });
      } catch (err) {
        const errMsg = err?.message || 'Save failed';
        notifyTabProgress(tabId, rawPayload?.postId, 'error', '', errMsg);
        sendResponse({ ok: false, error: errMsg });
      }
    })();

    return true;
  }

  return false;
});

(function (root) {
  'use strict';

  const instagramOrigin = 'https://www.instagram.com';
  const reelPath = /^\/(?:[a-z0-9._]{1,30}\/)?reels?\/([a-z0-9_-]+)\/?$/i;

  function getReelShortcode(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value, instagramOrigin);
      if (url.origin === instagramOrigin) return url.pathname.match(reelPath)?.[1] || null;
    } catch {
      // A malformed URL is outside Reel scope.
    }
    return null;
  }

  function getFeedReelShortcode(permalink, reelLinks) {
    const reelShortcode = getReelShortcode(permalink);
    if (reelShortcode) return reelShortcode;

    try {
      const url = new URL(permalink, instagramOrigin);
      if (url.origin !== instagramOrigin) return null;
      const postShortcode = url.pathname.match(/^\/p\/([a-z0-9_-]+)\/?$/i)?.[1];
      if (postShortcode && reelLinks.some((link) => getReelShortcode(link) === postShortcode)) {
        return postShortcode;
      }
    } catch {
      // Ignore malformed post links.
    }
    return null;
  }

  function getReelVideoUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      if (
        url.protocol === 'https:' &&
        !url.username && !url.password && !url.port &&
        /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/.test(url.hostname) &&
        /\.mp4$/i.test(url.pathname) &&
        !['bytestart', 'byteend', 'range'].some((key) => url.searchParams.has(key))
      ) {
        return url.href;
      }
    } catch {
      // Ignore malformed and non-HTTP media URLs.
    }
    return null;
  }

  function getVariantQuality(version, url) {
    let encoding;
    try {
      // Instagram's progressive URLs can identify their rendition even when
      // video_versions only gives a URL and numeric type.
      const tag = new URL(url).searchParams.get('efg');
      if (tag) encoding = JSON.parse(atob(tag.replace(/-/g, '+').replace(/_/g, '/')));
    } catch {
      // Fall back to the explicit version metadata and Instagram's order.
    }
    const width = Number(version.width) || 0;
    const height = Number(version.height) || 0;
    const encodedResolution = typeof encoding?.vencode_tag === 'string'
      ? Number(encoding.vencode_tag.match(/^xpv_progressive\.INSTAGRAM\.CLIPS\.[^.]+\.(\d+)\./i)?.[1]) || 0
      : 0;
    return {
      url,
      resolution: Math.max(width, height) || encodedResolution,
      pixels: width * height,
      bitrate: Number(version.bitrate || version.bandwidth || encoding?.video_bitrate) || 0
    };
  }

  function readReel(media, shortcode) {
    if ((media.code || media.shortcode) !== shortcode || media.product_type !== 'clips') return null;
    if (media.user?.is_private !== false || !Array.isArray(media.video_versions)) return null;

    const downloadFlags = [media.can_viewer_download, media.viewer_can_download, media.is_downloadable];
    const downloadAllowed = downloadFlags.includes(false) ? false : downloadFlags.includes(true) || null;
    const variants = [];
    for (const version of media.video_versions) {
      const url = getReelVideoUrl(version?.url);
      if (url) variants.push(getVariantQuality(version, url));
    }
    if (!variants.length) return null;
    variants.sort((a, b) => b.resolution - a.resolution || b.pixels - a.pixels || b.bitrate - a.bitrate);
    const videoUrls = [...new Set(variants.map(({ url }) => url))];

    const username = typeof media.user.username === 'string' && /^[a-z0-9._]{1,30}$/i.test(media.user.username)
      ? media.user.username
      : '';
    return { shortcode, videoUrls, downloadAllowed, username };
  }

  function findPublicReel(data, shortcode) {
    const stack = [data];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;

      const reel = readReel(node, shortcode);
      if (reel) return reel;
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') stack.push(value);
      }
    }
    return null;
  }

  const api = { findPublicReel, getFeedReelShortcode, getReelShortcode, getReelVideoUrl };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CaroInstagramReels = api;
  }
})(globalThis);

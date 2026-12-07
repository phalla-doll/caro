(function (root) {
  'use strict';

  const instagramOrigin = 'https://www.instagram.com';
  const postPath = /^\/(?:[a-z0-9._]{1,30}\/)?p\/([a-z0-9_-]{1,64})\/?$/i;
  const maxPhotoSlides = 20;
  const photoExtensions = new Map([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/avif', 'avif']
  ]);

  function getPhotoPostShortcode(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value, instagramOrigin);
      if (url.origin === instagramOrigin && !url.username && !url.password) {
        return url.pathname.match(postPath)?.[1] || null;
      }
    } catch {
      // Ignore malformed links.
    }
    return null;
  }

  function getInstagramPhotoUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
          /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/.test(url.hostname) &&
          /\.(?:jpe?g|png|webp|avif)$/i.test(url.pathname) &&
          !['bytestart', 'byteend', 'range'].some((key) => url.searchParams.has(key))) return url.href;
    } catch {
      // Ignore malformed media URLs.
    }
    return null;
  }

  function getPhotoExtension(contentType) {
    return photoExtensions.get(contentType) || null;
  }

  function getPhotoUrls(media) {
    const candidates = media.image_versions2?.candidates;
    if (!Array.isArray(candidates)) return [];
    const variants = [];
    for (const candidate of candidates) {
      const url = getInstagramPhotoUrl(candidate?.url);
      if (!url) continue;
      const width = Number(candidate.width);
      const height = Number(candidate.height);
      variants.push({ url, pixels: width > 0 && height > 0 ? width * height : 0 });
    }
    // Instagram's web payload can contain URL-only candidates in quality order.
    variants.sort((a, b) => b.pixels - a.pixels);
    return [...new Set(variants.map(({ url }) => url))];
  }

  function readPhotoPost(media, shortcode) {
    if ((media.code || media.shortcode) !== shortcode || media.user?.is_private !== false) return null;
    if ([media.can_viewer_download, media.viewer_can_download, media.is_downloadable].includes(false)) return null;

    const isCarousel = media.media_type === 8;
    if (!isCarousel && media.media_type !== 1) return null;
    const items = isCarousel ? media.carousel_media : [media];
    if (isCarousel && (!Array.isArray(items) || items.length < 2 || items.length > maxPhotoSlides ||
        (media.carousel_media_count != null && media.carousel_media_count !== items.length))) return null;

    const slides = [];
    for (const [offset, item] of items.entries()) {
      if (item?.media_type === 2) continue;
      if (item?.media_type !== 1) return null;
      const urls = getPhotoUrls(item);
      if (!urls.length) return null;
      slides.push({ index: offset + 1, urls });
    }
    if (!slides.length) return null;

    const username = typeof media.user.username === 'string' && /^[a-z0-9._]{1,30}$/i.test(media.user.username)
      ? media.user.username
      : '';
    return { shortcode, username, slideCount: items.length, slides };
  }

  function findPublicPhotoPost(data, shortcode) {
    const stack = [data];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      const post = readPhotoPost(node, shortcode);
      if (post) return post;
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') stack.push(value);
      }
    }
    return null;
  }

  const api = { findPublicPhotoPost, getPhotoPostShortcode, getInstagramPhotoUrl, getPhotoExtension, maxPhotoSlides };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CaroInstagramPhotos = api;
  }
})(globalThis);

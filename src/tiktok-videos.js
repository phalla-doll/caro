(function (root) {
  'use strict';

  const origin = 'https://www.tiktok.com';
  const postPath = /^\/@([a-z0-9._]{1,30})\/video\/([1-9]\d{0,19})\/?$/i;
  const authorPath = /^\/@([a-z0-9._]{1,30})\/?$/i;
  const playerId = /^xgwrapper-\d+-([1-9]\d{0,19})$/;
  const blobPath = /^blob:https:\/\/www\.tiktok\.com\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const cdnHost = /^v\d+[a-z0-9-]*\.(?:tiktok\.com|tiktokcdn(?:-us)?\.com)$/;
  const downloadHost = /^webapp-[a-z0-9-]+\.tiktok\.com$/;
  const signedPrefix = /^\/[a-f0-9]{32}\/[a-f0-9]{8}(?=\/)/i;
  const watermarkPath = /^\/(?:video\/)?[a-z0-9]+\/mps\/logo\/v\d+\/.+\.mp4$/i;

  function getTikTokPath(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value, origin);
      return url.origin === origin && !url.username && !url.password ? url.pathname : null;
    } catch {
      return null;
    }
  }

  function getTikTokPost(value) {
    const match = getTikTokPath(value)?.match(postPath);
    return match ? { username: match[1], id: match[2], path: `/@${match[1]}/video/${match[2]}` } : null;
  }

  function isTikTokFeed(value) {
    const path = getTikTokPath(value);
    return path === '/' || /^\/(?:foryou|following)\/?$/.test(path);
  }

  function getTikTokFeedPost(wrapperId, authorUrl) {
    const id = playerId.exec(wrapperId)?.[1];
    const username = getTikTokPath(authorUrl)?.match(authorPath)?.[1];
    return id && username ? { username, id, path: `/@${username}/video/${id}` } : null;
  }

  function isTikTokBlobUrl(value) {
    return typeof value === 'string' && blobPath.test(value);
  }

  function getMp4Address(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;

      // Signed CDN mirrors can point to the same file under different prefixes.
      const path = url.pathname.replace(signedPrefix, '').replace(/\/+$/, '');
      const cdn = cdnHost.test(url.hostname);
      const logoFile = (cdn || downloadHost.test(url.hostname)) && watermarkPath.test(path);
      if (!logoFile && !(cdn && path.startsWith('/video/tos/'))) return null;

      const params = url.searchParams;
      const mime = params.get('mime_type');
      if ((mime && mime !== 'video_mp4') || /\.(?:m3u8|mpd)$/i.test(path) ||
          ['range', 'bytestart', 'byteend'].some((key) => params.has(key))) return null;
      const watermark = params.get('watermark');
      const watermarked = logoFile || params.has('logo_name') || params.has('logo_type') ||
        (watermark !== null && watermark !== '0' && watermark !== 'false');
      return { url: url.href, path, watermarked };
    } catch {
      // Malformed media URLs are unavailable.
    }
    return null;
  }

  function addVariant(variants, rendition, addresses) {
    const format = rendition.Format || rendition.format;
    const address = rendition.PlayAddr ?? rendition.PlayAddrStruct;
    if (format && String(format).toLowerCase() !== 'mp4') return;

    const files = addresses.map(getMp4Address).filter(Boolean);
    if (!files.length) return;
    const width = Number(rendition.PlayAddr?.Width ?? rendition.width) || 0;
    const height = Number(rendition.PlayAddr?.Height ?? rendition.height) || 0;
    variants.push({
      files,
      watermarked: rendition.hasWatermark || rendition.has_watermark || address?.hasWatermark || address?.has_watermark,
      pixels: width * height,
      bitrate: Number(rendition.Bitrate ?? rendition.bitrate) || 0,
      fps: Number(rendition.BitrateFPS) || 0
    });
  }

  function getTikTokVideoSources(data, postId, username) {
    const scope = data?.__DEFAULT_SCOPE__;
    const detail = scope?.['webapp.video-detail'];
    const feed = scope?.['webapp.foryou.video'];
    let item = detail?.statusCode === 0 ? detail.itemInfo?.itemStruct : null;
    if (item?.id !== postId || !item) {
      item = feed?.statusCode === 0 && Array.isArray(feed.itemList)
        ? feed.itemList.find((entry) => entry?.id === postId)
        : null;
    }
    if (!item) return null;
    const author = item.author?.uniqueId;
    if (username && typeof author === 'string' && author.toLowerCase() !== username.toLowerCase()) return null;
    if (item.privateItem === true || item.secret || item.forFriend ||
        item.isProhibited || item.takeDown || item.author?.privateAccount === true ||
        item.imagePost) return { blocked: true, cleanUrls: [], regularUrls: [] };
    if (item.privateItem !== false || !item.video) return null;

    const video = item.video;
    const downloads = [video.downloadAddr, video.download?.url].map(getMp4Address).filter(Boolean);
    const downloadAssets = new Set(downloads.map((file) => file.path));

    const variants = [];
    for (const rendition of Array.isArray(video.bitrateInfo) ? video.bitrateInfo : []) {
      const urls = rendition?.PlayAddr?.UrlList;
      if (Array.isArray(urls)) addVariant(variants, rendition, urls);
    }
    const mirrors = video.PlayAddrStruct?.UrlList;
    addVariant(variants, video, [video.playAddr, ...(Array.isArray(mirrors) ? mirrors : [])]);

    variants.sort((a, b) => b.pixels - a.pixels || b.bitrate - a.bitrate || b.fps - a.fps);
    const clean = new Set();
    const regular = new Set(downloads.map((file) => file.url));
    for (const variant of variants) {
      for (const file of variant.files) {
        if (variant.watermarked || file.watermarked || downloadAssets.has(file.path)) regular.add(file.url);
        else clean.add(file.url);
      }
    }
    return { cleanUrls: [...clean].filter((url) => !regular.has(url)), regularUrls: [...regular] };
  }

  function mergeTikTokVideoSources(fresh, loaded) {
    if (!fresh || fresh.blocked || !loaded) return fresh ?? loaded;

    // The feed and video page may expose different signed URLs for the same post.
    const regular = new Set([...fresh.regularUrls, ...loaded.regularUrls]);
    const clean = new Set([...fresh.cleanUrls, ...loaded.cleanUrls]);
    return { cleanUrls: [...clean].filter((url) => !regular.has(url)), regularUrls: [...regular] };
  }

  const api = { origin, getTikTokPost, isTikTokFeed, getTikTokFeedPost, getTikTokVideoSources, mergeTikTokVideoSources, isTikTokBlobUrl };
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CaroTikTokVideos = api;
  }
})(globalThis);

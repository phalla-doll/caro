(function (root) {
  'use strict';

  /**
   * Unwrap X GraphQL tweet/user wrapper objects (e.g. TweetWithVisibilityResults).
   */
  function unwrapTweetNode(node) {
    let current = node;
    for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
      if (current.tweet && typeof current.tweet === 'object') {
        current = current.tweet;
        continue;
      }
      if (current.result && typeof current.result === 'object' && !current.rest_id) {
        current = current.result;
        continue;
      }
      break;
    }
    return current;
  }

  /**
   * Extract author metadata supporting both `user.core` and `user.legacy` GraphQL shapes.
   */
  function extractAuthor(tweetNode) {
    const rawUser = tweetNode?.core?.user_results?.result;
    const user = unwrapTweetNode(rawUser) || rawUser;
    const legacy = user?.legacy || {};
    const core = user?.core || {};

    return {
      handle: core.screen_name || legacy.screen_name || 'unknown',
      displayName: core.name || legacy.name || '',
      userId: user?.rest_id ? String(user.rest_id) : ''
    };
  }

  /**
   * Resolve photo URL to highest quality (`name=orig`) and extract accurate file extension.
   */
  function resolvePhotoUrl(rawUrl) {
    if (!rawUrl) {
      return { url: '', extension: 'jpg' };
    }
    try {
      const parsed = new URL(rawUrl);
      const formatParam = parsed.searchParams.get('format');
      parsed.searchParams.set('name', 'orig');

      let extension = formatParam ? formatParam.toLowerCase() : '';
      if (!extension) {
        const match = parsed.pathname.match(/\.([a-zA-Z0-9]+)$/);
        extension = match ? match[1].toLowerCase() : 'jpg';
      }
      if (extension === 'jpeg') {
        extension = 'jpg';
      }
      return { url: parsed.toString(), extension };
    } catch {
      return { url: rawUrl, extension: 'jpg' };
    }
  }

  /**
   * Extract file extension from a video/media URL pathname, defaulting to fallback.
   */
  function extractExtensionFromUrl(rawUrl, fallback) {
    try {
      const parsed = new URL(rawUrl);
      const match = parsed.pathname.match(/\.([a-zA-Z0-9]+)$/);
      return match ? match[1].toLowerCase() : fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * Normalize a single media entity from `extended_entities.media` or `unified_card.media_entities`.
   */
  function normalizeMediaItem(mediaItem, index) {
    if (!mediaItem || typeof mediaItem !== 'object') {
      return null;
    }

    const type = mediaItem.type || 'photo';
    const originalInfo = mediaItem.original_info || {};
    const width = Number.isFinite(originalInfo.width) ? originalInfo.width : undefined;
    const height = Number.isFinite(originalInfo.height) ? originalInfo.height : undefined;

    if (type === 'photo') {
      const sourceUrl = mediaItem.media_url_https || mediaItem.media_url;
      if (!sourceUrl) {
        return null;
      }
      const { url, extension } = resolvePhotoUrl(sourceUrl);
      const slide = {
        index,
        type: 'photo',
        url,
        extension
      };
      if (width !== undefined) slide.width = width;
      if (height !== undefined) slide.height = height;
      return slide;
    }

    if (type === 'video' || type === 'animated_gif') {
      const variants = Array.isArray(mediaItem.video_info?.variants)
        ? mediaItem.video_info.variants
        : [];

      const mp4Variants = variants
        .filter((v) => v && v.content_type === 'video/mp4' && typeof v.url === 'string')
        .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));

      if (mp4Variants.length > 0) {
        const best = mp4Variants[0];
        const slide = {
          index,
          type,
          url: best.url,
          extension: extractExtensionFromUrl(best.url, 'mp4'),
          bitrate: Number(best.bitrate) || 0
        };
        if (width !== undefined) slide.width = width;
        if (height !== undefined) slide.height = height;
        return slide;
      }

      const hlsVariant = variants.find(
        (v) => v && v.content_type === 'application/x-mpegURL' && typeof v.url === 'string'
      );
      if (hlsVariant) {
        const slide = {
          index,
          type,
          url: hlsVariant.url,
          extension: 'm3u8',
          requiresHls: true
        };
        if (width !== undefined) slide.width = width;
        if (height !== undefined) slide.height = height;
        return slide;
      }
    }

    return null;
  }

  /**
   * Attempt to extract ordered media items from a unified_card JSON binding if extended_entities is empty.
   */
  function extractUnifiedCardMedia(tweetNode) {
    const bindings = tweetNode?.card?.legacy?.binding_values;
    if (!Array.isArray(bindings)) {
      return [];
    }
    const unifiedBinding = bindings.find((b) => b && b.key === 'unified_card');
    const rawJson = unifiedBinding?.value?.string_value;
    if (typeof rawJson !== 'string' || !rawJson) {
      return [];
    }

    try {
      const cardData = JSON.parse(rawJson);
      const mediaEntities = cardData?.media_entities;
      if (!mediaEntities || typeof mediaEntities !== 'object') {
        return [];
      }

      const orderedIds = [];
      const seenIds = new Set();

      // Prefer explicit component slide order when present.
      const components = Array.isArray(cardData.components) ? cardData.components : [];
      const componentObjects = cardData.component_objects || {};
      for (const compKey of components) {
        const comp = componentObjects[compKey];
        const mediaId = comp?.data?.id || comp?.data?.media_id;
        if (mediaId && mediaEntities[mediaId] && !seenIds.has(mediaId)) {
          seenIds.add(mediaId);
          orderedIds.push(mediaId);
        }
      }

      for (const mediaId of Object.keys(mediaEntities)) {
        if (!seenIds.has(mediaId)) {
          seenIds.add(mediaId);
          orderedIds.push(mediaId);
        }
      }

      return orderedIds.map((id) => mediaEntities[id]).filter(Boolean);
    } catch {
      return [];
    }
  }

  /**
   * Parse X's `created_at` string into ISO 8601 when valid.
   */
  function formatCreatedAt(rawDate) {
    if (!rawDate) return '';
    const parsed = new Date(rawDate);
    return Number.isNaN(parsed.getTime()) ? String(rawDate) : parsed.toISOString();
  }

  /**
   * Build normalized CarouselPayload from a single unwrapped tweet object.
   */
  function buildPayloadFromTweet(tweetNode) {
    const legacy = tweetNode?.legacy;
    const postId = tweetNode?.rest_id ? String(tweetNode.rest_id) : '';
    if (!postId || !legacy || typeof legacy !== 'object') {
      return null;
    }

    let rawMedia = legacy?.extended_entities?.media;
    if (!Array.isArray(rawMedia) || rawMedia.length === 0) {
      rawMedia = extractUnifiedCardMedia(tweetNode);
    }
    if (!Array.isArray(rawMedia) || rawMedia.length === 0) {
      return null;
    }

    const slides = [];
    for (let i = 0; i < rawMedia.length; i += 1) {
      const normalized = normalizeMediaItem(rawMedia[i], slides.length + 1);
      if (normalized) {
        slides.push(normalized);
      }
    }

    if (slides.length === 0) {
      return null;
    }

    const author = extractAuthor(tweetNode);
    const noteText = tweetNode?.note_tweet?.note_tweet_results?.result?.text;
    const caption = typeof noteText === 'string' && noteText.length > 0
      ? noteText
      : (legacy.full_text || '');

    return {
      postId,
      postUrl: `https://x.com/${author.handle}/status/${postId}`,
      author,
      caption,
      createdAt: formatCreatedAt(legacy.created_at),
      slideCount: slides.length,
      slides
    };
  }

  const SKIP_WALK_KEYS = new Set([
    'extended_entities',
    'entities',
    'ext_views',
    'clientEventInfo',
    'feedbackInfo',
    'user_results',
    'mediaStats',
    'unmention_data',
    'edit_control',
    'views'
  ]);

  // Read media, promoted IDs, and quote links in one pass over the response.
  function extractGraphQLData(rootData, { media = true, ads = true, quotes = true } = {}) {
    const byPostId = new Map();
    const adIds = new Set();
    const quoteLinks = {};
    const visited = new Set();
    const seenTweets = new Set();

    function readTweet(tweet) {
      if (media) {
        const payload = buildPayloadFromTweet(tweet);
        if (payload) {
          const existing = byPostId.get(payload.postId);
          if (!existing || payload.slideCount > existing.slideCount ||
              (existing.author.handle === 'unknown' && payload.author.handle !== 'unknown')) {
            byPostId.set(payload.postId, payload);
          }
        }
      }
      if (quotes) {
        const postId = String(tweet.rest_id);
        const quotedId = unwrapTweetNode(tweet.quoted_status_result)?.rest_id || tweet.legacy.quoted_status_id_str;
        if (quotedId && String(quotedId) !== postId && !Object.hasOwn(quoteLinks, postId)) {
          quoteLinks[postId] = String(quotedId);
        }
      }
    }

    function walk(node) {
      if (!node || typeof node !== 'object' || visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }

      if (media || quotes) {
        const tweet = unwrapTweetNode(node);
        if (tweet?.rest_id && tweet.legacy && !seenTweets.has(tweet)) {
          seenTweets.add(tweet);
          readTweet(tweet);
        }
      }

      if (ads) {
        const context = node.socialContext;
        if (node.promotedMetadata || node.promoted_metadata ||
            context?.text === 'Boosted' || context?.contextType === 'Boosted') {
          const tweet = unwrapTweetNode(node.tweet_results?.result || node.tweetResult?.result || node.tweet || node);
          if (tweet?.rest_id) adIds.add(String(tweet.rest_id));
        }
      }

      for (const key of Object.keys(node)) {
        if (SKIP_WALK_KEYS.has(key) || key === 'promotedMetadata' || key === 'promoted_metadata') continue;
        const value = node[key];
        if (value && typeof value === 'object') walk(value);
      }
    }

    walk(rootData);
    return { payloads: [...byPostId.values()], adPostIds: [...adIds], quoteLinks };
  }

  function extractCarouselsFromGraphQL(rootData) {
    return extractGraphQLData(rootData, { ads: false, quotes: false }).payloads;
  }

  function extractAdPostIdsFromGraphQL(rootData) {
    return extractGraphQLData(rootData, { media: false, quotes: false }).adPostIds;
  }

  function extractQuoteLinksFromGraphQL(rootData) {
    return extractGraphQLData(rootData, { media: false, ads: false }).quoteLinks;
  }

  const api = {
    unwrapTweetNode,
    extractAuthor,
    resolvePhotoUrl,
    normalizeMediaItem,
    buildPayloadFromTweet,
    extractGraphQLData,
    extractCarouselsFromGraphQL,
    extractAdPostIdsFromGraphQL,
    extractQuoteLinksFromGraphQL
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.CaroParser = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

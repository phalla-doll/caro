const test = require('node:test');
const assert = require('node:assert/strict');
const { getTikTokPost, isTikTokFeed, getTikTokFeedPost, getTikTokVideoSources, mergeTikTokVideoSources, isTikTokBlobUrl } = require('../src/tiktok-videos.js');

const postId = '7424648048074181931';
const cdn = 'https://v16-webapp-prime.tiktok.com/video/tos/example/';
const downloadAddr = `${cdn}tiktok-download/?mime_type=video_mp4`;

function sources(cleanUrls = [], regularUrls = []) {
  return { cleanUrls, regularUrls };
}

function wrapVideo(video = {}, item = {}) {
  return {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        statusCode: 0,
        itemInfo: { itemStruct: { id: postId, privateItem: false, video: { downloadAddr, ...video }, ...item } }
      }
    }
  };
}

function variant(quality, bitrate, urls, additional = {}) {
  return { Format: 'mp4', Bitrate: bitrate, PlayAddr: { Width: quality, Height: quality * 16 / 9, UrlList: urls }, ...additional };
}

test('recognizes TikTok watch pages and page-owned blob URLs', () => {
  const post = { username: 'creator.name', id: postId, path: `/@creator.name/video/${postId}` };
  assert.deepEqual(getTikTokPost(`https://www.tiktok.com${post.path}?is_from_webapp=1`), post);
  assert.deepEqual(getTikTokPost(post.path), post);
  assert.equal(getTikTokPost(`https://www.tiktok.com.evil.example${post.path}`), null);
  assert.equal(getTikTokPost(`https://user@www.tiktok.com${post.path}`), null);
  assert.equal(getTikTokPost(`/@creator.name/photo/${postId}`), null);
  assert.equal(getTikTokPost('/foryou'), null);

  const uuid = '62f94984-44ce-11ef-b002-325096b39f47';
  assert.equal(isTikTokBlobUrl(`blob:https://www.tiktok.com/${uuid}`), true);
  assert.equal(isTikTokBlobUrl(`blob:https://www.tiktok.com.evil.example/${uuid}`), false);
  assert.equal(isTikTokBlobUrl(`https://www.tiktok.com/${uuid}`), false);
});

test('recognizes feed routes and pairs a feed player ID with its TikTok author', () => {
  assert.equal(isTikTokFeed('https://www.tiktok.com/?lang=en'), true);
  assert.equal(isTikTokFeed('/foryou'), true);
  assert.equal(isTikTokFeed('/following/'), true);
  assert.equal(isTikTokFeed('https://www.tiktok.com.evil.example/foryou'), false);
  assert.equal(isTikTokFeed(`/@creator.name/video/${postId}`), false);
  assert.equal(isTikTokFeed('/discover'), false);

  const post = { username: 'creator.name', id: postId, path: `/@creator.name/video/${postId}` };
  const player = `xgwrapper-0-${postId}`;
  assert.deepEqual(getTikTokFeedPost(player, 'https://www.tiktok.com/@creator.name?lang=en'), post);
  assert.equal(getTikTokFeedPost('xgwrapper-0-unloaded', '/@creator.name'), null);
  assert.equal(getTikTokFeedPost(player, 'https://example.com/@creator.name'), null);
  assert.equal(getTikTokFeedPost(player, post.path), null);
});

test('uses only the matching feed item even when the native save action is absent', () => {
  const otherId = '7705736998522227988';
  const playAddr = `${cdn}feed-playback`;
  const data = { __DEFAULT_SCOPE__: { 'webapp.foryou.video': { statusCode: 0, itemList: [
    { id: otherId, privateItem: false, author: { uniqueId: 'neighbor' }, video: { downloadAddr } },
    { id: postId, privateItem: false, author: { uniqueId: 'creator' }, video: { playAddr } }
  ] } } };
  assert.deepEqual(getTikTokVideoSources(data, postId, 'creator'), sources([playAddr]));
  assert.equal(getTikTokVideoSources(data, postId, 'neighbor'), null);
  assert.equal(getTikTokVideoSources(data, '7699013035419012373', 'creator'), null);
  assert.deepEqual(getTikTokVideoSources(data, otherId, 'neighbor'), sources([], [downloadAddr]));
});

test('recognizes signed feed assets and keeps TikTok logo-service files for fallback', () => {
  const signature = '0123456789abcdef0123456789abcdef/abcdef01';
  const play = `https://v16-webapp.tiktok.com/${signature}/video/tos/example/play/?mime_type=video_mp4`;
  const marked = `https://webapp-sg.tiktok.com/${signature}/kmoat/mps/logo/v2/r/p/example/mp4/main.mp4?logo_type=tiktok`;
  const data = wrapVideo({
    downloadAddr: marked,
    playAddr: play,
    bitrateInfo: [variant(1440, 1, [marked, `${play}&logo_type=tiktok`, play])]
  });
  assert.deepEqual(getTikTokVideoSources(data, postId), sources([play], [marked, `${play}&logo_type=tiktok`]));
  const same = play.replace('/play/', '/same/');
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ downloadAddr: `${cdn}same`, playAddr: same }), postId),
    sources([], [`${cdn}same`, same]));
});

test('ranks complete renditions by resolution and bitrate, keeping mirrors in order', () => {
  const low = `${cdn}low`;
  const high = `${cdn}high`;
  const best = `${cdn}best`;
  const bestMirror = best.replace('v16-', 'v19-');
  const data = wrapVideo({
    width: 576,
    height: 1024,
    playAddr: low,
    bitrateInfo: [variant(576, 910000, [low]), variant(1080, 400000, [high]), variant(1080, 550000, [best, bestMirror])]
  });
  assert.deepEqual(getTikTokVideoSources(data, postId), sources([best, bestMirror, high, low], [downloadAddr]));
});

test('keeps marked files as fallbacks and rejects partial or unrelated assets', () => {
  const mirror = downloadAddr.replace('v16-', 'v19-').replace('mime_type=video_mp4', 'token=new');
  const clean = `${cdn}clean`;
  const data = wrapVideo({
    playAddr: downloadAddr,
    PlayAddrStruct: { UrlList: [mirror, clean] },
    bitrateInfo: [
      variant(1080, 600000, [`${cdn}marked`], { has_watermark: true }),
      variant(1080, 600000, [
        mirror, `${cdn}marked?watermark=1`, `${cdn}marked?logo_name=tiktok`, `${cdn}part?range=0-20`,
        `${cdn}playlist.m3u8`, `${cdn}audio?mime_type=audio_mp4`, `${cdn}piece?bytestart=0`,
        `https://v16.tiktokcdn.com.evil.example/video/tos/example/other`
      ])
    ]
  });
  assert.deepEqual(getTikTokVideoSources(data, postId), sources([clean], [
    downloadAddr, `${cdn}marked`, mirror, `${cdn}marked?watermark=1`, `${cdn}marked?logo_name=tiktok`
  ]));
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr: mirror }), postId), sources([], [downloadAddr, mirror]));
});

test('uses public playback when TikTok Save is missing or disabled', () => {
  const playAddr = `${cdn}clean`;
  assert.equal(getTikTokVideoSources(wrapVideo({ playAddr }), '6718335390845095173'), null);
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr, downloadAddr: '' }), postId), sources([playAddr]));
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr }, { item_control: { can_download: false } }), postId),
    sources([playAddr], [downloadAddr]));
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr }, { privateItem: true }), postId), { ...sources(), blocked: true });
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr }, { imagePost: {} }), postId), { ...sources(), blocked: true });
  assert.deepEqual(getTikTokVideoSources(wrapVideo({ playAddr, PlayAddrStruct: { has_watermark: true } }), postId),
    sources([], [downloadAddr, playAddr]));
});

test('keeps the original regular fallback if refreshed post data only has playback URLs', () => {
  const loaded = sources([`${cdn}old`, `${cdn}changed`], [downloadAddr]);
  const fresh = sources([`${cdn}new`, `${cdn}old`], [`${cdn}changed`]);
  assert.deepEqual(mergeTikTokVideoSources(sources(fresh.cleanUrls), loaded),
    sources([`${cdn}new`, `${cdn}old`, `${cdn}changed`], [downloadAddr]));
  assert.deepEqual(mergeTikTokVideoSources(fresh, loaded),
    sources([`${cdn}new`, `${cdn}old`], [`${cdn}changed`, downloadAddr]));
});

test('does not reuse the loaded URLs when a refreshed post is unavailable', () => {
  const loaded = getTikTokVideoSources(wrapVideo({ playAddr: `${cdn}clean` }), postId);
  const fresh = getTikTokVideoSources(wrapVideo({}, { privateItem: true }), postId);
  assert.deepEqual(mergeTikTokVideoSources(fresh, loaded), { ...sources(), blocked: true });
  assert.equal(mergeTikTokVideoSources(null, loaded), loaded);
});

test('leaves incomplete hydration eligible for a fresh post lookup', () => {
  assert.equal(getTikTokVideoSources(wrapVideo({}, { video: undefined }), postId), null);
  assert.equal(getTikTokVideoSources(wrapVideo({ playAddr: `${cdn}clean` }, { privateItem: undefined }), postId), null);
});

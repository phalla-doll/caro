'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { findPublicReel, getFeedReelShortcode, getReelShortcode, getReelVideoUrl } = require('../src/instagram-reels.js');

const videoUrl = 'https://instagram.example.fna.fbcdn.net/o1/video.mp4?oh=signed&oe=expires';
const publicReel = {
  code: 'D-example_1',
  product_type: 'clips',
  user: { username: 'example.creator', is_private: false },
  video_versions: [{ url: videoUrl }]
};

test('recognizes individual Reel URLs and rejects other Instagram surfaces and hosts', () => {
  assert.equal(getReelShortcode('https://www.instagram.com/reel/D-example_1/?igsh=tracking'), publicReel.code);
  assert.equal(getReelShortcode('https://www.instagram.com/example.creator/reel/D-example_1/'), publicReel.code);
  assert.equal(getReelShortcode('/reels/D-example_1/'), publicReel.code);
  for (const url of [
    'https://www.instagram.com/reels/',
    'https://www.instagram.com/p/D-example_1/',
    'https://www.instagram.com/reel/D-example_1/comments/',
    'https://www.instagram.com.example.org/reel/D-example_1/',
    'http://www.instagram.com/reel/D-example_1/'
  ]) {
    assert.equal(getReelShortcode(url), null, url);
  }
});

test('matches a feed card with a post timestamp to the Reel link for that same card', () => {
  assert.equal(getFeedReelShortcode('/p/D-example_1/', ['/reels/D-example_1/']), publicReel.code);
  assert.equal(getFeedReelShortcode('/reel/D-example_1/', []), publicReel.code);
  assert.equal(getFeedReelShortcode('/p/D-example_1/', ['/reels/another/']), null);
  assert.equal(getFeedReelShortcode('/p/D-example_1/', []), null);
  assert.equal(getFeedReelShortcode('https://example.com/p/D-example_1/', ['/reels/D-example_1/']), null);
});

test('selects a complete progressive MP4 for the current public Reel', () => {
  const largerUrl = 'https://scontent.cdninstagram.com/video/large.mp4?sig=unchanged';
  const data = {
    xig_polaris_media: {
      if_not_gated_logged_out: {
        ...publicReel,
        video_versions: [
          { url: videoUrl, width: 360, height: 640 },
          { url: largerUrl, width: 720, height: 1280 },
          { url: videoUrl + '&bytestart=0&byteend=42', width: 1080, height: 1920 },
          { url: 'blob:https://www.instagram.com/video', width: 1080, height: 1920 }
        ]
      }
    },
    related: { ...publicReel, code: 'DifferentReel' }
  };
  assert.deepEqual(findPublicReel(data, publicReel.code), {
    shortcode: publicReel.code,
    username: 'example.creator',
    videoUrls: [largerUrl, videoUrl],
    downloadAllowed: null
  });
  assert.equal(findPublicReel(data, 'MissingReel'), null);
});

test('ranks progressive rendition tags and uses bitrate to break resolution ties', () => {
  const withTag = (name, resolution) => {
    const encoding = { vencode_tag: `xpv_progressive.INSTAGRAM.CLIPS.C3.${resolution}.dash_baseline_1_v1` };
    return `https://scontent.cdninstagram.com/${name}.mp4?efg=${Buffer.from(JSON.stringify(encoding)).toString('base64url')}`;
  };
  const low = withTag('low', 720);
  const high = withTag('high', 1280);
  const best = withTag('best', 1280);
  const reel = { ...publicReel, video_versions: [
    { url: low, bitrate: 4000000 },
    { url: high, bitrate: 1000000 },
    { url: best, bitrate: 2400000 },
    { url: best, bitrate: 2400000 }
  ] };
  assert.deepEqual(findPublicReel(reel, publicReel.code).videoUrls, [best, high, low]);
});

test('distinguishes known download restrictions from missing permission data', () => {
  assert.equal(findPublicReel({ ...publicReel, viewer_can_download: true }, publicReel.code).downloadAllowed, true);
  assert.equal(findPublicReel({
    ...publicReel,
    viewer_can_download: true,
    is_downloadable: false
  }, publicReel.code).downloadAllowed, false);
  assert.equal(findPublicReel({ ...publicReel, user: { is_private: true } }, publicReel.code), null);
  assert.equal(findPublicReel({ ...publicReel, user: {} }, publicReel.code), null);
});

test('accepts signed Instagram CDN MP4 URLs and rejects partial or unrelated media', () => {
  assert.equal(getReelVideoUrl(videoUrl), videoUrl);
  for (const url of [
    videoUrl + '&byteend=1024',
    videoUrl.replace('.mp4', '.mpd'),
    videoUrl.replace('https:', 'http:'),
    videoUrl.replace('.fbcdn.net', '.fbcdn.net.example.org'),
    'https://user:pass@scontent.cdninstagram.com/video.mp4',
    'https://scontent.cdninstagram.com:8443/video.mp4',
    'data:video/mp4,test'
  ]) {
    assert.equal(getReelVideoUrl(url), null, url);
  }
});

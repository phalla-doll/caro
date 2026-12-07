'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const photos = require('../src/instagram-photos.js');
const { findPublicPhotoPost, getPhotoPostShortcode } = photos;

const origin = 'https://www.instagram.com';
const shortcode = 'D-post_1';
const user = { username: 'test.creator', is_private: false };
const first = 'https://scontent.cdninstagram.com/v/image.jpg?oh=signed&oe=expires';
const second = 'https://instagram.example.fna.fbcdn.net/v/other.webp?sig=untouched';
const photo = (candidates) => ({ media_type: 1, image_versions2: { candidates } });
const post = { code: shortcode, user, ...photo([{ url: first }]) };

test('matches the public photo post by shortcode and keeps the best valid candidates', () => {
  const url = `${origin}/${user.username}/p/${shortcode}/?img_index=3`;
  assert.equal(getPhotoPostShortcode(url), shortcode);
  assert.equal(getPhotoPostShortcode(`${origin}/p/${shortcode}/c/123/`), null);
  assert.equal(getPhotoPostShortcode(`https://www.instagram.com.example.org/p/${shortcode}/`), null);

  const media = { ...post, ...photo([
    { url: first, width: 480, height: 480 },
    { url: second, width: 1440, height: 1080 },
    { url: second },
    { url: `${first}&bytestart=0`, width: 2000, height: 2000 },
    { url: 'https://cdninstagram.com.example.org/photo.jpg', width: 2000, height: 2000 }
  ]) };
  const data = { target: media, related: { ...post, code: 'DifferentPost' } };
  assert.deepEqual(findPublicPhotoPost(data, shortcode), {
    shortcode, username: user.username, slideCount: 1, slides: [{ index: 1, urls: [second, first] }]
  });
  assert.equal(findPublicPhotoPost({ ...post, user: { ...user, is_private: true } }, shortcode), null);
  assert.equal(findPublicPhotoPost({ ...post, user: {} }, shortcode), null);
  assert.equal(findPublicPhotoPost({ ...post, viewer_can_download: false }, shortcode), null);
});

test('keeps photo slide positions, skips video thumbnails, and rejects incomplete carousels', () => {
  const items = [photo([{ url: first }, { url: second }]), { ...photo([{ url: first }]), media_type: 2 }, photo([{ url: second }])];
  const carousel = { ...post, media_type: 8, carousel_media_count: 3, carousel_media: items };
  assert.deepEqual(findPublicPhotoPost(carousel, shortcode)?.slides, [
    { index: 1, urls: [first, second] }, { index: 3, urls: [second] }
  ]);
  assert.equal(findPublicPhotoPost({ ...carousel, carousel_media: items.slice(0, 2) }, shortcode), null);
  assert.equal(findPublicPhotoPost({ ...carousel, carousel_media: [...items.slice(0, 2), photo([])] }, shortcode), null);
  assert.equal(findPublicPhotoPost({ ...post, media_type: 2 }, shortcode), null);
});

function openWorker({ enabled = true, states = [] } = {}) {
  let receiveMessage;
  let determineFilename;
  const downloads = [];
  const event = { addListener() {} };
  vm.runInNewContext(readFileSync(require.resolve('../src/background.js'), 'utf8').replace(/^import .+;$/gm, ''), {
    CaroInstagramReels: require('../src/instagram-reels.js'),
    CaroInstagramPhotos: photos,
    CaroTikTokVideos: require('../src/tiktok-videos.js'),
    setTimeout() {}, clearTimeout() {},
    chrome: {
      downloads: {
        onDeterminingFilename: { addListener(listener) { determineFilename = listener; } }, onChanged: event,
        download(options, callback) { downloads.push(options); callback(downloads.length); },
        async search({ id }) { return [{ state: states[id - 1] || 'complete' }]; }
      },
      tabs: { onRemoved: event },
      storage: { local: { async get() { return { instagramPhotosEnabled: enabled }; } } },
      runtime: { id: 'caro', onMessage: { addListener(listener) { receiveMessage = listener; } } }
    }
  });
  return {
    downloads,
    suggestFilename(url) {
      let filename;
      determineFilename({ url, byExtensionId: 'caro' }, (suggestion) => { filename = suggestion.filename; });
      return filename;
    },
    save(slideCount, files, sender = { origin, frameId: 0 }) {
      return new Promise((resolve) => receiveMessage({
        type: 'CARO_SAVE_INSTAGRAM_PHOTOS', post: { shortcode, username: user.username, slideCount, files }
      }, sender, resolve));
    }
  };
}

const firstFile = { index: 1, url: first, mime: 'image/jpeg' };
const thirdFile = { index: 3, url: second, mime: 'image/webp' };

test('saves a single file directly and reports the successful slide indexes for a partial failure', async () => {
  const worker = openWorker({ states: ['complete', 'complete', 'interrupted'] });
  assert.equal((await worker.save(1, [firstFile])).complete, true);
  const result = await worker.save(3, [thirdFile, firstFile]);
  assert.equal(result.ok, false);
  assert.deepEqual([...result.startedIndexes], [1]);
  assert.equal((await worker.save(3, [thirdFile])).complete, true);
  assert.deepEqual(worker.downloads.map(({ filename }) => filename), [
    `Instagram_Photos/${user.username}/${shortcode}.jpg`,
    `Instagram_Photos/${user.username}/${shortcode}/01.jpg`,
    `Instagram_Photos/${user.username}/${shortcode}/03.webp`,
    `Instagram_Photos/${user.username}/${shortcode}/03.webp`
  ]);
});

test('rejects malformed photo batches, other senders, and disabled downloads', async () => {
  const worker = openWorker({ enabled: false });
  assert.match((await worker.save(1, [firstFile])).error, /settings/);
  assert.match((await worker.save(1, [firstFile], { origin, frameId: 1 })).error, /verified/);
  assert.match((await worker.save(2, [firstFile, firstFile])).error, /verified/);
  assert.match((await worker.save(1, [{ ...firstFile, url: 'https://example.org/photo.jpg' }])).error, /verified/);
  assert.match((await worker.save(1, [{ ...firstFile, mime: 'text/html' }])).error, /verified/);
  assert.equal(worker.downloads.length, 0);
});

test('keeps separate filenames when two slides share a CDN URL', async () => {
  const worker = openWorker();
  assert.equal((await worker.save(2, [firstFile, { ...firstFile, index: 2 }])).complete, true);
  assert.equal(worker.suggestFilename(first), `Instagram_Photos/${user.username}/${shortcode}/01.jpg`);
  assert.equal(worker.suggestFilename(first), `Instagram_Photos/${user.username}/${shortcode}/02.jpg`);
});

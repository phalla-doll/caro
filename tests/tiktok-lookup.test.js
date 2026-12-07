'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { setImmediate } = require('node:timers/promises');
const vm = require('node:vm');
const reels = require('../src/instagram-reels.js');
const photos = require('../src/instagram-photos.js');
const videos = require('../src/tiktok-videos.js');

const postPath = '/@creator/video/7709389285161585951';
const token = '62f94984-44ce-41ef-b002-325096b39f47';
const origin = 'https://www.tiktok.com';
const feed = { frameId: 0, origin, url: `${origin}/foryou`, tab: { id: 1, windowId: 5, active: true } };

function openLookupWorker({ helperActive = true } = {}) {
  let receiveMessage;
  let finishCreate;
  const updates = [];
  const removals = [];
  const creations = [];
  const createResult = new Promise((resolve) => { finishCreate = resolve; });
  const unusedEvent = { addListener() {} };
  const chrome = {
    runtime: { onMessage: { addListener(listener) { receiveMessage = listener; } } },
    downloads: { onDeterminingFilename: unusedEvent, onChanged: unusedEvent },
    tabs: {
      onRemoved: unusedEvent,
      create(options) { creations.push(options); return createResult; },
      async get(id) { return { id, active: helperActive }; },
      async update(id, options) { updates.push({ id, ...options }); },
      async remove(id) { removals.push(id); }
    }
  };
  const source = readFileSync(require.resolve('../src/background.js'), 'utf8').replace(/^import .+;$/gm, '');
  vm.runInNewContext(source, {
    chrome, CaroInstagramReels: reels, CaroInstagramPhotos: photos, CaroTikTokVideos: videos,
    setTimeout() {}, clearTimeout() {}
  });

  return {
    start(sender = feed) {
      return new Promise((resolve) => {
        assert.equal(receiveMessage({ type: 'CARO_RESOLVE_TIKTOK', postPath, token }, sender, resolve), true);
      });
    },
    receiveMessage, finishCreate, creations, updates, removals
  };
}

test('an early TikTok helper response closes its tab exactly once', async () => {
  const worker = openLookupWorker();
  const result = worker.start();
  const sources = { cleanUrls: ['example.mp4'], regularUrls: [] };
  worker.receiveMessage({ type: 'CARO_TIKTOK_PAGE_SOURCES', token, sources },
    { ...feed, url: `${origin}${postPath}#caro-tiktok=${token}`, tab: { id: 2 } });
  worker.finishCreate({ id: 2 });

  assert.equal((await result).sources, sources);
  assert.deepEqual(worker.removals, [2]);
  assert.deepEqual(worker.updates, [{ id: 1, active: true }]);
});

test('cancelling a lookup closes a late-created helper without taking focus', async () => {
  const worker = openLookupWorker({ helperActive: false });
  const sender = { ...feed, tab: { ...feed.tab, active: false } };
  const result = worker.start(sender);
  worker.receiveMessage({ type: 'CARO_CANCEL_TIKTOK_LOOKUP', token }, sender);
  worker.finishCreate({ id: 2 });

  assert.equal((await result).sources, null);
  await setImmediate();
  assert.equal(worker.creations[0].active, false);
  assert.deepEqual(worker.removals, [2]);
  assert.deepEqual(worker.updates, []);
});

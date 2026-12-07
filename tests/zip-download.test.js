'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { setImmediate } = require('node:timers/promises');
const vm = require('node:vm');
const reels = require('../src/instagram-reels.js');
const photos = require('../src/instagram-photos.js');
const videos = require('../src/tiktok-videos.js');

const workerSource = readFileSync(require.resolve('../src/background.js'), 'utf8').replace(/^import .+;$/gm, '');

function createBrowser() {
  const builds = [];
  const revoked = [];
  const storage = {};
  let documentOpen = false;
  let closeCount = 0;
  let receiveMessage;
  let downloadChanged;
  let nextDownloadId = 50;
  const event = { addListener() {} };
  const chrome = {
    storage: {
      local: {
        async get(defaults) { return { ...defaults, settings: { downloadMode: 'zip', syncMode: 'local' } }; },
        async set() {}
      },
      session: {
        async get(defaults) { return { ...defaults, ...storage }; },
        async set(values) { Object.assign(storage, structuredClone(values)); }
      }
    },
    downloads: {
      onDeterminingFilename: event,
      onChanged: { addListener(callback) { downloadChanged = callback; } },
      download(_options, callback) { callback(nextDownloadId++); },
      async search() { return [{ state: browser.downloadState }]; }
    },
    offscreen: {
      async hasDocument() { return documentOpen; },
      async createDocument() {
        assert.equal(documentOpen, false);
        documentOpen = true;
      },
      async closeDocument() {
        assert.equal(documentOpen, true);
        documentOpen = false;
        closeCount++;
      }
    },
    tabs: { onRemoved: event, async sendMessage() {} },
    runtime: {
      onMessage: { addListener(callback) { receiveMessage = callback; } },
      async sendMessage(message) {
        assert.equal(documentOpen, true);
        if (message.type === 'CARO_BUILD_ZIP') {
          return new Promise((resolve) => builds.push({ postId: message.postId, resolve }));
        }
        revoked.push(message.blobUrl);
      }
    }
  };
  const browser = {
    builds,
    revoked,
    downloadState: 'complete',
    get closeCount() { return closeCount; },
    startWorker() {
      vm.runInNewContext(workerSource, {
        chrome, CaroInstagramReels: reels, CaroInstagramPhotos: photos, CaroTikTokVideos: videos, setTimeout() {}
      });
    },
    save(postId) {
      const payload = { postId, slideCount: 1, slides: [{ index: 1, url: 'https://pbs.twimg.com/example.jpg' }] };
      return new Promise((resolve) => {
        assert.equal(receiveMessage({ type: 'CARO_SAVE_POST', payload }, { tab: { url: 'https://x.com/home' } }, resolve), true);
      });
    },
    completeDownload(id) {
      downloadChanged({ id, state: { current: 'complete' } });
    }
  };
  browser.startWorker();
  return browser;
}

test('ZIP builds run one at a time and a failed build leaves the queue usable', async () => {
  const browser = createBrowser();
  const first = browser.save('100');
  const second = browser.save('200');
  await setImmediate();
  assert.deepEqual(browser.builds.map(({ postId }) => postId), ['100']);
  browser.builds[0].resolve({ ok: false, error: 'Slide failed' });
  assert.equal((await first).error, 'Slide failed');
  await setImmediate();
  assert.deepEqual(browser.builds.map(({ postId }) => postId), ['100', '200']);
  assert.equal(browser.closeCount, 0);

  browser.builds[1].resolve({ ok: true, blobUrl: 'blob:second-zip' });
  assert.equal((await second).ok, true);
  await setImmediate();
  assert.deepEqual(browser.revoked, ['blob:second-zip']);
  assert.equal(browser.closeCount, 1);
});

test('a fresh worker cleans up a ZIP download that was already in progress', async () => {
  const browser = createBrowser();
  browser.downloadState = 'in_progress';
  const result = browser.save('100');
  await setImmediate();
  browser.builds[0].resolve({ ok: true, blobUrl: 'blob:pending-zip' });
  assert.equal((await result).ok, true);
  assert.equal(browser.closeCount, 0);

  browser.startWorker();
  browser.completeDownload(50);
  await setImmediate();
  assert.deepEqual(browser.revoked, ['blob:pending-zip']);
  assert.equal(browser.closeCount, 1);
});

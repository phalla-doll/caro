'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createZipUint8Array } = require('../src/zip-store.js');

test('createZipUint8Array builds a valid STORE archive verified by system unzip', () => {
  const binarySlide = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const metadataJson = JSON.stringify({ postId: '123', caption: 'hello 🌍' }, null, 2);

  const zipBytes = createZipUint8Array([
    { name: '01.jpg', data: binarySlide },
    { name: 'metadata.json', data: metadataJson }
  ]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caro-zip-test-'));
  const zipPath = path.join(tmpDir, 'test.zip');

  try {
    fs.writeFileSync(zipPath, zipBytes);

    // Verify archive integrity with unzip -t
    const testOutput = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
    assert.match(testOutput, /No errors detected/);

    // Verify exact extracted bytes & UTF-8 text
    const extractedMeta = execFileSync('unzip', ['-p', zipPath, 'metadata.json'], { encoding: 'utf8' });
    assert.equal(extractedMeta, metadataJson);

    const extractedBin = execFileSync('unzip', ['-p', zipPath, '01.jpg']);
    assert.deepEqual(new Uint8Array(extractedBin), binarySlide);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

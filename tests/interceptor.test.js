'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { setImmediate } = require('node:timers/promises');
const vm = require('node:vm');
const parser = require('../src/graphql-parser.js');

test('forwards quote references from fetch responses that contain no media', async () => {
  const responses = [
    { data: { rest_id: '10', legacy: { quoted_status_id_str: '11' } } },
    {
      data: {
        rest_id: '20',
        legacy: {},
        quoted_status_result: { result: { rest_id: '21', legacy: {} } }
      }
    }
  ];
  const messages = [];
  let responseIndex = 0;
  const window = {
    location: { hostname: 'x.com', origin: 'https://x.com' },
    CaroParser: parser,
    fetch: async () => new Response(JSON.stringify(responses[responseIndex++])),
    requestIdleCallback(callback) {
      callback();
    },
    postMessage(message) {
      messages.push(message);
    }
  };

  const interceptor = readFileSync(require.resolve('../src/interceptor.js'), 'utf8');
  vm.runInNewContext(interceptor, { window, XMLHttpRequest: class {} });

  for (const response of responses) {
    const interceptedResponse = await window.fetch('/i/api/graphql/timeline');
    assert.deepEqual(await interceptedResponse.json(), response);
  }
  await setImmediate();

  assert.equal(messages.length, 2);
  assert.ok(messages.every((message) => message.type === 'CARO_PAYLOADS' && message.payloads.length === 0));
  assert.deepEqual(messages.map((message) => message.quoteLinks), [{ 10: '11' }, { 20: '21' }]);
});

const test = require('node:test');
const assert = require('node:assert/strict');

const { interpretHandshakeResult } = require('../miniprogram/utils/handshake-result');

test('a cloud handshake success is shown in Beijing time', () => {
  const result = interpretHandshakeResult({
    ok: true,
    data: {
      service: 'api',
      handshakeAt: '2026-12-24T14:30:00.000Z'
    }
  });

  assert.deepEqual(result, { ok: true, handshakeAt: '2026-12-24 22:30' });
});

test('a readable cloud error is passed through to the page', () => {
  const result = interpretHandshakeResult({
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });

  assert.deepEqual(result, { ok: false, message: '服务暂时不可用，请稍后重试。' });
});

test('missing or malformed payloads get a fallback message instead of a crash', () => {
  for (const payload of [
    undefined,
    null,
    {},
    { ok: true },
    { ok: true, data: {} },
    { ok: true, data: { handshakeAt: '' } },
    { ok: false, error: {} }
  ]) {
    assert.deepEqual(interpretHandshakeResult(payload), {
      ok: false,
      message: '云端没有返回预期的握手结果，请稍后重试。'
    });
  }
});

test('an unparseable timestamp from an unexpected cloud response is still displayed verbatim', () => {
  const result = interpretHandshakeResult({
    ok: true,
    data: { handshakeAt: 'just now' }
  });

  assert.deepEqual(result, { ok: true, handshakeAt: 'just now' });
});

const test = require('node:test');
const assert = require('node:assert/strict');

const { createApiHandler } = require('../cloudfunctions/api/handler');

function createFakeRepository() {
  const saves = [];
  return {
    saves,
    async saveHandshake(handshakeAt) {
      saves.push(handshakeAt);
    }
  };
}

test('handshake persists one meta handshake with the injected UTC clock and returns it', async () => {
  const repository = createFakeRepository();
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-12-24T14:30:00.000Z')
  });

  const result = await api.handle({ action: 'handshake' });

  assert.deepEqual(result, {
    ok: true,
    data: {
      service: 'api',
      handshakeAt: '2026-12-24T14:30:00.000Z'
    }
  });
  assert.deepEqual(repository.saves, ['2026-12-24T14:30:00.000Z']);
});

test('each handshake uses a fresh timestamp and writes again', async () => {
  const repository = createFakeRepository();
  const times = [
    new Date('2026-12-24T14:30:00.000Z'),
    new Date('2026-12-24T14:31:00.000Z')
  ];
  let call = 0;
  const api = createApiHandler({ repository, now: () => times[call++] });

  const first = await api.handle({ action: 'handshake' });
  const second = await api.handle({ action: 'handshake' });

  assert.equal(first.data.handshakeAt, '2026-12-24T14:30:00.000Z');
  assert.equal(second.data.handshakeAt, '2026-12-24T14:31:00.000Z');
  assert.deepEqual(repository.saves, [
    '2026-12-24T14:30:00.000Z',
    '2026-12-24T14:31:00.000Z'
  ]);
});

test('unknown or missing actions are rejected without writing', async () => {
  const repository = createFakeRepository();
  const api = createApiHandler({ repository });

  for (const event of [{ action: 'unknown' }, {}, null, undefined]) {
    const result = await api.handle(event);
    assert.deepEqual(result, {
      ok: false,
      error: {
        code: 'UNKNOWN_ACTION',
        message: '不支持的接口操作。'
      }
    });
  }
  assert.deepEqual(repository.saves, []);
});

test('a repository failure becomes a readable INTERNAL_ERROR instead of throwing', async () => {
  const errors = [];
  const api = createApiHandler({
    repository: {
      async saveHandshake() {
        throw new Error('database unavailable');
      }
    },
    now: () => new Date('2026-12-24T14:30:00.000Z'),
    logger: { error: (...args) => errors.push(args) }
  });

  const result = await api.handle({ action: 'handshake' });

  assert.deepEqual(result, {
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: '服务暂时不可用，请稍后重试。'
    }
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0][1].message, /database unavailable/);
});

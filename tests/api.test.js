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

function createTodayRepository(overrides) {
  const calls = { days: [], subjectIds: [], status: 0 };
  const repository = {
    async saveHandshake() {},
    async listEpisodesForDay(dayKey) {
      calls.days.push(dayKey);
      return [
        { id: 'e1', subjectId: '101', number: 1, displayDateKey: dayKey, airTimeUtc: '2026-10-06T13:00:00.000Z' },
        { id: 'e2', subjectId: '101', number: 2, displayDateKey: dayKey, airTimeUtc: null },
        { id: 'e3', subjectId: '102', number: 3, displayDateKey: dayKey, airTimeUtc: '2026-10-06T09:30:00.000Z' }
      ];
    },
    async getSubjectsByIds(ids) {
      calls.subjectIds.push(ids);
      return [
        { id: '101', displayName: '夜之测试', name: '夜のテスト', coverUrl: 'https://img.example/101.jpg', isAiring: true, airingStatus: 'airing' },
        { id: '102', displayName: '深夜放送', name: '深夜放送', coverUrl: '', isAiring: true, airingStatus: 'airing' }
      ];
    },
    async getSyncStatus() {
      calls.status += 1;
      return {
        status: 'error', lastAttemptAt: '2026-10-06T04:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z',
        message: 'internal details', summary: { includedSubjects: 2 }
      };
    },
    ...(overrides || {})
  };
  return { repository, calls };
}

test('getToday reads the Beijing day, joins subjects once, sorts the view and exposes only public sync fields', async () => {
  const { repository, calls } = createTodayRepository();
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await api.handle({ action: 'getToday' });

  assert.equal(result.ok, true);
  assert.equal(result.data.dateKey, '2026-10-06');
  assert.equal(result.data.dateLabel, '10月6日 · 周二');
  assert.deepEqual(calls.days, ['2026-10-06']);
  assert.deepEqual(calls.subjectIds, [['101', '102']], 'duplicate subject ids are requested once');
  assert.deepEqual(result.data.items.map((item) => [item.id, item.timeText, item.isTimeUnknown]), [
    ['e3', '17:30', false],
    ['e1', '21:00', false],
    ['e2', '具体时刻未定', true]
  ]);
  assert.deepEqual(result.data.sync, {
    status: 'error', lastAttemptAt: '2026-10-06T04:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z'
  });
  assert.equal(Object.prototype.hasOwnProperty.call(result.data.sync, 'message'), false);
});

test('getToday on a Beijing-day rollover asks for the right day and handles an empty cache without querying subjects', async () => {
  const { repository, calls } = createTodayRepository({
    async listEpisodesForDay(dayKey) { calls.days.push(dayKey); return []; },
    async getSyncStatus() { return null; }
  });
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T16:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await api.handle({ action: 'getToday' });

  assert.equal(result.ok, true);
  assert.equal(result.data.dateKey, '2026-10-07');
  assert.deepEqual(result.data.items, []);
  assert.deepEqual(result.data.sync, { status: 'never', lastAttemptAt: null, lastSuccessAt: null });
  assert.deepEqual(calls.days, ['2026-10-07']);
  assert.deepEqual(calls.subjectIds, []);
});

test('getToday repository failures become readable INTERNAL_ERROR results', async () => {
  const errors = [];
  const { repository } = createTodayRepository({
    async listEpisodesForDay() { throw new Error('database unavailable'); }
  });
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error: (...args) => errors.push(args) }
  });

  const result = await api.handle({ action: 'getToday' });

  assert.deepEqual(result, {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(errors.length, 1);
});

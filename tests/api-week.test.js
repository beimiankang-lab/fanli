const test = require('node:test');
const assert = require('node:assert/strict');

const { createApiHandler } = require('../cloudfunctions/api/handler');

const WEEK_EPISODES = [
  { id: 'e1', subjectId: '101', number: 1, displayDateKey: '2026-10-05', airTimeUtc: '2026-10-05T16:30:00.000Z' },
  { id: 'e2', subjectId: '101', number: 2, displayDateKey: '2026-10-06', airTimeUtc: null },
  { id: 'e3', subjectId: '102', number: 3, displayDateKey: '', airTimeUtc: null }
];
const WEEK_SUBJECTS = [
  { id: '101', displayName: '周二夜番', coverUrl: 'https://img.example/101.jpg', isAiring: true, airingStatus: 'airing', airWeekday: 2 },
  { id: '102', displayName: '周日番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 7 }
];

function createWeekRepository(overrides) {
  const calls = { ranges: [], subjectIds: [], status: 0 };
  const repository = {
    async saveHandshake() {},
    async listEpisodesForRange(startKey, endKey) {
      calls.ranges.push([startKey, endKey]);
      return WEEK_EPISODES;
    },
    async getSubjectsByIds(ids) {
      calls.subjectIds.push(ids);
      return WEEK_SUBJECTS;
    },
    async getSyncStatus() {
      calls.status += 1;
      return {
        status: 'error',
        lastAttemptAt: '2026-10-06T04:00:00.000Z',
        lastSuccessAt: '2026-10-05T20:00:00.000Z',
        message: 'internal details',
        summary: { includedSubjects: 2 }
      };
    },
    ...(overrides || {})
  };
  return { repository, calls };
}

test('getWeek reads a padded date range, joins subjects once, groups by Beijing day and hides internal sync fields', async () => {
  const { repository, calls } = createWeekRepository();
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await api.handle({ action: 'getWeek' });

  assert.equal(result.ok, true);
  assert.equal(result.data.weekStart, '2026-10-05');
  assert.equal(result.data.weekEnd, '2026-10-11');
  assert.equal(result.data.prevWeekStart, '2026-09-28');
  assert.equal(result.data.nextWeekStart, '2026-10-12');
  assert.equal(result.data.todayKey, '2026-10-06');
  assert.equal(result.data.totalCount, 3);
  assert.equal(result.data.days.length, 7);
  assert.deepEqual(result.data.days.map((day) => day.count), [0, 2, 0, 0, 0, 0, 1]);
  assert.deepEqual(result.data.days[1].items.map((item) => item.id), ['e1', 'e2']);
  assert.deepEqual(result.data.days[1].items.map((item) => item.timeText), ['00:30', '具体时刻未定']);
  assert.equal(result.data.days[1].items[0].dateKey, '2026-10-06');
  assert.equal(result.data.days[6].items[0].id, 'e3');
  assert.equal(result.data.days[6].items[0].dateKey, '2026-10-11');
  assert.deepEqual(calls.ranges, [['2026-10-04', '2026-10-12']], 'one extra day on each side catches UTC/Beijing day rollover');
  assert.deepEqual(calls.subjectIds, [['101', '102']], 'duplicate subject ids are requested once');
  assert.deepEqual(result.data.sync, {
    status: 'error', lastAttemptAt: '2026-10-06T04:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z'
  });
  assert.equal(Object.prototype.hasOwnProperty.call(result.data.sync, 'message'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.data.sync, 'summary'), false);
});

test('getWeek normalizes any anchor date to its Monday and returns an honest empty week across New Year', async () => {
  const { repository, calls } = createWeekRepository();
  repository.listEpisodesForRange = async (startKey, endKey) => {
    calls.ranges.push([startKey, endKey]);
    return [];
  };
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await api.handle({ action: 'getWeek', weekStart: '2027-01-01' });

  assert.equal(result.ok, true);
  assert.equal(result.data.weekStart, '2026-12-28');
  assert.equal(result.data.weekEnd, '2027-01-03');
  assert.equal(result.data.prevWeekStart, '2026-12-21');
  assert.equal(result.data.nextWeekStart, '2027-01-04');
  assert.equal(result.data.rangeLabel, '2026年12月28日 – 2027年1月3日');
  assert.deepEqual(result.data.days.map((day) => day.dateKey), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'
  ]);
  assert.equal(result.data.totalCount, 0);
  assert.equal(result.data.days.some((day) => day.isToday), false);
  assert.deepEqual(calls.ranges, [['2026-12-27', '2027-01-04']]);
  assert.deepEqual(calls.subjectIds, [], 'an empty week never queries subjects');
});

test('getWeek uses a null sync as never-synced and tolerates an empty repository', async () => {
  const { repository } = createWeekRepository({
    async listEpisodesForRange() { return []; },
    async getSyncStatus() { return null; }
  });
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error() {} }
  });

  const result = await api.handle({ action: 'getWeek' });

  assert.equal(result.ok, true);
  assert.equal(result.data.totalCount, 0);
  assert.deepEqual(result.data.sync, { status: 'never', lastAttemptAt: null, lastSuccessAt: null });
});

test('getWeek rejects invalid weekStart values without touching the repository', async () => {
  const { repository, calls } = createWeekRepository();
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error() {} }
  });

  for (const weekStart of ['2026-02-30', '2026-10-6', 'not-a-date', '2026-13-01']) {
    const result = await api.handle({ action: 'getWeek', weekStart });
    assert.deepEqual(result, {
      ok: false,
      error: { code: 'INVALID_ARGUMENT', message: 'weekStart 需要 YYYY-MM-DD 格式的有效日期。' }
    }, `weekStart=${weekStart}`);
  }
  assert.deepEqual(calls.ranges, []);
  assert.deepEqual(calls.subjectIds, []);
});

test('getWeek repository failures become a readable INTERNAL_ERROR result', async () => {
  const errors = [];
  const { repository } = createWeekRepository({
    async listEpisodesForRange() { throw new Error('database unavailable'); }
  });
  const api = createApiHandler({
    repository,
    now: () => new Date('2026-10-06T04:00:00.000Z'),
    logger: { error: (...args) => errors.push(args) }
  });

  const result = await api.handle({ action: 'getWeek' });

  assert.deepEqual(result, {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0][1].message, /database unavailable/);
});

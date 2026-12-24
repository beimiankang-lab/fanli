const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSyncAiringHandler } = require('../cloudfunctions/syncAiring/handler');

const NOW = '2026-10-06T04:00:00.000Z';
const silentLogger = { warn() {}, error() {} };
const mediaSample = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'anilist-media.sample.json'), 'utf8'));

const calendar = [
  {
    weekday: { id: 1 },
    items: [
      { id: 101, name: 'PSYREN -サイレン-', air_weekday: 1 },
      { id: 202, name: '魔法少女育成計画 restart', air_weekday: 1 }
    ]
  }
];

const detailsById = {
  101: {
    id: 101, type: 2, name: 'PSYREN -サイレン-', name_cn: 'PSYREN -决战游戏-', platform: 'TV',
    meta_tags: ['日本', 'TV'], date: '2026-10-05', eps: 12,
    images: { large: 'https://img.example/psyren.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-28' }]
  },
  202: {
    id: 202, type: 2, name: '魔法少女育成計画 restart', name_cn: '魔法少女育成计划 restart', platform: 'TV',
    meta_tags: ['日本', 'TV'], date: '2026-10-05', eps: 12,
    images: { large: 'https://img.example/restart.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-21' }]
  }
};

const defaultEpisodes = {
  101: [{ id: 'psyren-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-05' }],
  202: [{ id: 'restart-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-05' }]
};

function createRepository(initialCommitted) {
  const state = {
    status: null,
    committed: initialCommitted || null,
    commits: 0,
    saves: [],
    cachedCalls: 0
  };
  const repository = {
    async getSyncStatus() { return state.status; },
    async commitAiringSnapshot(snapshot) { state.commits += 1; state.committed = snapshot; },
    async saveSyncStatus(record) { state.saves.push(record); state.status = record; },
    async getCachedPreciseTimes() {
      state.cachedCalls += 1;
      const cached = state.committed;
      if (!cached) return { episodes: [], subjects: [] };
      return {
        episodes: (cached.episodes || []).filter((episode) => episode.hasExactTime === true).map((episode) => ({
          id: episode.id, subjectId: episode.subjectId, number: episode.number, airTimeUtc: episode.airTimeUtc
        })),
        subjects: (cached.subjects || []).filter((subject) => subject.hasExactTime === true).map((subject) => ({
          id: subject.id, airTimeUtc: subject.airTimeUtc
        }))
      };
    }
  };
  return { repository, state };
}

function createBangumiSource(overrides) {
  const custom = overrides || {};
  const episodes = custom.episodesById || defaultEpisodes;
  const details = custom.detailsById || detailsById;
  return {
    async fetchCalendar() { return calendar; },
    async fetchSubject(id) { return details[id]; },
    async fetchEpisodes(id) { return episodes[id] || []; }
  };
}

function createPrecisionSource(behavior) {
  const calls = [];
  return {
    calls,
    async searchMedia(query) {
      calls.push(query);
      return behavior(query);
    }
  };
}

function createHandler(repository, dataSource, precisionSource, extra) {
  return createSyncAiringHandler({
    repository,
    dataSource,
    precisionSource,
    now: () => new Date(NOW),
    logger: silentLogger,
    ...(extra || {})
  });
}

test('matched AniList times are written as UTC, grouped by Beijing day, and reruns use cached times idempotently', async () => {
  const { repository, state } = createRepository(null);
  const precisionSource = createPrecisionSource(() => mediaSample);
  const handler = createHandler(repository, createBangumiSource(), precisionSource);

  const first = await handler.handle({ action: 'sync' });
  assert.equal(first.ok, true);
  assert.equal(first.data.status, 'ok');
  const summary = first.data.summary.preciseTimes;
  assert.equal(summary.provider, 'anilist');
  assert.equal(summary.restoredCachedEpisodes, 0);
  assert.equal(summary.attemptedSubjects, 2);
  assert.equal(summary.matchedSubjects, 2);
  assert.equal(summary.filledEpisodes, 2);
  assert.deepEqual(summary.noTimeSubjectIds, []);
  assert.deepEqual(summary.unmatchedSubjectIds, []);
  assert.deepEqual(summary.failedSubjects, []);
  assert.deepEqual(summary.skippedSubjectIds, []);
  assert.deepEqual(precisionSource.calls, ['PSYREN -サイレン-', '魔法少女育成計画 restart']);
  assert.equal(state.commits, 1);

  const committed = state.committed;
  const psyrenEpisode = committed.episodes.find((episode) => episode.id === 'psyren-e1');
  const restartEpisode = committed.episodes.find((episode) => episode.id === 'restart-e1');
  const psyrenSubject = committed.subjects.find((subject) => subject.id === '101');
  const restartSubject = committed.subjects.find((subject) => subject.id === '202');

  assert.equal(psyrenEpisode.airTimeUtc, '2026-10-05T14:00:00.000Z');
  assert.equal(psyrenEpisode.hasExactTime, true);
  assert.equal(psyrenEpisode.displayDateKey, '2026-10-05');
  assert.equal(restartEpisode.airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(restartEpisode.hasExactTime, true);
  assert.equal(restartEpisode.displayDateKey, '2026-10-06');
  assert.equal(psyrenSubject.airTimeUtc, '2026-10-05T14:00:00.000Z');
  assert.equal(psyrenSubject.hasExactTime, true);
  assert.equal(restartSubject.airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(restartSubject.hasExactTime, true);
  assert.equal(state.status.summary.preciseTimes.matchedSubjects, 2);

  const second = await handler.handle({ action: 'sync' });
  assert.equal(second.ok, true);
  assert.equal(state.commits, 2);
  assert.equal(state.cachedCalls, 2);
  assert.equal(precisionSource.calls.length, 2, 'subjects with restored exact times are not queried again');
  const secondSummary = second.data.summary.preciseTimes;
  assert.equal(secondSummary.restoredCachedEpisodes, 2);
  assert.equal(secondSummary.attemptedSubjects, 0);
  assert.equal(secondSummary.matchedSubjects, 0);
  assert.equal(secondSummary.filledEpisodes, 0);
  assert.equal(state.committed.episodes.find((episode) => episode.id === 'psyren-e1').airTimeUtc, '2026-10-05T14:00:00.000Z');
  assert.equal(state.committed.episodes.find((episode) => episode.id === 'restart-e1').airTimeUtc, '2026-10-05T17:00:00.000Z');
});

test('an AniList timeout for one subject still commits Bangumi data, fills other subjects, and leaves the failed one unknown', async () => {
  const { repository, state } = createRepository(null);
  const precisionSource = createPrecisionSource((query) => {
    if (query.indexOf('PSYREN') !== -1) {
      const error = new Error('AniList 请求超时');
      error.code = 'ANILIST_TIMEOUT';
      throw error;
    }
    return mediaSample;
  });
  const result = await createHandler(repository, createBangumiSource(), precisionSource).handle({});
  assert.equal(result.ok, true);
  assert.equal(state.commits, 1);
  const summary = result.data.summary.preciseTimes;
  assert.equal(summary.attemptedSubjects, 2);
  assert.equal(summary.matchedSubjects, 1);
  assert.equal(summary.filledEpisodes, 1);
  assert.deepEqual(summary.failedSubjects, [{ subjectId: '101', code: 'ANILIST_TIMEOUT' }]);
  assert.deepEqual(summary.skippedSubjectIds, []);
  const psyrenEpisode = state.committed.episodes.find((episode) => episode.id === 'psyren-e1');
  const restartEpisode = state.committed.episodes.find((episode) => episode.id === 'restart-e1');
  assert.equal(psyrenEpisode.airTimeUtc, null);
  assert.equal(psyrenEpisode.hasExactTime, false);
  assert.equal(state.committed.subjects.find((subject) => subject.id === '101').hasExactTime, false);
  assert.equal(restartEpisode.airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(state.status.status, 'ok');
  assert.equal(state.status.summary.preciseTimes.failedSubjects[0].code, 'ANILIST_TIMEOUT');
});

test('when AniList is entirely unavailable, Bangumi still commits, unknown times stay empty, and repeated failures trip the breaker', async () => {
  const { repository, state } = createRepository(null);
  const precisionSource = createPrecisionSource(() => {
    const error = new Error('network down');
    error.code = 'ANILIST_NETWORK_ERROR';
    throw error;
  });
  const result = await createHandler(repository, createBangumiSource(), precisionSource).handle({});
  assert.equal(result.ok, true);
  assert.equal(state.commits, 1);
  assert.equal(state.committed.episodes.length, 2);
  assert.equal(state.committed.episodes.every((episode) => episode.airTimeUtc === null && episode.hasExactTime === false), true);
  assert.equal(result.data.summary.preciseTimes.filledEpisodes, 0);
  assert.deepEqual(result.data.summary.preciseTimes.failedSubjects, [
    { subjectId: '101', code: 'ANILIST_NETWORK_ERROR' },
    { subjectId: '202', code: 'ANILIST_NETWORK_ERROR' }
  ]);
  assert.deepEqual(result.data.summary.preciseTimes.skippedSubjectIds, []);

  const { repository: repo2, state: state2 } = createRepository(null);
  const failingSource2 = createPrecisionSource(() => {
    const error = new Error('slow');
    error.code = 'ANILIST_TIMEOUT';
    throw error;
  });
  const breakerResult = await createHandler(repo2, createBangumiSource(), failingSource2, { precisionFailureLimit: 1 }).handle({});
  assert.equal(breakerResult.ok, true);
  assert.equal(failingSource2.calls.length, 1, 'after the failure limit is reached, remaining subjects are skipped');
  assert.equal(breakerResult.data.summary.preciseTimes.attemptedSubjects, 1);
  assert.equal(breakerResult.data.summary.preciseTimes.failedSubjects.length, 1);
  assert.deepEqual(breakerResult.data.summary.preciseTimes.skippedSubjectIds, ['202']);
  assert.equal(state2.commits, 1);
  assert.equal(state2.committed.episodes.every((episode) => episode.airTimeUtc === null), true);
});

test('a cached exact time is restored and never overwritten when AniList also returns a time for that episode', async () => {
  const previousSnapshot = {
    subjects: [{ id: '101', name: 'PSYREN -サイレン-', airTimeUtc: '2026-10-01T00:00:00.000Z', hasExactTime: true }],
    episodes: [{
      id: 'psyren-e1', subjectId: '101', number: 1, airDate: '2026-10-05', displayDateKey: '2026-10-05',
      airTimeUtc: '2026-10-01T00:00:00.000Z', hasExactTime: true
    }]
  };
  const { repository, state } = createRepository(previousSnapshot);
  const episodesWithSecond = {
    ...defaultEpisodes,
    101: [
      { id: 'psyren-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-05' },
      { id: 'psyren-e2', type: 0, ep: 2, name: '第2话', airdate: '2026-10-12' }
    ]
  };
  const precisionSource = createPrecisionSource(() => mediaSample);
  const result = await createHandler(repository, createBangumiSource({ episodesById: episodesWithSecond }), precisionSource).handle({});
  assert.equal(result.ok, true);
  assert.equal(state.commits, 1);
  const summary = result.data.summary.preciseTimes;
  assert.equal(summary.restoredCachedEpisodes, 1);
  assert.equal(summary.filledEpisodes, 2);
  assert.equal(summary.matchedSubjects, 2);

  const firstEpisode = state.committed.episodes.find((episode) => episode.id === 'psyren-e1');
  const secondEpisode = state.committed.episodes.find((episode) => episode.id === 'psyren-e2');
  const psyrenSubject = state.committed.subjects.find((subject) => subject.id === '101');
  assert.equal(firstEpisode.airTimeUtc, '2026-10-01T00:00:00.000Z', 'the cached reliable time must win over the newly returned one');
  assert.equal(firstEpisode.hasExactTime, true);
  assert.equal(secondEpisode.airTimeUtc, '2026-10-12T14:00:00.000Z');
  assert.equal(secondEpisode.hasExactTime, true);
  assert.equal(psyrenSubject.airTimeUtc, '2026-10-01T00:00:00.000Z');
  assert.equal(psyrenSubject.hasExactTime, true);
});

test('a repository failure while reading cached precise times blocks the commit instead of erasing verified clocks', async () => {
  const { repository, state } = createRepository(null);
  repository.getCachedPreciseTimes = async () => { throw new Error('cache read failed'); };
  const precisionSource = createPrecisionSource(() => mediaSample);
  const result = await createHandler(repository, createBangumiSource(), precisionSource).handle({});
  assert.equal(result.ok, false);
  assert.equal(state.commits, 0);
  assert.equal(precisionSource.calls.length, 0);
  assert.equal(state.status.status, 'error');
  assert.match(state.status.message, /cache read failed/);
});

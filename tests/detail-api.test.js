const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiHandler } = require('../cloudfunctions/api/handler');

const FIXED_NOW = new Date('2026-12-24T16:00:00.000Z');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function rawBundle() {
  return {
    subject: {
      id: 253,
      type: 2,
      platform: 'TV',
      name: 'ソードアート・オンライン',
      name_cn: '刀剑神域',
      summary: '死亡游戏中的浮空城冒险。',
      date: '2012-07-08',
      eps: 2,
      meta_tags: ['TV', '日本'],
      images: { large: 'https://img.example/253.jpg' },
      rating: { score: 8.2, rank: 123, total: 12345 },
      tags: [{ name: '轻改', count: 1000 }],
      infobox: [
        { key: '导演', value: '伊藤智彦' },
        { key: '动画制作', value: 'A-1 Pictures' }
      ]
    },
    persons: [
      { id: 1, name: '伊藤智彦', relation: '导演' },
      { id: 2, name: '川原砾', relation: '原作' }
    ],
    characters: [
      { id: 3, name: '桐人', relation: '主角', actors: [{ id: 4, name: '松冈祯丞' }] },
      { id: 5, name: '亚丝娜', relation: '主角', actors: [{ id: 6, name: '户松遥' }] }
    ],
    related: [
      { id: 38, name: 'ソードアート・オンラインII', name_cn: '刀剑神域 第二季', type: 2, relation: '续集' }
    ],
    episodes: [
      { id: 'ep-1', type: 0, ep: 1, name: 'Area 01', name_cn: '圈内事件', airdate: '2012-07-08' },
      { id: 'ep-2', type: 0, ep: 2, name: 'Beater', airdate: '2012-07-15' }
    ]
  };
}

function createHarness(options) {
  const config = options || {};
  const calls = {
    source: [],
    getSubject: [],
    listEpisodes: [],
    upsertSubjects: [],
    upsertEpisodes: [],
    errors: []
  };
  const state = {
    subject: config.subject !== undefined ? clone(config.subject) : null,
    episodes: config.episodes !== undefined ? clone(config.episodes) : []
  };
  const repository = {
    async saveHandshake() {},
    async getSubjectById(subjectId) {
      calls.getSubject.push(subjectId);
      if (config.readError) {
        throw config.readError;
      }
      return state.subject ? clone(state.subject) : null;
    },
    async listEpisodesBySubjectId(subjectId) {
      calls.listEpisodes.push(subjectId);
      if (config.readError) {
        throw config.readError;
      }
      return clone(state.episodes);
    },
    async upsertDetailSubject(subject) {
      if (config.writeError) {
        throw config.writeError;
      }
      calls.upsertSubjects.push(clone(subject));
      state.subject = clone(subject);
    },
    async upsertDetailEpisodes(subjectId, episodes) {
      if (config.writeError) {
        throw config.writeError;
      }
      calls.upsertEpisodes.push({ subjectId, episodes: clone(episodes) });
      state.episodes = clone(episodes);
    }
  };
  const detailSource = {
    async fetchSubjectBundle(subjectId) {
      calls.source.push(subjectId);
      if (config.sourceError) {
        throw config.sourceError;
      }
      if (config.bundle !== undefined) {
        return config.bundle;
      }
      return rawBundle();
    }
  };
  const api = createApiHandler({
    repository,
    detailSource,
    now: () => new Date(FIXED_NOW.getTime()),
    logger: { error: (...args) => calls.errors.push(args) }
  });
  return { api, calls, repository, state };
}

function existingSubject() {
  return {
    _id: 'db-subject-253',
    id: '253',
    name: '同步旧名',
    platform: 'TV',
    type: 2,
    metaTags: ['TV', '日本'],
    isJapanese: true,
    airWeekday: 7,
    airingStatus: 'airing',
    isAiring: true,
    episodeCount: 2,
    airTimeUtc: null,
    hasExactTime: false,
    syncedAt: '2026-12-23T20:00:00.000Z',
    searchCachedAt: '2026-12-24T03:00:00.000Z'
  };
}

function existingEpisodes() {
  return [
    {
      _id: 'db-ep-1',
      id: 'ep-1',
      subjectId: '253',
      number: 1,
      title: '旧第一话标题',
      airDate: '2012-07-08',
      displayDateKey: '2012-07-08',
      airTimeUtc: '2012-07-07T15:30:00.000Z',
      hasExactTime: true,
      updatedAt: '2026-12-23T20:00:00.000Z'
    },
    {
      _id: 'db-ep-2',
      id: 'ep-2',
      subjectId: '253',
      number: 2,
      title: '旧第二话标题',
      airDate: '2012-07-15',
      displayDateKey: '2012-07-15',
      airTimeUtc: null,
      hasExactTime: false,
      updatedAt: '2026-12-23T20:00:00.000Z'
    }
  ];
}

test('getDetail on a cache miss fetches all sections, persists merged documents and returns full display fields', async () => {
  const harness = createHarness({ subject: existingSubject(), episodes: existingEpisodes() });

  const result = await harness.api.handle({ action: 'getDetail', subjectId: '253' });

  assert.equal(result.ok, true);
  assert.equal(result.data.fromCache, false);
  assert.equal(result.data.subject.id, '253');
  assert.equal(result.data.subject.displayName, '刀剑神域');
  assert.equal(result.data.subject.originalName, 'ソードアート・オンライン');
  assert.equal(result.data.subject.summary, '死亡游戏中的浮空城冒险。');
  assert.equal(result.data.subject.firstAirDateLabel, '2012-07-08 首播');
  assert.equal(result.data.subject.totalEpisodesLabel, '2话');
  assert.equal(result.data.subject.statusLabel, '连载中');
  assert.equal(result.data.subject.rating.scoreText, '8.2 分');
  assert.deepEqual(result.data.subject.tags, [{ name: '轻改', count: 1000 }]);
  assert.deepEqual(result.data.subject.production, [
    { label: '导演', value: '伊藤智彦' },
    { label: '动画制作', value: 'A-1 Pictures' }
  ]);
  assert.equal(result.data.subject.staff.length, 2);
  assert.equal(result.data.subject.characters.length, 2);
  assert.equal(result.data.subject.characters[0].actorText, '松冈祯丞');
  assert.equal(result.data.subject.related[0].displayName, '刀剑神域 第二季');
  assert.equal(result.data.subject.related[0].metaText, '续集 · 动画');
  assert.equal(result.data.subject.sourceLabel, 'Bangumi');
  assert.equal(result.data.subject.lagNotice, '资料来自 Bangumi 社区，可能滞后或缺失。');
  assert.equal(result.data.subject.detailFetchedAt, FIXED_NOW.toISOString());
  assert.equal(result.data.subject.fetchedAtLabel, '资料更新于 2026-12-25 00:00');

  assert.equal(result.data.episodes.length, 2);
  assert.equal(result.data.episodes[0].title, '圈内事件');
  assert.equal(result.data.episodes[0].dateText, '2012-07-07 23:30');
  assert.equal(result.data.episodes[0].timeText, '北京时间');
  assert.equal(result.data.episodes[0].hasExactTime, true);
  assert.equal(result.data.episodes[1].title, 'Beater');
  assert.equal(result.data.episodes[1].dateText, '2012-07-15');
  assert.equal(result.data.episodes[1].timeText, '具体时刻未定');
  assert.equal(result.data.episodes[1].hasExactTime, false);

  assert.deepEqual(harness.calls.source, ['253']);
  assert.deepEqual(harness.calls.getSubject, ['253']);
  assert.deepEqual(harness.calls.listEpisodes, ['253']);
  assert.equal(harness.calls.upsertSubjects.length, 1);
  assert.equal(harness.calls.upsertEpisodes.length, 1);
  assert.equal(harness.calls.upsertEpisodes[0].subjectId, '253');
  const savedSubject = harness.calls.upsertSubjects[0];
  assert.equal(savedSubject._id, undefined);
  assert.equal(savedSubject.displayName, '刀剑神域');
  assert.equal(savedSubject.staff.length, 2);
  assert.equal(savedSubject.airingStatus, 'airing');
  assert.equal(savedSubject.syncedAt, '2026-12-23T20:00:00.000Z');
  assert.equal(savedSubject.searchCachedAt, '2026-12-24T03:00:00.000Z');
  assert.equal(savedSubject.detailFetchedAt, FIXED_NOW.toISOString());
  const savedEpisodes = harness.calls.upsertEpisodes[0].episodes;
  assert.equal(savedEpisodes[0]._id, undefined);
  assert.equal(savedEpisodes[0].title, '圈内事件');
  assert.equal(savedEpisodes[0].airTimeUtc, '2012-07-07T15:30:00.000Z');
  assert.equal(savedEpisodes[0].hasExactTime, true);
  assert.equal(savedEpisodes[0].displayDateKey, '2012-07-07');
  assert.equal(savedEpisodes[1].airTimeUtc, null);
  assert.equal(savedEpisodes[1].hasExactTime, false);
  assert.equal(savedEpisodes[1].displayDateKey, '2012-07-15');
  assert.equal(harness.calls.errors.length, 0);

  const firstWrite = JSON.stringify(harness.calls.upsertSubjects[0]);
  const second = await harness.api.handle({ action: 'getDetail', subjectId: '253' });

  assert.equal(second.ok, true);
  assert.equal(second.data.fromCache, true);
  assert.equal(second.data.subject.displayName, '刀剑神域');
  assert.equal(second.data.episodes[0].hasExactTime, true);
  assert.deepEqual(harness.calls.source, ['253']);
  assert.equal(harness.calls.upsertSubjects.length, 1);
  assert.equal(JSON.stringify(harness.calls.upsertSubjects[0]), firstWrite);
});

test('getDetail refresh bypasses the cached profile and exposes fresh data while keeping synced values', async () => {
  const config = { subject: existingSubject(), episodes: existingEpisodes() };
  const harness = createHarness(config);
  const cached = await harness.api.handle({ action: 'getDetail', subjectId: '253' });
  assert.equal(cached.ok, true);
  assert.equal(cached.data.fromCache, false);
  assert.equal(cached.data.subject.summary, '死亡游戏中的浮空城冒险。');
  assert.deepEqual(harness.calls.source, ['253']);

  const refreshedBundle = rawBundle();
  refreshedBundle.subject.summary = '刷新后的简介。';
  refreshedBundle.subject.eps = 3;
  refreshedBundle.subject.total_episodes = 3;
  config.bundle = refreshedBundle;

  const result = await harness.api.handle({ action: 'getDetail', subjectId: '253', refresh: true });

  assert.equal(result.ok, true);
  assert.equal(result.data.fromCache, false);
  assert.equal(result.data.subject.summary, '刷新后的简介。');
  assert.equal(result.data.subject.totalEpisodesLabel, '3话');
  assert.equal(result.data.subject.statusLabel, '连载中');
  assert.deepEqual(harness.calls.source, ['253', '253']);
  assert.equal(harness.calls.upsertSubjects.length, 2);
  assert.equal(harness.calls.upsertSubjects[1].airingStatus, 'airing');
  assert.equal(harness.calls.upsertSubjects[1].syncedAt, '2026-12-23T20:00:00.000Z');
  assert.equal(harness.calls.upsertSubjects[1].detailFetchedAt, FIXED_NOW.toISOString());
  assert.equal(harness.calls.errors.length, 0);
});

test('getDetail validates the subject id before touching repository or upstream', async () => {
  const harness = createHarness({ subject: existingSubject(), episodes: existingEpisodes() });
  const invalidEvents = [
    { action: 'getDetail' },
    { action: 'getDetail', subjectId: '' },
    { action: 'getDetail', subjectId: '   ' },
    { action: 'getDetail', subjectId: '0' },
    { action: 'getDetail', subjectId: '-1' },
    { action: 'getDetail', subjectId: '253x' },
    { action: 'getDetail', subjectId: '12.5' },
    { action: 'getDetail', subjectId: null },
    { action: 'getDetail', subjectId: {} }
  ];
  for (const event of invalidEvents) {
    const result = await harness.api.handle(event);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_ARGUMENT');
    assert.equal(result.error.message, 'subjectId 需要是有效的番剧 ID。');
  }
  assert.deepEqual(harness.calls.getSubject, []);
  assert.deepEqual(harness.calls.source, []);
  assert.deepEqual(harness.calls.upsertSubjects, []);
  assert.deepEqual(harness.calls.upsertEpisodes, []);
  assert.equal(harness.calls.errors.length, 0);
});

test('getDetail returns specific not-found and readable generic failures without caching partial data', async () => {
  const notFound = new Error('Bangumi subject was not found');
  notFound.code = 'BANGUMI_DETAIL_NOT_FOUND';
  const missing = createHarness({ sourceError: notFound });
  const missingResult = await missing.api.handle({ action: 'getDetail', subjectId: '999999' });
  assert.deepEqual(missingResult, {
    ok: false,
    error: { code: 'DETAIL_NOT_FOUND', message: '没有找到这部番剧。' }
  });
  assert.deepEqual(missing.calls.source, ['999999']);
  assert.deepEqual(missing.calls.upsertSubjects, []);
  assert.deepEqual(missing.calls.upsertEpisodes, []);
  assert.equal(missing.calls.errors.length, 0);

  const upstream = new Error('upstream secret-token exploded');
  upstream.code = 'BANGUMI_DETAIL_HTTP_ERROR';
  const unavailable = createHarness({ sourceError: upstream });
  const unavailableResult = await unavailable.api.handle({ action: 'getDetail', subjectId: '253' });
  assert.deepEqual(unavailableResult, {
    ok: false,
    error: { code: 'DETAIL_UNAVAILABLE', message: '暂时无法获取番剧详情，请稍后重试。' }
  });
  assert.equal(JSON.stringify(unavailableResult).includes('secret-token'), false);
  assert.equal(unavailable.calls.errors.length, 1);
  assert.match(unavailable.calls.errors[0][1].message, /secret-token/);
  assert.deepEqual(unavailable.calls.upsertSubjects, []);
  assert.deepEqual(unavailable.calls.upsertEpisodes, []);

  const malformed = createHarness({ bundle: { subject: null, persons: [] } });
  const malformedResult = await malformed.api.handle({ action: 'getDetail', subjectId: '253' });
  assert.equal(malformedResult.ok, false);
  assert.equal(malformedResult.error.code, 'DETAIL_UNAVAILABLE');
  assert.equal(malformed.calls.errors.length, 1);
  assert.deepEqual(malformed.calls.upsertSubjects, []);
});

test('getDetail repository failures become a readable INTERNAL_ERROR instead of leaking or throwing', async () => {
  const readFailure = createHarness({ readError: new Error('database password leaked') });
  const readResult = await readFailure.api.handle({ action: 'getDetail', subjectId: '253' });
  assert.deepEqual(readResult, {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(JSON.stringify(readResult).includes('database password'), false);
  assert.equal(readFailure.calls.errors.length, 1);
  assert.deepEqual(readFailure.calls.source, []);

  const writeFailure = createHarness({
    subject: existingSubject(),
    episodes: existingEpisodes(),
    writeError: new Error('write failed')
  });
  const writeResult = await writeFailure.api.handle({ action: 'getDetail', subjectId: '253' });
  assert.equal(writeResult.ok, false);
  assert.equal(writeResult.error.code, 'INTERNAL_ERROR');
  assert.equal(writeFailure.calls.source.length, 1);
  assert.equal(writeFailure.calls.errors.length, 1);
  assert.equal(writeFailure.calls.upsertEpisodes.length, 0);
});

test('getDetail works for a search-only subject with no sync row yet and does not write an empty episode batch', async () => {
  const bundle = rawBundle();
  bundle.episodes = [];
  const harness = createHarness({ bundle });
  const result = await harness.api.handle({ action: 'getDetail', subjectId: 253 });

  assert.equal(result.ok, true);
  assert.equal(result.data.fromCache, false);
  assert.equal(result.data.subject.displayName, '刀剑神域');
  assert.deepEqual(result.data.episodes, []);
  assert.deepEqual(harness.calls.upsertEpisodes, []);
  assert.equal(harness.calls.upsertSubjects.length, 1);
  assert.equal(harness.calls.upsertSubjects[0].detailFetchedAt, FIXED_NOW.toISOString());
  assert.equal(harness.calls.upsertSubjects[0].isJapanese, true);
  assert.equal(harness.calls.upsertSubjects[0].platform, 'TV');
});

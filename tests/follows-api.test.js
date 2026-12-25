const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiHandler } = require('../cloudfunctions/api/handler');

const NOW = new Date('2026-12-25T04:00:00.000Z'); // Beijing: 2026-12-25 12:00

function clone(value) {
  return value === undefined || value === null ? value : JSON.parse(JSON.stringify(value));
}

function createHarness(options) {
  const config = options || {};
  const state = {
    openid: config.openid === undefined ? 'openid-A' : config.openid,
    follows: clone(config.follows || []),
    subjects: clone(config.subjects || {})
  };
  const calls = {
    listFollows: [],
    listFollowedIds: [],
    getFollow: [],
    saveFollow: [],
    deleteFollow: [],
    errors: []
  };

  const repository = {
    async saveHandshake() {},
    async listFollowsByOpenid(openid) {
      calls.listFollows.push(openid);
      if (config.listFollowsError) {
        throw config.listFollowsError;
      }
      return clone(state.follows.filter((follow) => follow.openid === openid));
    },
    async listFollowedSubjectIds(openid) {
      calls.listFollowedIds.push(openid);
      if (config.listFollowedError) {
        throw config.listFollowedError;
      }
      return state.follows.filter((follow) => follow.openid === openid).map((follow) => follow.subjectId);
    },
    async getFollow(openid, subjectId) {
      calls.getFollow.push({ openid, subjectId });
      if (config.getFollowError) {
        throw config.getFollowError;
      }
      return clone(state.follows.find((follow) => follow.openid === openid && follow.subjectId === String(subjectId)) || null);
    },
    async saveFollow(record) {
      if (config.saveFollowError) {
        throw config.saveFollowError;
      }
      calls.saveFollow.push(clone(record));
      const index = state.follows.findIndex((follow) => follow.id === record.id);
      if (index >= 0) {
        state.follows[index] = clone(record);
      } else {
        state.follows.push(clone(record));
      }
    },
    async deleteFollow(openid, subjectId) {
      calls.deleteFollow.push({ openid, subjectId });
      if (config.deleteFollowError) {
        throw config.deleteFollowError;
      }
      const before = state.follows.length;
      state.follows = state.follows.filter((follow) => !(follow.openid === openid && follow.subjectId === String(subjectId)));
      return before - state.follows.length;
    },
    async getSubjectById(subjectId) {
      if (config.subjectError) {
        throw config.subjectError;
      }
      return clone(state.subjects[String(subjectId)] || null);
    },
    async upsertDetailSubject(subject) {
      if (subject && subject.id) {
        state.subjects[String(subject.id)] = clone(subject);
      }
    },
    async upsertDetailEpisodes() {},
    async listEpisodesBySubjectId(subjectId) {
      if (config.episodesError) {
        throw config.episodesError;
      }
      const episodes = config.episodesBySubjectId && config.episodesBySubjectId[String(subjectId)];
      return clone(Array.isArray(episodes) ? episodes : []);
    },
    async listEpisodesForDay() {
      return clone(config.todayEpisodes || []);
    },
    async listEpisodesForRange() {
      return clone(config.weekEpisodes || []);
    },
    async getSubjectsByIds(ids) {
      return ids.map((id) => state.subjects[String(id)]).filter(Boolean).map(clone);
    },
    async getSyncStatus() {
      return clone(config.syncStatus === undefined ? null : config.syncStatus);
    }
  };

  const api = createApiHandler({
    repository,
    getOpenid: async () => {
      if (config.openidError) {
        throw config.openidError;
      }
      return state.openid;
    },
    now: () => new Date(NOW.getTime()),
    logger: { error: (...args) => calls.errors.push(args) }
  });
  return { api, calls, state, repository };
}

function subject101() {
  return {
    id: '101',
    name: '夜のテスト',
    nameCn: '夜之测试',
    coverUrl: 'https://img.example/101.jpg',
    airingStatus: 'airing',
    isAiring: true
  };
}

function subject202() {
  return {
    id: '202',
    name: '終わった',
    nameCn: '完结番',
    coverUrl: 'https://img.example/202.jpg',
    airingStatus: 'ended',
    isAiring: false
  };
}

test('follow persists a default-off record from the context identity, and a repeat follow keeps the stored reminder state', async () => {
  const harness = createHarness({ openid: 'openid-A', subjects: { 101: subject101() } });

  const first = await harness.api.handle({ action: 'follow', subjectId: 101, openid: 'forged-owner' });
  assert.deepEqual(first, {
    ok: true,
    data: {
      followed: true,
      subjectId: '101',
      remind: false,
      followedAt: '2026-12-25T04:00:00.000Z',
      alreadyFollowed: false
    }
  });
  assert.equal(harness.calls.saveFollow.length, 1);
  assert.deepEqual(harness.state.follows, [{
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    remind: false,
    followedAt: '2026-12-25T04:00:00.000Z',
    remindUpdatedAt: null,
    updatedAt: '2026-12-25T04:00:00.000Z'
  }]);

  harness.state.follows[0].remind = true;
  harness.state.follows[0].followedAt = '2026-12-20T00:00:00.000Z';
  const repeat = await harness.api.handle({ action: 'follow', subjectId: '101' });
  assert.deepEqual(repeat, {
    ok: true,
    data: {
      followed: true,
      subjectId: '101',
      remind: true,
      followedAt: '2026-12-20T00:00:00.000Z',
      alreadyFollowed: true
    }
  });
  assert.equal(harness.calls.saveFollow.length, 1, 'a repeat follow never rewrites the record');
  assert.equal(harness.state.follows[0].remind, true);

  harness.state.openid = 'openid-B';
  const otherOwner = await harness.api.handle({ action: 'follow', subjectId: '101', openid: 'openid-A' });
  assert.equal(otherOwner.ok, true);
  assert.equal(otherOwner.data.alreadyFollowed, false);
  assert.equal(harness.calls.saveFollow.length, 2);
  assert.equal(harness.state.follows.length, 2);
  assert.deepEqual(harness.state.follows.map((follow) => [follow.openid, follow.id]), [
    ['openid-A', 'openid-A_101'],
    ['openid-B', 'openid-B_101']
  ]);
});

test('follow rejects invalid or unknown subjects and unauthenticated requests without writing', async () => {
  const harness = createHarness({ openid: 'openid-A', subjects: { 101: subject101() } });

  assert.deepEqual(await harness.api.handle({ action: 'follow', subjectId: '101x' }), {
    ok: false,
    error: { code: 'INVALID_ARGUMENT', message: 'subjectId 需要是有效的番剧 ID。' }
  });
  assert.deepEqual(await harness.api.handle({ action: 'follow', subjectId: '999' }), {
    ok: false,
    error: { code: 'SUBJECT_NOT_FOUND', message: '没有找到这部番剧，请先同步或搜索后再收藏。' }
  });

  harness.state.openid = '';
  assert.deepEqual(await harness.api.handle({ action: 'follow', subjectId: '101' }), {
    ok: false,
    error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' }
  });
  assert.equal(harness.calls.saveFollow.length, 0);
  assert.equal(harness.state.follows.length, 0);

  const failing = createHarness({
    openid: 'openid-A',
    subjects: { 101: subject101() },
    saveFollowError: new Error('database unavailable')
  });
  assert.deepEqual(await failing.api.handle({ action: 'follow', subjectId: '101' }), {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(failing.calls.errors.length, 1);
});

test('unfollow removes only the current owner record, is idempotent and validates its input', async () => {
  const harness = createHarness({
    openid: 'openid-A',
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', remind: true, followedAt: '2026-12-20T00:00:00.000Z', remindUpdatedAt: '2026-12-24T00:00:00.000Z', updatedAt: '2026-12-24T00:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', remind: false, followedAt: '2026-12-21T00:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-21T00:00:00.000Z' }
    ]
  });

  assert.deepEqual(await harness.api.handle({ action: 'unfollow', subjectId: 101, openid: 'openid-B' }), {
    ok: true,
    data: { followed: false, subjectId: '101', removed: true }
  });
  assert.deepEqual(harness.calls.deleteFollow, [{ openid: 'openid-A', subjectId: '101' }]);
  assert.deepEqual(harness.state.follows.map((follow) => follow.id), ['openid-B_101']);

  assert.deepEqual(await harness.api.handle({ action: 'unfollow', subjectId: '101' }), {
    ok: true,
    data: { followed: false, subjectId: '101', removed: false }
  });

  harness.state.openid = 'openid-B';
  await harness.api.handle({ action: 'unfollow', subjectId: '101' });
  assert.equal(harness.state.follows.length, 0);

  harness.state.openid = 'openid-A';
  assert.deepEqual(await harness.api.handle({ action: 'unfollow', subjectId: '0' }), {
    ok: false,
    error: { code: 'INVALID_ARGUMENT', message: 'subjectId 需要是有效的番剧 ID。' }
  });
  harness.state.openid = '';
  assert.deepEqual(await harness.api.handle({ action: 'unfollow', subjectId: '101' }), {
    ok: false,
    error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' }
  });
});

test('getFollows builds only the current owner list with next episode, ended text and identity isolation', async () => {
  const harness = createHarness({
    openid: 'openid-A',
    subjects: { 101: subject101(), 202: subject202() },
    episodesBySubjectId: {
      101: [
        { id: 'ep-5', number: 5, displayDateKey: '2026-12-25' },
        { id: 'ep-6', number: 6, displayDateKey: '2026-12-26' }
      ],
      202: [{ id: 'ep-9', number: 9, displayDateKey: '2026-12-26' }]
    },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', remind: false, followedAt: '2026-12-24T16:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-24T16:00:00.000Z' },
      { id: 'openid-A_202', openid: 'openid-A', subjectId: '202', remind: true, followedAt: '2026-12-25T03:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-25T03:00:00.000Z' },
      { id: 'openid-A_303', openid: 'openid-A', subjectId: '303', remind: false, followedAt: '2026-12-25T03:30:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-25T03:30:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', remind: true, followedAt: '2026-12-25T01:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-25T01:00:00.000Z' }
    ]
  });

  const forA = await harness.api.handle({ action: 'getFollows' });
  assert.equal(forA.ok, true);
  assert.equal(forA.data.count, 3);
  assert.equal(forA.data.items.length, 3);
  assert.deepEqual(forA.data.items.map((item) => item.subjectId), ['303', '202', '101']);
  assert.deepEqual(forA.data.followedSubjectIds, ['303', '202', '101']);
  assert.deepEqual(harness.calls.listFollows, ['openid-A']);
  assert.equal(forA.data.items[0].displayName, '未命名番剧 #303');
  assert.equal(forA.data.items[0].statusLabel, '状态未定');
  assert.equal(forA.data.items[0].nextEpisode, null);
  assert.equal(forA.data.items[0].nextEpisodeText, '暂无下一集信息');
  assert.equal(forA.data.items[1].statusLabel, '已完结');
  assert.equal(forA.data.items[1].remind, true);
  assert.equal(forA.data.items[1].nextEpisode, null);
  assert.equal(forA.data.items[1].nextEpisodeText, '已完结，不再有下一集');
  assert.equal(forA.data.items[2].displayName, '夜之测试');
  assert.equal(forA.data.items[2].nextEpisode.episodeId, 'ep-5');
  assert.equal(forA.data.items[2].nextEpisodeText, '第5话 · 2026-12-25 · 具体时刻未定');

  harness.state.openid = 'openid-B';
  const forB = await harness.api.handle({ action: 'getFollows' });
  assert.equal(forB.ok, true);
  assert.equal(forB.data.count, 1);
  assert.equal(forB.data.items[0].subjectId, '101');
  assert.equal(forB.data.items[0].remind, true);
  assert.deepEqual(forB.data.followedSubjectIds, ['101']);

  harness.state.openid = '';
  assert.deepEqual(await harness.api.handle({ action: 'getFollows' }), {
    ok: false,
    error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' }
  });

  const failing = createHarness({ openid: 'openid-A', listFollowsError: new Error('read failed') });
  assert.deepEqual(await failing.api.handle({ action: 'getFollows' }), {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(failing.calls.errors.length, 1);
});

test('reading Today, the Week and detail attaches followed ids and the detail follow flag for the current owner only', async () => {
  const cachedSubject = {
    id: '101',
    name: '夜のテスト',
    nameCn: '夜之测试',
    airingStatus: 'airing',
    isAiring: true,
    detailFetchedAt: '2026-12-24T16:00:00.000Z'
  };
  const harness = createHarness({
    openid: 'openid-A',
    subjects: { 101: cachedSubject },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', remind: false, followedAt: '2026-12-24T16:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-24T16:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', remind: false, followedAt: '2026-12-24T16:00:00.000Z', remindUpdatedAt: null, updatedAt: '2026-12-24T16:00:00.000Z' }
    ]
  });

  const todayA = await harness.api.handle({ action: 'getToday' });
  assert.equal(todayA.ok, true);
  assert.deepEqual(todayA.data.followedSubjectIds, ['101']);
  const weekA = await harness.api.handle({ action: 'getWeek' });
  assert.equal(weekA.ok, true);
  assert.deepEqual(weekA.data.followedSubjectIds, ['101']);
  const detailA = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(detailA.ok, true);
  assert.equal(detailA.data.fromCache, true);
  assert.equal(detailA.data.isFollowed, true);

  harness.state.openid = 'openid-B';
  const todayB = await harness.api.handle({ action: 'getToday' });
  assert.deepEqual(todayB.data.followedSubjectIds, ['101']);
  assert.equal((await harness.api.handle({ action: 'getDetail', subjectId: '101' })).data.isFollowed, true);

  harness.state.openid = 'openid-C';
  const todayC = await harness.api.handle({ action: 'getToday' });
  const weekC = await harness.api.handle({ action: 'getWeek' });
  const detailC = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.deepEqual(todayC.data.followedSubjectIds, []);
  assert.deepEqual(weekC.data.followedSubjectIds, []);
  assert.equal(detailC.data.isFollowed, false);

  harness.state.openid = '';
  const anonymousToday = await harness.api.handle({ action: 'getToday' });
  const anonymousDetail = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.deepEqual(anonymousToday.data.followedSubjectIds, []);
  assert.equal(anonymousDetail.data.isFollowed, false);
});

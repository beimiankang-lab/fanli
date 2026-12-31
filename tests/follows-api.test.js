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
    subjects: clone(config.subjects || {}),
    notes: clone(config.notes || [])
  };
  const calls = {
    listFollows: [],
    listFollowedIds: [],
    getFollow: [],
    saveFollow: [],
    deleteFollow: [],
    saveNote: [],
    deleteNote: [],
    errors: [],
    warnings: []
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
    async getNote(openid, subjectId) {
      if (config.getNoteError) {
        throw config.getNoteError;
      }
      return clone(state.notes.find((note) => note.openid === openid && note.subjectId === String(subjectId)) || null);
    },
    async saveNote(record) {
      if (config.saveNoteError) {
        throw config.saveNoteError;
      }
      calls.saveNote.push(clone(record));
      const index = state.notes.findIndex((note) => note.id === record.id);
      if (index >= 0) {
        state.notes[index] = clone(record);
      } else {
        state.notes.push(clone(record));
      }
    },
    async deleteNote(openid, subjectId) {
      calls.deleteNote.push({ openid, subjectId });
      if (config.deleteNoteError) {
        throw config.deleteNoteError;
      }
      const before = state.notes.length;
      state.notes = state.notes.filter((note) => !(note.openid === openid && note.subjectId === String(subjectId)));
      return before - state.notes.length;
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
  if (config.snapshot !== undefined) {
    repository.getAiringSnapshot = async () => clone(config.snapshot);
  }

  const api = createApiHandler({
    repository,
    getOpenid: async () => {
      if (config.openidError) {
        throw config.openidError;
      }
      return state.openid;
    },
    now: () => new Date(NOW.getTime()),
    logger: {
      error: (...args) => calls.errors.push(args),
      warn: (...args) => calls.warnings.push(args)
    }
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

test('follow persists a record from the context identity, and a repeat follow keeps the stored follow time', async () => {
  const harness = createHarness({ openid: 'openid-A', subjects: { 101: subject101() } });

  const first = await harness.api.handle({ action: 'follow', subjectId: 101, openid: 'forged-owner' });
  assert.deepEqual(first, {
    ok: true,
    data: {
      followed: true,
      subjectId: '101',
      followedAt: '2026-12-25T04:00:00.000Z',
      alreadyFollowed: false,
      watchedThrough: 0,
      totalEpisodes: null,
      progressPercent: 0,
      progressText: '还没开始看',
      isCompleted: false,
      canFinish: false,
      nextEpisodeNumber: null,
      remainingEpisodes: null
    }
  });
  assert.equal(harness.calls.saveFollow.length, 1);
  assert.deepEqual(harness.state.follows, [{
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    followedAt: '2026-12-25T04:00:00.000Z',
    watchedThrough: 0,
    progressUpdatedAt: null,
    updatedAt: '2026-12-25T04:00:00.000Z'
  }]);

  harness.state.follows[0].followedAt = '2026-12-20T00:00:00.000Z';
  const repeat = await harness.api.handle({ action: 'follow', subjectId: '101' });
  assert.deepEqual(repeat, {
    ok: true,
    data: {
      followed: true,
      subjectId: '101',
      followedAt: '2026-12-20T00:00:00.000Z',
      alreadyFollowed: true,
      watchedThrough: 0,
      totalEpisodes: null,
      progressPercent: 0,
      progressText: '还没开始看',
      isCompleted: false,
      canFinish: false,
      nextEpisodeNumber: null,
      remainingEpisodes: null
    }
  });
  assert.equal(harness.calls.saveFollow.length, 1, 'a repeat follow never rewrites the record');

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
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-24T00:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', followedAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z' }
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
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-24T16:00:00.000Z', updatedAt: '2026-12-24T16:00:00.000Z' },
      { id: 'openid-A_202', openid: 'openid-A', subjectId: '202', followedAt: '2026-12-25T03:00:00.000Z', updatedAt: '2026-12-25T03:00:00.000Z' },
      { id: 'openid-A_303', openid: 'openid-A', subjectId: '303', followedAt: '2026-12-25T03:30:00.000Z', updatedAt: '2026-12-25T03:30:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', followedAt: '2026-12-25T01:00:00.000Z', updatedAt: '2026-12-25T01:00:00.000Z' }
    ]
  });

  const forA = await harness.api.handle({ action: 'getFollows' });
  assert.equal(forA.ok, true);
  assert.equal(forA.data.count, 3);
  assert.equal(forA.data.items.length, 3);
  assert.deepEqual(forA.data.items.map((item) => item.subjectId), ['303', '202', '101']);
  assert.deepEqual(harness.calls.listFollows, ['openid-A']);
  assert.equal(forA.data.items[0].displayName, '未命名番剧 #303');
  assert.equal(forA.data.items[0].statusLabel, '状态未定');
  assert.equal(forA.data.items[0].nextEpisode, null);
  assert.equal(forA.data.items[0].nextEpisodeText, '暂无下一集信息');
  assert.equal(forA.data.items[1].statusLabel, '已完结');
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

test('getDetail attaches private state for the current owner only while the Week exposes only my followed ids', async () => {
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
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-24T16:00:00.000Z', updatedAt: '2026-12-24T16:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', followedAt: '2026-12-24T16:00:00.000Z', updatedAt: '2026-12-24T16:00:00.000Z' }
    ]
  });

  const todayA = await harness.api.handle({ action: 'getToday' });
  assert.equal(todayA.ok, true);
  assert.equal('followedSubjectIds' in todayA.data, false);
  const weekA = await harness.api.handle({ action: 'getWeek' });
  assert.equal(weekA.ok, true);
  assert.deepEqual(weekA.data.followedSubjectIds, ['101']);
  const detailA = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(detailA.ok, true);
  assert.equal(detailA.data.fromCache, true);
  assert.equal(detailA.data.isFollowed, true);

  harness.state.openid = 'openid-B';
  const todayB = await harness.api.handle({ action: 'getToday' });
  assert.equal('followedSubjectIds' in todayB.data, false);
  assert.deepEqual((await harness.api.handle({ action: 'getWeek' })).data.followedSubjectIds, ['101']);
  assert.equal((await harness.api.handle({ action: 'getDetail', subjectId: '101' })).data.isFollowed, true);

  harness.state.openid = 'openid-C';
  const weekC = await harness.api.handle({ action: 'getWeek' });
  const detailC = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.deepEqual(weekC.data.followedSubjectIds, []);
  assert.equal(detailC.data.isFollowed, false);

  harness.state.openid = '';
  const anonymousToday = await harness.api.handle({ action: 'getToday' });
  const anonymousWeek = await harness.api.handle({ action: 'getWeek' });
  const anonymousDetail = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal('followedSubjectIds' in anonymousToday.data, false);
  assert.deepEqual(anonymousWeek.data.followedSubjectIds, []);
  assert.equal(anonymousDetail.data.isFollowed, false);
});

test('updateProgress stores a watched episode count per owner and rejects out-of-range or missing records', async () => {
  const subject = { ...subject101(), totalEpisodes: 12 };
  const baseFollow = {
    followedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    watchedThrough: 0,
    progressUpdatedAt: null
  };
  const harness = createHarness({
    openid: 'openid-A',
    subjects: { 101: subject },
    follows: [
      { ...baseFollow, id: 'openid-A_101', openid: 'openid-A', subjectId: '101' },
      { ...baseFollow, id: 'openid-B_101', openid: 'openid-B', subjectId: '101', watchedThrough: 9, progressUpdatedAt: '2026-12-22T00:00:00.000Z' }
    ]
  });

  const first = await harness.api.handle({ action: 'updateProgress', subjectId: '101', watchedThrough: '5' });
  assert.deepEqual(first, {
    ok: true,
    data: {
      subjectId: '101',
      watchedThrough: 5,
      totalEpisodes: 12,
      progressPercent: 42,
      progressText: '看到第 5 话 / 共 12 话',
      isCompleted: false,
      canFinish: true,
      nextEpisodeNumber: 6,
      remainingEpisodes: 7,
      progressUpdatedAt: '2026-12-25T04:00:00.000Z'
    }
  });
  assert.deepEqual(harness.state.follows[0], {
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    followedAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-25T04:00:00.000Z',
    watchedThrough: 5,
    progressUpdatedAt: '2026-12-25T04:00:00.000Z'
  });
  assert.equal(harness.state.follows[1].watchedThrough, 9, 'another owner is never changed');
  assert.equal(harness.calls.saveFollow.length, 1);

  harness.state.openid = 'openid-B';
  const finished = await harness.api.handle({ action: 'updateProgress', subjectId: 101, watchedThrough: 12 });
  assert.equal(finished.ok, true);
  assert.equal(finished.data.watchedThrough, 12);
  assert.equal(finished.data.progressPercent, 100);
  assert.equal(finished.data.progressText, '已看完 · 全 12 话');
  assert.equal(finished.data.isCompleted, true);
  assert.equal(finished.data.canFinish, false);
  assert.equal(finished.data.nextEpisodeNumber, null);
  assert.equal(finished.data.remainingEpisodes, 0);
  assert.equal(harness.state.follows[0].watchedThrough, 5);
  assert.equal(harness.state.follows[1].watchedThrough, 12);

  for (const watchedThrough of [-1, 13, 1.5, 'abc', null, true, '']) {
    assert.deepEqual(await harness.api.handle({ action: 'updateProgress', subjectId: '101', watchedThrough }), {
      ok: false,
      error: { code: 'INVALID_PROGRESS', message: '观看进度需要是 0 到总集数之间的整数。' }
    });
  }
  assert.equal(harness.calls.saveFollow.length, 2);

  assert.deepEqual(await harness.api.handle({ action: 'updateProgress', subjectId: '999', watchedThrough: 1 }), {
    ok: false,
    error: { code: 'SUBJECT_NOT_FOUND', message: '没有找到这部番剧，暂时不能记录进度。' }
  });
  await harness.api.handle({ action: 'unfollow', subjectId: '101' });
  assert.deepEqual(await harness.api.handle({ action: 'updateProgress', subjectId: '101', watchedThrough: 6 }), {
    ok: false,
    error: { code: 'FOLLOW_NOT_FOUND', message: '请先追番，再记录看到第几话。' }
  });
  harness.state.openid = '';
  assert.deepEqual(await harness.api.handle({ action: 'updateProgress', subjectId: '101', watchedThrough: 6 }), {
    ok: false,
    error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' }
  });
  assert.equal(harness.calls.saveFollow.length, 2);
});

test('getFollows exposes each owner only their own progress snapshot', async () => {
  const subject = { ...subject101(), totalEpisodes: 12 };
  const harness = createHarness({
    openid: 'openid-A',
    subjects: { 101: subject },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-24T00:00:00.000Z', watchedThrough: 5, updatedAt: '2026-12-24T00:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', followedAt: '2026-12-23T00:00:00.000Z', watchedThrough: 12, updatedAt: '2026-12-23T00:00:00.000Z' }
    ]
  });

  const forA = await harness.api.handle({ action: 'getFollows' });
  assert.equal(forA.ok, true);
  assert.equal(forA.data.items[0].watchedThrough, 5);
  assert.equal(forA.data.items[0].totalEpisodes, 12);
  assert.equal(forA.data.items[0].progressPercent, 42);
  assert.equal(forA.data.items[0].progressText, '看到第 5 话 / 共 12 话');
  assert.equal(forA.data.items[0].isCompleted, false);
  assert.equal(forA.data.items[0].nextEpisodeNumber, 6);
  assert.equal(forA.data.items[0].remainingEpisodes, 7);

  harness.state.openid = 'openid-B';
  const forB = await harness.api.handle({ action: 'getFollows' });
  assert.equal(forB.data.items[0].watchedThrough, 12);
  assert.equal(forB.data.items[0].progressText, '已看完 · 全 12 话');
  assert.equal(forB.data.items[0].isCompleted, true);
  assert.equal(forB.data.items[0].nextEpisodeNumber, null);
});

test('getDetail keeps progress and private notes scoped to the current user and survives a note read error', async () => {
  const cachedSubject = {
    ...subject101(),
    totalEpisodes: 12,
    detailFetchedAt: '2026-12-24T16:00:00.000Z'
  };
  const harness = createHarness({
    openid: 'openid-A',
    subjects: { 101: cachedSubject },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-20T00:00:00.000Z', watchedThrough: 5, progressUpdatedAt: '2026-12-24T00:00:00.000Z', updatedAt: '2026-12-24T00:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', followedAt: '2026-12-20T00:00:00.000Z', watchedThrough: 12, updatedAt: '2026-12-20T00:00:00.000Z' }
    ],
    notes: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', rating: 4, note: 'A 的私人记录', tags: ['喜欢'], createdAt: '2026-12-24T06:00:00.000Z', updatedAt: '2026-12-24T06:00:00.000Z' },
      { id: 'openid-B_101', openid: 'openid-B', subjectId: '101', rating: 2, note: 'B 的私人记录', tags: [], createdAt: '2026-12-24T07:00:00.000Z', updatedAt: '2026-12-24T07:00:00.000Z' }
    ]
  });

  const forA = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(forA.ok, true);
  assert.equal(forA.data.isFollowed, true);
  assert.equal(forA.data.watchedThrough, 5);
  assert.equal(forA.data.totalEpisodes, 12);
  assert.equal(forA.data.progressPercent, 42);
  assert.equal(forA.data.progressText, '看到第 5 话 / 共 12 话');
  assert.deepEqual(forA.data.personalNote, {
    rating: 4,
    note: 'A 的私人记录',
    tags: ['喜欢'],
    updatedAt: '2026-12-24T06:00:00.000Z',
    hasContent: true
  });
  assert.equal(forA.data.noteLoadFailed, false);

  harness.state.openid = 'openid-B';
  const forB = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(forB.data.watchedThrough, 12);
  assert.equal(forB.data.progressText, '已看完 · 全 12 话');
  assert.equal(forB.data.personalNote.rating, 2);
  assert.equal(forB.data.personalNote.note, 'B 的私人记录');

  harness.state.openid = 'openid-C';
  const forC = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(forC.data.isFollowed, false);
  assert.equal(forC.data.watchedThrough, 0);
  assert.equal(forC.data.totalEpisodes, 12);
  assert.equal(forC.data.progressText, '还没开始看 · 全 12 话');
  assert.equal(forC.data.personalNote.hasContent, false);
  assert.equal(forC.data.personalNote.note, '');

  harness.state.openid = '';
  const anonymous = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(anonymous.data.isFollowed, false);
  assert.equal(anonymous.data.personalNote.hasContent, false);
  assert.equal(anonymous.data.watchedThrough, 0);

  const failing = createHarness({
    openid: 'openid-A',
    subjects: { 101: cachedSubject },
    follows: [{ id: 'openid-A_101', openid: 'openid-A', subjectId: '101', followedAt: '2026-12-20T00:00:00.000Z', watchedThrough: 3, updatedAt: '2026-12-20T00:00:00.000Z' }],
    getNoteError: new Error('notes unavailable')
  });
  const degraded = await failing.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(degraded.ok, true);
  assert.equal(degraded.data.watchedThrough, 3);
  assert.equal(degraded.data.noteLoadFailed, true);
  assert.equal(degraded.data.personalNote.hasContent, false);
  assert.equal(failing.calls.warnings.length, 1);
});

test('saveNote validates content, keeps createdAt, can clear a note and never exposes it to another user', async () => {
  const cachedSubject = { ...subject101(), detailFetchedAt: '2026-12-24T16:00:00.000Z' };
  const harness = createHarness({ openid: 'openid-A', subjects: { 101: cachedSubject } });

  const first = await harness.api.handle({
    action: 'saveNote',
    subjectId: '101',
    rating: '5',
    note: '  第一行\r\n第二行  ',
    tags: ['#神作', ' 神作 ', '原创', '  ']
  });
  assert.deepEqual(first, {
    ok: true,
    data: {
      subjectId: '101',
      rating: 5,
      note: '第一行\n第二行',
      tags: ['神作', '原创'],
      updatedAt: '2026-12-25T04:00:00.000Z',
      hasContent: true,
      deleted: false
    }
  });
  assert.deepEqual(harness.state.notes, [{
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    rating: 5,
    note: '第一行\n第二行',
    tags: ['神作', '原创'],
    createdAt: '2026-12-25T04:00:00.000Z',
    updatedAt: '2026-12-25T04:00:00.000Z'
  }]);

  harness.state.notes[0].createdAt = '2026-12-01T00:00:00.000Z';
  const updated = await harness.api.handle({ action: 'saveNote', subjectId: 101, rating: null, note: '  更新  ', tags: [] });
  assert.equal(updated.ok, true);
  assert.equal(updated.data.rating, null);
  assert.equal(updated.data.note, '更新');
  assert.deepEqual(updated.data.tags, []);
  assert.equal(updated.data.deleted, false);
  assert.equal(harness.state.notes.length, 1);
  assert.equal(harness.state.notes[0].createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(harness.state.notes[0].updatedAt, '2026-12-25T04:00:00.000Z');
  assert.equal(harness.calls.saveNote.length, 2);

  harness.state.openid = 'openid-B';
  const forB = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(forB.data.personalNote.hasContent, false);
  assert.equal(forB.data.personalNote.note, '');

  harness.state.openid = 'openid-A';
  const invalidCases = [
    [{ rating: 6 }, 'INVALID_RATING', '评分需要是 1 到 5 星之间的整数，或留空。'],
    [{ rating: '1.5' }, 'INVALID_RATING', '评分需要是 1 到 5 星之间的整数，或留空。'],
    [{ note: '长'.repeat(1001) }, 'INVALID_NOTE', '私人笔记不能超过 1000 个字符。'],
    [{ note: 123 }, 'INVALID_NOTE', '私人笔记不能超过 1000 个字符。'],
    [{ tags: ['1', '2', '3', '4', '5', '6'] }, 'INVALID_TAGS', '标签最多 5 个，每个最多 12 个字符。'],
    [{ tags: ['长'.repeat(13)] }, 'INVALID_TAGS', '标签最多 5 个，每个最多 12 个字符。'],
    [{ tags: '不是数组' }, 'INVALID_TAGS', '标签最多 5 个，每个最多 12 个字符。']
  ];
  for (const [fields, code, message] of invalidCases) {
    assert.deepEqual(await harness.api.handle({ action: 'saveNote', subjectId: '101', ...fields }), {
      ok: false,
      error: { code, message }
    });
  }
  assert.equal(harness.state.notes.length, 1);
  assert.equal(harness.calls.saveNote.length, 2);

  assert.deepEqual(await harness.api.handle({ action: 'saveNote', subjectId: '999', note: '不会保存' }), {
    ok: false,
    error: { code: 'SUBJECT_NOT_FOUND', message: '没有找到这部番剧，暂时不能保存私人记录。' }
  });

  const cleared = await harness.api.handle({ action: 'saveNote', subjectId: '101', rating: null, note: '   ', tags: [] });
  assert.deepEqual(cleared, {
    ok: true,
    data: {
      subjectId: '101',
      rating: null,
      note: '',
      tags: [],
      updatedAt: '',
      hasContent: false,
      deleted: true
    }
  });
  assert.equal(harness.state.notes.length, 0);
  assert.deepEqual(harness.calls.deleteNote, [{ openid: 'openid-A', subjectId: '101' }]);

  const clearedAgain = await harness.api.handle({ action: 'saveNote', subjectId: '101', rating: null, note: '', tags: [] });
  assert.equal(clearedAgain.ok, true);
  assert.equal(clearedAgain.data.deleted, false);
  assert.equal(harness.calls.saveNote.length, 2);

  const savedAgain = await harness.api.handle({ action: 'saveNote', subjectId: '101', note: '再次记录', tags: ['重温'] });
  assert.equal(savedAgain.ok, true);
  assert.equal(savedAgain.data.note, '再次记录');
  const removed = await harness.api.handle({ action: 'deleteNote', subjectId: '101' });
  assert.equal(removed.ok, true);
  assert.equal(removed.data.hasContent, false);
  assert.equal(removed.data.removed, true);
  assert.equal(harness.state.notes.length, 0);

  harness.state.openid = '';
  assert.deepEqual(await harness.api.handle({ action: 'saveNote', subjectId: '101', note: '匿名' }), {
    ok: false,
    error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' }
  });
  assert.equal(harness.state.notes.length, 0);
});

test('getSeasonIndex groups snapshot subjects by Beijing quarter without exposing raw snapshot data', async () => {
  const snapshot = {
    subjects: [
      {
        id: '302', name: '来季の話', nameCn: '来季番', displayName: '来季番', coverUrl: 'https://img.example/302.jpg',
        firstAirDate: '2027-01-09', airWeekday: 6, platform: 'TV', genres: ['日常'],
        totalEpisodes: 13, airingStatus: 'upcoming', summary: '不应下发的长简介'
      },
      {
        id: '303', name: '过去の話', displayName: '过去番', coverUrl: 'javascript:alert(1)',
        firstAirDate: '2026-09-30', airWeekday: 3, platform: 'WEB', genres: [],
        totalEpisodes: null, airingStatus: 'ended'
      },
      {
        id: '301', name: '夜のテスト', nameCn: '夜之测试', displayName: '夜之测试', coverUrl: 'https://img.example/301.jpg',
        firstAirDate: '2026-12-25', airWeekday: 5, platform: 'TV', genres: ['原创', '奇幻', 'hentai'],
        totalEpisodes: 12, airingStatus: 'airing'
      },
      { id: 'bad', name: '无效数据', firstAirDate: 'not-a-date' },
      { id: '301', name: '重复条目', firstAirDate: '2026-12-25' }
    ]
  };
  const harness = createHarness({ snapshot });
  const result = await harness.api.handle({ action: 'getSeasonIndex' });
  assert.equal(result.ok, true);
  assert.equal(result.data.currentQuarter, '2026-Q4');
  assert.equal(result.data.nextQuarter, '2027-Q1');
  assert.equal(result.data.currentQuarterLabel, '2026年10月新番');
  assert.equal(result.data.nextQuarterLabel, '2027年1月新番');
  assert.deepEqual(result.data.quarters, [
    { key: '2026-Q4', label: '2026年10月新番', count: 1, isCurrentSeason: true, isNextSeason: false },
    { key: '2027-Q1', label: '2027年1月新番', count: 1, isCurrentSeason: false, isNextSeason: true },
    { key: '2026-Q3', label: '2026年7月新番', count: 1, isCurrentSeason: false, isNextSeason: false }
  ]);
  assert.deepEqual(result.data.items.map((item) => item.subjectId), ['303', '301', '302']);
  assert.deepEqual(result.data.items[1], {
    subjectId: '301',
    title: '夜之测试',
    originalTitle: '夜のテスト',
    coverUrl: 'https://img.example/301.jpg',
    quarter: '2026-Q4',
    quarterLabel: '2026年10月新番',
    weekday: 5,
    weekdayLabel: '周五',
    airDate: '2026-12-25',
    airDateLabel: '12月25日',
    platform: 'TV',
    platformLabel: 'TV 动画',
    genres: ['原创', '奇幻'],
    status: 'airing',
    statusLabel: '连载中',
    totalEpisodes: 12,
    isCurrentSeason: true,
    isNextSeason: false
  });
  assert.equal(result.data.items[0].coverUrl, '');
  assert.equal(result.data.items[0].totalEpisodes, 0);
  assert.equal(result.data.items[2].isNextSeason, true);
  assert.equal(result.data.items[2].statusLabel, '即将开播');
  assert.equal('summary' in result.data.items[1], false);

  const empty = createHarness({ snapshot: { subjects: [] } });
  assert.deepEqual(await empty.api.handle({ action: 'getSeasonIndex' }), {
    ok: false,
    error: { code: 'SNAPSHOT_UNAVAILABLE', message: '季度新番数据还没准备好，请稍后再试。' }
  });
  const unsupported = createHarness({});
  assert.deepEqual(await unsupported.api.handle({ action: 'getSeasonIndex' }), {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(unsupported.calls.errors.length, 1);
});

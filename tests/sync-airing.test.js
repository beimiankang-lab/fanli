const test = require('node:test');
const assert = require('node:assert/strict');
const { createSyncAiringHandler } = require('../cloudfunctions/syncAiring/handler');

const NOW = '2026-10-06T04:00:00.000Z';
const silentLogger = { warn() {}, error() {} };

const activeDetail = {
  id: 101, type: 2, name: '夜のテスト', name_cn: '夜之测试', platform: 'TV',
  meta_tags: ['日本', 'TV'], date: '2026-10-06', eps: 12,
  images: { large: 'https://img.example/101.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-22' }]
};

const endedDetail = {
  id: 202, type: 2, name: '終わった番', platform: 'WEB', meta_tags: ['日本', 'WEB'],
  date: '2026-07-07', infobox: [{ key: '话数', value: '12话' }, { key: '播放结束', value: '2026-09-29' }]
};

const chineseDetail = {
  ...activeDetail, id: 303, name: '国产动画', platform: 'WEB', meta_tags: ['中国', 'WEB']
};

function fixtureCalendar() {
  return [
    { weekday: { id: 2 }, items: [{ id: 101, name: '夜のテスト', air_weekday: 2 }, { id: 303, name: '国产动画' }] },
    { weekday: { id: 3 }, items: [{ id: 202, name: '終わった番', air_weekday: 3 }] }
  ];
}

function createRepository(initial) {
  const state = { status: initial || null, committed: null, commits: 0, saves: [] };
  const repository = {
    async getSyncStatus() { return state.status; },
    async commitAiringSnapshot(snapshot) { state.commits += 1; state.committed = snapshot; },
    async saveSyncStatus(record) { state.saves.push(record); state.status = record; }
  };
  return { repository, state };
}

function createSource(overrides) {
  const calls = { calendar: 0, subject: [], episodes: [] };
  const detailsById = { 101: activeDetail, 202: endedDetail, 303: chineseDetail };
  const episodesById = {
    101: [{ id: 1101, type: 0, ep: 1, name: '第一话', airdate: '2026-10-06' }],
    202: [{ id: 1201, type: 0, ep: 12, airdate: '2026-09-29' }]
  };
  const source = {
    async fetchCalendar() { calls.calendar += 1; return fixtureCalendar(); },
    async fetchSubject(id) { calls.subject.push(id); return detailsById[id]; },
    async fetchEpisodes(id) { calls.episodes.push(id); return episodesById[id] || []; }
  };
  const custom = overrides || {};
  if (custom.fetchCalendar) source.fetchCalendar = async () => { calls.calendar += 1; return custom.fetchCalendar(); };
  if (custom.fetchSubject) source.fetchSubject = async (id) => { calls.subject.push(id); return custom.fetchSubject(id); };
  if (custom.fetchEpisodes) source.fetchEpisodes = async (id) => { calls.episodes.push(id); return custom.fetchEpisodes(id); };
  return { source, calls };
}

function createHandler(repository, source) {
  return createSyncAiringHandler({ repository, dataSource: source, now: () => new Date(NOW), logger: silentLogger });
}

test('sync reads Bangumi, commits one normalized snapshot, then records a successful sync', async () => {
  const { repository, state } = createRepository(null);
  const { source, calls } = createSource();
  const handler = createHandler(repository, source);
  const result = await handler.handle({});
  assert.equal(result.ok, true);
  assert.equal(result.data.status, 'ok');
  assert.equal(result.data.lastAttemptAt, NOW);
  assert.equal(result.data.lastSuccessAt, NOW);
  assert.equal(result.data.summary.includedSubjects, 2);
  assert.equal(result.data.summary.endedSubjects, 1);
  assert.equal(calls.calendar, 1);
  assert.deepEqual(calls.subject.slice().sort((a, b) => a - b), [101, 202, 303]);
  assert.deepEqual(calls.episodes.slice().sort((a, b) => a - b), [101, 202]);
  assert.equal(state.commits, 1);
  assert.deepEqual(state.committed.subjects.map((subject) => subject.id), ['101', '202']);
  assert.equal(state.committed.subjects[1].isAiring, false);
  assert.equal(state.committed.episodes.length, 2);
  assert.equal(state.committed.episodes[0].displayDateKey, '2026-10-06');
  assert.equal(state.committed.episodes[0].airTimeUtc, null);
  assert.equal(state.status.status, 'ok');
  assert.equal(state.saves.length, 1);
  assert.equal(state.saves[0].errorCode, null);
  assert.equal(state.status.summary.endedSubjects, 1);
});

test('an upstream failure mid-sync writes no snapshot and retains the previous success timestamp', async () => {
  const previous = {
    status: 'ok', lastAttemptAt: '2026-10-05T20:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z', summary: { includedSubjects: 2 }
  };
  const { repository, state } = createRepository(previous);
  const { source } = createSource({
    async fetchEpisodes(id) {
      if (id === 202) throw new Error('upstream timeout');
      return [];
    }
  });
  const result = await createHandler(repository, source).handle({});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SYNC_FAILED');
  assert.match(result.error.message, /保留上次可用数据/);
  assert.equal(state.commits, 0, 'partial fetch results must never be committed');
  assert.equal(state.committed, null);
  assert.equal(state.status.status, 'error');
  assert.equal(state.status.lastAttemptAt, NOW);
  assert.equal(state.status.lastSuccessAt, previous.lastSuccessAt);
  assert.equal(state.status.errorCode, 'SYNC_FAILED');
  assert.match(state.status.message, /upstream timeout/);
  assert.equal(state.status.summary, null);
});

test('an empty or non-applicable calendar is an error and never deletes existing caches', async () => {
  const { repository, state } = createRepository(null);
  const emptySource = createSource({ fetchCalendar: async () => [] });
  const emptyResult = await createHandler(repository, emptySource.source).handle({ action: 'sync' });
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.error.code, 'SYNC_FAILED');
  assert.equal(state.commits, 0);
  assert.equal(state.status.errorCode, 'EMPTY_CALENDAR');

  const { repository: repo2, state: state2 } = createRepository(null);
  const foreignSource = {
    async fetchCalendar() { return [{ weekday: { id: 1 }, items: [{ id: 303 }] }]; },
    async fetchSubject(id) { return { ...chineseDetail, id }; },
    async fetchEpisodes() { return []; }
  };
  const foreignResult = await createHandler(repo2, foreignSource).handle({});
  assert.equal(foreignResult.ok, false);
  assert.equal(state2.commits, 0);
  assert.equal(state2.status.errorCode, 'EMPTY_CATALOG');
  assert.equal(state2.status.lastSuccessAt, null);
});

test('status and unknown action are handled without touching the data source', async () => {
  const { repository } = createRepository({
    kind: 'syncAiring', status: 'ok', lastAttemptAt: NOW, lastSuccessAt: NOW, summary: { includedSubjects: 2 }
  });
  const { source, calls } = createSource();
  const handler = createHandler(repository, source);

  const status = await handler.handle({ action: 'status' });
  assert.equal(status.ok, true);
  assert.deepEqual(status.data, { status: 'ok', lastAttemptAt: NOW, lastSuccessAt: NOW, summary: { includedSubjects: 2 } });
  assert.equal(calls.calendar, 0);

  const never = createHandler(createRepository(null).repository, source);
  assert.deepEqual((await never.handle({ action: 'status' })).data, {
    status: 'never', lastAttemptAt: null, lastSuccessAt: null, summary: null
  });

  const unknown = await handler.handle({ action: 'deleteEverything' });
  assert.deepEqual(unknown, { ok: false, error: { code: 'UNKNOWN_ACTION', message: '不支持的同步操作。' } });
});

test('repository status failure is reported as a readable error instead of throwing', async () => {
  const repository = {
    async getSyncStatus() { throw new Error('db offline'); },
    async commitAiringSnapshot() {},
    async saveSyncStatus() {}
  };
  const { source } = createSource();
  const handler = createHandler(repository, source);
  const result = await handler.handle({ action: 'status' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INTERNAL_ERROR');
  assert.equal(result.error.message, '暂时无法读取同步状态，请稍后重试。');
});

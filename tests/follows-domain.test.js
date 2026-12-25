const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ENDED_NEXT_EPISODE_LABEL,
  NO_NEXT_EPISODE_LABEL,
  STATUS_LABELS,
  buildFollowItems,
  createFollowRecord,
  deriveNextEpisode,
  filterAiringItems,
  filterWeekView,
  makeFollowId,
  normalizeFollowedSubjectIds,
  normalizeSubjectId,
  presentFollowItem
} = require('../shared/follows');

const NOW = new Date('2026-12-25T04:00:00.000Z'); // Beijing: 2026-12-25 12:00

test('follow records default reminders to off and require an owner, a valid subject id and a valid timestamp', () => {
  assert.equal(makeFollowId(' openid-A ', ' 101 '), 'openid-A_101');
  assert.equal(normalizeSubjectId('101'), '101');
  assert.equal(normalizeSubjectId(101), '101');
  assert.equal(normalizeSubjectId('0101'), null);
  assert.equal(normalizeSubjectId('abc'), null);
  assert.notEqual(STATUS_LABELS.airing, undefined);
  assert.notEqual(STATUS_LABELS.ended, undefined);

  const record = createFollowRecord({ openid: ' openid-A ', subjectId: 101, now: NOW });
  assert.deepEqual(record, {
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    remind: false,
    followedAt: '2026-12-25T04:00:00.000Z',
    remindUpdatedAt: null,
    updatedAt: '2026-12-25T04:00:00.000Z'
  });

  for (const input of [
    { openid: '', subjectId: '101', now: NOW },
    { openid: 'openid-A', subjectId: '0', now: NOW },
    { openid: 'openid-A', subjectId: '101', now: new Date('not a date') },
    null
  ]) {
    assert.throws(() => createFollowRecord(input), TypeError);
  }
});

test('deriveNextEpisode picks the earliest un-aired episode, preserving exact times and treating a date-only today as upcoming', () => {
  const subject = { airingStatus: 'airing', isAiring: true };
  const exactNext = deriveNextEpisode(subject, [
    { id: 'past-exact', number: 1, airTimeUtc: '2026-12-25T03:59:59.000Z' },
    { id: 'future-exact', number: 2, airTimeUtc: '2026-12-25T15:30:00.000Z' },
    { id: 'tomorrow-unknown', number: 3, displayDateKey: '2026-12-26', airDate: '2026-12-26' }
  ], NOW);
  assert.deepEqual(exactNext, {
    episodeId: 'future-exact',
    number: 2,
    episodeLabel: '第2话',
    dateKey: '2026-12-25',
    hasExactTime: true,
    airTimeUtc: '2026-12-25T15:30:00.000Z',
    timeText: '23:30',
    displayText: '第2话 · 2026-12-25 23:30（北京时间）'
  });

  const dateOnlyNext = deriveNextEpisode(subject, [
    { id: 'yesterday', number: 4, airDate: '2026-12-24' },
    { id: 'today', number: 5, displayDateKey: '2026-12-25', airDate: '2026-12-24' },
    { id: 'tomorrow', number: 6, airDate: '2026-12-26' }
  ], NOW);
  assert.equal(dateOnlyNext.episodeId, 'today');
  assert.equal(dateOnlyNext.dateKey, '2026-12-25');
  assert.equal(dateOnlyNext.hasExactTime, false);
  assert.equal(dateOnlyNext.airTimeUtc, null);
  assert.equal(dateOnlyNext.timeText, '具体时刻未定');
  assert.equal(dateOnlyNext.displayText, '第5话 · 2026-12-25 · 具体时刻未定');

  const fallbackDate = deriveNextEpisode(subject, [
    { id: 'bad-display-date', number: 7, displayDateKey: 'not-a-date', airDate: '2026-12-26' }
  ], NOW);
  assert.equal(fallbackDate.episodeId, 'bad-display-date');
  assert.equal(fallbackDate.dateKey, '2026-12-26');

  assert.equal(deriveNextEpisode(subject, [
    { id: 'past-date', number: 1, airDate: '2026-12-24' },
    { id: 'past-exact', number: 2, airTimeUtc: '2026-12-25T03:59:59.000Z' }
  ], NOW), null);

  assert.equal(deriveNextEpisode({ airingStatus: 'ended', isAiring: false }, [
    { id: 'future', number: 12, airDate: '2026-12-31' }
  ], NOW), null);
  assert.equal(deriveNextEpisode({ isAiring: false }, [
    { id: 'future', number: 12, airDate: '2026-12-31' }
  ], NOW), null);

  const upcoming = deriveNextEpisode({ airingStatus: 'upcoming', isAiring: true }, [
    { id: 'first', number: 1, airTimeUtc: '2026-12-26T02:00:00.000Z' }
  ], NOW);
  assert.equal(upcoming.episodeId, 'first');
  assert.equal(upcoming.timeText, '10:00');

  assert.throws(() => deriveNextEpisode(subject, [], null), TypeError);
});

test('presentFollowItem stays honest for ended, missing and sparse subjects while keeping the required list fields', () => {
  const follow = {
    subjectId: '101',
    followedAt: '2026-12-24T16:00:00.000Z',
    remind: false,
    remindUpdatedAt: null
  };
  const airing = presentFollowItem(follow, {
    id: '101',
    name: '夜のテスト',
    nameCn: '夜之测试',
    coverUrl: 'https://img.example/101.jpg',
    airingStatus: 'airing',
    isAiring: true
  }, [
    { id: 'ep-7', number: 7, displayDateKey: '2026-12-25', airDate: '2026-12-24' }
  ], NOW);
  assert.equal(airing.subjectId, '101');
  assert.equal(airing.displayName, '夜之测试');
  assert.equal(airing.originalName, '夜のテスト');
  assert.equal(airing.coverUrl, 'https://img.example/101.jpg');
  assert.equal(airing.status, 'airing');
  assert.equal(airing.statusLabel, '连载中');
  assert.equal(airing.isEnded, false);
  assert.equal(airing.remind, false);
  assert.equal(airing.followedAt, '2026-12-24T16:00:00.000Z');
  assert.equal(airing.remindUpdatedAt, null);
  assert.equal(airing.nextEpisode.episodeId, 'ep-7');
  assert.equal(airing.nextEpisodeText, '第7话 · 2026-12-25 · 具体时刻未定');

  const ended = presentFollowItem({ subjectId: 202, remind: true }, {
    id: '202',
    name: '終わった',
    nameCn: '完结番',
    coverUrl: 'http://img.example/202.jpg',
    airingStatus: 'ended',
    isAiring: false
  }, [
    { id: 'future', number: 99, airDate: '2026-12-31' }
  ], NOW);
  assert.equal(ended.displayName, '完结番');
  assert.equal(ended.status, 'ended');
  assert.equal(ended.statusLabel, '已完结');
  assert.equal(ended.isEnded, true);
  assert.equal(ended.remind, true);
  assert.equal(ended.nextEpisode, null);
  assert.equal(ended.nextEpisodeText, ENDED_NEXT_EPISODE_LABEL);
  assert.equal(ended.nextEpisodeText, '已完结，不再有下一集');

  const missing = presentFollowItem({ subjectId: 404, followedAt: ' 2026-12-25T00:00:00.000Z ' }, null, [], NOW);
  assert.equal(missing.subjectId, '404');
  assert.equal(missing.displayName, '未命名番剧 #404');
  assert.equal(missing.originalName, '');
  assert.equal(missing.coverUrl, '');
  assert.equal(missing.status, 'unknown');
  assert.equal(missing.statusLabel, '状态未定');
  assert.equal(missing.isEnded, false);
  assert.equal(missing.nextEpisode, null);
  assert.equal(missing.nextEpisodeText, NO_NEXT_EPISODE_LABEL);
  assert.equal(missing.followedAt, '2026-12-25T00:00:00.000Z');

  const sparse = presentFollowItem(follow, {
    id: 101,
    name: '夜の测试',
    coverUrl: 'javascript:alert(1)',
    airingStatus: 'unknown'
  }, [], NOW);
  assert.equal(sparse.displayName, '夜の测试');
  assert.equal(sparse.originalName, '');
  assert.equal(sparse.coverUrl, '');
  assert.equal(sparse.nextEpisodeText, NO_NEXT_EPISODE_LABEL);

  assert.equal(presentFollowItem({ subjectId: 'bad' }, null, [], NOW), null);
  assert.throws(() => presentFollowItem(follow, null, [], null), TypeError);
});

test('buildFollowItems orders by follow time, deduplicates subjects and joins episodes for each subject', () => {
  const items = buildFollowItems({
    follows: [
      { subjectId: 101, followedAt: '2026-12-24T16:00:00.000Z', remind: false },
      { subjectId: 202, followedAt: '2026-12-25T03:00:00.000Z', remind: true },
      { subjectId: '101', followedAt: '2026-12-25T03:30:00.000Z', remind: true },
      null,
      { subjectId: 'bad' }
    ],
    subjects: [
      { id: '101', name: '夜のテスト', nameCn: '夜之测试', airingStatus: 'airing', isAiring: true },
      { id: '202', name: '完结番', nameCn: '完结番', airingStatus: 'ended', isAiring: false }
    ],
    episodesBySubjectId: {
      101: [
        { id: 'ep-5', number: 5, displayDateKey: '2026-12-25' },
        { id: 'ep-6', number: 6, displayDateKey: '2026-12-26' }
      ],
      202: [{ id: 'ep-9', number: 9, airDate: '2026-12-26' }]
    },
    now: NOW
  });

  assert.deepEqual(items.map((item) => item.subjectId), ['202', '101']);
  assert.equal(items[0].remind, true);
  assert.equal(items[0].statusLabel, '已完结');
  assert.equal(items[0].nextEpisode, null);
  assert.equal(items[0].nextEpisodeText, ENDED_NEXT_EPISODE_LABEL);
  assert.equal(items[1].remind, false, 'the first follow record wins over a duplicate');
  assert.equal(items[1].nextEpisode.episodeId, 'ep-5');
  assert.equal(items[1].nextEpisodeText, '第5话 · 2026-12-25 · 具体时刻未定');
  assert.throws(() => buildFollowItems({ follows: [], subjects: [], now: null }), TypeError);
});

test('follow filters return new collections and recompute the week counts without touching the source view', () => {
  const items = [
    { subjectId: '101', name: 'A' },
    { subjectId: 202, name: 'B' },
    { subjectId: '303', name: 'C' }
  ];
  assert.deepEqual(normalizeFollowedSubjectIds([101, '101', '0', null, '002', ' 202 ']), ['101', '202']);

  const selected = filterAiringItems(items, ['101', 303], true);
  assert.deepEqual(selected.map((item) => item.subjectId), ['101', '303']);
  const all = filterAiringItems(items, ['101'], false);
  assert.equal(all.length, 3);
  assert.notEqual(all, items);
  assert.deepEqual(filterAiringItems(null, ['101'], true), []);

  const view = {
    weekStart: '2026-12-21',
    days: [
      { dateKey: '2026-12-21', items: [items[0], items[1]], count: 2 },
      { dateKey: '2026-12-22', items: [], count: 0 },
      { dateKey: '2026-12-23', items: [items[2]], count: 1 }
    ],
    totalCount: 3
  };
  const filtered = filterWeekView(view, ['101', '303'], true);
  assert.deepEqual(filtered.days.map((day) => day.count), [1, 0, 1]);
  assert.equal(filtered.totalCount, 2);
  assert.equal(filtered.weekStart, view.weekStart);
  assert.deepEqual(view.days.map((day) => day.count), [2, 0, 1], 'source view is not mutated');
  assert.equal(view.totalCount, 3);
  assert.equal(filterWeekView(view, [], false).totalCount, 3);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const time = require('../shared/time');
const airing = require('../shared/airing');

test('shared time keeps fixed UTC+8 arithmetic and strict calendar dates', () => {
  assert.equal(time.getBeijingDateKey(new Date('2026-12-24T16:00:00.000Z')), '2026-12-25');
  assert.equal(time.getBeijingDateKey(new Date('2026-12-24T15:59:59.000Z')), '2026-12-24');
  assert.equal(time.getBeijingDateKey('not-a-date'), null);
  assert.equal(time.formatBeijingDateTime('2026-10-06T04:05:00.000Z'), '2026-10-06 12:05');
  assert.equal(time.formatBeijingDateLabel('2026-10-06T04:00:00.000Z'), '10月6日 · 周二');
  assert.equal(time.normalizeDateKey('2026-10-6'), '2026-10-06');
  assert.equal(time.normalizeDateKey('2026/10/06'), '2026-10-06');
  assert.equal(time.normalizeDateKey('2026年10月6日'), '2026-10-06');
  assert.equal(time.normalizeDateKey('2026-10-06T12:34:00+08:00'), '2026-10-06');
  assert.equal(time.normalizeDateKey('2026-02-30'), null);
  assert.equal(time.normalizeDateKey(''), null);
  assert.equal(time.addDaysToDateKey('2026-12-31', 1), '2027-01-01');
  assert.equal(time.getWeekdayFromDateKey('2026-10-06'), 2);
  assert.equal(time.getWeekdayFromDateKey('2026-10-11'), 0);
  assert.equal(time.getDateKeyForWeekdayInWeek('2026-12-28', 1), '2026-12-28');
  assert.equal(time.getDateKeyForWeekdayInWeek('2026-10-05', 7), '2026-10-11');
  assert.equal(time.getDateKeyForWeekdayInWeek('2026-10-05', 0), null);
});

const activeDetail = {
  id: 101,
  type: 2,
  name: '夜のテスト',
  name_cn: '夜之测试',
  platform: 'TV',
  meta_tags: ['日本', 'TV'],
  date: '2026-10-06',
  eps: 12,
  total_episodes: 999,
  images: { large: 'https://img.example/101.jpg' },
  infobox: [
    { key: '话数', value: '12' },
    { key: '播放结束', value: '2026-12-22' }
  ]
};

const endedDetail = {
  id: 202,
  type: 2,
  name: '終わった番',
  name_cn: '',
  platform: 'WEB',
  meta_tags: ['日本', 'WEB'],
  date: '2026-07-07',
  infobox: [
    { key: '话数', value: '12话' },
    { key: '播放结束', value: '2026-09-29' }
  ]
};

function calendarWith(days) {
  return days.map((day) => ({
    weekday: { id: day.weekdayId, cn: `周${day.weekdayId}` },
    items: day.items
  }));
}

function rawEpisode(id, ep, airdate, extra) {
  return { id, type: 0, ep, name: `Episode ${ep}`, airdate, ...(extra || {}) };
}

function makeClock() {
  return () => new Date('2026-10-06T04:00:00.000Z');
}

test('only Japanese TV/WEB anime from Bangumi is accepted', () => {
  assert.equal(airing.isSupportedJapaneseSubject(activeDetail), true);
  assert.equal(airing.isSupportedJapaneseSubject(endedDetail), true);
  assert.equal(airing.isSupportedJapaneseSubject({ ...activeDetail, meta_tags: ['中国', 'WEB'] }), false);
  assert.equal(airing.isSupportedJapaneseSubject({ ...activeDetail, platform: 'MOVIE' }), false);
  assert.equal(airing.isSupportedJapaneseSubject({ ...activeDetail, type: 1 }), false);
  assert.equal(airing.isSupportedJapaneseSubject(null), false);
});

test('subject normalization reads explicit totals and never guesses broadcast clocks', () => {
  const calendarEntry = {
    weekdayId: 2,
    item: { id: 101, name: '夜のテスト', name_cn: '夜之测试', air_date: '2026-10-06', air_weekday: 2 }
  };
  const subject = airing.normalizeSubject(activeDetail, calendarEntry, '2026-10-06T04:00:00.000Z');
  assert.equal(subject.id, '101');
  assert.equal(subject.displayName, '夜之测试');
  assert.equal(subject.totalEpisodes, 12, 'detail.eps wins over total_episodes and infobox');
  assert.equal(subject.endDate, '2026-12-22');
  assert.equal(subject.airWeekday, 2);
  assert.equal(subject.coverUrl, 'https://img.example/101.jpg');

  const fallbackTotal = airing.normalizeSubject(
    { ...activeDetail, eps: undefined, infobox: [{ key: '话数', value: '12话' }] },
    calendarEntry,
    '2026-10-06T04:00:00.000Z'
  );
  assert.equal(fallbackTotal.totalEpisodes, 12);

  const episodes = airing.normalizeEpisodes([
    rawEpisode(2, 2, '2026-10-13'),
    rawEpisode(1, 1, '2026-10-06'),
    { id: 9, type: 1, ep: 0, airdate: '2026-10-06' },
    { id: 10, type: 2, ep: 99, airdate: '2026-10-06' },
    rawEpisode(11, 3, '2026-10-20', { type: undefined })
  ], subject, '2026-10-06T04:00:00.000Z');
  assert.deepEqual(episodes.map((episode) => episode.id), ['1', '2', '11']);
  assert.equal(episodes[0].displayDateKey, '2026-10-06');
  assert.equal(episodes[0].airTimeUtc, null);
  assert.equal(episodes[0].hasExactTime, false);
  assert.equal(episodes[0].title, 'Episode 1');
  assert.equal(episodes[0].subjectId, '101');

  assert.deepEqual(airing.normalizeEpisodes([], subject, '2026-10-06T04:00:00.000Z'), []);
  const sparseEpisode = airing.normalizeEpisodes(
    [{ type: 0, ep: 4, name: '', name_cn: '', airdate: '' }],
    subject,
    '2026-10-06T04:00:00.000Z'
  )[0];
  assert.equal(sparseEpisode.id, '101:ep-4');
  assert.equal(sparseEpisode.title, '第4话');
  assert.equal(sparseEpisode.displayDateKey, null);
});

test('airing status uses end date, explicit totals and uncertainty safely', () => {
  const todayKey = '2026-10-06';
  assert.equal(airing.determineAiringStatus({
    firstAirDate: '2026-07-07', endDate: '2026-09-29', totalEpisodes: 12, episodes: [], todayKey
  }), 'ended');
  assert.equal(airing.determineAiringStatus({
    firstAirDate: '2026-07-07', endDate: null, totalEpisodes: 12,
    episodes: Array.from({ length: 12 }, (_, index) => ({ airDate: `2026-09-${String(index + 1).padStart(2, '0')}` })),
    todayKey
  }), 'ended');
  assert.equal(airing.determineAiringStatus({
    firstAirDate: '2026-10-13', endDate: null, totalEpisodes: null, episodes: [], todayKey
  }), 'upcoming');
  assert.equal(airing.determineAiringStatus({
    firstAirDate: '2026-07-07', endDate: null, totalEpisodes: null, episodes: [{ airDate: '2026-09-29' }], todayKey
  }), 'airing', 'missing total and end date must not be guessed as ended');
  assert.equal(airing.determineAiringStatus({
    firstAirDate: '2026-07-07', endDate: '2026-10-06', totalEpisodes: 12,
    episodes: [{ airDate: '2026-10-06' }], todayKey
  }), 'airing', 'a final episode airing today is still airing');
});

test('snapshot keeps ended subjects for cache, excludes non-Japanese, and today only counts active entries', () => {
  const calendar = calendarWith([
    { weekdayId: 2, items: [{ id: 101, name: '夜のテスト', name_cn: '夜之测试', air_weekday: 2 }, { id: 303, name: '国产动画' }, { id: 404, name: '未知条目' }] },
    { weekdayId: 3, items: [{ id: 202, name: '終わった番', air_weekday: 3 }] }
  ]);
  const detailsById = {
    101: activeDetail,
    202: endedDetail,
    303: { ...activeDetail, id: 303, meta_tags: ['中国', 'WEB'], platform: 'WEB' }
  };
  const episodesById = {
    101: [rawEpisode(1101, 1, '2026-10-06')],
    202: [rawEpisode(1201, 12, '2026-09-29')]
  };
  const snapshot = airing.buildAiringSnapshot({ calendar, detailsById, episodesById, now: '2026-10-06T04:00:00.000Z' });
  assert.deepEqual(snapshot.subjects.map((subject) => subject.id), ['101', '202']);
  assert.equal(snapshot.subjects[0].airingStatus, 'airing');
  assert.equal(snapshot.subjects[1].airingStatus, 'ended');
  assert.equal(snapshot.subjects[1].isAiring, false);
  assert.equal(snapshot.subjects[1].displayName, '終わった番');
  assert.deepEqual(snapshot.activeSubjectIds, ['101']);
  assert.deepEqual(snapshot.episodes.map((episode) => episode.id), ['1101', '1201']);
  assert.equal(snapshot.summary.calendarSubjects, 4);
  assert.equal(snapshot.summary.includedSubjects, 2);
  assert.equal(snapshot.summary.skippedSubjects, 2);
  assert.equal(snapshot.summary.endedSubjects, 1);

  assert.throws(() => airing.buildAiringSnapshot({ calendar: [], now: '2026-10-06T04:00:00Z' }), /calendar contains no subjects/);
  assert.throws(() => airing.buildAiringSnapshot({ calendar: 'bad', now: '2026-10-06T04:00:00Z' }), /requires a calendar array/);
});

test('today view is Beijing-day filtered, sorts exact times first, and labels unknown times without guessing', () => {
  const now = '2026-10-06T04:00:00.000Z';
  const subjects = [
    { id: '101', displayName: '夜之测试', name: '夜のテスト', coverUrl: 'https://img.example/101.jpg', isAiring: true, airingStatus: 'airing' },
    { id: '102', displayName: '深夜放送', isAiring: true, airingStatus: 'airing' },
    { id: '103', displayName: '未知时刻', isAiring: true, airingStatus: 'upcoming' },
    { id: '202', displayName: '已完结', isAiring: false, airingStatus: 'ended' }
  ];
  const episodes = [
    { id: 'e1', subjectId: '101', number: 1, displayDateKey: '2026-10-06', airTimeUtc: '2026-10-06T13:00:00.000Z' },
    { id: 'e2', subjectId: '102', number: 2, displayDateKey: '2026-10-06', airTimeUtc: '2026-10-06T09:30:00.000Z' },
    { id: 'e3', subjectId: '103', number: 2, displayDateKey: '2026-10-06', airTimeUtc: null },
    { id: 'e4', subjectId: '101', number: 5, displayDateKey: '2026-10-06' },
    { id: 'e5', subjectId: '202', number: 12, displayDateKey: '2026-10-06', airTimeUtc: '2026-10-06T08:00:00.000Z' },
    { id: 'e6', subjectId: '101', number: 3, displayDateKey: '2026-10-05', airTimeUtc: null }
  ];
  const view = airing.buildTodayView({ episodes, subjects, now });
  assert.equal(view.dateKey, '2026-10-06');
  assert.equal(view.dateLabel, '10月6日 · 周二');
  assert.deepEqual(view.items.map((item) => item.id), ['e2', 'e1', 'e4', 'e3']);
  assert.deepEqual(view.items.slice(0, 2).map((item) => [item.timeText, item.isTimeUnknown]), [['17:30', false], ['21:00', false]]);
  assert.equal(view.items[2].timeText, '具体时刻未定');
  assert.equal(view.items[2].isTimeUnknown, true);
  assert.equal(view.items[2].episodeLabel, '第5话');
  assert.equal(view.items[0].subjectName, '深夜放送');
  assert.equal(view.items[0].subjectOriginalName, '');
  assert.equal(view.items[1].coverUrl, 'https://img.example/101.jpg');
  assert.equal(Object.prototype.hasOwnProperty.call(view.items[0], '_sortTime'), false);
  assert.deepEqual(airing.buildTodayView({ episodes: [], subjects, now }).items, []);
  assert.throws(() => airing.buildTodayView({ episodes, subjects, now: 'bad' }), /requires a valid now value/);
});

test('sync status presentation exposes only safe status fields', () => {
  const raw = {
    status: 'error', lastAttemptAt: '2026-10-06T04:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z',
    message: 'secret internal message', summary: { includedSubjects: 3 }, extra: 'hidden'
  };
  assert.deepEqual(airing.presentSyncStatus(raw), {
    status: 'error', lastAttemptAt: '2026-10-06T04:00:00.000Z', lastSuccessAt: '2026-10-05T20:00:00.000Z'
  });
  assert.deepEqual(airing.presentSyncStatus(null), { status: 'never', lastAttemptAt: null, lastSuccessAt: null });
});

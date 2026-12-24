const test = require('node:test');
const assert = require('node:assert/strict');

const { buildTodayView, buildWeekView } = require('../shared/airing');
const {
  addDaysToDateKey,
  getDateKeyForWeekdayInWeek,
  getWeekDateKeys,
  getWeekStartDateKey
} = require('../shared/time');

test('weeks start on Monday and cross month and year boundaries without UTC drift', () => {
  assert.equal(getWeekStartDateKey('2026-10-08'), '2026-10-05');
  assert.equal(getWeekStartDateKey('2026-10-05'), '2026-10-05');
  assert.equal(getWeekStartDateKey('2026-10-11'), '2026-10-05');
  assert.deepEqual(getWeekDateKeys('2026-10-07'), [
    '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'
  ]);
  assert.equal(getWeekStartDateKey('2026-11-30'), '2026-11-30');
  assert.equal(addDaysToDateKey('2026-11-30', 6), '2026-12-06');
  assert.equal(getWeekStartDateKey('2026-12-31'), '2026-12-28');
  assert.equal(getWeekStartDateKey('2027-01-01'), '2026-12-28');
  assert.equal(getDateKeyForWeekdayInWeek('2026-12-28', 7), '2027-01-03');
});

test('buildWeekView groups by Beijing day, orders exact times first and falls back to broadcast weekday', () => {
  const subjects = [
    { id: '101', displayName: '跨日番', coverUrl: 'https://img.example/101.jpg', isAiring: true, airingStatus: 'airing', airWeekday: 2 },
    { id: '102', displayName: '无时刻番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 2 },
    { id: '103', displayName: '晚间番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 2 },
    { id: '104', displayName: '周四番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 4 },
    { id: '105', displayName: '已完结番', coverUrl: '', isAiring: true, airingStatus: 'ended', airWeekday: 3 },
    { id: '106', displayName: '非连载番', coverUrl: '', isAiring: false, airingStatus: 'airing', airWeekday: 3 },
    { id: '107', displayName: '下周番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 1 },
    { id: '108', displayName: '周日番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 7 }
  ];
  const episodes = [
    { id: 'e-exact-early', subjectId: 101, number: 3, displayDateKey: '2026-10-05', airTimeUtc: '2026-10-05T16:30:00.000Z' },
    { id: 'e-unknown', subjectId: 102, number: 2, displayDateKey: '2026-10-06', airTimeUtc: null },
    { id: 'e-exact-late', subjectId: 103, number: 4, displayDateKey: '2026-10-06', airTimeUtc: '2026-10-06T13:00:00.000Z' },
    { id: 'e-weekday-thursday', subjectId: 104, number: 5, displayDateKey: '', airTimeUtc: null },
    { id: 'e-ended', subjectId: 105, number: 6, displayDateKey: '2026-10-07', airTimeUtc: null },
    { id: 'e-not-airing', subjectId: 106, number: 7, displayDateKey: '2026-10-07', airTimeUtc: null },
    { id: 'e-next-week', subjectId: 107, number: 1, displayDateKey: '2026-10-12', airTimeUtc: null },
    { id: 'e-weekday-sunday', subjectId: 108, number: 8, displayDateKey: '', airTimeUtc: null }
  ];

  const view = buildWeekView({
    episodes,
    subjects,
    now: new Date('2026-10-06T04:00:00.000Z'),
    weekStart: '2026-10-09'
  });

  assert.equal(view.weekStart, '2026-10-05');
  assert.equal(view.weekEnd, '2026-10-11');
  assert.equal(view.prevWeekStart, '2026-09-28');
  assert.equal(view.nextWeekStart, '2026-10-12');
  assert.equal(view.todayKey, '2026-10-06');
  assert.equal(view.rangeLabel, '2026年10月5日 – 10月11日');
  assert.equal(view.totalCount, 5);
  assert.deepEqual(view.days.map((day) => day.weekdayLabel), ['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  assert.deepEqual(view.days.map((day) => day.monthDay), ['10/05', '10/06', '10/07', '10/08', '10/09', '10/10', '10/11']);
  assert.deepEqual(view.days.map((day) => day.isToday), [false, true, false, false, false, false, false]);
  assert.deepEqual(view.days.map((day) => day.count), [0, 3, 0, 1, 0, 0, 1]);

  const tuesday = view.days[1];
  assert.deepEqual(tuesday.items.map((item) => item.id), ['e-exact-early', 'e-exact-late', 'e-unknown']);
  assert.deepEqual(tuesday.items.map((item) => item.timeText), ['00:30', '21:00', '具体时刻未定']);
  assert.deepEqual(tuesday.items.map((item) => item.isTimeUnknown), [false, false, true]);
  assert.equal(tuesday.items[0].dateKey, '2026-10-06', 'the exact UTC instant belongs to the next Beijing day');
  assert.equal(tuesday.items[0].episodeLabel, '第3话');
  assert.equal(tuesday.items[0].coverUrl, 'https://img.example/101.jpg');
  assert.equal(view.days[3].items[0].dateKey, '2026-10-08');
  assert.equal(view.days[3].items[0].timeText, '具体时刻未定');
  assert.equal(view.days[6].items[0].dateKey, '2026-10-11');
  assert.equal(view.days[6].items[0].subjectName, '周日番');
  assert.equal(view.days[2].items.length, 0, 'ended and non-airing subjects never enter the calendar');
});

test('buildWeekView across a year boundary marks only the Beijing today, and the same weekday fallback feeds Today', () => {
  const subjects = [
    { id: '201', displayName: '跨年番', coverUrl: '', isAiring: true, airingStatus: 'airing', airWeekday: 4 }
  ];
  const episodes = [
    { id: 'e-cross-year', subjectId: 201, number: 9, displayDateKey: '', airTimeUtc: null }
  ];
  const now = new Date('2026-12-31T05:00:00.000Z'); // Beijing: Thursday 2026-12-31 13:00

  const view = buildWeekView({ episodes, subjects, now, weekStart: '2027-01-01' });
  assert.equal(view.weekStart, '2026-12-28');
  assert.equal(view.weekEnd, '2027-01-03');
  assert.equal(view.prevWeekStart, '2026-12-21');
  assert.equal(view.nextWeekStart, '2027-01-04');
  assert.equal(view.rangeLabel, '2026年12月28日 – 2027年1月3日');
  assert.deepEqual(view.days.map((day) => day.dateKey), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'
  ]);
  assert.deepEqual(view.days.map((day) => day.isToday), [false, false, false, true, false, false, false]);
  assert.equal(view.days[3].weekdayLabel, '周四');
  assert.equal(view.days[3].items[0].id, 'e-cross-year');

  const today = buildTodayView({ episodes, subjects, now });
  assert.equal(today.dateKey, '2026-12-31');
  assert.equal(today.items.length, 1);
  assert.equal(today.items[0].id, 'e-cross-year');
  assert.equal(today.items[0].timeText, '具体时刻未定');
});

test('buildWeekView uses the Beijing week even when UTC is still on the previous day', () => {
  // 2026-10-04 16:30 UTC is Monday 2026-10-05 00:30 in Beijing.
  const view = buildWeekView({
    episodes: [],
    subjects: [],
    now: new Date('2026-10-04T16:30:00.000Z'),
    weekStart: '2026-10-06'
  });
  assert.equal(view.todayKey, '2026-10-05');
  assert.equal(view.weekStart, '2026-10-05');
  assert.deepEqual(view.days.map((day) => day.dateKey), [
    '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'
  ]);
  assert.equal(view.days[0].isToday, true);
  assert.equal(view.totalCount, 0);
});

test('buildWeekView rejects an invalid clock or anchor and ignores malformed episode rows', () => {
  assert.throws(() => buildWeekView({ episodes: [], subjects: [] }), TypeError);
  assert.throws(() => buildWeekView({ episodes: [], subjects: [], now: new Date('2026-10-06T00:00:00Z'), weekStart: '2026-02-30' }), TypeError);

  const view = buildWeekView({
    episodes: [null, 'not-an-object', { id: 'orphan', subjectId: 999, number: 1, displayDateKey: '2026-10-06' }],
    subjects: [],
    now: new Date('2026-10-06T04:00:00.000Z'),
    weekStart: '2026-10-06'
  });
  assert.equal(view.totalCount, 0);
  assert.equal(view.days.length, 7);
});

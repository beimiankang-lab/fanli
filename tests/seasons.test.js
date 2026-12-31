const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSeasonIndex,
  getQuarterEndDateKey,
  getQuarterFromDateKey,
  getQuarterInfo,
  getSeasonWindow,
  normalizeGenreList,
  parseQuarterKey,
  shiftQuarterKey
} = require('../shared/seasons');

const NOW = new Date('2026-12-25T04:00:00.000Z');

test('quarter helpers use Beijing time and handle year and month boundaries', () => {
  assert.deepEqual(getSeasonWindow(NOW), {
    todayKey: '2026-12-25',
    currentQuarter: '2026-Q4',
    nextQuarter: '2027-Q1',
    currentQuarterLabel: '2026年10月新番',
    nextQuarterLabel: '2027年1月新番',
    currentQuarterEnd: '2026-12-31',
    nextQuarterEnd: '2027-03-31'
  });
  const newYearInBeijing = getSeasonWindow(new Date('2026-12-31T16:30:00.000Z'));
  assert.equal(newYearInBeijing.todayKey, '2027-01-01');
  assert.equal(newYearInBeijing.currentQuarter, '2027-Q1');
  assert.equal(newYearInBeijing.nextQuarter, '2027-Q2');
  assert.equal(getSeasonWindow('not-a-date'), null);

  assert.equal(shiftQuarterKey('2026-Q4', 1), '2027-Q1');
  assert.equal(shiftQuarterKey('2026-Q1', -1), '2025-Q4');
  assert.equal(shiftQuarterKey('2026-Q2', 0), '2026-Q2');
  assert.equal(shiftQuarterKey('2026-Q2', 10), '2028-Q4');
  assert.equal(shiftQuarterKey('bad', 1), null);
  assert.equal(shiftQuarterKey('2026-Q1', 1.5), null);
  assert.equal(getQuarterEndDateKey('2024-Q1'), '2024-03-31');
  assert.equal(getQuarterEndDateKey('2024-Q4'), '2024-12-31');
  assert.equal(getQuarterFromDateKey('2026-03-31').key, '2026-Q1');
  assert.equal(getQuarterFromDateKey('bad'), null);

  assert.deepEqual(getQuarterInfo(2026, 2), {
    key: '2026-Q2',
    year: 2026,
    quarter: 2,
    startMonth: 4,
    endMonth: 6,
    label: '2026年4月新番'
  });
  for (const [year, quarter] of [[2026, 0], [2026, 5], [2026, 1.5], [1800, 1], [2026, '1']]) {
    assert.equal(getQuarterInfo(year, quarter), null);
  }
  assert.equal(parseQuarterKey('2026-Q4').label, '2026年10月新番');
  for (const key of ['2026-Q0', '2026-Q5', '2026-q1', '26-Q1', '', null]) {
    assert.equal(parseQuarterKey(key), null);
  }
});

test('genre normalization removes blanks, duplicates, non-strings and excluded genres', () => {
  assert.deepEqual(normalizeGenreList(['原创', ' 原创 ', '奇幻', 'hentai', 'Hentai', ' 科幻 ', null, 3]), ['原创', '奇幻', '科幻']);
  assert.deepEqual(normalizeGenreList(null), []);
});

test('buildSeasonIndex normalizes subjects, orders quarters, and preserves factual fields', () => {
  const index = buildSeasonIndex({
    now: NOW,
    subjects: [
      {
        id: 301,
        name: 'Original A',
        nameCn: '备用中文名',
        displayName: '中文 A',
        firstAirDate: '2026-12-25',
        airWeekday: 5,
        platform: 'tv',
        airingStatus: 'airing',
        isAiring: true,
        genres: ['原创', '奇幻', '原创', 'hentai', 'Hentai', ' 科幻 '],
        coverUrl: 'https://example.com/301.jpg',
        totalEpisodes: '13'
      },
      {
        id: 302,
        name: 'Original B',
        firstAirDate: '2027-01-09',
        platform: 'WEB',
        airingStatus: 'unknown',
        genres: 'not-an-array',
        coverUrl: 'javascript:alert(1)'
      },
      {
        id: 303,
        name: 'Original C',
        displayName: '已完结 C',
        firstAirDate: '2026-09-30',
        airWeekday: '7',
        platform: 'OVA',
        isAiring: false,
        genres: ['治愈'],
        totalEpisodes: 12
      },
      {
        id: 304,
        displayName: '未来 D',
        firstAirDate: '2027-04-10',
        airWeekday: 6,
        platform: 'TV',
        airingStatus: 'upcoming',
        genres: [],
        totalEpisodes: 0
      },
      {
        id: 305,
        name: 'Original E',
        nameCn: '原名 E',
        firstAirDate: '2026-12-25',
        platform: 'TV',
        airingStatus: 'ended',
        isAiring: true,
        genres: ['奇幻'],
        totalEpisodes: -3
      },
      null,
      {},
      { id: 0, firstAirDate: '2026-12-25' },
      { id: -1, firstAirDate: '2026-12-25' },
      { id: 1.5, firstAirDate: '2026-12-25' },
      { id: 306, firstAirDate: '2026-02-30' },
      { id: 307, firstAirDate: 'not-a-date' },
      { id: '301', firstAirDate: '2026-12-25', displayName: '重复' },
      { id: 308, firstAirDate: '' }
    ]
  });

  assert.equal(index.currentQuarter, '2026-Q4');
  assert.equal(index.nextQuarter, '2027-Q1');
  assert.equal(index.currentQuarterLabel, '2026年10月新番');
  assert.equal(index.nextQuarterLabel, '2027年1月新番');
  assert.deepEqual(index.quarters, [
    { key: '2026-Q4', label: '2026年10月新番', count: 2, isCurrentSeason: true, isNextSeason: false },
    { key: '2027-Q1', label: '2027年1月新番', count: 1, isCurrentSeason: false, isNextSeason: true },
    { key: '2027-Q2', label: '2027年4月新番', count: 1, isCurrentSeason: false, isNextSeason: false },
    { key: '2026-Q3', label: '2026年7月新番', count: 1, isCurrentSeason: false, isNextSeason: false }
  ]);
  assert.deepEqual(index.items.map((item) => item.subjectId), ['303', '301', '305', '302', '304']);

  assert.deepEqual(index.items[0], {
    subjectId: '303',
    title: '已完结 C',
    originalTitle: 'Original C',
    coverUrl: '',
    quarter: '2026-Q3',
    quarterLabel: '2026年7月新番',
    weekday: 7,
    weekdayLabel: '周日',
    airDate: '2026-09-30',
    airDateLabel: '9月30日',
    platform: '',
    platformLabel: '其他类型',
    genres: ['治愈'],
    status: 'ended',
    statusLabel: '已完结',
    totalEpisodes: 12,
    isCurrentSeason: false,
    isNextSeason: false
  });
  assert.deepEqual(index.items[1], {
    subjectId: '301',
    title: '中文 A',
    originalTitle: 'Original A',
    coverUrl: 'https://example.com/301.jpg',
    quarter: '2026-Q4',
    quarterLabel: '2026年10月新番',
    weekday: 5,
    weekdayLabel: '周五',
    airDate: '2026-12-25',
    airDateLabel: '12月25日',
    platform: 'TV',
    platformLabel: 'TV 动画',
    genres: ['原创', '奇幻', '科幻'],
    status: 'airing',
    statusLabel: '连载中',
    totalEpisodes: 13,
    isCurrentSeason: true,
    isNextSeason: false
  });
  assert.deepEqual(index.items[2], {
    subjectId: '305',
    title: '原名 E',
    originalTitle: 'Original E',
    coverUrl: '',
    quarter: '2026-Q4',
    quarterLabel: '2026年10月新番',
    weekday: 5,
    weekdayLabel: '周五',
    airDate: '2026-12-25',
    airDateLabel: '12月25日',
    platform: 'TV',
    platformLabel: 'TV 动画',
    genres: ['奇幻'],
    status: 'ended',
    statusLabel: '已完结',
    totalEpisodes: 0,
    isCurrentSeason: true,
    isNextSeason: false
  });
  assert.deepEqual(index.items[3], {
    subjectId: '302',
    title: 'Original B',
    originalTitle: '',
    coverUrl: '',
    quarter: '2027-Q1',
    quarterLabel: '2027年1月新番',
    weekday: 6,
    weekdayLabel: '周六',
    airDate: '2027-01-09',
    airDateLabel: '1月9日',
    platform: 'WEB',
    platformLabel: 'WEB 动画',
    genres: [],
    status: 'airing',
    statusLabel: '连载中',
    totalEpisodes: 0,
    isCurrentSeason: false,
    isNextSeason: true
  });
  assert.deepEqual(index.items[4], {
    subjectId: '304',
    title: '未来 D',
    originalTitle: '',
    coverUrl: '',
    quarter: '2027-Q2',
    quarterLabel: '2027年4月新番',
    weekday: 6,
    weekdayLabel: '周六',
    airDate: '2027-04-10',
    airDateLabel: '4月10日',
    platform: 'TV',
    platformLabel: 'TV 动画',
    genres: [],
    status: 'upcoming',
    statusLabel: '即将开播',
    totalEpisodes: 0,
    isCurrentSeason: false,
    isNextSeason: false
  });
});

test('buildSeasonIndex handles missing titles, unknown weekdays and empty snapshots without inventing data', () => {
  const index = buildSeasonIndex({
    now: NOW,
    subjects: [{ id: 401, firstAirDate: '2026-11-11', genres: [] }]
  });
  assert.equal(index.items.length, 1);
  assert.deepEqual(index.items[0], {
    subjectId: '401',
    title: '未命名番剧 #401',
    originalTitle: '',
    coverUrl: '',
    quarter: '2026-Q4',
    quarterLabel: '2026年10月新番',
    weekday: 3,
    weekdayLabel: '周三',
    airDate: '2026-11-11',
    airDateLabel: '11月11日',
    platform: '',
    platformLabel: '其他类型',
    genres: [],
    status: 'airing',
    statusLabel: '连载中',
    totalEpisodes: 0,
    isCurrentSeason: true,
    isNextSeason: false
  });

  const empty = buildSeasonIndex({ now: NOW, subjects: [] });
  assert.deepEqual(empty, {
    currentQuarter: '2026-Q4',
    nextQuarter: '2027-Q1',
    currentQuarterLabel: '2026年10月新番',
    nextQuarterLabel: '2027年1月新番',
    quarters: [],
    items: []
  });
  assert.throws(() => buildSeasonIndex({ now: 'bad', subjects: [] }), TypeError);
  assert.throws(() => buildSeasonIndex(), TypeError);
});

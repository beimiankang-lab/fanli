const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_ERROR_MESSAGE,
  WEEKDAYS,
  describeSeasonEmpty,
  filterSeasonItems,
  interpretSeasonIndexResult,
  listQuarterGenres,
  sanitizeSeasonItem
} = require('../miniprogram/utils/season-result');

test('season index results reject failures and malformed envelopes with truthful messages', () => {
  assert.equal(DEFAULT_ERROR_MESSAGE, '没能获取季度新番，请稍后重试。');
  assert.deepEqual(interpretSeasonIndexResult({ ok: false, error: { code: 'SNAPSHOT_UNAVAILABLE', message: ' 季度新番数据还没准备好，请稍后再试。 ' } }), {
    ok: false,
    message: '季度新番数据还没准备好，请稍后再试。'
  });
  assert.deepEqual(interpretSeasonIndexResult({ ok: false, error: { code: 'X', message: '   ' } }), {
    ok: false,
    message: DEFAULT_ERROR_MESSAGE
  });
  assert.deepEqual(interpretSeasonIndexResult(null), { ok: false, message: DEFAULT_ERROR_MESSAGE });
  for (const data of [null, {}, { quarters: [] }, { items: [] }, { quarters: {}, items: [] }]) {
    assert.deepEqual(interpretSeasonIndexResult({ ok: true, data }), {
      ok: false,
      message: '云端返回了无法识别的季度数据，请稍后重试。'
    });
  }
});

test('season index sanitizer keeps valid fields, drops malformed entries and defaults uncertain labels', () => {
  const result = interpretSeasonIndexResult({
    ok: true,
    data: {
      currentQuarter: ' 2026-Q4 ',
      nextQuarter: '2027-Q1',
      currentQuarterLabel: ' 2026年10月新番 ',
      nextQuarterLabel: '2027年1月新番',
      quarters: [
        { key: '2026-Q4', label: '2026年10月新番', count: '3.8', isCurrentSeason: true },
        { key: 'bad', label: '坏季度', count: 99 },
        null,
        { key: '2027-Q1', label: '', count: -2, isNextSeason: true },
        { key: '2027-Q2', count: 'abc' }
      ],
      items: [
        {
          subjectId: 301,
          title: '',
          originalTitle: null,
          coverUrl: 'javascript:alert(1)',
          quarter: ' 2026-Q4 ',
          quarterLabel: ' 2026年10月新番 ',
          weekday: '5',
          airDate: '2026-12-25',
          platform: 'TV',
          platformLabel: 'TV 动画',
          genres: ['原创', '原创', ' 奇幻 ', 5],
          status: 'airing',
          statusLabel: '连载中',
          totalEpisodes: '13',
          isCurrentSeason: true
        },
        { subjectId: 'bad', title: '非法 ID' },
        { subjectId: 0, title: '零 ID' },
        null,
        {
          subjectId: '302',
          title: '有封面',
          coverUrl: 'https://example.com/302.jpg',
          quarter: '2027-Q1',
          weekday: 9,
          genres: 'not-an-array',
          isNextSeason: true
        },
        {
          subjectId: 303,
          title: '周六番',
          quarter: '2026-Q4',
          weekday: '6',
          genres: ['原创', '热血'],
          status: 'ended',
          statusLabel: ''
        }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.currentQuarter, '2026-Q4');
  assert.equal(result.nextQuarter, '2027-Q1');
  assert.equal(result.currentQuarterLabel, '2026年10月新番');
  assert.equal(result.nextQuarterLabel, '2027年1月新番');
  assert.deepEqual(result.quarters, [
    { key: '2026-Q4', label: '2026年10月新番', count: 3, isCurrentSeason: true, isNextSeason: false },
    { key: '2027-Q1', label: '2027-Q1', count: 0, isCurrentSeason: false, isNextSeason: true },
    { key: '2027-Q2', label: '2027-Q2', count: 0, isCurrentSeason: false, isNextSeason: false }
  ]);
  assert.deepEqual(result.items.map((item) => item.subjectId), ['301', '302', '303']);
  assert.deepEqual(result.items[0], {
    subjectId: '301',
    title: '未命名番剧 #301',
    originalTitle: '',
    coverUrl: '',
    quarter: '2026-Q4',
    quarterLabel: '2026年10月新番',
    weekday: 5,
    weekdayLabel: '周五',
    airDate: '2026-12-25',
    airDateLabel: '日期未定',
    platform: 'TV',
    platformLabel: 'TV 动画',
    genres: ['原创', '奇幻'],
    status: 'airing',
    statusLabel: '连载中',
    totalEpisodes: 13,
    isCurrentSeason: true,
    isNextSeason: false
  });
  assert.deepEqual(result.items[1], {
    subjectId: '302',
    title: '有封面',
    originalTitle: '',
    coverUrl: 'https://example.com/302.jpg',
    quarter: '2027-Q1',
    quarterLabel: '',
    weekday: null,
    weekdayLabel: '星期未定',
    airDate: '',
    airDateLabel: '日期未定',
    platform: '',
    platformLabel: '其他类型',
    genres: [],
    status: 'unknown',
    statusLabel: '状态未定',
    totalEpisodes: 0,
    isCurrentSeason: false,
    isNextSeason: true
  });
  assert.deepEqual(result.items[2], {
    subjectId: '303',
    title: '周六番',
    originalTitle: '',
    coverUrl: '',
    quarter: '2026-Q4',
    quarterLabel: '',
    weekday: 6,
    weekdayLabel: '周六',
    airDate: '',
    airDateLabel: '日期未定',
    platform: '',
    platformLabel: '其他类型',
    genres: ['原创', '热血'],
    status: 'ended',
    statusLabel: '状态未定',
    totalEpisodes: 0,
    isCurrentSeason: false,
    isNextSeason: false
  });
  assert.equal(sanitizeSeasonItem(null), null);
  assert.equal(sanitizeSeasonItem('not-an-object'), null);
});

test('season filters pick an available quarter and ignore unavailable filter values', () => {
  assert.deepEqual(WEEKDAYS, [
    { value: 1, label: '周一' },
    { value: 2, label: '周二' },
    { value: 3, label: '周三' },
    { value: 4, label: '周四' },
    { value: 5, label: '周五' },
    { value: 6, label: '周六' },
    { value: 7, label: '周日' }
  ]);
  const index = {
    currentQuarter: '2026-Q4',
    nextQuarter: '2027-Q1',
    quarters: [
      { key: '2026-Q4' },
      { key: '2027-Q1' },
      { key: '2026-Q3' }
    ],
    items: [
      { subjectId: '301', quarter: '2026-Q4', weekday: 5, genres: ['原创', '奇幻'] },
      { subjectId: '302', quarter: '2027-Q1', weekday: 6, genres: ['科幻'] },
      { subjectId: '303', quarter: '2026-Q4', weekday: 6, genres: ['原创', '热血'] },
      { subjectId: '304', quarter: '2026-Q3', weekday: 1, genres: ['治愈'] }
    ]
  };
  assert.deepEqual(listQuarterGenres(index, '2026-Q4'), ['原创', '奇幻', '热血']);
  assert.deepEqual(listQuarterGenres(index, '1999-Q1'), []);

  assert.deepEqual(filterSeasonItems(index, {}), {
    quarter: '2026-Q4',
    weekday: 0,
    genre: '',
    items: [index.items[0], index.items[2]],
    genres: ['原创', '奇幻', '热血']
  });
  assert.deepEqual(filterSeasonItems(index, { quarter: '2027-Q1' }), {
    quarter: '2027-Q1',
    weekday: 0,
    genre: '',
    items: [index.items[1]],
    genres: ['科幻']
  });
  assert.deepEqual(filterSeasonItems(index, { quarter: '2026-Q4', weekday: '6' }), {
    quarter: '2026-Q4',
    weekday: 6,
    genre: '',
    items: [index.items[2]],
    genres: ['原创', '奇幻', '热血']
  });
  assert.deepEqual(filterSeasonItems(index, { quarter: '2026-Q4', genre: '原创' }), {
    quarter: '2026-Q4',
    weekday: 0,
    genre: '原创',
    items: [index.items[0], index.items[2]],
    genres: ['原创', '奇幻', '热血']
  });
  assert.deepEqual(filterSeasonItems(index, { quarter: '2026-Q4', genre: '不存在', weekday: 9 }), {
    quarter: '2026-Q4',
    weekday: 0,
    genre: '',
    items: [index.items[0], index.items[2]],
    genres: ['原创', '奇幻', '热血']
  });
  // Out-of-range quarter falls back to the current quarter when available.
  assert.deepEqual(filterSeasonItems(index, { quarter: '1999-Q1', weekday: 1 }), {
    quarter: '2026-Q4',
    weekday: 1,
    genre: '',
    items: [],
    genres: ['原创', '奇幻', '热血']
  });
  // A filter genre from another quarter is discarded rather than producing a misleading empty state.
  assert.deepEqual(filterSeasonItems(index, { quarter: '2027-Q1', genre: '原创' }), {
    quarter: '2027-Q1',
    weekday: 0,
    genre: '',
    items: [index.items[1]],
    genres: ['科幻']
  });
});

test('season empty states distinguish no data, filtered-out results and an empty quarter', () => {
  assert.deepEqual(describeSeasonEmpty({ weekday: 0, genre: '' }, false), {
    title: '暂无季度新番数据',
    copy: '放送快照里还没有可展示的季度番剧，晚点同步后再来看看。'
  });
  assert.deepEqual(describeSeasonEmpty({ weekday: 6, genre: '' }, true), {
    title: '没有符合筛选的番剧',
    copy: '换一个星期或去掉类型筛选，也许就能找到想看的番。'
  });
  assert.deepEqual(describeSeasonEmpty({ weekday: 0, genre: '原创' }, true), {
    title: '没有符合筛选的番剧',
    copy: '换一个星期或去掉类型筛选，也许就能找到想看的番。'
  });
  assert.deepEqual(describeSeasonEmpty({ weekday: 0, genre: '' }, true), {
    title: '这个季度暂时没有收录',
    copy: '可以切换到其他季度看看。'
  });
});

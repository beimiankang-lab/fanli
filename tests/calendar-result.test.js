const test = require('node:test');
const assert = require('node:assert/strict');

const { interpretWeekResult, describeEmptySelection } = require('../miniprogram/utils/calendar-result');

const WEEK_KEYS = [
  '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11'
];
const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function buildDays(itemsByDate) {
  return WEEK_KEYS.map((dateKey, index) => ({
    dateKey,
    weekdayLabel: WEEK_LABELS[index],
    dateLabel: `${10}月${5 + index}日`,
    monthDay: `10/${String(5 + index).padStart(2, '0')}`,
    isToday: dateKey === '2026-10-06',
    count: (itemsByDate[dateKey] || []).length,
    items: itemsByDate[dateKey] || []
  }));
}

function validPayload(overrides) {
  return {
    ok: true,
    data: {
      weekStart: '2026-10-05',
      weekEnd: '2026-10-11',
      prevWeekStart: '2026-09-28',
      nextWeekStart: '2026-10-12',
      todayKey: '2026-10-06',
      rangeLabel: '2026年10月5日 – 10月11日',
      days: buildDays({
        '2026-10-06': [
          {
            id: 1001,
            subjectId: 101,
            subjectName: '  夜之测试 ',
            coverUrl: 'https://img.example/101.jpg',
            episodeLabel: '第1话',
            timeText: '21:00',
            isTimeUnknown: false
          },
          {
            id: 1002,
            subjectId: 102,
            subjectName: '',
            coverUrl: '',
            episodeLabel: '',
            timeText: '',
            isTimeUnknown: true
          },
          null,
          { subjectName: 'missing id' }
        ]
      }),
      sync: {
        status: 'ok',
        lastAttemptAt: '2026-10-06T04:00:00.000Z',
        lastSuccessAt: '2026-10-06T04:00:00.000Z',
        message: 'internal-only'
      },
      ...(overrides || {})
    }
  };
}

test('a valid getWeek result is normalized for the calendar page', () => {
  const outcome = interpretWeekResult(validPayload());

  assert.equal(outcome.ok, true);
  assert.equal(outcome.weekStart, '2026-10-05');
  assert.equal(outcome.weekEnd, '2026-10-11');
  assert.equal(outcome.prevWeekStart, '2026-09-28');
  assert.equal(outcome.nextWeekStart, '2026-10-12');
  assert.equal(outcome.rangeLabel, '2026年10月5日 – 10月11日');
  assert.equal(outcome.todayKey, '2026-10-06');
  assert.equal(outcome.isCurrentWeek, true);
  assert.equal(outcome.totalCount, 2);
  assert.equal(outcome.days.length, 7);
  assert.deepEqual(outcome.days.map((day) => day.count), [0, 2, 0, 0, 0, 0, 0]);
  assert.equal(outcome.days[1].isToday, true);
  assert.equal(outcome.days[0].isToday, false);
  assert.equal(outcome.syncState, 'ok');
  assert.equal(outcome.syncLabel, '数据更新于 2026-10-06 12:00');
  assert.equal(outcome.syncNotice, '');
  assert.deepEqual(outcome.days[1].items[0], {
    id: '1001', subjectId: '101', subjectName: '夜之测试', coverUrl: 'https://img.example/101.jpg',
    episodeLabel: '第1话', timeText: '21:00', isTimeUnknown: false
  });
  assert.deepEqual(outcome.days[1].items[1], {
    id: '1002', subjectId: '102', subjectName: '未命名番剧', coverUrl: '',
    episodeLabel: '单集', timeText: '具体时刻未定', isTimeUnknown: true
  });
});

test('a different week keeps the today marker out and keeps error notices readable', () => {
  const outcome = interpretWeekResult(validPayload({
    todayKey: '2026-10-20',
    sync: { status: 'error', lastSuccessAt: '2026-10-06T04:00:00.000Z' }
  }));

  assert.equal(outcome.ok, true);
  assert.equal(outcome.isCurrentWeek, false);
  assert.equal(outcome.syncState, 'error');
  assert.match(outcome.syncNotice, /同步失败.*上次可用的放送数据/);
  assert.equal(outcome.days.some((day) => day.isToday), false);
});

test('never-synced and empty weeks get truthful labels and distinct empty-state copy', () => {
  const never = interpretWeekResult(validPayload({ days: buildDays({}), sync: null }));
  assert.equal(never.ok, true);
  assert.equal(never.totalCount, 0);
  assert.equal(never.syncState, 'never');
  assert.equal(never.syncLabel, '尚未同步放送表');
  assert.equal(never.syncNotice, '');
  const noData = describeEmptySelection(never, never.days[0]);
  assert.equal(noData.title, '还没有同步过放送表');
  assert.match(noData.copy, /syncAiring/);

  const emptyError = interpretWeekResult(validPayload({ days: buildDays({}), sync: { status: 'error' } }));
  assert.equal(emptyError.ok, true);
  assert.equal(emptyError.totalCount, 0);
  assert.equal(emptyError.syncNotice, '最近一次同步失败，暂时没有可显示的放送数据。');
  const weekEmpty = describeEmptySelection(emptyError, emptyError.days[0]);
  assert.equal(weekEmpty.title, '这一周暂时没有放送记录');
});

test('a day without airings is not an error when the week has other active days', () => {
  const outcome = interpretWeekResult(validPayload());
  const emptyDay = describeEmptySelection(outcome, outcome.days[0]);
  assert.equal(emptyDay.title, '这一天没有放送上新');
  assert.match(emptyDay.copy, /点选其他日期/);

  const ready = describeEmptySelection(outcome, outcome.days[1]);
  assert.deepEqual(ready, { title: '', copy: '' });
});

test('cloud errors and malformed payloads become friendly messages, not crashes', () => {
  assert.deepEqual(interpretWeekResult({ ok: false, error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' } }), {
    ok: false, message: '服务暂时不可用，请稍后重试。'
  });
  assert.deepEqual(interpretWeekResult(null), { ok: false, message: '没能获取这一周的放送安排，请稍后重试。' });

  for (const bad of [
    validPayload({ days: [] }),
    validPayload({ days: [{}] }),
    validPayload({ weekStart: '' }),
    validPayload({ days: buildDays({}).slice(0, 6) }),
    { ok: true }
  ]) {
    const outcome = interpretWeekResult(bad);
    assert.equal(outcome.ok, false);
    assert.match(outcome.message, /无法识别/);
  }
});

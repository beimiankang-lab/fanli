const test = require('node:test');
const assert = require('node:assert/strict');
const { interpretTodayResult } = require('../miniprogram/utils/today-result');

test('a valid getToday result is normalized for the page, including Beijing update time', () => {
  const outcome = interpretTodayResult({
    ok: true,
    data: {
      dateKey: '2026-10-06',
      dateLabel: '10月6日 · 周二',
      sync: {
        status: 'ok',
        lastAttemptAt: '2026-10-06T04:00:00.000Z',
        lastSuccessAt: '2026-10-06T04:00:00.000Z',
        message: 'internal-only'
      },
      items: [
        { id: 1001, subjectId: 101, subjectName: '  夜之测试 ', coverUrl: 'https://img.example/101.jpg', episodeLabel: '第1话', timeText: '21:00', isTimeUnknown: false },
        { id: 1002, subjectId: 102, subjectName: '', coverUrl: '', episodeLabel: '', timeText: '', isTimeUnknown: true },
        { subjectName: 'missing id' },
        null
      ]
    }
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.dateKey, '2026-10-06');
  assert.equal(outcome.count, 2);
  assert.equal(outcome.syncState, 'ok');
  assert.equal(outcome.syncLabel, '数据更新于 2026-10-06 12:00');
  assert.equal(outcome.syncNotice, '');
  assert.deepEqual(outcome.items[0], {
    id: '1001', subjectId: '101', subjectName: '夜之测试', coverUrl: 'https://img.example/101.jpg',
    episodeLabel: '第1话', timeText: '21:00', isTimeUnknown: false
  });
  assert.deepEqual(outcome.items[1], {
    id: '1002', subjectId: '102', subjectName: '未命名番剧', coverUrl: '',
    episodeLabel: '单集', timeText: '具体时刻未定', isTimeUnknown: true
  });
});

test('error sync status adds a readable notice but keeps the old items on screen', () => {
  const outcome = interpretTodayResult({
    ok: true,
    data: {
      dateKey: '2026-10-06',
      dateLabel: '10月6日 · 周二',
      sync: { status: 'error', lastSuccessAt: '2026-10-05T20:00:00.000Z' },
      items: [{ id: 'e1', subjectId: '101', subjectName: '测试番', timeText: '21:00', isTimeUnknown: false }]
    }
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.items.length, 1);
  assert.equal(outcome.syncState, 'error');
  assert.equal(outcome.syncLabel, '数据更新于 2026-10-06 04:00');
  assert.match(outcome.syncNotice, /同步失败.*上次可用的放送数据/);
});

test('never-synced and empty-error states get truthful labels instead of pretending there is data', () => {
  const never = interpretTodayResult({ ok: true, data: { items: [], sync: null } });
  assert.equal(never.ok, true);
  assert.equal(never.count, 0);
  assert.equal(never.syncState, 'never');
  assert.equal(never.syncLabel, '尚未同步放送表');
  assert.equal(never.syncNotice, '');

  const emptyError = interpretTodayResult({ ok: true, data: { items: [], sync: { status: 'error' } } });
  assert.equal(emptyError.syncNotice, '最近一次同步失败，暂时没有可显示的放送数据。');
});

test('cloud errors and malformed payloads become friendly messages, not crashes', () => {
  assert.deepEqual(interpretTodayResult({ ok: false, error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' } }), {
    ok: false, message: '服务暂时不可用，请稍后重试。'
  });
  assert.deepEqual(interpretTodayResult(null), { ok: false, message: '没能获取今日放送，请稍后重试。' });
  assert.equal(interpretTodayResult({ ok: true, data: { items: 'not an array' } }).ok, false);
  assert.match(interpretTodayResult({ ok: true, data: { items: 'not an array' } }).message, /无法识别/);
});

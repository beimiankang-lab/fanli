const test = require('node:test');
const assert = require('node:assert/strict');

const {
  formatBeijingDateLabel,
  formatBeijingDateTime
} = require('../miniprogram/utils/beijing-time');

test('UTC evening rolls over to the next Beijing calendar day', () => {
  const instant = '2026-12-24T16:05:00.000Z';

  assert.equal(formatBeijingDateTime(instant), '2026-12-25 00:05');
  assert.equal(formatBeijingDateLabel(instant), '12月25日 · 周五');
});

test('one second before the UTC boundary keeps the previous Beijing day', () => {
  const instant = '2026-12-24T15:59:59.000Z';

  assert.equal(formatBeijingDateTime(instant), '2026-12-24 23:59');
  assert.equal(formatBeijingDateLabel(instant), '12月24日 · 周四');
});

test('Beijing new year is formatted independently of UTC year', () => {
  const instant = '2026-12-31T16:00:00.000Z';

  assert.equal(formatBeijingDateTime(instant), '2027-01-01 00:00');
  assert.equal(formatBeijingDateLabel(instant), '1月1日 · 周五');
});

test('Date objects and ISO strings are accepted; invalid input returns empty text', () => {
  assert.equal(
    formatBeijingDateTime(new Date('2026-12-24T14:30:00.000Z')),
    '2026-12-24 22:30'
  );
  assert.equal(formatBeijingDateLabel('not-a-date'), '');
  assert.equal(formatBeijingDateTime(undefined), '');
  assert.equal(formatBeijingDateLabel(null), '');
});

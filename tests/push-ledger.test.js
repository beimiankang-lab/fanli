const test = require('node:test');
const assert = require('node:assert/strict');

const {
  applyAuthorization,
  getTemplateQuota,
  invalidateTemplate,
  recordConsumption
} = require('../shared/reminders');

const TEMPLATE_ID = 'tmpl-reminder';
const OPENID = 'openid-a';
const NOW = '2026-10-05T14:00:00.000Z';

function userWith(templates) {
  return {
    id: OPENID,
    openid: OPENID,
    templates,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z'
  };
}

test('invalidating a template preserves granted/consumed, reports zero remaining, and blocks consumption until renewal', () => {
  const user = userWith({ [TEMPLATE_ID]: { granted: 3, consumed: 1 } });
  const invalidated = invalidateTemplate(user, { openid: OPENID, templateId: TEMPLATE_ID, now: NOW });
  assert.equal(invalidated.invalidated, true);
  assert.equal(invalidated.changed, true);
  assert.deepEqual(invalidated.user.templates[TEMPLATE_ID], { granted: 3, consumed: 1, invalid: true });
  assert.deepEqual(invalidated.quota, {
    templateId: TEMPLATE_ID,
    granted: 3,
    consumed: 1,
    remaining: 0,
    invalid: true
  });
  assert.equal(getTemplateQuota(invalidated.user, TEMPLATE_ID).remaining, 0);
  // 失效后的用户仍保留原账本数字，但不能再消耗这枚“旧”额度。
  const consumption = recordConsumption(invalidated.user, {
    openid: OPENID,
    templateId: TEMPLATE_ID,
    now: NOW
  });
  assert.equal(consumption.consumed, false);
  assert.equal(consumption.changed, false);
  assert.deepEqual(consumption.user.templates[TEMPLATE_ID], { granted: 3, consumed: 1, invalid: true });
  // 原始对象没有被原地修改。
  assert.deepEqual(user.templates[TEMPLATE_ID], { granted: 3, consumed: 1 });
});

test('a fresh accepted authorization after invalidation restores only its new one-use quota', () => {
  const invalid = userWith({ [TEMPLATE_ID]: { granted: 3, consumed: 1, invalid: true } });
  const first = applyAuthorization(invalid, {
    openid: OPENID,
    templateId: TEMPLATE_ID,
    accepted: true,
    now: NOW
  });
  assert.equal(first.accepted, true);
  assert.deepEqual(first.user.templates[TEMPLATE_ID], { granted: 4, consumed: 3 });
  assert.deepEqual(first.quota, { templateId: TEMPLATE_ID, granted: 4, consumed: 3, remaining: 1 });
  const second = applyAuthorization(first.user, {
    openid: OPENID,
    templateId: TEMPLATE_ID,
    accepted: true,
    now: NOW
  });
  assert.deepEqual(second.user.templates[TEMPLATE_ID], { granted: 5, consumed: 3 });
  assert.equal(second.quota.remaining, 2);
  // 拒绝授权不会清除失效标记。
  const rejected = applyAuthorization(invalid, {
    openid: OPENID,
    templateId: TEMPLATE_ID,
    accepted: false,
    now: NOW
  });
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.changed, false);
  assert.deepEqual(rejected.quota, {
    templateId: TEMPLATE_ID,
    granted: 3,
    consumed: 1,
    remaining: 0,
    invalid: true
  });
});

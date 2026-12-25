const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyAuthorization,
  getTemplateQuota,
  normalizeTemplateId,
  normalizeUserRecord,
  recordConsumption
} = require('../shared/reminders');

const TEMPLATE = 'tmpl-video';
const NOW1 = '2026-12-25T04:00:00.000Z';
const NOW2 = '2026-12-25T05:30:00.000Z';

test('a rejected authorization never opens a ledger for that template', () => {
  const rejected = applyAuthorization(null, {
    openid: 'openid-A',
    templateId: TEMPLATE,
    accepted: false,
    now: 'not-a-date'
  });
  assert.equal(rejected.changed, false);
  assert.equal(rejected.accepted, false);
  assert.deepEqual(rejected.user, {
    id: 'openid-A',
    openid: 'openid-A',
    templates: {},
    createdAt: '',
    updatedAt: ''
  });
  assert.deepEqual(getTemplateQuota(rejected.user, TEMPLATE), {
    templateId: TEMPLATE,
    granted: 0,
    consumed: 0,
    remaining: 0
  });
});

test('an accepted authorization adds one grant for its own template and keeps prior timestamps', () => {
  const first = applyAuthorization(null, { openid: 'openid-A', templateId: TEMPLATE, accepted: true, now: NOW1 });
  assert.equal(first.changed, true);
  assert.equal(first.accepted, true);
  assert.equal(first.user.openid, 'openid-A');
  assert.deepEqual(getTemplateQuota(first.user, TEMPLATE), {
    templateId: TEMPLATE,
    granted: 1,
    consumed: 0,
    remaining: 1
  });
  assert.deepEqual(first.user.templates[TEMPLATE], { granted: 1, consumed: 0 });
  assert.equal(first.user.createdAt, NOW1);
  assert.equal(first.user.updatedAt, NOW1);

  const second = applyAuthorization(first.user, { openid: 'openid-A', templateId: TEMPLATE, accepted: true, now: NOW2 });
  assert.equal(second.user.templates[TEMPLATE].granted, 2);
  assert.equal(second.user.templates[TEMPLATE].consumed, 0);
  assert.deepEqual(second.user.templates[TEMPLATE], { granted: 2, consumed: 0 });
  assert.equal(second.user.createdAt, NOW1);
  assert.equal(second.user.updatedAt, NOW2);
  assert.equal(getTemplateQuota(second.user, TEMPLATE).remaining, 2);
});

test('different templates keep separate ledgers and crossing owners is refused', () => {
  const user = normalizeUserRecord(
    { _id: 'openid-A', openid: 'openid-A', templates: {} },
    'openid-A'
  );
  const a = applyAuthorization(user, { openid: 'openid-A', templateId: 'tmpl-a', accepted: true, now: NOW1 });
  const both = applyAuthorization(a.user, { openid: 'openid-A', templateId: 'tmpl-b', accepted: true, now: NOW2 });
  assert.equal(getTemplateQuota(both.user, 'tmpl-a').granted, 1);
  assert.equal(getTemplateQuota(both.user, 'tmpl-b').granted, 1);
  assert.deepEqual(getTemplateQuota(both.user, 'tmpl-missing'), {
    templateId: 'tmpl-missing',
    granted: 0,
    consumed: 0,
    remaining: 0
  });
  assert.throws(
    () => applyAuthorization(both.user, { openid: 'openid-B', templateId: 'tmpl-a', accepted: true, now: NOW2 }),
    /does not belong/
  );
  assert.throws(() => applyAuthorization(both.user, { openid: '', templateId: 'tmpl-a', accepted: false }));
  assert.equal(normalizeTemplateId('  tmpl-a  '), 'tmpl-a');
  assert.equal(normalizeTemplateId('x'.repeat(257)), '');
  assert.equal(normalizeTemplateId(''), '');
});

test('malformed ledgers are reduced to honest non-negative integers', () => {
  const user = {
    openid: 'openid-A',
    templates: {
      broken: { granted: -3, consumed: -1 },
      partial: { granted: '2', consumed: 5 },
      valid: { granted: 3, consumed: 1 },
      wrong: 'nope'
    }
  };
  assert.deepEqual(getTemplateQuota(user, 'broken'), { templateId: 'broken', granted: 0, consumed: 0, remaining: 0 });
  assert.deepEqual(getTemplateQuota(user, 'partial'), { templateId: 'partial', granted: 2, consumed: 5, remaining: 0 });
  assert.deepEqual(getTemplateQuota(user, 'valid'), { templateId: 'valid', granted: 3, consumed: 1, remaining: 2 });
  assert.equal(getTemplateQuota(user, 'wrong').remaining, 0);
  const normalized = normalizeUserRecord({ _id: 'openid-A', templates: user.templates }, 'openid-A');
  assert.equal(normalized.id, 'openid-A');
  assert.deepEqual(normalized.templates.wrong, { granted: 0, consumed: 0 });
  assert.equal(normalized.templates.valid.granted, 3);
});

test('only successful sends consume one grant and an empty quota is never negative', () => {
  const start = {
    openid: 'openid-A',
    templates: { [TEMPLATE]: { granted: 2, consumed: 0, createdAt: NOW1, updatedAt: NOW1 } }
  };
  const first = recordConsumption(start, { openid: 'openid-A', templateId: TEMPLATE, now: NOW2 });
  assert.equal(first.consumed, true);
  assert.equal(getTemplateQuota(first.user, TEMPLATE).remaining, 1);
  const second = recordConsumption(first.user, { openid: 'openid-A', templateId: TEMPLATE, now: NOW2 });
  assert.equal(second.consumed, true);
  assert.equal(getTemplateQuota(second.user, TEMPLATE).remaining, 0);
  const third = recordConsumption(second.user, { openid: 'openid-A', templateId: TEMPLATE, now: NOW2 });
  assert.equal(third.consumed, false);
  assert.equal(third.changed, false);
  assert.deepEqual(third.user, second.user);
  assert.equal(getTemplateQuota(third.user, TEMPLATE).remaining, 0);
  const unknownTemplate = recordConsumption(start, { openid: 'openid-A', templateId: 'tmpl-none', now: NOW2 });
  assert.equal(unknownTemplate.consumed, false);
  assert.equal(unknownTemplate.user.templates['tmpl-none'], undefined);
});

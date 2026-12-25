const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiHandler } = require('../cloudfunctions/api/handler');

const NOW = new Date('2026-12-25T04:00:00.000Z'); // Beijing: 2026-12-25 12:00
const TEMPLATE = 'tmpl-video';
const FOLLOWED_AT = '2026-12-20T02:00:00.000Z';

function clone(value) {
  return value === undefined || value === null ? value : JSON.parse(JSON.stringify(value));
}

function createHarness(options) {
  const config = options || {};
  const state = {
    openid: config.openid === undefined ? 'openid-A' : config.openid,
    templateConfig: config.templateConfig === undefined
      ? { subscribeTemplate: { id: TEMPLATE } }
      : config.templateConfig,
    users: clone(config.users || {}),
    follows: clone(config.follows || []),
    subjects: clone(config.subjects || {})
  };
  const calls = { saveUser: [], saveFollow: [], errors: [] };
  const repository = {
    async saveHandshake() {},
    async getUser(openid) {
      return clone(state.users[openid] || null);
    },
    async saveUser(record) {
      if (config.saveUserError) throw config.saveUserError;
      calls.saveUser.push(clone(record));
      state.users[record.openid] = clone(record);
    },
    async getFollow(openid, subjectId) {
      return clone(state.follows.find((item) => item.openid === openid && item.subjectId === String(subjectId)) || null);
    },
    async saveFollow(record) {
      if (config.saveFollowError) throw config.saveFollowError;
      calls.saveFollow.push(clone(record));
      const index = state.follows.findIndex((item) => item.openid === record.openid && item.subjectId === record.subjectId);
      if (index >= 0) state.follows[index] = clone(record);
      else state.follows.push(clone(record));
    },
    async deleteFollow() { return 0; },
    async getSubjectById(subjectId) {
      return clone(state.subjects[String(subjectId)] || null);
    },
    async upsertDetailSubject(subject) {
      if (subject && subject.id) state.subjects[String(subject.id)] = clone(subject);
    },
    async upsertDetailEpisodes() {},
    async listEpisodesBySubjectId() { return []; },
    async getSubjectsByIds(ids) {
      return ids.map((id) => state.subjects[String(id)]).filter(Boolean).map(clone);
    },
    async listFollowsByOpenid(openid) {
      return clone(state.follows.filter((item) => item.openid === openid));
    },
    async listFollowedSubjectIds(openid) {
      return state.follows.filter((item) => item.openid === openid).map((item) => item.subjectId);
    },
    async getSyncStatus() { return null; },
    async listEpisodesForDay() { return []; },
    async listEpisodesForRange() { return []; }
  };
  const api = createApiHandler({
    repository,
    getOpenid: async () => {
      if (config.openidError) throw config.openidError;
      return state.openid;
    },
    now: () => new Date(NOW.getTime()),
    templateConfig: state.templateConfig,
    logger: { error: (...args) => calls.errors.push(args) }
  });
  return { api, state, calls };
}

test('getQuota is honest about an unconfigured template and reads only the configured ledger', async () => {
  const unconfigured = createHarness({ templateConfig: null, openid: '' });
  assert.deepEqual(await unconfigured.api.handle({ action: 'getQuota' }), {
    ok: true,
    data: { configured: false, templateId: '', granted: 0, consumed: 0, remaining: 0 }
  });
  const wrong = await unconfigured.api.handle({ action: 'getQuota', templateId: 'other-template' });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error.code, 'UNKNOWN_TEMPLATE');

  const empty = createHarness({ openid: 'openid-new' });
  const zero = await empty.api.handle({ action: 'getQuota', templateId: TEMPLATE });
  assert.equal(zero.ok, true);
  assert.deepEqual(zero.data, { configured: true, templateId: TEMPLATE, granted: 0, consumed: 0, remaining: 0 });

  const seeded = createHarness({
    users: {
      'openid-A': {
        id: 'openid-A',
        openid: 'openid-A',
        templates: { [TEMPLATE]: { granted: 4, consumed: 1, createdAt: NOW.toISOString() } }
      }
    }
  });
  const quota = await seeded.api.handle({ action: 'getQuota' });
  assert.deepEqual(quota, {
    ok: true,
    data: { configured: true, templateId: TEMPLATE, granted: 4, consumed: 1, remaining: 3 }
  });
  const mismatch = await seeded.api.handle({ action: 'getQuota', templateId: 'tmpl-other' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error.code, 'UNKNOWN_TEMPLATE');
  seeded.state.openid = '';
  const anonymous = await seeded.api.handle({ action: 'getQuota' });
  assert.equal(anonymous.error.code, 'UNAUTHENTICATED');
});

test('recordSubscription adds one grant only for an accepted, configured template', async () => {
  const unconfigured = createHarness({ templateConfig: null });
  const notConfigured = await unconfigured.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(notConfigured.ok, false);
  assert.equal(notConfigured.error.code, 'TEMPLATE_NOT_CONFIGURED');
  assert.equal(unconfigured.calls.saveUser.length, 0);

  const harness = createHarness();
  const wrongId = await harness.api.handle({ action: 'recordSubscription', accepted: true });
  assert.equal(wrongId.error.code, 'UNKNOWN_TEMPLATE');
  const otherId = await harness.api.handle({
    action: 'recordSubscription',
    templateId: 'tmpl-other',
    accepted: true
  });
  assert.equal(otherId.error.code, 'UNKNOWN_TEMPLATE');
  const nonBoolean = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: 'yes'
  });
  assert.equal(nonBoolean.error.code, 'INVALID_ARGUMENT');
  assert.equal(harness.calls.saveUser.length, 0);
  assert.equal(harness.state.users['openid-A'], undefined);

  const rejected = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: false
  });
  assert.deepEqual(rejected, {
    ok: true,
    data: { accepted: false, templateId: TEMPLATE, granted: 0, consumed: 0, remaining: 0 }
  });
  assert.equal(harness.calls.saveUser.length, 0);
  assert.equal(harness.state.users['openid-A'], undefined);

  const accepted = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.deepEqual(accepted, {
    ok: true,
    data: { accepted: true, templateId: TEMPLATE, granted: 1, consumed: 0, remaining: 1 }
  });
  assert.equal(harness.calls.saveUser.length, 1);
  assert.deepEqual(harness.calls.saveUser[0].templates[TEMPLATE], { granted: 1, consumed: 0 });
  assert.equal(harness.calls.saveUser[0].createdAt, NOW.toISOString());
  assert.equal(harness.calls.saveUser[0].updatedAt, NOW.toISOString());

  const acceptedAgain = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(acceptedAgain.data.granted, 2);
  assert.equal(harness.calls.saveUser.length, 2);
  const rejectedAfterAccept = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: false
  });
  assert.equal(rejectedAfterAccept.data.granted, 2);
  assert.equal(rejectedAfterAccept.data.accepted, false);
  assert.equal(harness.calls.saveUser.length, 2);

  harness.state.openid = 'openid-B';
  const bQuota = await harness.api.handle({ action: 'getQuota' });
  assert.equal(bQuota.data.remaining, 0);
  const bAccepted = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(bAccepted.data.granted, 1);
  harness.state.openid = 'openid-A';
  const aQuota = await harness.api.handle({ action: 'getQuota' });
  assert.equal(aQuota.data.granted, 2);
  assert.equal(aQuota.data.remaining, 2);

  harness.state.openid = '';
  const anonymous = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(anonymous.error.code, 'UNAUTHENTICATED');
  assert.equal(harness.calls.saveUser.length, 3);

  const broken = createHarness({ saveUserError: new Error('disk full') });
  const failed = await broken.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'INTERNAL_ERROR');
  assert.equal(broken.calls.errors.length, 1);
});

test('setReminder only changes an owned follow and refuses enabling reminders on ended subjects', async () => {
  const harness = createHarness({
    subjects: {
      '101': { id: '101', airingStatus: 'airing' },
      '301': { id: '301', airingStatus: 'ended' }
    },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', remind: false, followedAt: FOLLOWED_AT, updatedAt: FOLLOWED_AT },
      { id: 'openid-A_301', openid: 'openid-A', subjectId: '301', remind: false, followedAt: FOLLOWED_AT, updatedAt: FOLLOWED_AT }
    ]
  });
  const invalidSubject = await harness.api.handle({ action: 'setReminder', subjectId: 'abc', remind: true });
  assert.equal(invalidSubject.error.code, 'INVALID_ARGUMENT');
  const invalidFlag = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: 'true' });
  assert.equal(invalidFlag.error.code, 'INVALID_ARGUMENT');
  const missingFollow = await harness.api.handle({ action: 'setReminder', subjectId: '999', remind: true });
  assert.equal(missingFollow.error.code, 'FOLLOW_NOT_FOUND');
  const ended = await harness.api.handle({ action: 'setReminder', subjectId: '301', remind: true });
  assert.equal(ended.ok, false);
  assert.equal(ended.error.code, 'REMINDER_NOT_AVAILABLE');
  assert.equal(harness.calls.saveFollow.length, 0);

  const enabled = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: true });
  assert.deepEqual(enabled, {
    ok: true,
    data: { subjectId: '101', remind: true, remindUpdatedAt: NOW.toISOString(), changed: true }
  });
  assert.equal(harness.calls.saveFollow.length, 1);
  assert.equal(harness.calls.saveFollow[0].id, 'openid-A_101');
  assert.equal(harness.calls.saveFollow[0].openid, 'openid-A');
  assert.equal(harness.calls.saveFollow[0].followedAt, FOLLOWED_AT);
  assert.equal(harness.calls.saveFollow[0].remind, true);
  assert.equal(harness.calls.saveFollow[0].updatedAt, NOW.toISOString());

  const enabledAgain = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: true });
  assert.equal(enabledAgain.data.changed, false);
  assert.equal(harness.calls.saveFollow.length, 1);
  assert.equal(enabledAgain.data.remindUpdatedAt, NOW.toISOString());

  const disabled = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: false });
  assert.equal(disabled.data.changed, true);
  assert.equal(disabled.data.remind, false);
  assert.equal(harness.calls.saveFollow.length, 2);
  assert.equal(harness.calls.saveFollow[1].remind, false);

  harness.state.openid = 'openid-B';
  const foreign = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: true });
  assert.equal(foreign.error.code, 'FOLLOW_NOT_FOUND');
  assert.equal(harness.calls.saveFollow.length, 2);
  harness.state.openid = '';
  const anonymous = await harness.api.handle({ action: 'setReminder', subjectId: '101', remind: true });
  assert.equal(anonymous.error.code, 'UNAUTHENTICATED');
  assert.equal(harness.calls.saveFollow.length, 2);
});

test('getDetail reports the current owner reminder and disables it for ended subjects', async () => {
  const harness = createHarness({
    subjects: {
      '101': {
        id: '101',
        name: '连载番',
        displayName: '连载番',
        airingStatus: 'airing',
        detailFetchedAt: '2026-12-24T00:00:00.000Z'
      },
      '301': {
        id: '301',
        name: '完结番',
        displayName: '完结番',
        airingStatus: 'ended',
        detailFetchedAt: '2026-12-24T00:00:00.000Z'
      }
    },
    follows: [
      { id: 'openid-A_101', openid: 'openid-A', subjectId: '101', remind: true, followedAt: FOLLOWED_AT },
      { id: 'openid-A_301', openid: 'openid-A', subjectId: '301', remind: true, followedAt: FOLLOWED_AT }
    ]
  });
  const airing = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(airing.ok, true);
  assert.equal(airing.data.fromCache, true);
  assert.equal(airing.data.isFollowed, true);
  assert.equal(airing.data.remind, true);
  assert.equal(airing.data.reminderAvailable, true);

  const ended = await harness.api.handle({ action: 'getDetail', subjectId: '301' });
  assert.equal(ended.ok, true);
  assert.equal(ended.data.isFollowed, true);
  assert.equal(ended.data.remind, false);
  assert.equal(ended.data.reminderAvailable, false);

  harness.state.follows[0].remind = false;
  const off = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(off.data.isFollowed, true);
  assert.equal(off.data.remind, false);
  assert.equal(off.data.reminderAvailable, true);

  harness.state.openid = 'openid-B';
  const foreign = await harness.api.handle({ action: 'getDetail', subjectId: '101' });
  assert.equal(foreign.ok, true);
  assert.equal(foreign.data.isFollowed, false);
  assert.equal(foreign.data.remind, false);
  assert.equal(foreign.data.reminderAvailable, false);
});

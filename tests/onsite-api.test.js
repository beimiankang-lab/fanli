const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiHandler } = require('../cloudfunctions/api/handler');

const TEMPLATE = 'tmpl-video';
const OPENID = 'openid-A';
const EXACT_AIR = '2026-12-25T17:00:00.000Z'; // Beijing 2026-12-26 01:00
const BEFORE_AIR = '2026-12-25T16:31:00.000Z'; // Beijing 2026-12-26 00:31
const AFTER_AIR = '2026-12-25T17:00:30.000Z';
const NINE = '2026-12-26T01:00:00.000Z'; // Beijing 2026-12-26 09:00

function clone(value) {
  return value === undefined || value === null ? value : JSON.parse(JSON.stringify(value));
}

function createHarness(initial) {
  const state = {
    openid: OPENID,
    now: new Date(BEFORE_AIR),
    templateConfig: { subscribeTemplate: { id: TEMPLATE } },
    users: clone((initial && initial.users) || {}),
    follows: clone((initial && initial.follows) || []),
    subjects: clone((initial && initial.subjects) || {}),
    episodesBySubjectId: clone((initial && initial.episodesBySubjectId) || {}),
    episodesForDay: clone((initial && initial.episodesForDay) || {}),
    episodesForRange: clone((initial && initial.episodesForRange) || [])
  };
  const calls = { saveUser: [], saveFollow: [], errors: [], listEpisodesForDay: [] };
  const repository = {
    async saveHandshake() {},
    async getUser(openid) { return clone(state.users[openid] || null); },
    async saveUser(record) {
      calls.saveUser.push(clone(record));
      state.users[record.openid] = clone(record);
    },
    async getFollow(openid, subjectId) {
      return clone(state.follows.find((item) => item.openid === openid && item.subjectId === String(subjectId)) || null);
    },
    async saveFollow(record) {
      calls.saveFollow.push(clone(record));
      const index = state.follows.findIndex((item) => item.openid === record.openid && item.subjectId === record.subjectId);
      if (index >= 0) state.follows[index] = clone(record);
      else state.follows.push(clone(record));
    },
    async deleteFollow() { return 0; },
    async getSubjectById(subjectId) { return clone(state.subjects[String(subjectId)] || null); },
    async listEpisodesBySubjectId(subjectId) { return clone(state.episodesBySubjectId[String(subjectId)] || []); },
    async upsertDetailSubject() {},
    async upsertDetailEpisodes() {},
    async listFollowsByOpenid(openid) {
      return clone(state.follows.filter((item) => item.openid === openid));
    },
    async listFollowedSubjectIds(openid) {
      return state.follows.filter((item) => item.openid === openid).map((item) => item.subjectId);
    },
    async getSubjectsByIds(ids) {
      return ids.map((id) => clone(state.subjects[String(id)] || null)).filter(Boolean);
    },
    async getSyncStatus() { return null; },
    async listEpisodesForDay(dateKey) {
      calls.listEpisodesForDay.push(dateKey);
      return clone(state.episodesForDay[dateKey] || []);
    },
    async listEpisodesForRange() { return clone(state.episodesForRange); }
  };
  const api = createApiHandler({
    repository,
    getOpenid: async () => state.openid,
    now: () => new Date(state.now.getTime()),
    templateConfig: state.templateConfig,
    logger: { error: (...args) => calls.errors.push(args) }
  });
  return { api, state, calls };
}

function invalidUser() {
  return {
    openid: OPENID,
    templates: { [TEMPLATE]: { granted: 2, consumed: 1, invalid: true } }
  };
}

function subject(id) {
  return {
    id: String(id),
    name: `原名${id}`,
    nameCn: `番名${id}`,
    displayName: `番名${id}`,
    coverUrl: 'https://example.test/cover.jpg',
    isAiring: true,
    airingStatus: 'airing'
  };
}

function follow(subjectId) {
  return {
    id: `${OPENID}_${subjectId}`,
    openid: OPENID,
    subjectId: String(subjectId),
    remind: true,
    followedAt: '2026-12-20T02:00:00.000Z',
    remindUpdatedAt: '2026-12-20T02:00:00.000Z'
  };
}

const EXACT_EPISODE = {
  id: 'e1',
  subjectId: '101',
  number: 1,
  airTimeUtc: EXACT_AIR
};
const DATED_EPISODE = {
  id: 'e2',
  subjectId: '102',
  number: 2,
  displayDateKey: '2026-12-26'
};
const NEXT_EPISODE = {
  id: 'e1-next',
  subjectId: '101',
  number: 2,
  airTimeUtc: '2027-01-01T17:00:00.000Z'
};

test('getQuota exposes an invalidated template as remaining zero; successful renewal clears the flag', async () => {
  const harness = createHarness({ users: { [OPENID]: invalidUser() } });
  const first = await harness.api.handle({ action: 'getQuota' });
  assert.equal(first.ok, true);
  assert.deepEqual(first.data, {
    configured: true,
    templateId: TEMPLATE,
    granted: 2,
    consumed: 1,
    remaining: 0,
    invalid: true
  });

  const rejected = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: false
  });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.data.accepted, false);
  assert.equal(rejected.data.remaining, 0);
  assert.equal(rejected.data.invalid, true);
  assert.equal(harness.calls.saveUser.length, 0);

  const renewal = await harness.api.handle({
    action: 'recordSubscription',
    templateId: TEMPLATE,
    accepted: true
  });
  assert.equal(renewal.ok, true);
  assert.deepEqual(renewal.data, {
    accepted: true,
    templateId: TEMPLATE,
    granted: 3,
    consumed: 2,
    remaining: 1
  });
  assert.equal('invalid' in renewal.data, false);
  assert.equal(harness.calls.saveUser.length, 1);
  assert.equal('invalid' in harness.state.users[OPENID].templates[TEMPLATE], false);

  const second = await harness.api.handle({ action: 'getQuota' });
  assert.deepEqual(second.data, {
    configured: true,
    templateId: TEMPLATE,
    granted: 3,
    consumed: 2,
    remaining: 1
  });
  assert.equal('invalid' in second.data, false);
});

test('a healthy quota keeps its existing response shape without an invalid field', async () => {
  const harness = createHarness({
    users: {
      [OPENID]: { openid: OPENID, templates: { [TEMPLATE]: { granted: 4, consumed: 2 } } }
    }
  });
  const result = await harness.api.handle({ action: 'getQuota' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, {
    configured: true,
    templateId: TEMPLATE,
    granted: 4,
    consumed: 2,
    remaining: 2
  });
  assert.equal('invalid' in result.data, false);
});

test('today keeps its in-app marks even when the reminder template is invalid and nothing is sent', async () => {
  const harness = createHarness({
    users: { [OPENID]: invalidUser() },
    episodesForDay: { '2026-12-26': [EXACT_EPISODE, DATED_EPISODE] }
  });
  harness.state.subjects = { 101: subject(101), 102: subject(102) };
  harness.state.now = new Date(BEFORE_AIR);

  const first = await harness.api.handle({ action: 'getToday' });
  assert.equal(first.ok, true);
  assert.equal(first.data.dateKey, '2026-12-26');
  assert.equal(first.data.items.length, 2);
  const exact = first.data.items.find((item) => item.id === 'e1');
  const dated = first.data.items.find((item) => item.id === 'e2');
  assert.equal(exact.onsiteStatus, 'upcoming');
  assert.equal(exact.onsiteLabel, '即将开播');
  assert.equal(dated.onsiteStatus, 'none');
  assert.equal(dated.onsiteLabel, '');
  assert.equal(dated.airTimeUtc, null);
  assert.equal(harness.calls.saveUser.length, 0);
  assert.deepEqual(harness.state.users[OPENID], invalidUser());

  harness.state.now = new Date(NINE);
  const later = await harness.api.handle({ action: 'getToday' });
  const updated = later.data.items.find((item) => item.id === 'e1');
  const datedNine = later.data.items.find((item) => item.id === 'e2');
  assert.equal(updated.onsiteStatus, 'updated');
  assert.equal(updated.onsiteLabel, '已更新');
  assert.equal(datedNine.onsiteStatus, 'updated');
  assert.equal(datedNine.onsiteLabel, '已更新');
  assert.equal(datedNine.airTimeUtc, null);
  assert.equal(harness.calls.saveUser.length, 0);
});

test('my follows show upcoming then updated independently of an invalid ledger, then clear the next day', async () => {
  const harness = createHarness({
    users: { [OPENID]: invalidUser() },
    follows: [follow(101), follow(102)],
    subjects: { 101: subject(101), 102: subject(102) },
    episodesBySubjectId: {
      101: [EXACT_EPISODE, NEXT_EPISODE],
      102: [DATED_EPISODE]
    }
  });
  harness.state.now = new Date(BEFORE_AIR);
  const before = await harness.api.handle({ action: 'getFollows' });
  assert.equal(before.ok, true);
  assert.equal(before.data.count, 2);
  assert.equal(before.data.items.find((item) => item.subjectId === '101').onsiteLabel, '即将开播');
  assert.equal(before.data.items.find((item) => item.subjectId === '102').onsiteLabel, '');

  harness.state.now = new Date(AFTER_AIR);
  const after = await harness.api.handle({ action: 'getFollows' });
  const updatedItem = after.data.items.find((item) => item.subjectId === '101');
  assert.equal(updatedItem.nextEpisode.episodeId, 'e1-next');
  assert.equal(updatedItem.onsiteStatus, 'updated');
  assert.equal(updatedItem.onsiteLabel, '已更新');
  assert.equal(after.data.items.find((item) => item.subjectId === '102').onsiteLabel, '');

  harness.state.now = new Date(NINE);
  const nine = await harness.api.handle({ action: 'getFollows' });
  assert.equal(nine.data.items.find((item) => item.subjectId === '101').onsiteLabel, '已更新');
  assert.equal(nine.data.items.find((item) => item.subjectId === '102').onsiteLabel, '已更新');

  harness.state.now = new Date('2026-12-27T01:00:00.000Z');
  const nextDay = await harness.api.handle({ action: 'getFollows' });
  assert.equal(nextDay.data.items.find((item) => item.subjectId === '101').onsiteLabel, '');
  assert.equal(nextDay.data.items.find((item) => item.subjectId === '102').onsiteLabel, '');
  assert.equal(harness.calls.saveUser.length, 0);
  assert.deepEqual(harness.state.users[OPENID], invalidUser());
});

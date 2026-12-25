const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ONSITE_LABELS,
  ONSITE_STATUS,
  REMINDER_LEAD_MS,
  deriveOnsiteStatus
} = require('../shared/onsite-status');
const { buildTodayView, buildWeekView } = require('../shared/airing');
const { buildFollowItems, presentFollowItem } = require('../shared/follows');

const EXACT_AIR = '2026-12-25T17:00:00.000Z'; // Beijing 2026-12-26 01:00
const EXACT_THRESHOLD = '2026-12-25T16:30:00.000Z'; // Beijing 2026-12-26 00:30
const DATE_ONLY_THRESHOLD = '2026-12-26T01:00:00.000Z'; // Beijing 2026-12-26 09:00

function subject(id, extra) {
  return Object.assign({
    id: String(id),
    name: `原名${id}`,
    nameCn: `番名${id}`,
    displayName: `番名${id}`,
    coverUrl: 'https://example.test/cover.jpg',
    isAiring: true,
    airingStatus: 'airing'
  }, extra || {});
}

function exactEpisode(id, subjectId, airTimeUtc, number) {
  return { id, subjectId: String(subjectId), number: number || 1, airTimeUtc };
}

function datedEpisode(id, subjectId, displayDateKey, number) {
  return { id, subjectId: String(subjectId), number: number || 1, displayDateKey };
}

function follow(subjectId) {
  return {
    subjectId: String(subjectId),
    remind: true,
    followedAt: '2026-12-20T02:00:00.000Z',
    remindUpdatedAt: '2026-12-20T02:00:00.000Z'
  };
}

test('exact air times show upcoming at T and updated at the airing instant, across UTC day boundaries', () => {
  const schedule = { airTimeUtc: EXACT_AIR };
  assert.equal(REMINDER_LEAD_MS, 30 * 60 * 1000);
  assert.deepEqual(
    { upcoming: ONSITE_STATUS.UPCOMING, updated: ONSITE_STATUS.UPDATED },
    { upcoming: 'upcoming', updated: 'updated' }
  );
  assert.equal(ONSITE_LABELS.upcoming, '即将开播');
  assert.equal(ONSITE_LABELS.updated, '已更新');

  const before = deriveOnsiteStatus(schedule, '2026-12-25T16:29:59.999Z');
  assert.deepEqual(before, {
    status: 'none',
    label: '',
    airTimeUtc: EXACT_AIR,
    dateKey: '2026-12-26',
    thresholdUtc: EXACT_THRESHOLD
  });

  const atThreshold = deriveOnsiteStatus(schedule, EXACT_THRESHOLD);
  assert.deepEqual(atThreshold, {
    status: 'upcoming',
    label: '即将开播',
    airTimeUtc: EXACT_AIR,
    dateKey: '2026-12-26',
    thresholdUtc: EXACT_THRESHOLD
  });
  assert.equal(deriveOnsiteStatus(schedule, '2026-12-25T16:59:59.999Z').status, 'upcoming');

  const atAir = deriveOnsiteStatus(schedule, EXACT_AIR);
  assert.deepEqual(atAir, {
    status: 'updated',
    label: '已更新',
    airTimeUtc: EXACT_AIR,
    dateKey: '2026-12-26',
    thresholdUtc: EXACT_THRESHOLD
  });
  assert.equal(deriveOnsiteStatus(schedule, '2026-12-25T17:00:00.001Z').status, 'updated');
});

test('date-only airings become updated at Beijing 09:00 without inventing a precise air time', () => {
  const schedule = { dateKey: '2026-12-26' };
  const early = deriveOnsiteStatus(schedule, '2026-12-25T16:00:00.000Z'); // Beijing 00:00
  assert.equal(early.status, 'none');
  assert.equal(early.label, '');
  assert.equal(early.airTimeUtc, null);
  assert.equal(early.dateKey, '2026-12-26');
  assert.equal(early.thresholdUtc, DATE_ONLY_THRESHOLD);

  assert.equal(deriveOnsiteStatus(schedule, '2026-12-26T00:59:59.999Z').status, 'none');
  const atNine = deriveOnsiteStatus(schedule, DATE_ONLY_THRESHOLD);
  assert.equal(atNine.status, 'updated');
  assert.equal(atNine.label, '已更新');
  assert.equal(atNine.airTimeUtc, null);
  assert.equal(atNine.dateKey, '2026-12-26');
  assert.equal(deriveOnsiteStatus({ displayDateKey: '2026-12-26' }, DATE_ONLY_THRESHOLD).status, 'updated');
  assert.equal(deriveOnsiteStatus({ airDate: '2026-12-26' }, DATE_ONLY_THRESHOLD).status, 'updated');
  assert.equal(deriveOnsiteStatus(schedule, '2026-12-26T15:59:59.999Z').status, 'updated');
});

test('invalid schedules and clocks degrade to no mark, and auth/quota fields never change the result', () => {
  assert.deepEqual(deriveOnsiteStatus({}, '2026-12-25T16:31:00.000Z'), {
    status: 'none',
    label: '',
    airTimeUtc: null,
    dateKey: '',
    thresholdUtc: null
  });
  assert.equal(deriveOnsiteStatus({ airTimeUtc: EXACT_AIR }, 'not-a-time').status, 'none');
  assert.equal(deriveOnsiteStatus(null, '2026-12-25T16:31:00.000Z').status, 'none');
  assert.equal(deriveOnsiteStatus({ dateKey: '2026-02-30' }, '2026-12-25T16:31:00.000Z').status, 'none');

  // A malformed exact time falls back to the honest date-only rule.
  const fallback = deriveOnsiteStatus({ airTimeUtc: 'bad', dateKey: '2026-12-26' }, DATE_ONLY_THRESHOLD);
  assert.equal(fallback.status, 'updated');
  assert.equal(fallback.airTimeUtc, null);

  const withExhaustedQuota = deriveOnsiteStatus(Object.assign({}, { airTimeUtc: EXACT_AIR }, {
    remaining: 0,
    invalid: true,
    authorized: false,
    pushStatus: 'failed'
  }), EXACT_THRESHOLD);
  assert.equal(withExhaustedQuota.status, 'upcoming');
  assert.equal(withExhaustedQuota.label, '即将开播');
});

test('today and weekly views attach statuses computed from the same schedule and fixed clock', () => {
  const subjects = [subject(101), subject(102)];
  const episodes = [exactEpisode('e1', 101, EXACT_AIR), datedEpisode('e2', 102, '2026-12-26')];
  const now = '2026-12-25T16:31:00.000Z'; // Beijing 2026-12-26 00:31
  const today = buildTodayView({ now, episodes, subjects });
  assert.equal(today.dateKey, '2026-12-26');
  assert.equal(today.items.length, 2);
  const exact = today.items.find((item) => item.id === 'e1');
  const dated = today.items.find((item) => item.id === 'e2');
  assert.equal(exact.onsiteStatus, 'upcoming');
  assert.equal(exact.onsiteLabel, '即将开播');
  assert.equal(dated.onsiteStatus, 'none');
  assert.equal(dated.onsiteLabel, '');

  const week = buildWeekView({ now, weekStart: '2026-12-21', episodes, subjects });
  const saturday = week.days.find((day) => day.dateKey === '2026-12-26');
  assert.ok(saturday);
  assert.equal(week.days.find((day) => day.dateKey === '2026-12-25').items.length, 0);
  assert.equal(saturday.items.length, 2);
  assert.equal(saturday.items.find((item) => item.id === 'e1').onsiteLabel, '即将开播');
  assert.equal(saturday.items.find((item) => item.id === 'e2').onsiteLabel, '');

  const atNineSubjects = subjects;
  const atNine = buildTodayView({
    now: DATE_ONLY_THRESHOLD,
    episodes,
    subjects: atNineSubjects
  });
  assert.equal(atNine.items.find((item) => item.id === 'e1').onsiteStatus, 'updated');
  assert.equal(atNine.items.find((item) => item.id === 'e2').onsiteStatus, 'updated');
  assert.equal(atNine.items.find((item) => item.id === 'e2').airTimeUtc, null);

  const atNineWeek = buildWeekView({ now: DATE_ONLY_THRESHOLD, weekStart: '2026-12-21', episodes, subjects });
  const atNineSaturday = atNineWeek.days.find((day) => day.dateKey === '2026-12-26');
  assert.equal(atNineSaturday.items.find((item) => item.id === 'e1').onsiteLabel, '已更新');
  assert.equal(atNineSaturday.items.find((item) => item.id === 'e2').onsiteLabel, '已更新');
});

test('my follows keep upcoming before airing, updated after airing on the same Beijing day, then clear', () => {
  const nextEpisode = exactEpisode('e1-next', 101, '2027-01-01T17:00:00.000Z', 2);
  const episodes = [exactEpisode('e1', 101, EXACT_AIR), nextEpisode];
  const before = presentFollowItem(follow(101), subject(101), episodes, '2026-12-25T16:31:00.000Z');
  assert.equal(before.nextEpisode.episodeId, 'e1');
  assert.equal(before.onsiteStatus, 'upcoming');
  assert.equal(before.onsiteLabel, '即将开播');

  const aired = presentFollowItem(follow(101), subject(101), episodes, '2026-12-25T17:00:30.000Z');
  assert.equal(aired.nextEpisode.episodeId, 'e1-next');
  assert.equal(aired.onsiteStatus, 'updated');
  assert.equal(aired.onsiteLabel, '已更新');

  const nextDay = presentFollowItem(follow(101), subject(101), episodes, '2026-12-27T02:00:00.000Z');
  assert.equal(nextDay.onsiteStatus, 'none');
  assert.equal(nextDay.onsiteLabel, '');

  // No future episode data: the already-aired today episode still gives a truthful in-app mark.
  const lastEpisode = [exactEpisode('only', 101, EXACT_AIR, 12)];
  const afterEnd = presentFollowItem(follow(101), subject(101), lastEpisode, '2026-12-25T17:00:30.000Z');
  assert.equal(afterEnd.nextEpisode, null);
  assert.equal(afterEnd.onsiteStatus, 'updated');
});

test('date-only follows are updated from Beijing 09:00 and buildFollowItems uses the shared rule', () => {
  const datedEpisodes = [datedEpisode('e2', 102, '2026-12-26')];
  const beforeNine = presentFollowItem(follow(102), subject(102), datedEpisodes, '2026-12-26T00:59:59.000Z');
  assert.equal(beforeNine.nextEpisode.episodeId, 'e2');
  assert.equal(beforeNine.nextEpisode.hasExactTime, false);
  assert.equal(beforeNine.onsiteLabel, '');

  const afterNine = presentFollowItem(follow(102), subject(102), datedEpisodes, DATE_ONLY_THRESHOLD);
  assert.equal(afterNine.onsiteStatus, 'updated');
  assert.equal(afterNine.onsiteLabel, '已更新');
  assert.equal(afterNine.nextEpisode.airTimeUtc, null);

  const items = buildFollowItems({
    now: DATE_ONLY_THRESHOLD,
    follows: [follow(102)],
    subjects: [subject(102)],
    episodesBySubjectId: { 102: datedEpisodes }
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].onsiteLabel, '已更新');

  const nextDay = presentFollowItem(follow(102), subject(102), datedEpisodes, '2026-12-27T01:00:00.000Z');
  assert.equal(nextDay.onsiteStatus, 'none');
  assert.equal(nextDay.onsiteLabel, '');
});

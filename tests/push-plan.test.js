const test = require('node:test');
const assert = require('node:assert/strict');

const {
  REMINDER_LEAD_MS,
  THING_FIELD_MAX_LENGTH,
  WINDOW_MS,
  buildReminderCandidates,
  buildReminderMessage,
  buildReminderPlan,
  getWindowStartMs,
  makeWindowKey,
  resolveTemplateConfig
} = require('../shared/push-plan');

const TEMPLATE_ID = 'tmpl-reminder';
const OPENID = 'openid-a';
const CONFIG = {
  subscribeTemplate: {
    id: TEMPLATE_ID,
    title: '番剧更新提醒',
    fields: { name: 'thing1', episode: 'thing2', time: 'thing3' }
  }
};

function subject(id, overrides) {
  return {
    id: String(id),
    displayName: `番剧${id}`,
    nameCn: `番剧${id}`,
    name: `原作${id}`,
    airingStatus: 'airing',
    isAiring: true,
    ...(overrides || {})
  };
}

function follow(subjectId, overrides) {
  return {
    id: `${OPENID}_${subjectId}`,
    openid: OPENID,
    subjectId: String(subjectId),
    remind: true,
    ...(overrides || {})
  };
}

function exactEpisode(subjectId, number, airTimeUtc, overrides) {
  return {
    id: `ep-${subjectId}-${number}`,
    subjectId: String(subjectId),
    number,
    airTimeUtc,
    ...(overrides || {})
  };
}

function dateEpisode(subjectId, number, dateKey, overrides) {
  return {
    id: `ep-${subjectId}-${number}`,
    subjectId: String(subjectId),
    number,
    displayDateKey: dateKey,
    airDate: dateKey,
    ...(overrides || {})
  };
}

function planInput(nowIso, follows, subjects, episodesBySubjectId) {
  return {
    now: new Date(nowIso),
    follows,
    subjects,
    episodesBySubjectId,
    templateId: TEMPLATE_ID
  };
}

test('a precise episode is planned exactly 30 minutes before air time, inside its 15-minute window', () => {
  const airTimeUtc = '2026-10-05T14:35:00Z';
  const targetIso = '2026-10-05T14:05:00.000Z';
  const input = planInput(
    '2026-10-05T14:00:00Z',
    [follow('101')],
    [subject('101')],
    { 101: [exactEpisode('101', 3, airTimeUtc)] }
  );
  const candidates = buildReminderCandidates(input);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].kind, 'precise');
  assert.equal(candidates[0].targetMs, Date.parse(airTimeUtc) - REMINDER_LEAD_MS);
  assert.equal(candidates[0].targetMs, Date.parse(targetIso));
  assert.equal(candidates[0].windowStartMs, Date.parse('2026-10-05T14:00:00Z'));
  assert.equal(candidates[0].windowEndMs, Date.parse('2026-10-05T14:15:00Z'));
  assert.equal(candidates[0].windowKey, '2026-10-05T14:00:00.000Z');
  assert.equal(candidates[0].timeText, '22:35 开播');
  assert.equal(candidates[0].episodeLabel, '第3话');
  assert.equal(candidates[0].dateKey, '2026-10-05');

  const plans = buildReminderPlan(input);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].openid, OPENID);
  assert.equal(plans[0].templateId, TEMPLATE_ID);
  assert.equal(plans[0].items.length, 1);
  const message = buildReminderMessage(plans[0], CONFIG);
  assert.equal(message.touser, OPENID);
  assert.equal(message.templateId, TEMPLATE_ID);
  assert.equal(message.page, 'pages/detail/index?subjectId=101');
  assert.deepEqual(message.data, {
    thing1: { value: '番剧101' },
    thing2: { value: '第3话' },
    thing3: { value: '22:35 开播' }
  });

  // 尚未到窗口（前一个窗口）不生成计划；恰好到触发时刻仍不晚。
  assert.equal(buildReminderPlan({
    ...input,
    now: new Date('2026-10-05T13:45:00Z')
  }).length, 0);
  assert.equal(buildReminderPlan({ ...input, now: new Date(targetIso) }).length, 1);
  // 目标触发时刻已经过去，不补发。
  assert.equal(buildReminderPlan({
    ...input,
    now: new Date('2026-10-05T14:05:00.001Z')
  }).length, 0);
  assert.equal(getWindowStartMs('2026-10-05T14:14:59.999Z'), Date.parse('2026-10-05T14:00:00Z'));
  assert.equal(getWindowStartMs('2026-10-05T14:15:00Z'), Date.parse('2026-10-05T14:15:00Z'));
  assert.equal(makeWindowKey('2026-10-05T23:59:59.999Z'), '2026-10-05T23:45:00.000Z');
  assert.equal(WINDOW_MS, 15 * 60 * 1000);
});

test('date-only episodes join the Beijing 09:00 update bucket and merge with a precise episode in that window', () => {
  const follows = [follow('201'), follow('202')];
  const subjects = [subject('201'), subject('202')];
  const episodesBySubjectId = {
    201: [dateEpisode('201', 1, '2026-10-06'), dateEpisode('201', 2, '2026-10-07')],
    202: [exactEpisode('202', 4, '2026-10-06T01:35:00Z')]
  };
  // UTC 01:00 = 北京时间 09:00。
  const input = planInput('2026-10-06T01:00:00Z', follows, subjects, episodesBySubjectId);
  const plans = buildReminderPlan(input);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].items.length, 2);
  assert.equal(plans[0].windowStartMs, Date.parse('2026-10-06T01:00:00Z'));
  assert.equal(plans[0].items[0].kind, 'date_only');
  assert.equal(plans[0].items[0].episodeLabel, '第1话');
  assert.equal(plans[0].items[0].targetTimeUtc, '2026-10-06T01:00:00.000Z');
  assert.equal(plans[0].items[0].timeText, '今日更新');
  assert.equal(plans[0].items[0].airTimeUtc, null);
  assert.equal(plans[0].items[1].kind, 'precise');
  assert.equal(plans[0].items[1].timeText, '09:35 开播');
  assert.equal(plans[0].items[1].targetTimeUtc, '2026-10-06T01:05:00.000Z');

  const message = buildReminderMessage(plans[0], CONFIG);
  assert.equal(message.page, 'pages/today/index');
  assert.equal(message.data.thing1.value, '番剧201、番剧202');
  assert.equal(message.data.thing2.value, '第1话、第4话');
  assert.equal(message.data.thing3.value, '今日更新、09:35 开播');

  // 更早的窗口（北京时间 08:45）不能提前发送 09:00 的日期番。
  assert.equal(buildReminderPlan({ ...input, now: new Date('2026-10-06T00:45:00Z') }).length, 0);
  // 09:05 时日期番触发时刻已过，只剩精确番；09:05:00.001 之后两者都已过期。
  const afterDateOnly = buildReminderPlan({ ...input, now: new Date('2026-10-06T01:05:00Z') });
  assert.equal(afterDateOnly.length, 1);
  assert.deepEqual(afterDateOnly[0].items.map((item) => item.kind), ['precise']);
  assert.equal(buildReminderPlan({ ...input, now: new Date('2026-10-06T01:05:00.001Z') }).length, 0);
  // 一个日期番跨到日期的第二天不会被当成今天。
  assert.equal(buildReminderCandidates({
    now: new Date('2026-10-06T01:00:00Z'),
    follows: [follow('201')],
    subjects: [subject('201')],
    episodesBySubjectId: { 201: [dateEpisode('201', 2, '2026-10-07')] }
  }).length, 0);
});

test('15-minute windows and Beijing midnight boundaries are handled without UTC-day drift', () => {
  // 北京时间 2026-10-06 00:15 的目标时刻（UTC 2026-10-05 16:15），提前 30 分钟开播对应 00:45。
  const targetIso = '2026-10-05T16:15:00.000Z';
  const input = planInput(
    '2026-10-05T16:10:00Z',
    [follow('301')],
    [subject('301')],
    { 301: [exactEpisode('301', 6, '2026-10-05T16:45:00Z')] }
  );
  // 16:10 属于 16:00 窗口，而目标是 16:15 窗口，不能提前混入。
  assert.equal(buildReminderPlan(input).length, 0);
  const boundaryInput = { ...input, now: new Date('2026-10-05T16:15:00Z') };
  const plans = buildReminderPlan(boundaryInput);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].windowStartMs, Date.parse(targetIso));
  assert.equal(plans[0].windowKey, '2026-10-05T16:15:00.000Z');
  assert.equal(plans[0].items[0].targetTimeUtc, targetIso);
  assert.equal(plans[0].items[0].dateKey, '2026-10-06');
  assert.equal(plans[0].items[0].timeText, '00:45 开播');
  // 窗口结束后（16:20）属于 16:15 的窗口仍在，但目标 16:15 已过去，不补发。
  assert.equal(buildReminderPlan({ ...input, now: new Date('2026-10-05T16:20:00Z') }).length, 0);
  // 跨 UTC 日：UTC 2026-10-05 16:07 属于北京时间 10-06 00:07，窗口起点是 UTC 16:00。
  assert.equal(makeWindowKey('2026-10-05T16:07:00Z'), '2026-10-05T16:00:00.000Z');
  assert.equal(makeWindowKey('2026-10-06T00:00:00Z'), '2026-10-06T00:00:00.000Z');
});

test('only airing, followed, reminded subjects with a not-yet-past trigger in the current window are planned', () => {
  const input = planInput(
    '2026-10-05T14:00:00Z',
    [
      follow('401'),
      follow('402'),
      follow('403'),
      follow('404'),
      follow('405'),
      follow('406'),
      follow('407'),
      follow('408', { remind: false })
    ],
    [
      subject('401'),
      subject('402'),
      subject('403', { airingStatus: 'ended' }),
      subject('404'),
      subject('405'),
      subject('407'),
      subject('408')
    ],
    {
      401: [exactEpisode('401', 1, '2026-10-05T14:35:00Z')],
      402: [dateEpisode('402', 1, '2026-10-05')],
      403: [exactEpisode('403', 1, '2026-10-05T14:35:00Z')],
      404: [exactEpisode('404', 1, '2026-10-05T14:25:00Z')],
      405: [exactEpisode('405', 1, '2026-10-05T15:05:00Z')],
      407: [],
      408: [exactEpisode('408', 1, '2026-10-05T14:35:00Z')]
    }
  );
  // 402 只有日期，目标为北京时间 09:00，不是 22:05，因此此刻不在窗口内。
  // 404 触发为 13:55（已过去）；405 目标 14:35 在下一个窗口；406 无番剧；407 无单集；408 提醒关闭。
  const plans = buildReminderPlan(input);
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0].items.map((item) => `${item.subjectId}:${item.kind}`), ['401:precise']);

  // 取消收藏 = 没有 follow 行，不能从 subject 单独推导计划。
  const unfollowed = buildReminderPlan({
    ...input,
    follows: [],
    subjects: [subject('401')],
    episodesBySubjectId: { 401: [exactEpisode('401', 1, '2026-10-05T14:35:00Z')] }
  });
  assert.equal(unfollowed.length, 0);
  // 已错过的整个窗口不补发：14:16 已在 14:15 窗口，14:05 的目标已过去。
  const missedWindow = buildReminderPlan({ ...input, now: new Date('2026-10-05T14:16:00Z') });
  assert.equal(missedWindow.length, 0);
  // 同一部番重复收藏/重复集行只占一个条目，不重复写消息。
  const duplicated = buildReminderPlan({
    ...input,
    follows: [follow('401'), follow('401', { id: 'duplicate' })],
    subjects: [subject('401')],
    episodesBySubjectId: {
      401: [
        exactEpisode('401', 1, '2026-10-05T14:35:00Z'),
        exactEpisode('401', 1, '2026-10-05T14:35:00Z', { id: 'ep-dup' })
      ]
    }
  });
  assert.equal(duplicated.length, 1);
  assert.equal(duplicated[0].items.length, 1);
});

test('template configuration is strict, message fields map through it, and long values are truncated', () => {
  assert.equal(resolveTemplateConfig(null), null);
  assert.equal(resolveTemplateConfig({ subscribeTemplate: { id: '', fields: { name: 'a', episode: 'b', time: 'c' } } }), null);
  assert.equal(resolveTemplateConfig({ subscribeTemplate: { id: TEMPLATE_ID, fields: { name: 'a', episode: '', time: 'c' } } }), null);
  assert.equal(resolveTemplateConfig({ subscribeTemplate: { id: TEMPLATE_ID, fields: { name: 'a', episode: 'b', time: 'a' } } }), null);
  assert.deepEqual(resolveTemplateConfig({
    subscribeTemplate: {
      id: ` ${TEMPLATE_ID} `,
      title: ' 标题 ',
      fields: { name: ' thing1 ', episode: 'thing2', time: 'thing3' }
    }
  }), { templateId: TEMPLATE_ID, title: '标题', fields: { name: 'thing1', episode: 'thing2', time: 'thing3' } });

  const longName = `${'很长'.repeat(15)}番名`;
  const input = planInput(
    '2026-10-05T14:00:00Z',
    [follow('501')],
    [subject('501', { displayName: longName })],
    { 501: [exactEpisode('501', 12, '2026-10-05T14:35:00Z')] }
  );
  const plans = buildReminderPlan(input);
  const message = buildReminderMessage(plans[0], {
    subscribeTemplate: {
      id: TEMPLATE_ID,
      title: '更新',
      fields: { name: 'drama_name', episode: 'episode_no', time: 'air_time' }
    }
  });
  assert.deepEqual(Object.keys(message.data), ['drama_name', 'episode_no', 'air_time']);
  assert.equal(Array.from(message.data.drama_name.value).length, THING_FIELD_MAX_LENGTH);
  assert.equal(message.data.drama_name.value.endsWith('…'), true);
  assert.equal(message.data.episode_no.value, '第12话');
  assert.equal(message.data.air_time.value, '22:35 开播');
  assert.equal(buildReminderMessage(plans[0], { subscribeTemplate: { id: TEMPLATE_ID, fields: {} } }), null);
  assert.equal(buildReminderMessage(null, CONFIG), null);
});

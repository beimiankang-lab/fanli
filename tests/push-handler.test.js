const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createPushRemindersHandler,
  makeSuccessLogId,
  makeTerminalLogId
} = require('../cloudfunctions/pushReminders/handler');

const TEMPLATE_ID = 'tmpl-reminder';
const OPENID = 'user-a';
const WINDOW = '2026-10-05T14:00:00.000Z';
const SUCCESS_ID = makeSuccessLogId(OPENID, TEMPLATE_ID, Date.parse(WINDOW));
const TERMINAL_ID = makeTerminalLogId(OPENID, TEMPLATE_ID, Date.parse(WINDOW));
const CONFIG = {
  subscribeTemplate: {
    id: TEMPLATE_ID,
    title: '番剧更新提醒',
    fields: { name: 'thing1', episode: 'thing2', time: 'thing3' }
  }
};

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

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

function follow(openid, subjectId, overrides) {
  return {
    id: `${openid}_${subjectId}`,
    openid,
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

function userRecord(openid, templates) {
  return {
    id: openid,
    openid,
    templates,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z'
  };
}

function createHarness(seed, options) {
  const settings = options || {};
  const state = {
    follows: clone(seed.follows || []),
    subjects: clone(seed.subjects || []),
    episodesBySubjectId: clone(seed.episodesBySubjectId || {}),
    users: clone(seed.users || {}),
    logs: {},
    logRecords: [],
    logSequence: 0
  };
  const calls = {
    listRemindFollows: 0,
    listFollowsByOpenid: [],
    getSubjectsByIds: [],
    listEpisodesBySubjectIds: [],
    getUser: [],
    saveUser: [],
    getPushLog: [],
    writePushLog: [],
    send: [],
    errors: [],
    warns: []
  };
  let pushLogReadCount = 0;
  let sendCount = 0;
  const repository = {
    async listRemindFollows() {
      calls.listRemindFollows += 1;
      return state.follows.filter((item) => item.remind === true);
    },
    async listFollowsByOpenid(openid) {
      calls.listFollowsByOpenid.push(openid);
      return state.follows.filter((item) => item.openid === openid);
    },
    async getSubjectsByIds(ids) {
      calls.getSubjectsByIds.push(ids.slice());
      return state.subjects.filter((item) => ids.includes(String(item.id)));
    },
    async listEpisodesBySubjectIds(ids) {
      calls.listEpisodesBySubjectIds.push(ids.slice());
      const result = {};
      ids.forEach((id) => {
        result[id] = Array.isArray(state.episodesBySubjectId[id]) ? state.episodesBySubjectId[id] : [];
      });
      return result;
    },
    async getUser(openid) {
      calls.getUser.push(openid);
      return state.users[openid] || null;
    },
    async saveUser(user) {
      calls.saveUser.push(clone(user));
      state.users[user.openid] = clone(user);
    },
    async getPushLog(id) {
      pushLogReadCount += 1;
      calls.getPushLog.push(id);
      if (typeof settings.onGetPushLog === 'function') {
        settings.onGetPushLog({ id, count: pushLogReadCount, state, calls });
      }
      return state.logs[id] || null;
    },
    async writePushLog(record) {
      calls.writePushLog.push(clone(record));
      const stored = clone(record);
      if (!stored.id) {
        state.logSequence += 1;
        stored.id = `auto_${state.logSequence}`;
      }
      state.logs[stored.id] = stored;
      state.logRecords.push(stored);
    }
  };
  const responses = settings.responses || [{ errCode: 0, errMsg: 'ok' }];
  const sender = {
    async send(message) {
      calls.send.push(clone(message));
      const index = sendCount;
      sendCount += 1;
      const response = typeof responses === 'function'
        ? responses(message, index)
        : responses[Math.min(index, responses.length - 1)];
      if (response && response.__throw) {
        throw response.__throw;
      }
      return response;
    }
  };
  const logger = {
    error(...args) {
      calls.errors.push(args.map((item) => String(item)).join(' '));
    },
    warn(...args) {
      calls.warns.push(args.map((item) => String(item)).join(' '));
    }
  };
  const clock = { now: new Date(settings.now || '2026-10-05T14:00:00Z') };
  const handler = createPushRemindersHandler({
    repository,
    sender,
    templateConfig: settings.templateConfig || CONFIG,
    logger,
    now: () => clock.now
  });
  return { state, calls, clock, handler, run: () => handler.handle({}) };
}

function preciseSeed(overrides) {
  return {
    follows: [follow(OPENID, '101')],
    subjects: [subject('101')],
    episodesBySubjectId: { 101: [exactEpisode('101', 5, '2026-10-05T14:35:00Z')] },
    users: { [OPENID]: userRecord(OPENID, { [TEMPLATE_ID]: { granted: 2, consumed: 0 } }) },
    ...(overrides || {})
  };
}

test('sends at a precise window, consumes exactly one grant, and never sends the same openid/template/window twice', async () => {
  const harness = createHarness(preciseSeed());
  const result = await harness.run();
  assert.equal(result.ok, true);
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 0);
  assert.equal(result.skipped, 0);
  assert.equal(result.windowKey, WINDOW);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.calls.send[0].touser, OPENID);
  assert.equal(harness.calls.send[0].templateId, TEMPLATE_ID);
  assert.equal(harness.calls.send[0].page, 'pages/detail/index?subjectId=101');
  assert.deepEqual(harness.calls.send[0].data, {
    thing1: { value: '番剧101' },
    thing2: { value: '第5话' },
    thing3: { value: '22:35 开播' }
  });
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 1 });
  assert.equal(harness.calls.saveUser.length, 1);
  assert.equal(harness.state.logRecords.length, 1);
  const success = harness.state.logRecords[0];
  assert.equal(success.id, SUCCESS_ID);
  assert.equal(success.status, 'success');
  assert.equal(success.kind, 'success');
  assert.equal(success.sentAt, '2026-10-05T14:00:00.000Z');
  assert.equal(success.windowKey, WINDOW);
  assert.equal(success.items.length, 1);
  assert.equal(success.items[0].targetTimeUtc, '2026-10-05T14:05:00.000Z');

  // 同一窗口后续检查：命中去重，不重发、不再扣、不追加成功日志。
  harness.clock.now = new Date('2026-10-05T14:02:00Z');
  const second = await harness.run();
  assert.equal(second.sent, 0);
  assert.equal(second.skipped, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 1 });
  assert.equal(harness.state.logRecords.length, 1);
  assert.equal(harness.calls.writePushLog.length, 1);
});

test('merges a date-only episode and a precise episode for the same openid into one message and one deduction', async () => {
  const harness = createHarness({
    follows: [follow(OPENID, '201'), follow(OPENID, '202')],
    subjects: [subject('201'), subject('202')],
    episodesBySubjectId: {
      201: [dateEpisode('201', 1, '2026-10-06')],
      202: [exactEpisode('202', 4, '2026-10-06T01:35:00Z')]
    },
    users: { [OPENID]: userRecord(OPENID, { [TEMPLATE_ID]: { granted: 1, consumed: 0 } }) }
  }, { now: '2026-10-06T01:00:00Z' });
  const result = await harness.run();
  assert.equal(result.ok, true);
  assert.equal(result.sent, 1);
  assert.equal(result.windowKey, '2026-10-06T01:00:00.000Z');
  assert.equal(harness.calls.send.length, 1);
  const message = harness.calls.send[0];
  assert.equal(message.page, 'pages/today/index');
  assert.deepEqual(message.data, {
    thing1: { value: '番剧201、番剧202' },
    thing2: { value: '第1话、第4话' },
    thing3: { value: '今日更新、09:35 开播' }
  });
  assert.equal(harness.state.logRecords[0].items.length, 2);
  assert.deepEqual(harness.state.logRecords[0].items.map((item) => item.kind), ['date_only', 'precise']);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 1, consumed: 1 });
});

test('re-reads the newest reminder switch before sending and logs the filtered skip without calling the sender', async () => {
  const harness = createHarness(preciseSeed(), {
    onGetPushLog({ count, state }) {
      if (count === 1) {
        state.follows[0].remind = false;
      }
    }
  });
  const result = await harness.run();
  assert.equal(result.ok, true);
  assert.equal(result.plans, 1);
  assert.equal(result.sent, 0);
  assert.equal(result.skipped, 1);
  assert.equal(harness.calls.send.length, 0);
  assert.equal(harness.calls.listFollowsByOpenid.includes(OPENID), true);
  assert.equal(harness.state.logRecords.length, 1);
  assert.equal(harness.state.logRecords[0].kind, 'skipped');
  assert.equal(harness.state.logRecords[0].category, 'FILTERED_OUT');
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 0 });
  assert.equal(harness.calls.saveUser.length, 0);
});

test('an empty quota skips before building or sending a message and does not change the ledger', async () => {
  const seed = preciseSeed();
  seed.users[OPENID] = userRecord(OPENID, { [TEMPLATE_ID]: { granted: 1, consumed: 1 } });
  const harness = createHarness(seed);
  const result = await harness.run();
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.skipped, 1);
  assert.equal(harness.calls.send.length, 0);
  assert.equal(harness.calls.saveUser.length, 0);
  assert.equal(harness.state.logRecords.length, 1);
  assert.equal(harness.state.logRecords[0].kind, 'skipped');
  assert.equal(harness.state.logRecords[0].category, 'QUOTA_EMPTY');
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 1, consumed: 1 });
});

test('43101 is terminal, costs no grant, invalidates the template and stays skipped in later windows until renewal', async () => {
  const seed = preciseSeed();
  seed.users[OPENID] = userRecord(OPENID, { [TEMPLATE_ID]: { granted: 3, consumed: 1 } });
  const harness = createHarness(seed, {
    responses: [{ __throw: { errCode: 43101, errMsg: 'user refuse to accept the msg' } }]
  });
  const first = await harness.run();
  assert.equal(first.sent, 0);
  assert.equal(first.failed, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 1);
  const terminal = harness.state.logRecords[0];
  assert.equal(terminal.id, TERMINAL_ID);
  assert.equal(terminal.kind, 'failure');
  assert.equal(terminal.status, 'failed');
  assert.equal(terminal.category, 'no_authorization');
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.retryable, false);
  assert.equal(terminal.errCode, 43101);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], {
    granted: 3,
    consumed: 1,
    invalid: true
  });
  assert.equal(harness.calls.warns.some((text) => text.includes('模板') && text.includes('失效')), true);

  // 同一窗口内不重试，即使发送器已经可以成功。
  harness.clock.now = new Date('2026-10-05T14:02:00Z');
  const second = await harness.run();
  assert.equal(second.sent, 0);
  assert.equal(second.failed, 0);
  assert.equal(second.skipped, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 1);

  // 新的窗口也保持失效，额度视为 0，记录一条 TEMPLATE_INVALID skip。
  harness.state.episodesBySubjectId[101][0].airTimeUtc = '2026-10-05T15:00:00Z';
  harness.clock.now = new Date('2026-10-05T14:30:00Z');
  const third = await harness.run();
  assert.equal(third.sent, 0);
  assert.equal(third.skipped, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 2);
  assert.equal(harness.state.logRecords[1].kind, 'skipped');
  assert.equal(harness.state.logRecords[1].category, 'TEMPLATE_INVALID');
});

test('47003 is a terminal template error: warn, no deduction, and no retry in the same window', async () => {
  const harness = createHarness(preciseSeed(), {
    responses: [
      { errCode: 47003, errMsg: 'argument invalid' },
      { errCode: 0, errMsg: 'ok' }
    ]
  });
  const first = await harness.run();
  assert.equal(first.sent, 0);
  assert.equal(first.failed, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 1);
  assert.equal(harness.state.logRecords[0].id, TERMINAL_ID);
  assert.equal(harness.state.logRecords[0].category, 'template_error');
  assert.equal(harness.state.logRecords[0].terminal, true);
  assert.equal(harness.state.logRecords[0].retryable, false);
  assert.equal(harness.state.logRecords[0].errCode, 47003);
  assert.equal(harness.calls.warns.some((text) => text.includes('模板')), true);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 0 });

  harness.clock.now = new Date('2026-10-05T14:02:00Z');
  const second = await harness.run();
  assert.equal(second.sent, 0);
  assert.equal(second.failed, 0);
  assert.equal(second.skipped, 1);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 1);
});

test('a transient error leaves the ledger untouched and is retried within the window; success then consumes and deduplicates', async () => {
  const responses = [
    { __throw: { errCode: -1, errMsg: 'system error' } },
    { errCode: 0, errMsg: 'ok' }
  ];
  const harness = createHarness(preciseSeed(), { responses });
  const first = await harness.run();
  assert.equal(first.ok, true);
  assert.equal(first.sent, 0);
  assert.equal(first.failed, 1);
  assert.equal(first.retryableFailed, 1);
  assert.equal(first.skipped, 0);
  assert.equal(harness.calls.send.length, 1);
  assert.equal(harness.state.logRecords.length, 1);
  const failure = harness.state.logRecords[0];
  assert.equal(failure.id, 'auto_1');
  assert.equal(failure.kind, 'failure');
  assert.equal(failure.category, 'transient');
  assert.equal(failure.terminal, false);
  assert.equal(failure.retryable, true);
  assert.equal(failure.errCode, -1);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 0 });

  harness.clock.now = new Date('2026-10-05T14:02:00Z');
  const second = await harness.run();
  assert.equal(second.sent, 1);
  assert.equal(second.failed, 0);
  assert.equal(second.retryableFailed, 0);
  assert.equal(harness.calls.send.length, 2);
  assert.equal(harness.state.logRecords.length, 2);
  assert.equal(harness.state.logRecords[1].id, SUCCESS_ID);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 1 });

  harness.clock.now = new Date('2026-10-05T14:03:00Z');
  const third = await harness.run();
  assert.equal(third.sent, 0);
  assert.equal(third.skipped, 1);
  assert.equal(harness.calls.send.length, 2);
  assert.equal(harness.state.logRecords.length, 2);
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 1 });
});

test('a missing template configuration fails clearly before reading reminders or calling the sender', async () => {
  const harness = createHarness(preciseSeed(), {
    templateConfig: { subscribeTemplate: { id: '', title: '', fields: { name: '', episode: '', time: '' } } }
  });
  const result = await harness.run();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'TEMPLATE_NOT_CONFIGURED');
  assert.equal(result.sent, 0);
  assert.equal(harness.calls.listRemindFollows, 0);
  assert.equal(harness.calls.send.length, 0);
  assert.equal(harness.state.logRecords.length, 0);
  assert.equal(harness.calls.errors.some((text) => text.includes('模板') && text.includes('未发送')), true);
});

test('two openids receive separate single-reminder messages and each only spends their own quota', async () => {
  const harness = createHarness({
    follows: [follow(OPENID, '101'), follow('user-b', '102')],
    subjects: [subject('101'), subject('102')],
    episodesBySubjectId: {
      101: [exactEpisode('101', 1, '2026-10-05T14:35:00Z')],
      102: [exactEpisode('102', 2, '2026-10-05T14:38:00Z')]
    },
    users: {
      [OPENID]: userRecord(OPENID, { [TEMPLATE_ID]: { granted: 2, consumed: 0 } }),
      'user-b': userRecord('user-b', { [TEMPLATE_ID]: { granted: 1, consumed: 0 } })
    }
  });
  const result = await harness.run();
  assert.equal(result.sent, 2);
  assert.equal(harness.calls.send.length, 2);
  const sentA = harness.calls.send.find((message) => message.touser === OPENID);
  const sentB = harness.calls.send.find((message) => message.touser === 'user-b');
  assert.ok(sentA && sentB);
  assert.equal(sentA.page, 'pages/detail/index?subjectId=101');
  assert.equal(sentB.page, 'pages/detail/index?subjectId=102');
  assert.equal(sentA.data.thing3.value, '22:35 开播');
  assert.equal(sentB.data.thing3.value, '22:38 开播');
  assert.deepEqual(harness.state.users[OPENID].templates[TEMPLATE_ID], { granted: 2, consumed: 1 });
  assert.deepEqual(harness.state.users['user-b'].templates[TEMPLATE_ID], { granted: 1, consumed: 1 });
  assert.equal(harness.state.logRecords.length, 2);
});

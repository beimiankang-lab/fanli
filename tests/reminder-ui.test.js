const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../miniprogram/config');
const {
  FALLBACK_AUTHORIZATION_MESSAGE,
  FALLBACK_QUOTA_MESSAGE,
  FALLBACK_REMINDER_MESSAGE,
  MISSING_TEMPLATE_MESSAGE,
  UNSUPPORTED_API_MESSAGE,
  getConfiguredTemplateId,
  interpretAuthorizationResult,
  interpretQuotaResult,
  interpretReminderMutationResult,
  requestTemplateAuthorization
} = require('../miniprogram/utils/reminder-result');

const ROOT = path.join(__dirname, '..');
const TEMPLATE = 'tmpl-test';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));
const settle = async (times) => {
  for (let index = 0; index < (times || 6); index += 1) await flush();
};

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function withTemplate(templateId) {
  const previous = config.subscribeTemplate.id;
  config.subscribeTemplate.id = templateId;
  return () => { config.subscribeTemplate.id = previous; };
}

function makeWx(responder, authorize) {
  const calls = { cloud: [], subscribe: [], navigateTo: [], switchTab: [], navigateBack: [] };
  const wx = {
    cloud: {
      callFunction(request) {
        calls.cloud.push(clone(request));
        return Promise.resolve(responder(request, calls.cloud.length));
      }
    },
    requestSubscribeMessage(options) {
      calls.subscribe.push({ tmplIds: clone(options.tmplIds) });
      if (authorize) return authorize(options);
      return undefined;
    },
    navigateTo(options) { calls.navigateTo.push(options.url); },
    switchTab(options) { calls.switchTab.push(options.url); },
    navigateBack(options) { calls.navigateBack.push(options); }
  };
  return { wx, calls };
}

function loadPage(relativePath, wxMock) {
  const filePath = path.join(ROOT, relativePath);
  let definition = null;
  delete require.cache[require.resolve(filePath)];
  const previousPage = global.Page;
  global.Page = (pageConfig) => { definition = pageConfig; };
  global.wx = wxMock;
  try {
    require(filePath);
  } finally {
    global.Page = previousPage;
  }
  global.wx = wxMock;
  assert.ok(definition, `${relativePath} must call Page()`);
  const page = Object.assign({}, definition);
  page.data = clone(definition.data);
  page.setData = function setData(patch) { Object.assign(this.data, patch); };
  return page;
}

function followItem(subjectId, displayName, extra) {
  return Object.assign({
    subjectId,
    displayName,
    originalName: '',
    coverUrl: '',
    status: 'airing',
    statusLabel: '连载中',
    isEnded: false,
    remind: false,
    followedAt: '2026-12-25T04:00:00.000Z',
    remindUpdatedAt: null,
    nextEpisode: null,
    nextEpisodeText: '暂无下一集信息'
  }, extra || {});
}

test('reminder result interpreters stay honest for configured, missing and malformed quota responses', async () => {
  assert.equal(getConfiguredTemplateId({ id: '  tmpl-test  ' }), TEMPLATE);
  assert.equal(getConfiguredTemplateId({ id: '   ' }), '');
  assert.equal(getConfiguredTemplateId(null), '');

  assert.deepEqual(interpretQuotaResult({
    ok: true,
    data: { configured: false, templateId: '', granted: 0, consumed: 0, remaining: 0 }
  }), {
    ok: true,
    configured: false,
    templateId: '',
    granted: 0,
    consumed: 0,
    remaining: 0,
    message: MISSING_TEMPLATE_MESSAGE
  });
  assert.deepEqual(interpretQuotaResult({
    ok: true,
    data: { configured: true, templateId: ' tmpl-test ', granted: '4', consumed: 6, remaining: 100 }
  }), {
    ok: true,
    configured: true,
    templateId: TEMPLATE,
    granted: 4,
    consumed: 6,
    remaining: 0,
    message: ''
  });
  assert.equal(interpretQuotaResult({ ok: false, error: { message: '读取失败' } }).message, '读取失败');
  assert.equal(interpretQuotaResult(null).message, FALLBACK_QUOTA_MESSAGE);

  assert.deepEqual(interpretAuthorizationResult({
    ok: true,
    data: { accepted: true, templateId: TEMPLATE, granted: 3, consumed: 1 }
  }), {
    ok: true,
    accepted: true,
    granted: 3,
    consumed: 1,
    remaining: 2,
    message: ''
  });
  assert.equal(interpretAuthorizationResult({ ok: true, data: { accepted: 'yes' } }).message, FALLBACK_AUTHORIZATION_MESSAGE);
  assert.equal(interpretReminderMutationResult({
    ok: true,
    data: { subjectId: ' 101 ', remind: true, changed: true }
  }).subjectId, '101');
  assert.equal(interpretReminderMutationResult({ ok: true, data: { subjectId: '101' } }).message, FALLBACK_REMINDER_MESSAGE);

  const accepted = [];
  const acceptedOutcome = await requestTemplateAuthorization(TEMPLATE, {
    requestSubscribeMessage(options) {
      accepted.push(clone(options.tmplIds));
      options.success({ [TEMPLATE]: 'accept' });
    }
  });
  assert.deepEqual(acceptedOutcome, { ok: true, accepted: true, message: '' });
  assert.deepEqual(accepted, [['tmpl-test']]);
  const rejected = await requestTemplateAuthorization(TEMPLATE, {
    requestSubscribeMessage(options) { options.success({ [TEMPLATE]: 'reject' }); }
  });
  assert.deepEqual(rejected, { ok: true, accepted: false, message: '' });
  const failed = await requestTemplateAuthorization(TEMPLATE, {
    requestSubscribeMessage(options) { options.fail(new Error('no')); }
  });
  assert.deepEqual(failed, { ok: false, accepted: false, message: '' });
  const missingApi = await requestTemplateAuthorization(TEMPLATE, {});
  assert.deepEqual(missingApi, { ok: false, accepted: false, message: UNSUPPORTED_API_MESSAGE });
  const missingTemplate = await requestTemplateAuthorization('', {});
  assert.deepEqual(missingTemplate, { ok: false, accepted: false, message: MISSING_TEMPLATE_MESSAGE });
});

test('detail reminder switch only authorizes on off-to-on, records acceptance and then enables the reminder', async () => {
  const restore = withTemplate(TEMPLATE);
  try {
    const state = { failRemind: false, recordCount: 0 };
    const { wx, calls } = makeWx((request) => {
      if (request.data.action === 'recordSubscription') {
        state.recordCount += 1;
        return {
          result: {
            ok: true,
            data: { accepted: true, templateId: TEMPLATE, granted: state.recordCount, consumed: 0, remaining: state.recordCount }
          }
        };
      }
      if (request.data.action === 'setReminder') {
        if (state.failRemind) {
          return { result: { ok: false, error: { code: 'INTERNAL_ERROR', message: '保存失败，请重试。' } } };
        }
        return {
          result: {
            ok: true,
            data: { subjectId: request.data.subjectId, remind: request.data.remind, changed: true, remindUpdatedAt: '2026-12-25T08:00:00.000Z' }
          }
        };
      }
      throw new Error('unexpected action ' + request.data.action);
    });
    let acceptAuthorization = true;
    wx.requestSubscribeMessage = (options) => {
      calls.subscribe.push({ tmplIds: clone(options.tmplIds) });
      options.success({ [TEMPLATE]: acceptAuthorization ? 'accept' : 'reject' });
    };
    const page = loadPage('miniprogram/pages/detail/index.js', wx);
    page._subjectId = '101';
    page.setData({
      subjectId: '101',
      status: 'ready',
      isFollowed: true,
      reminderAvailable: true,
      remind: false,
      reminderBusy: false,
      followBusy: false,
      reminderMessage: '',
      subject: { status: 'airing' }
    });

    await page.handleReminderToggle({ detail: { value: true } });
    assert.deepEqual(calls.subscribe, [{ tmplIds: [TEMPLATE] }]);
    assert.deepEqual(calls.cloud.map((item) => item.data.action), ['recordSubscription', 'setReminder']);
    assert.deepEqual(calls.cloud[0].data, { action: 'recordSubscription', templateId: TEMPLATE, accepted: true });
    assert.deepEqual(calls.cloud[1].data, { action: 'setReminder', subjectId: '101', remind: true });
    assert.equal(page.data.remind, true);
    assert.equal(page.data.reminderBusy, false);
    assert.equal(page.data.reminderMessage, '');

    const cloudBeforeOff = calls.cloud.length;
    await page.handleReminderToggle({ detail: { value: false } });
    assert.equal(calls.subscribe.length, 1);
    assert.equal(calls.cloud.length, cloudBeforeOff + 1);
    assert.deepEqual(calls.cloud[calls.cloud.length - 1].data, { action: 'setReminder', subjectId: '101', remind: false });
    assert.equal(page.data.remind, false);
    assert.equal(page.data.reminderBusy, false);

    acceptAuthorization = false;
    const cloudBeforeReject = calls.cloud.length;
    await page.handleReminderToggle({ detail: { value: true } });
    assert.equal(calls.subscribe.length, 2);
    assert.equal(calls.cloud.length, cloudBeforeReject);
    assert.equal(page.data.remind, false);
    assert.equal(page.data.reminderMessage, '');
    assert.equal(page.data.reminderBusy, false);

    acceptAuthorization = true;
    state.failRemind = true;
    await page.handleReminderToggle({ detail: { value: true } });
    assert.equal(page.data.remind, false);
    assert.equal(page.data.reminderMessage, '保存失败，请重试。');
    assert.equal(page.data.reminderBusy, false);

    const subscribeBeforeUnavailable = calls.subscribe.length;
    const cloudBeforeUnavailable = calls.cloud.length;
    page.setData({ reminderAvailable: false, remind: false });
    await page.handleReminderToggle({ detail: { value: true } });
    assert.equal(calls.subscribe.length, subscribeBeforeUnavailable);
    assert.equal(calls.cloud.length, cloudBeforeUnavailable);
    assert.equal(page.data.remind, false);
  } finally {
    restore();
  }
});

test('mine page shows an honest quota, renews once, toggles only ongoing follows and rolls back failures', async () => {
  const restore = withTemplate(TEMPLATE);
  try {
    const follows = [
      followItem('101', '连载番'),
      followItem('301', '完结番', {
        status: 'ended',
        statusLabel: '已完结',
        isEnded: true,
        nextEpisodeText: '已完结，不再有下一集'
      })
    ];
    const state = { granted: 1, consumed: 1, failRemind: false };
    const { wx, calls } = makeWx((request) => {
      const action = request.data.action;
      if (action === 'getFollows') {
        return { result: { ok: true, data: { items: clone(follows) } } };
      }
      if (action === 'getQuota') {
        return {
          result: {
            ok: true,
            data: {
              configured: true,
              templateId: TEMPLATE,
              granted: state.granted,
              consumed: state.consumed,
              remaining: Math.max(0, state.granted - state.consumed)
            }
          }
        };
      }
      if (action === 'recordSubscription') {
        state.granted += 1;
        return {
          result: {
            ok: true,
            data: {
              accepted: true,
              templateId: TEMPLATE,
              granted: state.granted,
              consumed: state.consumed,
              remaining: Math.max(0, state.granted - state.consumed)
            }
          }
        };
      }
      if (action === 'setReminder') {
        if (state.failRemind) {
          return { result: { ok: false, error: { code: 'INTERNAL_ERROR', message: '保存失败，请重试。' } } };
        }
        return {
          result: {
            ok: true,
            data: { subjectId: request.data.subjectId, remind: request.data.remind, changed: true, remindUpdatedAt: '2026-12-25T08:00:00.000Z' }
          }
        };
      }
      throw new Error('unexpected action ' + action);
    });
    let acceptAuthorization = true;
    wx.requestSubscribeMessage = (options) => {
      calls.subscribe.push({ tmplIds: clone(options.tmplIds) });
      options.success({ [TEMPLATE]: acceptAuthorization ? 'accept' : 'reject' });
    };
    const page = loadPage('miniprogram/pages/mine/index.js', wx);
    page.onShow();
    await settle();
    assert.equal(page.data.followsStatus, 'ready');
    assert.equal(page.data.followsCount, 2);
    assert.equal(page.data.quotaStatus, 'ready');
    assert.equal(page.data.quotaConfigured, true);
    assert.equal(page.data.quotaRemaining, 0);
    assert.equal(page.data.quotaMessage, '');
    assert.deepEqual(calls.cloud.map((item) => item.data.action), ['getFollows', 'getQuota']);

    await page.handleRenew();
    assert.equal(calls.cloud[calls.cloud.length - 1].data.action, 'recordSubscription');
    assert.equal(page.data.quotaRemaining, 1);
    assert.equal(page.data.quotaGranted, 2);
    assert.equal(page.data.renewBusy, false);
    assert.equal(page.data.renewMessage, '');

    await page.handleReminderToggle({ currentTarget: { dataset: { subjectId: '101' } }, detail: { value: true } });
    assert.deepEqual(calls.cloud.slice(-2).map((item) => item.data.action), ['recordSubscription', 'setReminder']);
    assert.deepEqual(calls.cloud[calls.cloud.length - 1].data, { action: 'setReminder', subjectId: '101', remind: true });
    assert.equal(page.data.followsItems.find((item) => item.subjectId === '101').remind, true);
    assert.equal(page.data.reminderBusyId, '');

    await page.handleReminderToggle({ currentTarget: { dataset: { subjectId: '101' } }, detail: { value: false } });
    assert.deepEqual(calls.cloud[calls.cloud.length - 1].data, { action: 'setReminder', subjectId: '101', remind: false });
    assert.equal(page.data.followsItems.find((item) => item.subjectId === '101').remind, false);
    assert.equal(page.data.reminderMessage, '');

    const subscribeBeforeEnded = calls.subscribe.length;
    const cloudBeforeEnded = calls.cloud.length;
    await page.handleReminderToggle({ currentTarget: { dataset: { subjectId: '301' } }, detail: { value: true } });
    assert.equal(calls.subscribe.length, subscribeBeforeEnded);
    assert.equal(calls.cloud.length, cloudBeforeEnded);
    assert.equal(page.data.followsItems.find((item) => item.subjectId === '301').remind, false);

    state.failRemind = true;
    await page.handleReminderToggle({ currentTarget: { dataset: { subjectId: '101' } }, detail: { value: true } });
    assert.equal(page.data.followsItems.find((item) => item.subjectId === '101').remind, false);
    assert.equal(page.data.reminderMessage, '保存失败，请重试。');
    assert.equal(page.data.reminderBusyId, '');

    acceptAuthorization = false;
    state.failRemind = false;
    const cloudBeforeRejectedRenew = calls.cloud.length;
    await page.handleRenew();
    assert.equal(calls.cloud.length, cloudBeforeRejectedRenew);
    assert.equal(page.data.renewBusy, false);
    assert.equal(page.data.renewMessage, '');
  } finally {
    restore();
  }
});

test('mine page reports a missing template without offering renewal or clearing the explanatory copy', async () => {
  const restore = withTemplate('');
  try {
    const { wx } = makeWx((request) => {
      if (request.data.action === 'getFollows') return { result: { ok: true, data: { items: [] } } };
      if (request.data.action === 'getQuota') {
        return {
          result: {
            ok: true,
            data: { configured: false, templateId: '', granted: 0, consumed: 0, remaining: 0 }
          }
        };
      }
      throw new Error('unexpected action ' + request.data.action);
    });
    const page = loadPage('miniprogram/pages/mine/index.js', wx);
    page.setData({ quotaStatus: 'ready', quotaConfigured: true, quotaTemplateId: TEMPLATE, quotaRemaining: 2 });
    page.onShow();
    await settle();
    assert.equal(page.data.quotaStatus, 'ready');
    assert.equal(page.data.quotaConfigured, false);
    assert.equal(page.data.quotaTemplateId, '');
    assert.equal(page.data.quotaRemaining, 0);
    assert.equal(page.data.quotaMessage, MISSING_TEMPLATE_MESSAGE);
    const before = page.data.renewBusy;
    await page.handleRenew();
    assert.equal(page.data.renewBusy, before);
  } finally {
    restore();
  }
});

test('reminder markup and deployed template placeholders match the configured shape', () => {
  const templateConfig = require('../cloudfunctions/api/template-config');
  assert.deepEqual(templateConfig.subscribeTemplate, config.subscribeTemplate);
  assert.equal(typeof config.subscribeTemplate.id, 'string');
  assert.equal(typeof config.subscribeTemplate.fields.name, 'string');

  const detailWxml = read('miniprogram/pages/detail/index.wxml');
  const mineWxml = read('miniprogram/pages/mine/index.wxml');
  assert.match(detailWxml, /bindchange="handleReminderToggle"/);
  assert.match(detailWxml, /checked="\{\{remind\}\}"/);
  assert.match(detailWxml, /reminderMessage/);
  assert.match(mineWxml, /catchchange="handleReminderToggle"/);
  assert.match(mineWxml, /已完结，不再提供提醒/);
  assert.match(mineWxml, /提醒额度不足，点此续订/);
  assert.match(mineWxml, /bindtap="handleRenew"/);
  assert.match(mineWxml, /quotaRemaining/);
  assert.match(read('miniprogram/pages/mine/index.js'), /handleRenew\(\)/);
  assert.match(read('miniprogram/pages/detail/index.js'), /handleReminderToggle\(event\)/);
});

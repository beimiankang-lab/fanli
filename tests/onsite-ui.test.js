const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../miniprogram/config');
const { normalizeAiringItem } = require('../miniprogram/utils/airing-view');
const { sanitizeFollowItem } = require('../miniprogram/utils/follows-result');
const {
  interpretAuthorizationResult,
  interpretQuotaResult
} = require('../miniprogram/utils/reminder-result');

const ROOT = path.join(__dirname, '..');
const TEMPLATE = 'tmpl-video';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));
const settle = async (times) => {
  for (let index = 0; index < (times || 8); index += 1) await flush();
};

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function withTemplate(templateId) {
  const previous = config.subscribeTemplate.id;
  config.subscribeTemplate.id = templateId;
  return () => { config.subscribeTemplate.id = previous; };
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

function followItem(extra) {
  return Object.assign({
    subjectId: '101',
    displayName: '测试番',
    originalName: '',
    coverUrl: '',
    status: 'airing',
    statusLabel: '连载中',
    isEnded: false,
    remind: true,
    followedAt: '2026-12-20T02:00:00.000Z',
    remindUpdatedAt: '2026-12-20T02:00:00.000Z',
    nextEpisode: null,
    nextEpisodeText: '暂无下一集信息'
  }, extra || {});
}

function mineHarness(options) {
  const settings = options || {};
  const calls = { cloud: [], subscribe: [] };
  let subscriptionAnswer = settings.subscriptionAnswer || 'accept';
  let quotaCalls = 0;
  const wx = {
    cloud: {
      callFunction(request) {
        calls.cloud.push(clone(request));
        const action = request && request.data && request.data.action;
        if (action === 'getFollows') {
          return Promise.resolve({
            result: {
              ok: true,
              data: {
                items: [followItem({
                  onsiteStatus: 'upcoming',
                  onsiteLabel: '即将开播'
                })],
                followedSubjectIds: ['101'],
                count: 1
              }
            }
          });
        }
        if (action === 'getQuota') {
          quotaCalls += 1;
          return Promise.resolve({
            result: {
              ok: true,
              data: {
                configured: true,
                templateId: TEMPLATE,
                granted: 2,
                consumed: 1,
                remaining: 0,
                invalid: true
              }
            }
          });
        }
        if (action === 'recordSubscription') {
          if (subscriptionAnswer === 'accept') {
            return Promise.resolve({
              result: {
                ok: true,
                data: {
                  accepted: true,
                  templateId: TEMPLATE,
                  granted: 3,
                  consumed: 2,
                  remaining: 1
                }
              }
            });
          }
          return Promise.resolve({
            result: {
              ok: true,
              data: {
                accepted: false,
                templateId: TEMPLATE,
                granted: 2,
                consumed: 1,
                remaining: 0,
                invalid: true
              }
            }
          });
        }
        return Promise.resolve({ result: { ok: false, error: { code: 'UNEXPECTED', message: action } } });
      }
    },
    requestSubscribeMessage(request) {
      calls.subscribe.push(clone(request.tmplIds));
      if (typeof request.success === 'function') {
        request.success({ [TEMPLATE]: subscriptionAnswer === 'accept' ? 'accept' : 'reject' });
      }
    },
    navigateTo() {},
    switchTab() {},
    navigateBack() {}
  };
  return { wx, calls, getQuotaCalls: () => quotaCalls };
}

test('airing and follow presenters carry only a valid in-app status pair and keep old shapes otherwise', () => {
  const baseAiring = {
    id: 'e1',
    subjectId: '101',
    subjectName: '测试番',
    coverUrl: '',
    episodeLabel: '第1话',
    timeText: '01:00（北京时间）',
    isTimeUnknown: false
  };
  const upcoming = normalizeAiringItem(Object.assign({}, baseAiring, {
    onsiteStatus: 'upcoming',
    onsiteLabel: '即将开播'
  }));
  assert.equal(upcoming.onsiteStatus, 'upcoming');
  assert.equal(upcoming.onsiteLabel, '即将开播');

  const updated = normalizeAiringItem(Object.assign({}, baseAiring, {
    onsiteStatus: 'updated',
    onsiteLabel: '已更新'
  }));
  assert.equal(updated.onsiteStatus, 'updated');
  assert.equal(updated.onsiteLabel, '已更新');

  const none = normalizeAiringItem(baseAiring);
  assert.equal('onsiteStatus' in none, false);
  assert.equal('onsiteLabel' in none, false);

  const malformed = normalizeAiringItem(Object.assign({}, baseAiring, {
    onsiteStatus: 'soon',
    onsiteLabel: '即将开播'
  }));
  assert.equal('onsiteStatus' in malformed, false);
  assert.equal('onsiteLabel' in malformed, false);

  const follow = sanitizeFollowItem(followItem({
    onsiteStatus: 'updated',
    onsiteLabel: '已更新'
  }));
  assert.equal(follow.onsiteStatus, 'updated');
  assert.equal(follow.onsiteLabel, '已更新');
  const followWithoutMark = sanitizeFollowItem(followItem());
  assert.equal('onsiteStatus' in followWithoutMark, false);
  const followMalformed = sanitizeFollowItem(followItem({ onsiteStatus: 'bogus', onsiteLabel: '已更新' }));
  assert.equal('onsiteStatus' in followMalformed, false);
});

test('quota and authorization interpreters keep an explicit invalid flag only when the server says so', () => {
  const invalidQuota = interpretQuotaResult({
    ok: true,
    data: {
      configured: true,
      templateId: TEMPLATE,
      granted: 2,
      consumed: 1,
      remaining: 0,
      invalid: true
    }
  });
  assert.equal(invalidQuota.ok, true);
  assert.equal(invalidQuota.configured, true);
  assert.equal(invalidQuota.remaining, 0);
  assert.equal(invalidQuota.invalid, true);

  const healthyQuota = interpretQuotaResult({
    ok: true,
    data: {
      configured: true,
      templateId: TEMPLATE,
      granted: 2,
      consumed: 1,
      remaining: 1
    }
  });
  assert.equal('invalid' in healthyQuota, false);
  assert.equal(healthyQuota.remaining, 1);

  const rejected = interpretAuthorizationResult({
    ok: true,
    data: { accepted: false, templateId: TEMPLATE, granted: 2, consumed: 1, remaining: 0, invalid: true }
  });
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.remaining, 0);
  assert.equal(rejected.invalid, true);

  const renewed = interpretAuthorizationResult({
    ok: true,
    data: { accepted: true, templateId: TEMPLATE, granted: 3, consumed: 2, remaining: 1 }
  });
  assert.equal(renewed.accepted, true);
  assert.equal(renewed.remaining, 1);
  assert.equal('invalid' in renewed, false);
});

test('today, calendar, mine and styles expose the in-app marks and the two renewal prompts', () => {
  const today = read('miniprogram/pages/today/index.wxml');
  const calendar = read('miniprogram/pages/calendar/index.wxml');
  const mine = read('miniprogram/pages/mine/index.wxml');
  const appCss = read('miniprogram/app.wxss');
  const listCss = read('miniprogram/styles/airing-list.wxss');

  assert.match(today, /item\.onsiteLabel/);
  assert.match(today, /onsite-badge-\{\{item\.onsiteStatus\}\}/);
  assert.match(calendar, /item\.onsiteLabel/);
  assert.match(calendar, /onsite-badge-\{\{item\.onsiteStatus\}\}/);
  assert.match(mine, /item\.onsiteLabel/);
  assert.match(mine, /onsite-badge-\{\{item\.onsiteStatus\}\}/);
  assert.match(mine, /提醒已失效，点此续订/);
  assert.match(mine, /提醒额度不足，点此续订/);
  assert.match(mine, /quotaInvalid/);
  assert.match(appCss, /\.onsite-badge-upcoming/);
  assert.match(appCss, /\.onsite-badge-updated/);
  assert.match(listCss, /\.airing-onsite/);
});

test('mine reads the invalid ledger state and clears it only after a successful renewal', async () => {
  const restore = withTemplate(TEMPLATE);
  try {
    const harness = mineHarness({ subscriptionAnswer: 'accept' });
    const page = loadPage('miniprogram/pages/mine/index.js', harness.wx);
    page.onShow();
    await settle(10);
    assert.equal(page.data.followsStatus, 'ready');
    assert.equal(page.data.followsItems[0].onsiteLabel, '即将开播');
    assert.equal(page.data.quotaStatus, 'ready');
    assert.equal(page.data.quotaRemaining, 0);
    assert.equal(page.data.quotaInvalid, true);
    assert.equal(page.data.quotaConfigured, true);

    await page.handleRenew();
    await settle(10);
    assert.equal(page.data.quotaInvalid, false);
    assert.equal(page.data.quotaRemaining, 1);
    assert.equal(page.data.quotaGranted, 3);
    assert.equal(page.data.quotaConsumed, 2);
    assert.equal(page.data.renewMessage, '');
    assert.deepEqual(harness.calls.subscribe, [[TEMPLATE]]);
    const actions = harness.calls.cloud.map((call) => call.data.action);
    assert.ok(actions.includes('recordSubscription'));
    assert.equal(actions.filter((action) => action === 'getQuota').length, 1);
    assert.equal(harness.getQuotaCalls(), 1);
    // The in-app badge is independent of authorization and remains visible after renewal.
    assert.equal(page.data.followsItems[0].onsiteLabel, '即将开播');
  } finally {
    restore();
    global.wx = undefined;
  }
});

test('a rejected renewal leaves the invalid prompt state untouched and sends no authorization result', async () => {
  const restore = withTemplate(TEMPLATE);
  try {
    const harness = mineHarness({ subscriptionAnswer: 'reject' });
    const page = loadPage('miniprogram/pages/mine/index.js', harness.wx);
    page.onShow();
    await settle(10);
    assert.equal(page.data.quotaInvalid, true);
    assert.equal(page.data.quotaRemaining, 0);

    await page.handleRenew();
    await settle(10);
    assert.equal(page.data.quotaInvalid, true);
    assert.equal(page.data.quotaRemaining, 0);
    assert.equal(page.data.renewBusy, false);
    assert.equal(page.data.renewMessage, '');
    const actions = harness.calls.cloud.map((call) => call.data.action);
    assert.equal(actions.includes('recordSubscription'), false);
    assert.deepEqual(harness.calls.subscribe, [[TEMPLATE]]);
    assert.equal(page.data.followsItems[0].onsiteLabel, '即将开播');
  } finally {
    restore();
    global.wx = undefined;
  }
});

test('README documents the in-app status rules, renewal prompts and shared module copy rule', () => {
  const readme = read('README.md');
  assert.match(readme, /当前共有 \d+ 个本地测试/);
  for (const term of [
    '## 站内保底标记（#11）',
    'T = 开播时刻 - 30 分钟',
    '北京时间当天 09:00',
    '「即将开播」',
    '「已更新」',
    '提醒已失效，点此续订',
    '提醒额度不足，点此续订',
    '与是否授权、额度是否用尽、推送是否成功无关',
    'shared/onsite-status.js',
    'cloudfunctions/syncAiring/shared/',
    'cloudfunctions/pushReminders/shared/'
  ]) {
    assert.ok(readme.includes(term), `README is missing #11 documentation: ${term}`);
  }
});

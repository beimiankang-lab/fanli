const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  FALLBACK_FOLLOWS_MESSAGE,
  FALLBACK_MUTATION_MESSAGE,
  interpretFollowMutationResult,
  interpretFollowsResult
} = require('../miniprogram/utils/follows-result');

const ROOT = path.join(__dirname, '..');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function makeWx(responder) {
  const calls = {
    cloud: [],
    navigateTo: [],
    switchTab: [],
    navigateBack: []
  };
  return {
    calls,
    wx: {
      cloud: {
        callFunction(request) {
          calls.cloud.push(clone(request));
          return Promise.resolve(responder(request, calls.cloud.length));
        }
      },
      navigateTo(options) {
        calls.navigateTo.push(options.url);
      },
      switchTab(options) {
        calls.switchTab.push(options.url);
      },
      navigateBack(options) {
        calls.navigateBack.push(options);
      }
    }
  };
}

function loadPage(relativePath, wxMock) {
  const filePath = path.join(ROOT, relativePath);
  let definition = null;
  delete require.cache[require.resolve(filePath)];
  const previousPage = global.Page;
  global.Page = (config) => {
    definition = config;
  };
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
  page.setData = function setData(patch) {
    Object.assign(this.data, patch);
  };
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
    followedAt: '2026-12-25T04:00:00.000Z',
    nextEpisode: null,
    nextEpisodeText: '暂无下一集信息'
  }, extra || {});
}

function detailResponse(isFollowed) {
  return {
    ok: true,
    data: {
      fromCache: true,
      isFollowed,
      subject: {
        id: '253',
        name: 'ソードアート・オンライン',
        nameCn: '刀剑神域',
        displayName: '刀剑神域',
        coverUrl: 'https://img.example/253.jpg',
        summary: '测试简介',
        firstAirDate: '2012-07-08',
        totalEpisodes: 2,
        statusLabel: '连载中',
        sourceLabel: 'Bangumi',
        lagNotice: '资料来自 Bangumi 社区，可能滞后或缺失。'
      },
      episodes: []
    }
  };
}

test('follow result interpreters accept valid payloads and turn malformed responses into readable fallbacks', () => {
  const readOutcome = interpretFollowsResult({
    ok: true,
    data: {
      items: [
        followItem('101', '夜之测试', {
          coverUrl: 'javascript:alert(1)',
          nextEpisode: { episodeId: 'ep-5', number: 5, dateKey: '2026-12-25', hasExactTime: false },
          nextEpisodeText: ''
        }),
        followItem('202', '完结番', { status: 'ended', statusLabel: '已完结', isEnded: true, nextEpisodeText: '' }),
        { subjectId: 'not-an-id' },
        null
      ]
    }
  });
  assert.equal(readOutcome.ok, true);
  assert.equal(readOutcome.count, 2);
  assert.equal('followedSubjectIds' in readOutcome, false);
  assert.equal(readOutcome.items[0].coverUrl, '');
  assert.equal(readOutcome.items[0].nextEpisodeText, '第5话 · 2026-12-25 · 具体时刻未定');
  assert.equal(readOutcome.items[1].nextEpisode, null);
  assert.equal(readOutcome.items[1].nextEpisodeText, '已完结，不再有下一集');

  assert.deepEqual(interpretFollowsResult({ ok: false, error: { message: '列表读取失败' } }), {
    ok: false,
    message: '列表读取失败'
  });
  assert.deepEqual(interpretFollowsResult({ ok: true, data: { items: 'nope' } }), {
    ok: false,
    message: '云端返回了无法识别的追番数据，请稍后重试。'
  });
  assert.deepEqual(interpretFollowsResult(null), { ok: false, message: FALLBACK_FOLLOWS_MESSAGE });

  assert.deepEqual(interpretFollowMutationResult({
    ok: true,
    data: { followed: false, subjectId: '101' }
  }), { ok: true, followed: false, subjectId: '101' });
  assert.deepEqual(interpretFollowMutationResult({ ok: true, data: { subjectId: '101' } }), {
    ok: false,
    message: FALLBACK_MUTATION_MESSAGE
  });
  assert.deepEqual(interpretFollowMutationResult({ ok: false, error: { message: '身份失效' } }), {
    ok: false,
    message: '身份失效'
  });
});

test('detail page toggles follow and unfollow using only the current subject id and keeps state on failure', async () => {
  const state = { isFollowed: false, mutation: null };
  const { wx, calls } = makeWx((request) => {
    if (request.data.action === 'getDetail') {
      return { result: detailResponse(state.isFollowed) };
    }
    if (request.data.action === 'follow' || request.data.action === 'unfollow') {
      if (state.mutation === 'throw') {
        throw new Error('network down');
      }
      if (state.mutation === 'reject') {
        return Promise.reject(new Error('network down'));
      }
      if (state.mutation === 'error') {
        return { result: { ok: false, error: { code: 'UNAUTHENTICATED', message: '无法识别微信身份，请稍后重试。' } } };
      }
      state.isFollowed = request.data.action === 'follow';
      return {
        result: {
          ok: true,
          data: { followed: state.isFollowed, subjectId: request.data.subjectId }
        }
      };
    }
    throw new Error('unexpected action ' + request.data.action);
  });
  const page = loadPage('miniprogram/pages/detail/index.js', wx);

  page.onLoad({ id: '253' });
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.isFollowed, false);
  assert.deepEqual(calls.cloud[0], { name: 'api', data: { action: 'getDetail', subjectId: '253' } });

  await page.handleFollowToggle();
  assert.equal(page.data.isFollowed, true);
  assert.equal(page.data.followBusy, false);
  assert.deepEqual(calls.cloud[1], { name: 'api', data: { action: 'follow', subjectId: '253' } });

  state.mutation = 'error';
  await page.handleFollowToggle();
  assert.equal(page.data.isFollowed, true, 'a rejected mutation must not flip the local state');
  assert.equal(page.data.followBusy, false);
  assert.equal(page.data.followMessage, '无法识别微信身份，请稍后重试。');
  assert.deepEqual(calls.cloud[2], { name: 'api', data: { action: 'unfollow', subjectId: '253' } });

  state.mutation = 'reject';
  await page.handleFollowToggle();
  assert.equal(page.data.isFollowed, true);
  assert.equal(page.data.followMessage, FALLBACK_MUTATION_MESSAGE);

  state.mutation = null;
  await page.handleFollowToggle();
  assert.equal(page.data.isFollowed, false);
  assert.equal(page.data.followMessage, '');

  state.mutation = 'error';
  await page.handleFollowToggle();
  assert.equal(page.data.isFollowed, false, 'a failed follow must stay un-followed');
  assert.equal(page.data.followBusy, false);
  assert.equal(calls.cloud.filter((call) => call.data.action === 'getDetail').length, 1);

  const markup = read('miniprogram/pages/detail/index.wxml');
  for (const term of ['handleFollowToggle', 'isFollowed', 'followBusy', '已收藏', '收藏这部番', 'followMessage']) {
    assert.ok(markup.includes(term), `detail markup must contain ${term}`);
  }
  const style = read('miniprogram/pages/detail/index.wxss');
  assert.equal(/remind|提醒开关|额度/.test(markup + style), false, 'detail has no reminder controls after the redesign');
});

test('detail follow button ignores repeated taps while a follow request is still pending', async () => {
  let release = null;
  const { wx, calls } = makeWx((request) => {
    if (request.data.action === 'getDetail') {
      return { result: detailResponse(false) };
    }
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const page = loadPage('miniprogram/pages/detail/index.js', wx);
  page.onLoad({ id: '253' });
  await flush();
  const pending = page.handleFollowToggle();
  assert.equal(page.data.followBusy, true);
  await page.handleFollowToggle();
  assert.equal(calls.cloud.filter((call) => call.data.action === 'follow').length, 1);
  release({ result: { ok: true, data: { followed: true, subjectId: '253' } } });
  await pending;
  assert.equal(page.data.isFollowed, true);
  assert.equal(page.data.followBusy, false);
});

test('mine page lists my follows, opens detail, removes a follow and keeps failures retryable', async () => {
  const state = {
    listMode: 'ok',
    unfollowMode: 'ok',
    follows: [
      followItem('101', '夜之测试', {
        originalName: '夜のテスト',
        nextEpisode: { episodeId: 'ep-5', number: 5, dateKey: '2026-12-25', hasExactTime: false },
        nextEpisodeText: '第5话 · 2026-12-25 · 具体时刻未定'
      }),
      followItem('202', '完结番', {
        status: 'ended',
        statusLabel: '已完结',
        isEnded: true,
        nextEpisodeText: '已完结，不再有下一集'
      })
    ]
  };
  const { wx, calls } = makeWx((request) => {
    const action = request.data.action;
    if (action === 'getFollows') {
      if (state.listMode === 'error') {
        return { result: { ok: false, error: { code: 'INTERNAL_ERROR', message: '暂时无法读取追番。' } } };
      }
      if (state.listMode === 'throw') {
        return Promise.reject(new Error('network down'));
      }
      return {
        result: {
          ok: true,
          data: {
            items: state.follows,
            count: state.follows.length
          }
        }
      };
    }
    if (action === 'unfollow') {
      if (state.unfollowMode === 'error') {
        return { result: { ok: false, error: { code: 'INTERNAL_ERROR', message: '取消失败，请稍后再试。' } } };
      }
      if (state.unfollowMode === 'followed') {
        return { result: { ok: true, data: { followed: true, subjectId: request.data.subjectId } } };
      }
      state.follows = state.follows.filter((item) => item.subjectId !== request.data.subjectId);
      return { result: { ok: true, data: { followed: false, subjectId: request.data.subjectId, removed: true } } };
    }
    throw new Error('unexpected action ' + action);
  });
  const page = loadPage('miniprogram/pages/mine/index.js', wx);

  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.followsStatus, 'ready');
  assert.equal(page.data.followsCount, 2);
  assert.deepEqual(page.data.followsItems.map((item) => item.subjectId), ['101', '202']);
  assert.equal(page.data.followsItems[0].originalName, '夜のテスト');
  assert.equal(page.data.followsItems[1].statusLabel, '已完结');
  assert.deepEqual(calls.cloud, [{ name: 'api', data: { action: 'getFollows' } }]);

  page.goDetail({ currentTarget: { dataset: { subjectId: '101' } } });
  page.goSearch();
  assert.deepEqual(calls.navigateTo, ['/pages/detail/index?id=101', '/pages/search/index']);

  state.unfollowMode = 'error';
  page.handleUnfollow({ currentTarget: { dataset: { subjectId: '101' } } });
  await flush();
  assert.equal(page.data.followsCount, 2);
  assert.equal(page.data.unfollowMessage, '取消失败，请稍后再试。');
  assert.equal(page.data.unfollowBusyId, '');

  state.unfollowMode = 'followed';
  page.handleUnfollow({ currentTarget: { dataset: { subjectId: '101' } } });
  await flush();
  assert.equal(page.data.followsCount, 2, 'a mismatched mutation result must not remove the row');
  assert.equal(page.data.unfollowMessage, FALLBACK_MUTATION_MESSAGE);
  assert.equal(page.data.unfollowBusyId, '');

  state.unfollowMode = 'ok';
  page.handleUnfollow({ currentTarget: { dataset: { subjectId: '101' } } });
  await flush();
  assert.equal(page.data.followsCount, 1);
  assert.deepEqual(page.data.followsItems.map((item) => item.subjectId), ['202']);
  assert.equal(page.data.unfollowMessage, '');
  assert.deepEqual(calls.cloud[calls.cloud.length - 1], {
    name: 'api',
    data: { action: 'unfollow', subjectId: '101' }
  });

  state.listMode = 'error';
  page.retryFollows();
  await flush();
  assert.equal(page.data.followsStatus, 'error');
  assert.equal(page.data.followsMessage, '暂时无法读取追番。');
  assert.equal(page.data.followsCount, 0);

  state.listMode = 'throw';
  page.retryFollows();
  await flush();
  assert.equal(page.data.followsStatus, 'error');
  assert.equal(page.data.followsMessage, '追番列表暂时没有响应，请确认云环境 ID 与 api 已部署，然后重试。');

  state.listMode = 'ok';
  page.retryFollows();
  await flush();
  assert.equal(page.data.followsStatus, 'ready');
  assert.equal(page.data.followsCount, 1);
  assert.equal(page.data.followsItems[0].subjectId, '202');

  page.showFollowsError('读取失败占位');
  assert.equal(page.data.followsStatus, 'error');
  assert.equal(page.data.followsItems.length, 0);
  assert.equal(page.data.followsMessage, '读取失败占位');
});

test('follow controls are wired into detail, my follows and calendar markup and README', () => {
  const detail = read('miniprogram/pages/detail/index.wxml');
  const mine = read('miniprogram/pages/mine/index.wxml');
  const calendar = read('miniprogram/pages/calendar/index.wxml');
  const news = read('miniprogram/pages/news/index.wxml');

  assert.match(detail, /收藏这部番/);
  assert.match(detail, /bindtap="handleFollowToggle"/);
  assert.match(mine, /我的追番/);
  assert.match(mine, /bindtap="goDetail"/);
  assert.match(mine, /catchtap="handleUnfollow"/);
  assert.match(mine, /followsItems/);
  assert.match(mine, /item\.nextEpisodeText/);
  assert.match(mine, /item\.isEnded/);
  assert.match(mine, /followsMessage/);
  assert.match(calendar, /selectedIndex/);
  assert.match(calendar, /emptyTitle/);
  assert.match(calendar, /emptyCopy/);
  assert.equal(/只看我追的|toggleFollowedOnly|followedOnly/.test(calendar), false, 'the new airing tab has no follow filter');
  assert.match(news, /newsItems|wx:for="\{\{items\}\}"/);
  assert.equal(/提醒|额度|订阅/.test(mine), false, 'mine page must not offer reminder or quota controls');

  const readme = read('README.md');
  for (const term of ['资讯', '新番', '我的追番', '个本地测试']) {
    assert.ok(readme.includes(term), `README must document the current product: ${term}`);
  }
});

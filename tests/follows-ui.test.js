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

function airingItem(id, subjectId, subjectName, timeText) {
  return {
    id,
    subjectId,
    subjectName,
    coverUrl: 'https://img.example/' + id + '.jpg',
    episodeLabel: '第5话',
    timeText: timeText || '',
    isTimeUnknown: !timeText
  };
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
  assert.deepEqual(readOutcome.followedSubjectIds, ['101', '202']);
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
    data: { followed: false, subjectId: '101', remind: true }
  }), { ok: true, followed: false, subjectId: '101', remind: true });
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
          data: { followed: state.isFollowed, subjectId: request.data.subjectId, remind: false }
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
  release({ result: { ok: true, data: { followed: true, subjectId: '253', remind: false } } });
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
            followedSubjectIds: state.follows.map((item) => item.subjectId),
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
    if (action === 'getQuota') {
      return {
        result: {
          ok: true,
          data: { configured: true, templateId: 'tmpl-test', granted: 2, consumed: 0, remaining: 2 }
        }
      };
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
  assert.deepEqual(calls.cloud, [
    { name: 'api', data: { action: 'getFollows' } },
    { name: 'api', data: { action: 'getQuota' } }
  ]);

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

test('today page filters by my follows without losing the unfiltered list and explains the no-follows state', async () => {
  const state = {
    response: {
      ok: true,
      data: {
        dateKey: '2026-12-25',
        dateLabel: '12月25日 周五',
        items: [
          airingItem('ep-1', '101', '夜之测试', '23:00'),
          airingItem('ep-2', '202', '其他番', '')
        ],
        count: 2,
        followedSubjectIds: ['101'],
        sync: { status: 'ok', lastSuccessAt: '2026-12-25T00:00:00.000Z' }
      }
    }
  };
  const { wx, calls } = makeWx(() => ({ result: clone(state.response) }));
  const page = loadPage('miniprogram/pages/today/index.js', wx);

  const load = page.loadToday();
  await load;
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.count, 2);
  assert.equal(page.data.hasFollows, true);
  assert.equal(page.data.followedOnly, false);
  assert.equal(page.data.filterDescription, '关闭中，展示全部连载番');

  page.toggleFollowedOnly();
  assert.equal(page.data.followedOnly, true);
  assert.equal(page.data.count, 1);
  assert.deepEqual(page.data.items.map((item) => item.subjectId), ['101']);
  assert.equal(page.data.filterDescription, '已开启，仅展示已收藏番的放送');

  page.toggleFollowedOnly();
  assert.equal(page.data.followedOnly, false);
  assert.equal(page.data.count, 2);

  page.toggleFollowedOnly();
  page.toggleFollowedOnly();
  state.response.data.followedSubjectIds = [];
  state.response.data.items = clone(state.response.data.items);
  await page.loadToday();
  page.toggleFollowedOnly();
  assert.equal(page.data.followedOnly, true);
  assert.equal(page.data.hasFollows, false);
  assert.equal(page.data.count, 0);
  assert.equal(page.data.filterDescription, '已开启，但还没有收藏番剧');
  page.clearFollowedOnly();
  assert.equal(page.data.followedOnly, false);
  assert.equal(page.data.count, 2);

  page.goDetail({ currentTarget: { dataset: { subjectId: '101' } } });
  page.goSearch();
  page.goCalendar();
  assert.deepEqual(calls.navigateTo, ['/pages/detail/index?id=101', '/pages/search/index']);
  assert.deepEqual(calls.switchTab, ['/pages/calendar/index']);

  page.showError('今日读取失败');
  assert.equal(page.data.status, 'error');
  assert.equal(page.data.items.length, 0);
  assert.equal(page.data.hasFollows, false);
  assert.equal(page.data.filterDescription, '');
  assert.equal(page.data.errorMessage, '今日读取失败');
});

function weekResponse(followedIds) {
  const dateKeys = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
  const weekdayLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const itemsByDay = {
    '2026-12-22': [airingItem('ep-1', '101', '夜之测试', '23:00')],
    '2026-12-25': [airingItem('ep-2', '404', '其他番', '')]
  };
  return {
    ok: true,
    data: {
      weekStart: '2026-12-21',
      weekEnd: '2026-12-27',
      prevWeekStart: '2026-12-14',
      nextWeekStart: '2026-12-28',
      todayKey: '2026-12-25',
      rangeLabel: '12月21日 - 12月27日',
      days: dateKeys.map((dateKey, index) => ({
        dateKey,
        weekdayLabel: weekdayLabels[index],
        dateLabel: dateKey,
        monthDay: dateKey.slice(5),
        isToday: dateKey === '2026-12-25',
        count: (itemsByDay[dateKey] || []).length,
        items: itemsByDay[dateKey] || []
      })),
      followedSubjectIds: followedIds,
      sync: { status: 'ok', lastSuccessAt: '2026-12-25T00:00:00.000Z' }
    }
  };
}

test('calendar page filters the week by follows, updates the selected day and handles empty follow-filter states', async () => {
  const state = { followedIds: ['101'] };
  const { wx, calls } = makeWx(() => ({ result: weekResponse(state.followedIds) }));
  const page = loadPage('miniprogram/pages/calendar/index.js', wx);

  page.onShow();
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.weekCount, 2);
  assert.equal(page.data.selectedIndex, 4);
  assert.equal(page.data.selectedDateKey, '2026-12-25');
  assert.equal(page.data.selectedCount, 1);
  assert.equal(page.data.hasFollows, true);
  assert.equal(page.data.followedOnly, false);
  assert.equal(page.data.filterDescription, '关闭中，展示全部连载番');

  page.toggleFollowedOnly();
  assert.equal(page.data.followedOnly, true);
  assert.equal(page.data.weekCount, 1);
  assert.equal(page.data.selectedIndex, 4);
  assert.equal(page.data.selectedCount, 0);
  assert.deepEqual(page.data.selectedItems, []);
  assert.equal(page.data.emptyTitle, '这一天没有你追的番');
  assert.equal(page.data.filterDescription, '已开启，仅展示已收藏番的放送');

  page.handleSelectDay({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(page.data.selectedIndex, 1);
  assert.equal(page.data.selectedDateKey, '2026-12-22');
  assert.equal(page.data.selectedCount, 1);
  assert.deepEqual(page.data.selectedItems.map((item) => item.subjectId), ['101']);
  assert.equal(page.data.emptyTitle, '');

  page.clearFollowedOnly();
  assert.equal(page.data.followedOnly, false);
  assert.equal(page.data.weekCount, 2);
  assert.equal(page.data.selectedIndex, 1);
  assert.equal(page.data.selectedCount, 1);
  page.clearFollowedOnly();
  assert.equal(page.data.followedOnly, false);

  state.followedIds = [];
  await page.loadWeek({});
  page.toggleFollowedOnly();
  assert.equal(page.data.followedOnly, true);
  assert.equal(page.data.hasFollows, false);
  assert.equal(page.data.weekCount, 0);
  assert.equal(page.data.emptyTitle, '还没有追的番');
  page.clearFollowedOnly();
  assert.equal(page.data.weekCount, 2);

  state.followedIds = ['999'];
  await page.loadWeek({ weekStart: '2026-12-21', selectedIndex: 1 });
  page.toggleFollowedOnly();
  assert.equal(page.data.hasFollows, true);
  assert.equal(page.data.weekCount, 0);
  assert.equal(page.data.emptyTitle, '这一周没有你追的番');

  page.goDetail({ currentTarget: { dataset: { subjectId: '101' } } });
  page.goSearch();
  assert.deepEqual(calls.navigateTo, ['/pages/detail/index?id=101', '/pages/search/index']);
  page.showError('周历读取失败');
  assert.equal(page.data.status, 'error');
  assert.equal(page.data.days.length, 0);
  assert.equal(page.data.weekCount, 0);
  assert.equal(page.data.selectedItems.length, 0);
  assert.equal(page.data.hasFollows, false);
  assert.equal(page.data.filterDescription, '');
  assert.equal(page.data.errorMessage, '周历读取失败');
});

test('follow controls are wired into detail, my follows, today and calendar markup and global styles', () => {
  const detail = read('miniprogram/pages/detail/index.wxml');
  const mine = read('miniprogram/pages/mine/index.wxml');
  const today = read('miniprogram/pages/today/index.wxml');
  const calendar = read('miniprogram/pages/calendar/index.wxml');
  const appStyle = read('miniprogram/app.wxss');

  assert.match(detail, /收藏这部番/);
  assert.match(detail, /bindtap="handleFollowToggle"/);
  assert.match(mine, /我的追番/);
  assert.match(mine, /bindtap="goDetail"/);
  assert.match(mine, /catchtap="handleUnfollow"/);
  assert.match(mine, /followsItems/);
  assert.match(mine, /item\.nextEpisodeText/);
  assert.match(mine, /item\.isEnded/);
  assert.match(mine, /followsMessage/);
  assert.match(today, /只看我追的/);
  assert.match(today, /bindtap="toggleFollowedOnly"/);
  assert.match(today, /filterDescription/);
  assert.match(calendar, /只看我追的/);
  assert.match(calendar, /bindtap="toggleFollowedOnly"/);
  assert.match(calendar, /selectedIndex/);
  assert.match(calendar, /emptyTitle/);
  assert.match(calendar, /emptyCopy/);
  assert.match(appStyle, /\.filter-bar/);
  const calendarResult = read('miniprogram/utils/calendar-result.js');
  for (const text of ['这一周没有你追的番', '这一天没有你追的番', '还没有追的番']) {
    assert.ok(calendarResult.includes(text), `calendar-result must explain the follow-filter empty state: ${text}`);
  }

  const readme = read('README.md');
  for (const term of ['#8 收藏与我的追番', '我的追番', '只看我追的', 'follows', '个本地测试']) {
    assert.ok(readme.includes(term), `README must document follows: ${term}`);
  }
});

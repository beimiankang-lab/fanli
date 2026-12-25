const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { interpretDetailResult, sanitizeSubject, sanitizeEpisode } = require('../miniprogram/utils/detail-result');

const ROOT = path.join(__dirname, '..');
const DETAIL_PAGE = path.join(ROOT, 'miniprogram/pages/detail/index.js');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function detailResponse() {
  const staff = Array.from({ length: 8 }, (_, index) => ({
    id: `staff-${index + 1}`,
    name: `主创 ${index + 1}`,
    relation: index % 2 === 0 ? '导演' : '脚本'
  }));
  const characters = Array.from({ length: 8 }, (_, index) => ({
    id: `character-${index + 1}`,
    name: `角色 ${index + 1}`,
    relation: '主角',
    actors: [{ id: `actor-${index + 1}`, name: `声优 ${index + 1}` }],
    actorText: `声优 ${index + 1}`
  }));
  const infobox = Array.from({ length: 8 }, (_, index) => ({
    key: `资料项 ${index + 1}`,
    value: `资料值 ${index + 1}`
  }));
  const episodes = Array.from({ length: 7 }, (_, index) => ({
    id: `ep-${index + 1}`,
    number: index + 1,
    numberLabel: `第${index + 1}话`,
    title: `单集标题 ${index + 1}`,
    airDate: '2026-12-25',
    dateText: index === 0 ? '2026-12-25 00:30' : '2026-12-25',
    hasExactTime: index === 0,
    airTimeUtc: index === 0 ? '2026-12-24T16:30:00.000Z' : null,
    timeText: index === 0 ? '北京时间' : '具体时刻未定'
  }));
  return {
    ok: true,
    data: {
      fromCache: true,
      subject: {
        id: '253',
        name: 'ソードアート・オンライン',
        nameCn: '刀剑神域',
        displayName: '刀剑神域',
        originalName: 'ソードアート・オンライン',
        coverUrl: 'https://img.example/253.jpg',
        summary: '摘'.repeat(200),
        firstAirDate: '2012-07-08',
        firstAirDateLabel: '2012-07-08 首播',
        totalEpisodes: 2,
        totalEpisodesLabel: '2话',
        statusLabel: '连载中',
        rating: { score: 8.2, rank: 123, total: 1000, hasRating: true, scoreText: '8.2 分', rankText: 'Bangumi 排名 #123' },
        tags: [{ name: '轻改', count: 10 }],
        infobox,
        production: [{ label: '导演', value: '伊藤智彦' }],
        staff,
        characters,
        related: [{
          id: '38',
          name: 'SAO II',
          nameCn: '刀剑神域 第二季',
          displayName: '刀剑神域 第二季',
          relation: '续集',
          typeLabel: '动画',
          metaText: '续集 · 动画'
        }],
        sourceLabel: 'Bangumi',
        lagNotice: '资料来自 Bangumi 社区，可能滞后或缺失。',
        detailFetchedAt: '2026-12-24T16:00:00.000Z',
        fetchedAtLabel: '资料更新于 2026-12-25 00:00'
      },
      episodes
    }
  };
}

function makeWx(responseFor) {
  const calls = { cloud: [], navigateBack: 0, switchTab: [], titles: [] };
  return {
    calls,
    wx: {
      cloud: {
        callFunction(request) {
          const index = calls.cloud.length;
          calls.cloud.push(clone(request));
          return responseFor(index, calls.cloud.length);
        }
      },
      setNavigationBarTitle(options) {
        calls.titles.push(options.title);
      },
      navigateBack(options) {
        calls.navigateBack += 1;
        if (options && typeof options.fail === 'function') {
          options.fail({ errMsg: 'navigateBack:fail' });
        }
      },
      switchTab(options) {
        calls.switchTab.push(options.url);
      }
    }
  };
}

function loadDetailPage(wxMock) {
  let definition = null;
  delete require.cache[require.resolve(DETAIL_PAGE)];
  const previousPage = global.Page;
  global.Page = (config) => {
    definition = config;
  };
  global.wx = wxMock;
  try {
    require(DETAIL_PAGE);
  } finally {
    global.Page = previousPage;
  }
  global.wx = wxMock;
  assert.ok(definition, 'detail page must call Page()');
  const page = Object.assign({}, definition);
  page.data = clone(definition.data);
  page.setData = function setData(patch) {
    Object.assign(this.data, patch);
  };
  return page;
}

test('detail result interpreter keeps every section and uses honest fallbacks for missing fields', () => {
  const outcome = interpretDetailResult(detailResponse());
  assert.equal(outcome.ok, true);
  assert.equal(outcome.fromCache, true);
  assert.equal(outcome.subject.displayName, '刀剑神域');
  assert.equal(outcome.subject.originalName, 'ソードアート・オンライン');
  assert.equal(outcome.subject.statusLabel, '连载中');
  assert.equal(outcome.subject.rating.scoreText, '8.2 分');
  assert.equal(outcome.subject.rating.rankText, 'Bangumi 排名 #123');
  assert.equal(outcome.subject.staff.length, 8);
  assert.equal(outcome.subject.characters[0].actorText, '声优 1');
  assert.equal(outcome.subject.related[0].metaText, '续集 · 动画');
  assert.equal(outcome.subject.infobox.length, 8);
  assert.equal(outcome.subject.production[0].value, '伊藤智彦');
  assert.equal(outcome.subject.sourceLabel, 'Bangumi');
  assert.equal(outcome.episodes.length, 7);
  assert.equal(outcome.episodes[0].dateText, '2026-12-25 00:30');
  assert.equal(outcome.episodes[0].hasExactTime, true);
  assert.equal(outcome.episodes[0].timeText, '北京时间');
  assert.equal(outcome.episodes[1].dateText, '2026-12-25');
  assert.equal(outcome.episodes[1].hasExactTime, false);
  assert.equal(outcome.episodes[1].timeText, '具体时刻未定');

  const sparse = interpretDetailResult({
    ok: true,
    data: {
      subject: {
        id: 7,
        name: '原名だけ',
        nameCn: '',
        coverUrl: 'javascript:alert(1)',
        rating: { score: 'not-a-number' },
        staff: [{ name: '' }, { name: '只留姓名' }],
        characters: [{ name: '无演职名单的角色' }, null],
        related: [{ name: '关联原名', relation: '前作' }]
      },
      episodes: [
        { ep: 1, name: '', airdate: 'invalid', title: '无编号标题' },
        null
      ]
    }
  });
  assert.equal(sparse.ok, true);
  assert.equal(sparse.fromCache, false);
  assert.equal(sparse.subject.displayName, '原名だけ');
  assert.equal(sparse.subject.originalName, '');
  assert.equal(sparse.subject.coverUrl, '');
  assert.equal(sparse.subject.firstAirDateLabel, '首播日期未定');
  assert.equal(sparse.subject.totalEpisodesLabel, '话数未定');
  assert.equal(sparse.subject.statusLabel, '状态未定');
  assert.equal(sparse.subject.rating.hasRating, false);
  assert.equal(sparse.subject.rating.scoreText, '暂无评分');
  assert.equal(sparse.subject.rating.rankText, '');
  assert.equal(sparse.subject.staff.length, 1);
  assert.equal(sparse.subject.characters.length, 1);
  assert.equal(sparse.subject.characters[0].actorText, '声优未提供');
  assert.equal(sparse.subject.related[0].displayName, '关联原名');
  assert.equal(sparse.subject.related[0].metaText, '前作');
  assert.equal(sparse.subject.lagNotice, '资料来自 Bangumi 社区，可能滞后或缺失。');
  assert.equal(sparse.episodes.length, 1);
  assert.equal(sparse.episodes[0].title, '无编号标题');
  assert.equal(sparse.episodes[0].dateText, '放送日期未定');
  assert.equal(sparse.episodes[0].hasExactTime, false);
  assert.equal(sparse.episodes[0].timeText, '具体时刻未定');

  assert.equal(sanitizeSubject(null).displayName, '未命名番剧');
  assert.equal(sanitizeEpisode({ ep: 2, title: '只有原始字段' }, 0).number, null);
  assert.equal(sanitizeEpisode({ ep: 2, title: '只有原始字段' }, 0).title, '只有原始字段');
  assert.equal(sanitizeEpisode({ number: 3, title: '坏时间', hasExactTime: true, airTimeUtc: 'not-a-date' }, 1).hasExactTime, false);
  assert.equal(sanitizeEpisode({ number: 4, title: '越界', dateText: '2026-13-40' }, 2).dateText, '2026-13-40');
});

test('detail result interpreter distinguishes not-found, server errors, malformed success and missing responses', () => {
  assert.deepEqual(interpretDetailResult({
    ok: false,
    error: { code: 'DETAIL_NOT_FOUND', message: '没有找到这部番剧。' }
  }), { ok: false, isNotFound: true, message: '没有找到这部番剧。' });

  assert.deepEqual(interpretDetailResult({
    ok: false,
    error: { code: 'DETAIL_UNAVAILABLE', message: '暂时无法获取番剧详情，请稍后重试。' }
  }), { ok: false, isNotFound: false, message: '暂时无法获取番剧详情，请稍后重试。' });

  assert.deepEqual(interpretDetailResult({
    ok: false,
    error: { code: 'DETAIL_NOT_FOUND', message: '   ' }
  }), { ok: false, isNotFound: true, message: '详情暂时不可用，请稍后重试。' });

  for (const malformed of [
    null,
    undefined,
    {},
    { ok: true, data: null },
    { ok: true, data: { subject: {}, episodes: {} } },
    { ok: true, data: { subject: [], episodes: [] } },
    { ok: true, data: { subject: {} } },
    { ok: false, error: 'not-an-object' }
  ]) {
    assert.deepEqual(interpretDetailResult(malformed), {
      ok: false,
      isNotFound: false,
      message: '详情暂时不可用，请稍后重试。'
    });
  }
});

test('detail page loads by id through the cloud proxy, unfolds every long section and collapses it again', async () => {
  const harness = makeWx(() => Promise.resolve({ result: detailResponse() }));
  const page = loadDetailPage(harness.wx);

  page.onLoad({ id: '253' });
  await flush();
  await flush();

  assert.deepEqual(harness.calls.cloud, [
    { name: 'api', data: { action: 'getDetail', subjectId: '253' } }
  ]);
  assert.deepEqual(harness.calls.titles, ['刀剑神域']);
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.fromCache, true);
  assert.equal(page.data.subject.displayName, '刀剑神域');
  assert.equal(page.data.episodes.length, 7);
  assert.equal(page.data.summaryExpanded, false);
  assert.equal(page.data.summaryCollapsible, true);
  assert.equal(page.data.summaryText.length, 161);
  assert.ok(page.data.summaryText.endsWith('…'));
  assert.equal(page.data.visibleStaff.length, 6);
  assert.equal(page.data.staffCollapsible, true);
  assert.equal(page.data.staffExpanded, false);
  assert.equal(page.data.staffToggleText, '展开全部 8 位');
  assert.equal(page.data.visibleCharacters.length, 6);
  assert.equal(page.data.charactersToggleText, '展开全部 8 位');
  assert.equal(page.data.visibleEpisodes.length, 6);
  assert.equal(page.data.episodesToggleText, '展开全部 7 集');
  assert.equal(page.data.visibleInfobox.length, 6);
  assert.equal(page.data.infoboxToggleText, '展开全部 8 项');
  assert.equal(page.data.episodes[0].hasExactTime, true);
  assert.equal(page.data.episodes[1].timeText, '具体时刻未定');

  page.toggleSummary();
  assert.equal(page.data.summaryExpanded, true);
  assert.equal(page.data.summaryText, '摘'.repeat(200));
  page.toggleSummary();
  assert.equal(page.data.summaryExpanded, false);
  assert.equal(page.data.summaryText.length, 161);

  page.toggleStaff();
  assert.equal(page.data.visibleStaff.length, 8);
  assert.equal(page.data.staffToggleText, '收起Staff');
  page.toggleStaff();
  assert.equal(page.data.visibleStaff.length, 6);
  assert.equal(page.data.staffToggleText, '展开全部 8 位');

  page.toggleCharacters();
  assert.equal(page.data.visibleCharacters.length, 8);
  assert.equal(page.data.charactersToggleText, '收起角色');
  page.toggleCharacters();
  assert.equal(page.data.visibleCharacters.length, 6);

  page.toggleEpisodes();
  assert.equal(page.data.visibleEpisodes.length, 7);
  assert.equal(page.data.episodesToggleText, '收起单集');
  page.toggleEpisodes();
  assert.equal(page.data.visibleEpisodes.length, 6);

  page.toggleInfobox();
  assert.equal(page.data.visibleInfobox.length, 8);
  assert.equal(page.data.infoboxToggleText, '收起资料');
  page.toggleInfobox();
  assert.equal(page.data.visibleInfobox.length, 6);
});

test('detail page refresh failures keep cached content and show a notice; initial failures retry; invalid and missing ids are not found', async () => {
  let mode = 'ok';
  const harness = makeWx(() => {
    if (mode === 'unavailable') {
      return Promise.resolve({
        result: { ok: false, error: { code: 'DETAIL_UNAVAILABLE', message: '暂时无法获取番剧详情，请稍后重试。' } }
      });
    }
    if (mode === 'notFound') {
      return Promise.resolve({
        result: { ok: false, error: { code: 'DETAIL_NOT_FOUND', message: '没有找到这部番剧。' } }
      });
    }
    if (mode === 'reject') {
      return Promise.reject(new Error('network down'));
    }
    return Promise.resolve({ result: detailResponse() });
  });
  const page = loadDetailPage(harness.wx);

  page.onLoad({ id: '253' });
  await flush();
  await flush();
  assert.equal(page.data.status, 'ready');
  const originalSubject = clone(page.data.subject);

  mode = 'unavailable';
  page.handleRefresh();
  assert.equal(page.data.refreshing, true);
  assert.equal(page.data.noticeMessage, '');
  assert.equal(page.data.subject.displayName, originalSubject.displayName);
  assert.deepEqual(harness.calls.cloud[1], { name: 'api', data: { action: 'getDetail', subjectId: '253', refresh: true } });
  page.handleRefresh();
  assert.equal(harness.calls.cloud.length, 2);
  await flush();
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.refreshing, false);
  assert.equal(page.data.noticeMessage, '暂时无法获取番剧详情，请稍后重试。');
  assert.deepEqual(page.data.subject, originalSubject);
  assert.equal(page.data.episodes.length, 7);

  mode = 'reject';
  page.handleRefresh();
  await flush();
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.refreshing, false);
  assert.equal(page.data.noticeMessage, '详情暂时没有响应。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。');
  assert.deepEqual(page.data.subject, originalSubject);

  mode = 'unavailable';
  const failed = loadDetailPage(harness.wx);
  const before = harness.calls.cloud.length;
  failed.onLoad({ subjectId: '253' });
  await flush();
  await flush();
  assert.equal(failed.data.status, 'error');
  assert.equal(failed.data.subject, null);
  assert.equal(failed.data.errorMessage, '暂时无法获取番剧详情，请稍后重试。');

  mode = 'ok';
  failed.retryLoad();
  assert.equal(harness.calls.cloud.length, before + 2);
  assert.equal(harness.calls.cloud[before + 1].data.refresh, undefined);
  await flush();
  await flush();
  assert.equal(failed.data.status, 'ready');
  assert.equal(failed.data.errorMessage, '');
  assert.equal(failed.data.noticeMessage, '');

  const invalid = loadDetailPage(harness.wx);
  const cloudCountBeforeInvalid = harness.calls.cloud.length;
  invalid.onLoad({ id: '253x' });
  assert.equal(invalid.data.status, 'notFound');
  assert.equal(invalid.data.errorMessage, '没有找到这部番剧。');
  assert.equal(harness.calls.cloud.length, cloudCountBeforeInvalid);

  mode = 'notFound';
  const missing = loadDetailPage(harness.wx);
  missing.onLoad({ id: encodeURIComponent('999999') });
  await flush();
  await flush();
  assert.equal(missing.data.status, 'notFound');
  assert.equal(missing.data.errorMessage, '没有找到这部番剧。');
  assert.equal(missing.data.subject, null);

  missing.goBack();
  assert.equal(harness.calls.navigateBack, 1);
  assert.deepEqual(harness.calls.switchTab, ['/pages/today/index']);
});

test('detail page markup covers loading, empty episodes, not-found, error, every section, folding, source and refresh controls', () => {
  const js = read('miniprogram/pages/detail/index.js');
  const wxml = read('miniprogram/pages/detail/index.wxml');
  const wxss = read('miniprogram/pages/detail/index.wxss');
  const app = JSON.parse(read('miniprogram/app.json'));

  assert.ok(app.pages.includes('pages/detail/index'));
  for (const state of ['loading', 'notFound', 'error', 'ready']) {
    assert.match(wxml, new RegExp(`status === '${state}'`));
  }
  for (const label of ['简介', '制作与主创', '评分与标签', '主要 Staff', '角色与声优', '单集列表', '系列与关联', '条目信息', '数据来源', '暂时没有单集信息。', '刷新资料', '本次读取缓存', '本次已更新缓存']) {
    assert.ok(wxml.includes(label), `missing detail label: ${label}`);
  }
  for (const toggle of ['toggleSummary', 'toggleStaff', 'toggleCharacters', 'toggleEpisodes', 'toggleInfobox', 'handleRefresh', 'retryLoad', 'goBack']) {
    assert.match(wxml, new RegExp(`bindtap="${toggle}"`));
    assert.match(js, new RegExp(`${toggle}\\(`));
  }
  assert.match(wxml, /具体开播时刻、节目变更与放送安排请以官方或播出平台信息为准/);
  assert.match(wxml, /subject\.lagNotice/);
  assert.match(wxml, /subject\.sourceLabel/);
  assert.match(wxml, /item\.hasExactTime/);
  assert.match(wxml, /item\.timeText/);
  assert.match(wxml, /item\.actorText/);
  assert.match(wxml, /item\.metaText/);
  assert.match(wxml, /item\.fetchedAtLabel|\{\{subject\.fetchedAtLabel\}\}/);

  assert.match(js, /wx\.cloud\.callFunction/);
  assert.match(js, /name: 'api'/);
  assert.match(js, /action: 'getDetail'/);
  assert.match(js, /data\.refresh = true/);
  assert.match(js, /wx\.navigateBack/);
  assert.match(js, /wx\.switchTab\(\{ url: '\/pages\/today\/index' \}\)/);
  assert.doesNotMatch(js, /wx\.request|api\.bgm\.tv|https?:\/\//);
  assert.match(wxss, /\.detail-page\s*\{/);
  assert.match(wxss, /\.detail-cover\s*\{/);
  assert.match(wxss, /\.character-row\s*\{/);
  assert.match(wxss, /\.episode-row\s*\{/);
});

test('search, today and calendar open the detail page with the selected subject id and pressed feedback', () => {
  const expectations = {
    search: {
      dataset: 'data-subject-id="{{item.id}}"',
      pressed: 'result-row-pressed'
    },
    today: {
      dataset: 'data-subject-id="{{item.subjectId}}"',
      pressed: 'airing-row-pressed'
    },
    calendar: {
      dataset: 'data-subject-id="{{item.subjectId}}"',
      pressed: 'airing-row-pressed'
    }
  };
  for (const [page, expected] of Object.entries(expectations)) {
    const js = read(`miniprogram/pages/${page}/index.js`);
    const wxml = read(`miniprogram/pages/${page}/index.wxml`);
    assert.ok(wxml.includes(expected.dataset), `${page} must pass the selected id`);
    assert.match(wxml, /bindtap="goDetail"/);
    assert.match(wxml, new RegExp(`hover-class="${expected.pressed}"`));
    assert.match(js, /goDetail\(event\)/);
    assert.match(js, /dataset\.subjectId/);
    assert.match(js, /wx\.navigateTo\(\{ url: `\/pages\/detail\/index\?id=\$\{encodeURIComponent\(subjectId\)\}` \}\)/);
  }
  assert.match(read('miniprogram/styles/airing-list.wxss'), /\.airing-row-pressed\s*\{[\s\S]*?opacity/);
  assert.match(read('miniprogram/pages/search/index.wxss'), /\.result-row-pressed\s*\{[\s\S]*?opacity/);
});

test('README documents the detail action, cache behaviour, refresh, entry point and source notice', () => {
  const readme = read('README.md');
  for (const term of [
    '#7 番剧详情',
    'getDetail',
    'pages/detail/index?id=',
    'detailFetchedAt',
    'refresh: true',
    '刷新资料',
    '数据来源',
    '具体时刻未定',
    'shared/detail.js',
    '118 个本地测试'
  ]) {
    assert.ok(readme.includes(term), `README is missing detail documentation: ${term}`);
  }
});

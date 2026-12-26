const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  interpretNewsResult,
  sanitizeNewsItem
} = require('../miniprogram/utils/news-result');

const ROOT = path.join(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

test('news result interpreter keeps valid articles and drops unsafe links', () => {
  const result = interpretNewsResult({
    ok: true,
    data: {
      sourceLabel: '巴哈姆特 GNN · 动漫',
      fetchedAt: '2026-12-26T30:00:00.000Z',
      items: [
        {
          id: 'gnn-1',
          title: '新番情报',
          summary: '摘要',
          coverUrl: 'javascript:alert(1)',
          url: 'https://gnn.gamer.com.tw/detail.php?sn=1',
          publishedLabel: ''
        },
        { id: 'gnn-2', title: '没有链接', url: 'ftp://example' }
      ]
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
  assert.equal(result.items[0].title, '新番情报');
  assert.equal(result.items[0].coverUrl, '');
  assert.equal(result.items[0].sourceLabel, '巴哈姆特 GNN · 动漫');
  assert.equal(result.items[0].url, 'https://gnn.gamer.com.tw/detail.php?sn=1');
  assert.equal(interpretNewsResult({ ok: true, data: { items: 'bad' } }).ok, false);
  assert.deepEqual(interpretNewsResult({ ok: false, error: { message: '资讯源暂无更新' } }), { ok: false, message: '资讯源暂无更新' });
  assert.deepEqual(interpretNewsResult(undefined), { ok: false, message: '没能获取动漫资讯，请稍后重试。' });
  assert.equal(sanitizeNewsItem({ id: 'x', title: 't', url: 'https://example.test', publishedAt: 'not-a-date' }).publishedLabel, '');
});

test('the app starts on the news tab and the three-tab bar is 资讯 / 新番 / 我的 with reusable placeholder icons', () => {
  const app = JSON.parse(read('miniprogram/app.json'));
  assert.deepEqual(app.pages.slice(0, 3), ['pages/news/index', 'pages/calendar/index', 'pages/mine/index']);
  assert.deepEqual(app.tabBar.list.map((entry) => ({ pagePath: entry.pagePath, text: entry.text })), [
    { pagePath: 'pages/news/index', text: '资讯' },
    { pagePath: 'pages/calendar/index', text: '新番' },
    { pagePath: 'pages/mine/index', text: '我的' }
  ]);
  assert.equal(app.tabBar.list[0].iconPath, '@tabNewsIcon');
  const theme = JSON.parse(read('miniprogram/theme.json'));
  for (const list of [theme.light, theme.dark]) {
    for (const key of ['tabNewsIcon', 'tabNewsIconActive', 'tabAnimeIcon', 'tabAnimeIconActive', 'tabMineIcon', 'tabMineIconActive']) {
      assert.match(list[key], /^assets\/tabbar\//);
      assert.equal(fs.existsSync(path.join(ROOT, 'miniprogram', list[key])), true, `${key} asset is missing`);
    }
  }
});

test('the news page has loading, error, empty and list states, refresh/retry/copy actions and cloud proxy only', () => {
  const js = read('miniprogram/pages/news/index.js');
  const wxml = read('miniprogram/pages/news/index.wxml');
  assert.match(js, /wx\.cloud\.callFunction/);
  assert.match(js, /name: 'api'/);
  assert.match(js, /action: 'getNews'/);
  assert.doesNotMatch(js, /wx\.request|gnn\.gamer\.com\.tw|https?:\/\//);
  assert.match(js, /status: 'loading'/);
  assert.match(js, /status: 'error'/);
  assert.match(js, /retryLoad\(\)/);
  assert.match(js, /refreshNews\(\)/);
  assert.match(js, /handleCopyLink\(/);
  assert.match(js, /wx\.setClipboardData/);
  assert.match(js, /原文链接已复制/);
  assert.match(wxml, /wx:if="\{\{status === 'loading'\}\}"/);
  assert.match(wxml, /wx:elif="\{\{status === 'error'\}\}"/);
  assert.match(wxml, /wx:elif="\{\{count === 0\}\}"/);
  assert.match(wxml, /wx:for="\{\{items\}\}"/);
  assert.match(wxml, /wx:key="id"/);
  assert.match(wxml, /bindtap="refreshNews"/);
  assert.match(wxml, /bindtap="retryLoad"/);
  assert.match(wxml, /data-url="\{\{item\.url\}\}"/);
  assert.match(wxml, /catchtap="handleCopyLink"/);
  assert.match(wxml, /复制原文链接/);
  assert.match(wxml, /\{\{item\.displayName\}\}|\{\{item\.title\}\}/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  NEWS_ITEM_LIMIT,
  NEWS_SOURCE_LABEL,
  NEWS_SUMMARY_LIMIT,
  buildNewsResponse,
  normalizeNewsItem,
  normalizeNewsItems
} = require('../shared/news');
const {
  fetchAnimeNews,
  parseGnnAnimeNewsHtml
} = require('../scripts/anime-news');

const ROOT = path.join(__dirname, '..');

test('news normalization validates required fields, trims, deduplicates and caps length', () => {
  assert.equal(normalizeNewsItem(null), null);
  assert.equal(normalizeNewsItem({ id: 'no-title', url: 'https://example.test/a' }), null);
  assert.equal(normalizeNewsItem({ id: 'no-url', title: '标题' }), null);
  assert.equal(normalizeNewsItem({ id: 'ftp', title: '标题', url: 'ftp://example.test/a' }), null);

  const item = normalizeNewsItem({
    id: 'gnn-1',
    title: '  新番情报  ',
    summary: 'a'.repeat(500),
    coverUrl: '//img.example/cover.jpg',
    url: 'https://gnn.gamer.com.tw/detail.php?sn=1',
    publishedAt: 'not-a-date'
  });
  assert.equal(item.id, 'gnn-1');
  assert.equal(item.title, '新番情报');
  assert.equal(item.summary.length, NEWS_SUMMARY_LIMIT);
  assert.equal(item.coverUrl, '');
  assert.equal(item.sourceLabel, NEWS_SOURCE_LABEL);
  assert.equal(item.publishedAt, '');
  assert.equal(normalizeNewsItem({ id: 'gnn-2', title: 'x', url: 'https://example.test/x', coverUrl: 'https://img.example/x.jpg' }).coverUrl, 'https://img.example/x.jpg');

  const many = Array.from({ length: NEWS_ITEM_LIMIT + 5 }, (_, index) => ({
    id: `gnn-${index + 1}`,
    title: `第 ${index + 1} 条`,
    url: `https://gnn.gamer.com.tw/detail.php?sn=${index + 1}`
  }));
  many.push({ ...many[0], title: '重复条目' });
  const normalized = normalizeNewsItems(many);
  assert.equal(normalized.length, NEWS_ITEM_LIMIT);
  assert.equal(normalized[0].title, '第 1 条');
  assert.equal(normalized[0].id, 'gnn-1');
});

test('buildNewsResponse exposes a bounded list, source label and snapshot timestamp fallback', () => {
  const snapshot = {
    news: [
      { id: 'gnn-1', title: '标题一', summary: '摘要', url: 'https://gnn.gamer.com.tw/detail.php?sn=1' },
      { id: 'gnn-1', title: '重复', url: 'https://gnn.gamer.com.tw/detail.php?sn=1' },
      { id: 'bad', title: '', url: 'https://example.test' }
    ],
    newsUpdatedAt: '',
    summary: { syncedAt: '2026-12-26T01:00:00.000Z' }
  };
  const response = buildNewsResponse(snapshot);
  assert.equal(response.count, 1);
  assert.equal(response.items.length, 1);
  assert.equal(response.items[0].title, '标题一');
  assert.equal(response.sourceLabel, NEWS_SOURCE_LABEL);
  assert.equal(response.fetchedAt, '2026-12-26T01:00:00.000Z');
  assert.deepEqual(buildNewsResponse(null), { items: [], count: 0, source: 'gnn', sourceLabel: NEWS_SOURCE_LABEL, fetchedAt: '' });

  const copied = fs.readFileSync(path.join(ROOT, 'cloudfunctions/api/shared/news.js'), 'utf8');
  assert.equal(copied, fs.readFileSync(path.join(ROOT, 'shared/news.js'), 'utf8'));
});

test('the GNN HTML parser extracts title, summary and cover with normalized links', () => {
  const html = [
    '<div class="GN-lbox2B test-wrap">',
    '  <h1 class="GN-lbox2D"><a href="/detail.php?sn=12345">新番 &amp; 声优情报</a></h1>',
    '  <p class="GN-lbox2C">第一段 <a href="/x">链接</a> 摘要</p>',
    '  <img src="//img.gamer.com.tw/12345.jpg">',
    '</div>',
    '<div class="GN-lbox2B">',
    '  <h1 class="GN-lbox2D"><a href="https://gnn.gamer.com.tw/detail.php?sn=12345">重复条目</a></h1>',
    '</div>',
    '<div class="GN-lbox2B">',
    '  <h1 class="GN-lbox2D"><a href="https://gnn.gamer.com.tw/detail.php?sn=67890">另一条资讯</a></h1>',
    '</div>'
  ].join('\n');
  const items = parseGnnAnimeNewsHtml(html, { limit: 5 });
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'gnn-12345');
  assert.equal(items[0].title, '新番 & 声优情报');
  assert.equal(items[0].summary, '第一段 摘要');
  assert.equal(items[0].coverUrl, 'https://img.gamer.com.tw/12345.jpg');
  assert.equal(items[0].url, 'https://gnn.gamer.com.tw/detail.php?sn=12345');
  assert.equal(items[1].id, 'gnn-67890');
  assert.equal(items[1].coverUrl, '');
});

test('fetchAnimeNews uses the injected HTML fetcher and rejects an empty parse with a useful code', async () => {
  const html = '<div class="GN-lbox2B"><h1 class="GN-lbox2D"><a href="/detail.php?sn=9">标题</a></h1></div>';
  const result = await fetchAnimeNews({ requestText: async (url) => { assert.match(url, /gamer\.com\.tw/); return html; } });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, 'gnn-9');
  assert.match(result.sourceUrl, /gamer\.com\.tw/);
  await assert.rejects(
    () => fetchAnimeNews({ requestText: async () => '<html>not a news page</html>' }),
    (error) => error.code === 'NEWS_EMPTY'
  );
});

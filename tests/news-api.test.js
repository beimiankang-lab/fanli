const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApiHandler } = require('../cloudfunctions/api/handler');

const NOW = new Date('2026-12-26T02:00:00.000Z');

function makeHandler(overrides) {
  const calls = [];
  const errors = [];
  const repository = {
    saveHandshake: async () => undefined,
    getAiringSnapshot: async () => {
      calls.push('getAiringSnapshot');
      if (overrides && overrides.snapshotError) {
        throw overrides.snapshotError;
      }
      return overrides && overrides.snapshot;
    }
  };
  const handler = createApiHandler({
    repository,
    now: () => NOW,
    logger: { error: (...args) => errors.push(args) }
  });
  return { handler, calls, errors };
}

const SNAPSHOT = {
  news: [
    {
      id: 'gnn-101',
      title: '资讯一',
      summary: '摘要一',
      coverUrl: 'https://img.gamer.com.tw/a.jpg',
      url: 'https://gnn.gamer.com.tw/detail.php?sn=101',
      source: 'gnn',
      sourceLabel: '巴哈姆特 GNN · 动漫',
      publishedAt: ''
    },
    { id: 'bad', title: '', url: 'https://gnn.gamer.com.tw/detail.php?sn=102' }
  ],
  newsUpdatedAt: '2026-12-26T00:15:00.000Z',
  summary: { syncedAt: '2026-12-26T01:00:00.000Z' }
};

test('getNews returns the cached news digest with bounded items, count and Beijing labels', async () => {
  const { handler, calls } = makeHandler({ snapshot: SNAPSHOT });
  const result = await handler.handle({ action: 'getNews' });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ['getAiringSnapshot']);
  assert.equal(result.data.count, 1);
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].title, '资讯一');
  assert.equal(result.data.sourceLabel, '巴哈姆特 GNN · 动漫');
  assert.equal(result.data.fetchedAt, '2026-12-26T00:15:00.000Z');
});

test('getNews returns a readable empty response when the snapshot contains no news yet', async () => {
  const { handler } = makeHandler({ snapshot: { news: [], newsUpdatedAt: '', summary: { syncedAt: '2026-12-26T01:00:00.000Z' } } });
  const result = await handler.handle({ action: 'getNews' });
  assert.equal(result.ok, true);
  assert.equal(result.data.count, 0);
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.fetchedAt, '2026-12-26T01:00:00.000Z');
});

test('getNews surfaces a safe service error and logs the cause when the snapshot read fails', async () => {
  const boom = new Error('database unavailable');
  const { handler, errors } = makeHandler({ snapshotError: boom });
  const result = await handler.handle({ action: 'getNews' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INTERNAL_ERROR');
  assert.equal(result.error.message, '服务暂时不可用，请稍后重试。');
  assert.equal(errors.length, 1);
  assert.equal(errors[0][1], boom);
});

test('news is served from the cached snapshot without external calls in the api function or mini program', () => {
  const root = path.join(__dirname, '..');
  for (const relativePath of ['cloudfunctions/api/handler.js', 'cloudfunctions/api/index.js', 'miniprogram/pages/news/index.js']) {
    const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
    assert.equal(/gnn\.gamer\.com\.tw|cata\.php\?c=4|https?\.get\(|wx\.request\(/.test(source), false, `${relativePath} must not fetch news upstream`);
  }
});

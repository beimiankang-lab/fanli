const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiHandler } = require('../cloudfunctions/api/handler');

function rawSubject(id, overrides) {
  return Object.assign({
    id,
    type: 2,
    platform: 'TV',
    name: `第${id}部`,
    name_cn: `中文第${id}部`,
    summary: '简介',
    date: '2026-10-01',
    eps: 12,
    total_episodes: 12,
    meta_tags: ['TV', '日本'],
    images: { large: `https://img.example/${id}.jpg` }
  }, overrides || {});
}

function createHarness(sourceItemsOrError) {
  const calls = { source: [], upserted: [], errors: [] };
  const repository = {
    async saveHandshake() {},
    async upsertSearchSubjects(documents) {
      calls.upserted.push(documents);
    }
  };
  const searchSource = {
    async searchSubjects(keyword) {
      calls.source.push(keyword);
      if (sourceItemsOrError instanceof Error) {
        throw sourceItemsOrError;
      }
      return sourceItemsOrError;
    }
  };
  const api = createApiHandler({
    repository,
    searchSource,
    now: () => new Date('2026-12-24T16:00:00.000Z'),
    logger: { error: (...args) => calls.errors.push(args) }
  });
  return { api, calls, repository };
}

test('search trims the keyword, filters results, and upserts only search-owned summaries with stable ids', async () => {
  const harness = createHarness([
    rawSubject(1262),
    rawSubject(9999, { platform: 'WEB', meta_tags: ['中国', 'WEB'], name: '非日本条目' }),
    rawSubject(5, { platform: '剧场版' }),
    rawSubject(77, { name_cn: '', name: '原名だけ', date: '' })
  ]);

  const result = await harness.api.handle({ action: 'search', keyword: '  魔法少女  ' });

  assert.equal(result.ok, true);
  assert.equal(result.data.keyword, '魔法少女');
  assert.equal(result.data.cachedAt, '2026-12-24T16:00:00.000Z');
  assert.deepEqual(result.data.items.map((item) => item.id), ['1262', '77']);
  assert.equal(result.data.items[0].displayName, '中文第1262部');
  assert.equal(result.data.items[1].displayName, '原名だけ');
  assert.deepEqual(harness.calls.source, ['魔法少女']);
  assert.equal(harness.calls.upserted.length, 1);
  assert.deepEqual(harness.calls.upserted[0].map((document) => document.id), ['1262', '77']);
  assert.equal(harness.calls.upserted[0][0].searchCachedAt, '2026-12-24T16:00:00.000Z');
  assert.equal(Object.prototype.hasOwnProperty.call(harness.calls.upserted[0][0], 'airingStatus'), false);
  assert.equal(harness.calls.errors.length, 0);
});

test('search rejects blank, missing, non-string or overlong keywords without contacting upstream or repository', async () => {
  const harness = createHarness([rawSubject(1)]);
  const events = [
    { action: 'search' },
    { action: 'search', keyword: '' },
    { action: 'search', keyword: '   ' },
    { action: 'search', keyword: 42 },
    { action: 'search', keyword: 'x'.repeat(101) }
  ];
  for (const event of events) {
    const result = await harness.api.handle(event);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_ARGUMENT');
  }
  assert.deepEqual(harness.calls.source, []);
  assert.deepEqual(harness.calls.upserted, []);
});

test('search failure is a readable, generic SEARCH_UNAVAILABLE response and logs the upstream cause', async () => {
  const error = new Error('upstream secret-token exploded');
  error.code = 'BANGUMI_SEARCH_HTTP_ERROR';
  const harness = createHarness(error);

  const result = await harness.api.handle({ action: 'search', keyword: '魔法少女' });

  assert.deepEqual(result, {
    ok: false,
    error: {
      code: 'SEARCH_UNAVAILABLE',
      message: '暂时无法搜索番剧，请稍后重试。'
    }
  });
  assert.equal(harness.calls.errors.length, 1);
  assert.match(harness.calls.errors[0][1].message, /secret-token/);
  assert.equal(JSON.stringify(result).includes('secret-token'), false);
  assert.deepEqual(harness.calls.upserted, []);
});

test('search with no Japanese animation matches returns an empty successful result and does not write cache', async () => {
  const harness = createHarness([
    rawSubject(1, { platform: 'WEB', meta_tags: ['中国', 'WEB'] }),
    rawSubject(2, { type: 1 }),
    rawSubject(3, { platform: 'OVA' })
  ]);

  const result = await harness.api.handle({ action: 'search', keyword: '只有国漫' });

  assert.deepEqual(result, {
    ok: true,
    data: { keyword: '只有国漫', items: [], cachedAt: '2026-12-24T16:00:00.000Z' }
  });
  assert.deepEqual(harness.calls.source, ['只有国漫']);
  assert.deepEqual(harness.calls.upserted, []);
});

test('search returns at most twenty items and attempts to cache only those twenty', async () => {
  const rawItems = Array.from({ length: 25 }, (_, index) => rawSubject(index + 1));
  const harness = createHarness(rawItems);

  const result = await harness.api.handle({ action: 'search', keyword: '批量' });

  assert.equal(result.ok, true);
  assert.equal(result.data.items.length, 20);
  assert.equal(result.data.items[0].id, '1');
  assert.equal(result.data.items[19].id, '20');
  assert.equal(harness.calls.upserted.length, 1);
  assert.equal(harness.calls.upserted[0].length, 20);
});

test('a repository error while caching becomes INTERNAL_ERROR without leaking details', async () => {
  const harness = createHarness([rawSubject(1)]);
  harness.repository.upsertSearchSubjects = async () => {
    throw new Error('database password=shh');
  };

  const result = await harness.api.handle({ action: 'search', keyword: '缓存失败' });

  assert.deepEqual(result, {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' }
  });
  assert.equal(harness.calls.errors.length, 1);
  assert.equal(JSON.stringify(result).includes('password'), false);
});

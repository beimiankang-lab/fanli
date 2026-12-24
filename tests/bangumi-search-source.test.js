const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  buildSearchUrl,
  createBangumiSearchSource,
  defaultRequestJson
} = require('../cloudfunctions/api/bangumi-search-source');

test('Bangumi search source POSTs keyword, sort and safe Japanese-TV filter and returns data', async () => {
  const seen = [];
  const data = [{ id: 1262, name: '魔法少女リリカルなのは' }];
  const source = createBangumiSearchSource({
    requestJson: async (url, options) => {
      seen.push({ url, options });
      return { data, total: 452, limit: 20, offset: 0 };
    }
  });

  const result = await source.searchSubjects('  魔法少女  ');

  assert.deepEqual(result, data);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://api.bgm.tv/v0/search/subjects?limit=20&offset=0');
  assert.equal(seen[0].options.method, 'POST');
  assert.match(seen[0].options.headers['User-Agent'], /^fanli\//);
  assert.equal(seen[0].options.headers.Accept, 'application/json');
  assert.equal(seen[0].options.headers['Content-Type'], 'application/json');
  assert.equal(seen[0].options.timeoutMs, 10000);
  assert.deepEqual(seen[0].options.body, {
    keyword: '魔法少女',
    sort: 'match',
    filter: { type: [2], nsfw: false }
  });
});

test('Bangumi search source rejects empty keywords, malformed payloads and wraps transport errors', async () => {
  let calls = 0;
  let nextPayload = { data: [] };
  let nextError = null;
  const source = createBangumiSearchSource({
    requestJson: async () => {
      calls += 1;
      if (nextError) {
        throw nextError;
      }
      return nextPayload;
    }
  });

  await assert.rejects(source.searchSubjects('   '), (error) => error.code === 'BANGUMI_SEARCH_INVALID_QUERY');
  assert.equal(calls, 0);

  nextPayload = null;
  await assert.rejects(source.searchSubjects('x'), (error) => error.code === 'BANGUMI_SEARCH_INVALID_RESPONSE');
  nextPayload = { data: {} };
  await assert.rejects(source.searchSubjects('x'), (error) => error.code === 'BANGUMI_SEARCH_INVALID_RESPONSE');

  nextError = new Error('socket hang up');
  await assert.rejects(source.searchSubjects('x'), (error) =>
    error.code === 'BANGUMI_SEARCH_NETWORK_ERROR' && /socket hang up/.test(error.message)
  );
  nextError = new Error('slow upstream');
  nextError.code = 'BANGUMI_SEARCH_TIMEOUT';
  await assert.rejects(source.searchSubjects('x'), (error) => error.code === 'BANGUMI_SEARCH_TIMEOUT');
  assert.equal(calls, 4);
});

test('Bangumi search URL clamps the limit to 1..20 and trims trailing slashes', () => {
  assert.equal(buildSearchUrl('https://api.bgm.tv///', 100), 'https://api.bgm.tv/v0/search/subjects?limit=20&offset=0');
  assert.equal(buildSearchUrl('http://127.0.0.1:1234', 0), 'http://127.0.0.1:1234/v0/search/subjects?limit=1&offset=0');
  assert.equal(buildSearchUrl(undefined, 3), 'https://api.bgm.tv/v0/search/subjects?limit=3&offset=0');
});

test('the default HTTP transport POSTs JSON to the Bangumi search endpoint and reports non-2xx responses', async () => {
  const received = [];
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      if (request.url.indexOf('/v0/search/subjects?limit=1&offset=0') !== 0) {
        response.writeHead(404, { 'Content-Type': 'application/json' });
        response.end('{}');
        return;
      }
      received.push({
        method: request.method,
        url: request.url,
        contentType: request.headers['content-type'],
        body: JSON.parse(raw)
      });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 1 }], total: 1, limit: 1, offset: 0 }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const source = createBangumiSearchSource({
      baseUrl: `http://127.0.0.1:${port}`,
      limit: 1,
      timeoutMs: 2000
    });
    const result = await source.searchSubjects(' 测试 ');
    assert.deepEqual(result, [{ id: 1 }]);
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].url, '/v0/search/subjects?limit=1&offset=0');
    assert.equal(received[0].contentType, 'application/json');
    assert.deepEqual(received[0].body, {
      keyword: '测试',
      sort: 'match',
      filter: { type: [2], nsfw: false }
    });
    await assert.rejects(defaultRequestJson(`http://127.0.0.1:${port}/bad`, {
      method: 'POST',
      body: {},
      timeoutMs: 2000
    }), (error) => error.code === 'BANGUMI_SEARCH_HTTP_ERROR' && /HTTP 404/.test(error.message));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

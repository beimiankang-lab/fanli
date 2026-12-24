const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createAnilistSource, defaultRequestJson } = require('../cloudfunctions/syncAiring/anilist-source');

const mediaSample = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'anilist-media.sample.json'), 'utf8')
);

test('AniList source sends a narrow GraphQL search with the subject name and returns candidates', async () => {
  const seen = [];
  const source = createAnilistSource({
    requestJson: async (url, options) => {
      seen.push({ url, options });
      return { data: { Page: { media: mediaSample } } };
    }
  });
  const media = await source.searchMedia('  PSYREN -サイレン-  ');
  assert.equal(media.length, mediaSample.length);
  assert.equal(media[0].id, 204011);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://graphql.anilist.co');
  assert.match(seen[0].options.headers['User-Agent'], /^fanli\//);
  assert.equal(seen[0].options.headers['Content-Type'], 'application/json');
  assert.equal(seen[0].options.headers.Accept, 'application/json');
  assert.equal(seen[0].options.timeoutMs, 5000);
  assert.equal(seen[0].options.body.variables.search, 'PSYREN -サイレン-');
  assert.match(seen[0].options.body.query, /airingSchedule\(perPage: 100\)/);
  assert.match(seen[0].options.body.query, /episode airingAt/);
  assert.doesNotMatch(seen[0].options.body.query, /description|characters|staff|averageScore/);
});

test('AniList source rejects empty keywords, GraphQL errors and malformed responses with stable codes', async () => {
  let calls = 0;
  let nextPayload = null;
  const source = createAnilistSource({
    requestJson: async () => {
      calls += 1;
      return nextPayload;
    }
  });
  await assert.rejects(source.searchMedia('   '), (error) => error.code === 'ANILIST_INVALID_QUERY');
  assert.equal(calls, 0);

  nextPayload = null;
  await assert.rejects(source.searchMedia('x'), (error) => error.code === 'ANILIST_INVALID_RESPONSE');

  nextPayload = { data: {} };
  await assert.rejects(source.searchMedia('x'), (error) => error.code === 'ANILIST_INVALID_RESPONSE');

  nextPayload = { errors: [{ message: 'Too Many Requests' }] };
  await assert.rejects(source.searchMedia('x'), (error) => error.code === 'ANILIST_GRAPHQL_ERROR' && /Too Many Requests/.test(error.message));

  nextPayload = { data: { Page: { media: [{ id: 1 }] } }, errors: [{ message: 'partial failure' }] };
  await assert.rejects(source.searchMedia('x'), (error) => error.code === 'ANILIST_GRAPHQL_ERROR');

  assert.equal(calls, 4);
});

test('AniList transport errors become ANILIST_NETWORK_ERROR while coded errors keep their code', async () => {
  const plainFailure = createAnilistSource({
    requestJson: async () => { throw new Error('socket hang up'); }
  });
  await assert.rejects(plainFailure.searchMedia('x'), (error) => error.code === 'ANILIST_NETWORK_ERROR');

  const timedOut = createAnilistSource({
    requestJson: async () => {
      const error = new Error('slow upstream');
      error.code = 'ANILIST_TIMEOUT';
      throw error;
    }
  });
  await assert.rejects(timedOut.searchMedia('x'), (error) => error.code === 'ANILIST_TIMEOUT');
});

test('the default HTTP transport POSTs JSON GraphQL and reports non-2xx responses as ANILIST_HTTP_ERROR', async () => {
  const received = [];
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => { raw += chunk; });
    request.on('end', () => {
      if (request.url === '/bad') {
        response.writeHead(429, { 'Content-Type': 'application/json' });
        response.end('{"errors":[{"message":"rate limited"}]}');
        return;
      }
      received.push({
        method: request.method,
        url: request.url,
        contentType: request.headers['content-type'],
        body: JSON.parse(raw)
      });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: { Page: { media: mediaSample } } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const payload = await defaultRequestJson(`http://127.0.0.1:${port}/graphql`, {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: 'query ($search: String) { x }', variables: { search: 'PSYREN' } },
      timeoutMs: 2000
    });
    assert.equal(payload.data.Page.media[0].id, 204011);
    assert.equal(received.length, 1);
    assert.equal(received[0].method, 'POST');
    assert.equal(received[0].url, '/graphql');
    assert.equal(received[0].contentType, 'application/json');
    assert.deepEqual(received[0].body.variables, { search: 'PSYREN' });

    await assert.rejects(
      defaultRequestJson(`http://127.0.0.1:${port}/bad`, {
        headers: { 'Content-Type': 'application/json' },
        body: { query: 'query { x }' },
        timeoutMs: 2000
      }),
      (error) => error.code === 'ANILIST_HTTP_ERROR' && /429/.test(error.message)
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

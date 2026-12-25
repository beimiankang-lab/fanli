const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_BASE_URL,
  USER_AGENT,
  buildEpisodesUrl,
  buildSubjectUrl,
  createBangumiDetailSource,
  defaultRequestJson
} = require('../cloudfunctions/api/bangumi-detail-source');

function detailPayloads() {
  return {
    subject: { id: 253, name: 'ソードアート・オンライン', name_cn: '刀剑神域', type: 2, platform: 'TV' },
    persons: [{ id: 1, name: '伊藤智彦', relation: '导演' }],
    characters: [{ id: 2, name: '桐人', actors: [{ id: 3, name: '松冈祯丞' }] }],
    related: [{ id: 4, name: '刀剑神域 第二季', type: 2, relation: '续集' }],
    episodePages: {
      0: { data: [{ id: 10, type: 0, ep: 1 }, { id: 11, type: 0, ep: 2 }], total: 3 },
      2: { data: [{ id: 12, type: 0, ep: 3 }], total: 3 }
    }
  };
}

test('detail adapter fetches the profile, credits, characters, relations and paginated episodes', async () => {
  const payloads = detailPayloads();
  const calls = [];
  const source = createBangumiDetailSource({
    baseUrl: 'https://api.example/',
    pageSize: 2,
    maxPages: 4,
    requestJson(url) {
      calls.push(url);
      if (url === 'https://api.example/v0/subjects/253') return Promise.resolve(payloads.subject);
      if (url === 'https://api.example/v0/subjects/253/persons') return Promise.resolve(payloads.persons);
      if (url === 'https://api.example/v0/subjects/253/characters') return Promise.resolve(payloads.characters);
      if (url === 'https://api.example/v0/subjects/253/subjects') return Promise.resolve(payloads.related);
      const match = /[?&]offset=(\d+)/.exec(url);
      if (match) return Promise.resolve(payloads.episodePages[match[1]]);
      return Promise.reject(new Error(`unexpected URL ${url}`));
    }
  });

  const bundle = await source.fetchSubjectBundle('253');

  assert.deepEqual(bundle, {
    subject: payloads.subject,
    persons: payloads.persons,
    characters: payloads.characters,
    related: payloads.related,
    episodes: [{ id: 10, type: 0, ep: 1 }, { id: 11, type: 0, ep: 2 }, { id: 12, type: 0, ep: 3 }]
  });
  assert.deepEqual(calls, [
    'https://api.example/v0/subjects/253',
    'https://api.example/v0/subjects/253/persons',
    'https://api.example/v0/subjects/253/characters',
    'https://api.example/v0/subjects/253/subjects',
    'https://api.example/v0/episodes?subject_id=253&type=0&limit=2&offset=0',
    'https://api.example/v0/episodes?subject_id=253&type=0&limit=2&offset=2'
  ]);
  assert.equal(DEFAULT_BASE_URL, 'https://api.bgm.tv');
  assert.match(USER_AGENT, /beimiankang-lab\/fanli/);
  assert.equal(buildSubjectUrl('https://api.example/', 253), 'https://api.example/v0/subjects/253');
  assert.equal(buildEpisodesUrl('https://api.example/', '253', 100, 100), 'https://api.example/v0/episodes?subject_id=253&type=0&limit=100&offset=100');
});

test('detail adapter stops on a short final page, keeps missing pagination fields honest and rejects malformed bundles', async () => {
  const calls = [];
  const source = createBangumiDetailSource({
    pageSize: 2,
    maxPages: 5,
    requestJson(url) {
      calls.push(url);
      if (url === 'https://api.bgm.tv/v0/subjects/1') return Promise.resolve({ id: 1, name: 'Sample' });
      if (url === 'https://api.bgm.tv/v0/subjects/1/persons') return Promise.resolve([]);
      if (url === 'https://api.bgm.tv/v0/subjects/1/characters') return Promise.resolve([]);
      if (url === 'https://api.bgm.tv/v0/subjects/1/subjects') return Promise.resolve([]);
      return Promise.resolve({ data: [{ id: 5, type: 0, ep: 1 }] });
    }
  });

  const bundle = await source.fetchSubjectBundle(1);

  assert.equal(bundle.episodes.length, 1);
  assert.equal(calls.filter((url) => url.includes('/v0/episodes')).length, 1);

  const validCalls = [];
  const bad = (payloads) => createBangumiDetailSource({
    baseUrl: 'https://api.example',
    requestJson(url) {
      validCalls.push(url);
      const key = url.replace('https://api.example/v0/subjects/1', '');
      if (key === '') return Promise.resolve(payloads.subject);
      if (key === '/persons') return Promise.resolve(payloads.persons);
      if (key === '/characters') return Promise.resolve(payloads.characters);
      if (key === '/subjects') return Promise.resolve(payloads.related);
      return Promise.resolve(payloads.episodes);
    }
  });
  const baseline = {
    subject: { id: 1, name: 'Sample' },
    persons: [],
    characters: [],
    related: [],
    episodes: { data: [], total: 0 }
  };

  await assert.rejects(() => bad(Object.assign({}, baseline, { subject: [] })).fetchSubjectBundle(1), (error) => error.code === 'BANGUMI_DETAIL_INVALID_RESPONSE');
  await assert.rejects(() => bad(Object.assign({}, baseline, { persons: 'oops' })).fetchSubjectBundle(1), (error) => error.code === 'BANGUMI_DETAIL_INVALID_RESPONSE');
  await assert.rejects(() => bad(Object.assign({}, baseline, { episodes: { rows: [] } })).fetchSubjectBundle(1), (error) => error.code === 'BANGUMI_DETAIL_INVALID_RESPONSE');

  for (const invalidId of ['', 0, -3, 'abc', '253x', null, undefined, 25.5]) {
    await assert.rejects(() => source.fetchSubjectBundle(invalidId), (error) => error.code === 'BANGUMI_DETAIL_INVALID_ID');
  }
});

test('detail HTTP transport sends GET with a descriptive user agent and maps 404, HTTP errors, timeout and invalid JSON', async () => {
  const seen = [];
  const okResult = await defaultRequestJson('https://api.example/v0/subjects/253', {
    fetchImpl: async (url, options) => {
      seen.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ id: 253 }) };
    }
  });
  assert.deepEqual(okResult, { id: 253 });
  assert.equal(seen[0].url, 'https://api.example/v0/subjects/253');
  assert.equal(seen[0].options.method, 'GET');
  assert.equal(seen[0].options.headers.Accept, 'application/json');
  assert.equal(seen[0].options.headers['User-Agent'], USER_AGENT);
  assert.ok(seen[0].options.signal);

  await assert.rejects(() => defaultRequestJson('https://api.example/missing', {
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) })
  }), (error) => error.code === 'BANGUMI_DETAIL_NOT_FOUND' && error.status === 404);
  await assert.rejects(() => defaultRequestJson('https://api.example/slow', {
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) })
  }), (error) => error.code === 'BANGUMI_DETAIL_HTTP_ERROR' && error.status === 503);
  await assert.rejects(() => defaultRequestJson('https://api.example/text', {
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } })
  }), (error) => error.code === 'BANGUMI_DETAIL_INVALID_JSON');
  await assert.rejects(() => defaultRequestJson('https://api.example/fail', {
    fetchImpl: async () => { throw new Error('connection reset'); }
  }), (error) => error.code === 'BANGUMI_DETAIL_NETWORK_ERROR');
  await assert.rejects(() => defaultRequestJson('https://api.example/timeout', {
    timeoutMs: 5,
    fetchImpl: (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })
  }), (error) => error.code === 'BANGUMI_DETAIL_TIMEOUT');
});

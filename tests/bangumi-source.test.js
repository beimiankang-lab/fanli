const test = require('node:test');
const assert = require('node:assert/strict');
const { createBangumiDataSource } = require('../cloudfunctions/syncAiring/bangumi-source');

test('Bangumi source uses the documented endpoints and passes a descriptive user agent', async () => {
  const seen = [];
  const dataSource = createBangumiDataSource({
    requestJson: async (url, options) => {
      seen.push({ url, options });
      if (url.endsWith('/calendar')) return [];
      return { id: 101, type: 2 };
    }
  });
  assert.deepEqual(await dataSource.fetchCalendar(), []);
  const subject = await dataSource.fetchSubject(101);
  assert.equal(subject.id, 101);
  assert.equal(seen[0].url, 'https://api.bgm.tv/calendar');
  assert.equal(seen[1].url, 'https://api.bgm.tv/v0/subjects/101');
  assert.match(seen[0].options.headers['User-Agent'], /^fanli\//);
  assert.equal(seen[0].options.headers.Accept, 'application/json');
  assert.equal(seen[0].options.timeoutMs, 10000);
});

test('Bangumi source rejects bad ids and malformed responses with stable error codes', async () => {
  const dataSource = createBangumiDataSource({
    requestJson: async (url) => {
      if (url.endsWith('/calendar')) return { not: 'an array' };
      if (url.includes('/v0/subjects/')) return ['not', 'an object'];
      return { data: 'not an array' };
    }
  });
  await assert.rejects(dataSource.fetchSubject('abc'), (error) => error.code === 'BANGUMI_INVALID_ID');
  await assert.rejects(dataSource.fetchSubject(0), (error) => error.code === 'BANGUMI_INVALID_ID');
  await assert.rejects(dataSource.fetchEpisodes(-1), (error) => error.code === 'BANGUMI_INVALID_ID');
  await assert.rejects(dataSource.fetchCalendar(), (error) => error.code === 'BANGUMI_INVALID_RESPONSE');
  await assert.rejects(dataSource.fetchSubject(101), (error) => error.code === 'BANGUMI_INVALID_RESPONSE');
  await assert.rejects(dataSource.fetchEpisodes(101), (error) => error.code === 'BANGUMI_INVALID_RESPONSE');
});

test('episode adapter asks for main-story type 0 only and follows offset pagination until total is reached', async () => {
  const urls = [];
  const pages = {
    0: { total: 3, data: [{ id: 1, type: 0, ep: 1 }, { id: 2, type: 0, ep: 2 }] },
    2: { total: 3, data: [{ id: 3, type: 0, ep: 3 }] }
  };
  const dataSource = createBangumiDataSource({
    pageSize: 2,
    requestJson: async (url) => {
      urls.push(url);
      const offset = Number(new URL(url).searchParams.get('offset'));
      return pages[offset];
    }
  });
  const episodes = await dataSource.fetchEpisodes(101);
  assert.deepEqual(episodes.map((episode) => episode.id), [1, 2, 3]);
  assert.deepEqual(urls, [
    'https://api.bgm.tv/v0/episodes?subject_id=101&type=0&limit=2&offset=0',
    'https://api.bgm.tv/v0/episodes?subject_id=101&type=0&limit=2&offset=2'
  ]);
});

test('episode adapter stops on a short page when total is omitted and reports incomplete pagination', async () => {
  const shortSource = createBangumiDataSource({
    pageSize: 100,
    requestJson: async () => ({ data: [{ id: 1, ep: 1 }] })
  });
  assert.deepEqual((await shortSource.fetchEpisodes(101)).map((episode) => episode.id), [1]);

  const truncatedSource = createBangumiDataSource({
    pageSize: 2,
    maxPages: 1,
    requestJson: async () => ({ total: 3, data: [{ id: 1 }, { id: 2 }] })
  });
  await assert.rejects(truncatedSource.fetchEpisodes(101), (error) => error.code === 'BANGUMI_INVALID_RESPONSE');
});

test('an unexpected transport error becomes BANGUMI_NETWORK_ERROR and coded errors keep their code', async () => {
  const plainFailure = createBangumiDataSource({
    requestJson: async () => { throw new Error('socket hang up'); }
  });
  await assert.rejects(plainFailure.fetchCalendar(), (error) => error.code === 'BANGUMI_NETWORK_ERROR');

  const codedFailure = createBangumiDataSource({
    requestJson: async () => {
      const error = new Error('slow upstream');
      error.code = 'BANGUMI_TIMEOUT';
      throw error;
    }
  });
  await assert.rejects(codedFailure.fetchCalendar(), (error) => error.code === 'BANGUMI_TIMEOUT');
});

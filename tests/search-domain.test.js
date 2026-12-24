const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSearchResponse,
  normalizeSearchSubject
} = require('../shared/search');

function rawSubject(overrides) {
  return Object.assign({
    id: 1262,
    type: 2,
    platform: 'TV',
    name: '魔法少女リリカルなのは',
    name_cn: '魔法少女奈叶',
    summary: '一部关于魔法少女与放送日历的测试简介。',
    date: '2004-10-01',
    eps: 13,
    total_episodes: 13,
    meta_tags: ['TV', '日本', '原创'],
    images: { large: 'https://img.example/large.jpg', common: 'https://img.example/common.jpg' },
    image: 'https://img.example/fallback.jpg'
  }, overrides || {});
}

test('search results keep stable Bangumi ids, card fields and non-destructive cache summaries', () => {
  const cachedAt = '2026-12-24T16:00:00.000Z';
  const raw = rawSubject();
  const normalized = normalizeSearchSubject(raw, cachedAt);

  assert.deepEqual(normalized.item, {
    id: '1262',
    name: '魔法少女リリカルなのは',
    nameCn: '魔法少女奈叶',
    displayName: '魔法少女奈叶',
    coverUrl: 'https://img.example/large.jpg',
    firstAirDate: '2004-10-01'
  });
  assert.equal(normalized.cacheDocument.id, '1262');
  assert.equal(normalized.cacheDocument.bangumiId, 1262);
  assert.equal(normalized.cacheDocument.isJapanese, true);
  assert.equal(normalized.cacheDocument.summary, '一部关于魔法少女与放送日历的测试简介。');
  assert.equal(normalized.cacheDocument.totalEpisodes, 13);
  assert.deepEqual(normalized.cacheDocument.metaTags, ['TV', '日本', '原创']);
  assert.equal(normalized.cacheDocument.searchCachedAt, cachedAt);
  // syncAiring owns these fields; a search cache merge must not write them.
  for (const ownedField of ['type', 'platform', 'airingStatus', 'isAiring', 'episodeCount', 'updatedAt']) {
    assert.equal(Object.prototype.hasOwnProperty.call(normalized.cacheDocument, ownedField), false);
  }
});

test('search cards fall back to the original name and tolerate missing optional fields', () => {
  const normalized = normalizeSearchSubject(rawSubject({
    id: 2,
    name: '原名だけ',
    name_cn: '',
    date: '',
    images: {},
    image: '',
    eps: 0,
    total_episodes: 0
  }), '2026-12-24T16:00:00.000Z');

  assert.equal(normalized.item.displayName, '原名だけ');
  assert.equal(normalized.item.nameCn, '');
  assert.equal(normalized.item.coverUrl, '');
  assert.equal(normalized.item.firstAirDate, '');
  assert.equal(normalized.cacheDocument.totalEpisodes, null);

  const nameless = normalizeSearchSubject(rawSubject({ id: 3, name: '', name_cn: '', date: 'not-a-date' }), '');
  assert.equal(nameless.item.displayName, '未命名番剧 #3');
  assert.equal(nameless.item.firstAirDate, '');
});

test('search covers Japanese TV/WEB animation and excludes other regions, movies and invalid ids', () => {
  const accepted = [
    rawSubject({ id: 1, platform: 'TV' }),
    rawSubject({ id: 2, platform: 'WEB', name: '日本网络动画', name_cn: '' }),
    rawSubject({ id: 3, platform: 'TV', nsfw: true })
  ];
  const rejected = [
    rawSubject({ id: 4, platform: 'WEB', meta_tags: ['中国', 'WEB'] }),
    rawSubject({ id: 5, platform: '剧场版' }),
    rawSubject({ id: 6, platform: 'OVA' }),
    rawSubject({ id: 7, meta_tags: ['TV'] }),
    rawSubject({ id: 8, type: 1 }),
    rawSubject({ id: 0 }),
    rawSubject({ id: 'not-an-id' }),
    null
  ];
  const result = buildSearchResponse(accepted.concat(rejected), { cachedAt: '2026-12-24T16:00:00.000Z' });

  assert.deepEqual(result.items.map((item) => item.id), ['1', '2', '3']);
  assert.deepEqual(result.cacheDocuments.map((item) => item.id), ['1', '2', '3']);
  assert.equal(normalizeSearchSubject(rawSubject({ id: 4, platform: 'WEB', meta_tags: ['中国', 'WEB'] }), ''), null);
  assert.equal(normalizeSearchSubject(rawSubject({ id: 5, platform: '剧场版' }), ''), null);
});

test('duplicate ids appear once, cover selection is deterministic, and a missing cachedAt does not become undefined', () => {
  const withoutLarge = rawSubject({
    id: 10,
    images: { medium: ' https://img.example/medium.jpg ', small: 'https://img.example/small.jpg' }
  });
  const onlyLegacy = rawSubject({ id: 11, images: null, image: ' https://img.example/image-field.jpg ' });
  const result = buildSearchResponse([
    withoutLarge,
    rawSubject({ id: 10 }),
    onlyLegacy,
    rawSubject({ id: 11 }),
    rawSubject({ id: 12 })
  ]);

  assert.equal(result.items.length, 3);
  assert.equal(result.items[0].coverUrl, 'https://img.example/medium.jpg');
  assert.equal(result.items[1].coverUrl, 'https://img.example/image-field.jpg');
  assert.equal(result.cacheDocuments[0].searchCachedAt, '');
});

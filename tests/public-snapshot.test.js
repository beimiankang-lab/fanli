const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getPublicSelectionBounds,
  parseBroadcast,
  selectPublicItems,
  buildPublicSnapshot
} = require('../scripts/build-public-snapshot');

const NOW = new Date('2026-12-25T16:00:00.000Z'); // 北京时间 2026-12-26 00:00

function item(overrides = {}) {
  return Object.assign({
    title: '探偵はもう、死んでいる。Season2',
    titleTranslate: { 'zh-Hans': ['侦探已经死了。 第二季'] },
    type: 'tv',
    lang: 'ja',
    begin: '2026-10-07T13:30:00.000Z',
    broadcast: 'R/2026-10-07T13:30:00.000Z/P7D',
    sites: [
      { site: 'bangumi', id: '393010' },
      { site: 'anilist', id: '999001' }
    ]
  }, overrides);
}

function media(overrides = {}) {
  return Object.assign({
    id: 999001,
    countryOfOrigin: 'JP',
    episodes: 13,
    title: { native: '探偵はもう、死んでいる。Season2' },
    description: '第一段<br>第二段 &amp; 更多',
    coverImage: { large: 'https://s4.anilist.co/example.png' }
  }, overrides);
}

test('parseBroadcast accepts weekly R/ISO/PnD schedules only', () => {
  const parsed = parseBroadcast({ broadcast: 'R/2026-10-07T13:30:00.000Z/P7D' });
  assert.equal(parsed.start.toISOString(), '2026-10-07T13:30:00.000Z');
  assert.equal(parsed.periodMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(parseBroadcast({ broadcast: '' }), null);
  assert.equal(parseBroadcast({ broadcast: 'R/not-a-date/P7D' }), null);
  assert.equal(parseBroadcast({ broadcast: 'R/2026-10-07T13:30:00.000Z/P0D' }), null);
});

test('selectPublicItems keeps current Japanese TV/WEB candidates and drops old or malformed rows', () => {
  const earlyEndedCurrent = item({
    sites: [{ site: 'bangumi', id: '393011' }, { site: 'anilist', id: '999011' }],
    end: '2026-11-12T13:30:00.000Z'
  });
  const nextQuarter = item({
    sites: [{ site: 'bangumi', id: '393012' }, { site: 'anilist', id: '999012' }],
    begin: '2027-03-20T13:30:00.000Z',
    broadcast: 'R/2027-03-20T13:30:00.000Z/P7D',
    end: '2027-03-31T13:30:00.000Z'
  });
  const items = [
    item(),
    earlyEndedCurrent,
    nextQuarter,
    item({ lang: 'zh', title: '国漫' }),
    item({ type: 'movie' }),
    item({ begin: '2025-01-01T00:00:00.000Z', broadcast: 'R/2025-01-01T00:00:00.000Z/P7D' }),
    item({ begin: '2026-06-30T00:00:00.000Z', broadcast: 'R/2026-06-30T00:00:00.000Z/P7D' }),
    item({ begin: '2026-12-01T00:00:00.000Z', end: '2026-11-01T00:00:00.000Z', broadcast: 'R/2026-12-01T00:00:00.000Z/P7D' }),
    item({ begin: '2026-12-01T00:00:00.000Z', broadcast: '' })
  ];
  const selected = selectPublicItems(items, NOW);
  assert.deepEqual(selected.map((entry) => entry.sites[0].id), ['393010', '393011', '393012']);
});

test('public snapshot selection covers whole displayed quarters including early-ended current shows', () => {
  const boundaries = getPublicSelectionBounds(new Date('2026-12-31T04:00:00.000Z'));
  assert.equal(boundaries.todayKey, '2026-12-31');
  assert.equal(boundaries.lowerKey, '2026-07-01');
  assert.equal(boundaries.upperKey, '2027-03-31');
  assert.equal('activeSinceKey' in boundaries, false);

  const earlyNovember = item({
    sites: [{ site: 'bangumi', id: '393013' }],
    begin: '2026-10-07T13:30:00.000Z',
    end: '2026-11-12T13:30:00.000Z'
  });
  assert.equal(selectPublicItems([earlyNovember], new Date('2026-12-31T04:00:00.000Z')).length, 1);
});

test('buildPublicSnapshot uses bangumi-data schedules, AniList JP covers and exact Beijing times', () => {
  const chinese = item({
    title: '国漫',
    titleTranslate: { 'zh-Hans': ['国漫'] },
    sites: [{ site: 'bangumi', id: '100001' }, { site: 'anilist', id: '999002' }],
    begin: '2026-10-08T01:00:00.000Z',
    broadcast: 'R/2026-10-08T01:00:00.000Z/P7D'
  });
  const missingMeta = item({
    sites: [{ site: 'bangumi', id: '100002' }, { site: 'anilist', id: '999003' }]
  });
  const snapshot = buildPublicSnapshot({
    items: [item(), chinese, missingMeta],
    anilistMetadata: new Map([
      ['999001', media()],
      ['999002', media({ id: 999002, countryOfOrigin: 'CN', title: { native: '国漫' } })]
    ]),
    nowDate: NOW
  });
  assert.equal(snapshot.subjects.length, 1);
  assert.equal(snapshot.episodes.length, 13);
  const subject = snapshot.subjects[0];
  assert.equal(subject.id, '393010');
  assert.equal(subject.nameCn, '侦探已经死了。 第二季');
  assert.equal(subject.coverUrl, 'https://s4.anilist.co/example.png');
  assert.equal(subject.summary, '第一段\n第二段 & 更多');
  assert.equal(subject.firstAirDate, '2026-10-07');
  assert.equal(subject.totalEpisodes, 13);
  assert.equal(subject.hasExactTime, true);
  assert.equal(snapshot.episodes[0].airDate, '2026-10-07');
  assert.equal(snapshot.episodes[0].displayDateKey, '2026-10-07');
  assert.equal(snapshot.episodes[0].airTimeUtc, '2026-10-07T13:30:00.000Z');
  assert.equal(snapshot.episodes[0].hasExactTime, true);
  assert.equal(snapshot.summary.source, 'bangumi-data+anilist');
});

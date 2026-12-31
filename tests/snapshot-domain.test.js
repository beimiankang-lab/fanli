const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseAiringSnapshotDocument,
  createSnapshotLookup,
  mergeSnapshotSubject,
  mergeSnapshotEpisode
} = require('../shared/snapshot');

function sampleSnapshot() {
  return {
    schemaVersion: 1,
    summary: { syncedAt: '2026-12-25T18:30:00.000Z' },
    subjects: [
      {
        id: '1',
        name: 'Sample',
        isAiring: true,
        airingStatus: 'airing',
        episodeCount: 12,
        totalEpisodes: 12,
        hasExactTime: true,
        airTimeUtc: '2026-10-05T13:00:00.000Z',
        syncedAt: '2026-12-25T18:30:00.000Z'
      }
    ],
    episodes: [
      {
        id: '1:1',
        subjectId: '1',
        number: 1,
        airDate: '2026-10-05',
        displayDateKey: '2026-10-05',
        airTimeUtc: '2026-10-05T13:00:00.000Z',
        hasExactTime: true
      }
    ]
  };
}

test('snapshot document accepts an in-memory snapshot and a JSON payload string', () => {
  const snapshot = sampleSnapshot();
  assert.equal(parseAiringSnapshotDocument(snapshot), snapshot);
  assert.equal(parseAiringSnapshotDocument({ payload: JSON.stringify(snapshot) }).subjects[0].id, '1');
  assert.equal(parseAiringSnapshotDocument({ payload: 'not json' }), null);
  assert.equal(parseAiringSnapshotDocument({ payload: '{}' }), null);
  assert.equal(parseAiringSnapshotDocument({ subjects: [], episodes: [] }), null);
  assert.equal(parseAiringSnapshotDocument(null), null);

  const legacy = Object.assign({}, snapshot, {
    news: [{ id: 'legacy-article', title: '旧版聚合内容' }],
    newsUpdatedAt: '2026-12-26T00:15:00.000Z',
    newsSource: 'gnn'
  });
  const cleaned = parseAiringSnapshotDocument(legacy);
  assert.deepEqual(cleaned, snapshot);
  for (const field of ['news', 'newsUpdatedAt', 'newsSource']) {
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, field), false, `${field} should be stripped`);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, 'news'), true, 'input snapshot must not be mutated');
});

test('snapshot lookup indexes subjects and episodes by subject id', () => {
  const lookup = createSnapshotLookup(sampleSnapshot());
  assert.equal(lookup.subjectsById.get('1').name, 'Sample');
  assert.equal(lookup.episodesBySubjectId.get('1').length, 1);
  assert.equal(lookup.subjectsById.has('missing'), false);
  assert.deepEqual(createSnapshotLookup(null).subjectsById.size, 0);
});

test('snapshot subject overlay keeps airing fields even when a light DB cache record exists', () => {
  const snapshotSubject = sampleSnapshot().subjects[0];
  const dbSubject = {
    id: '1',
    name: 'Sample',
    totalEpisodes: null,
    isAiring: false,
    airingStatus: 'ended',
    summary: '详情页写回的简介',
    detailFetchedAt: '2026-12-25T19:00:00.000Z',
    searchCachedAt: '2026-12-25T19:01:00.000Z'
  };
  const merged = mergeSnapshotSubject(snapshotSubject, dbSubject);
  assert.equal(merged.isAiring, true);
  assert.equal(merged.airingStatus, 'airing');
  assert.equal(merged.episodeCount, 12);
  assert.equal(merged.totalEpisodes, 12);
  assert.equal(merged.hasExactTime, true);
  assert.equal(merged.summary, '详情页写回的简介');
  assert.equal(merged.detailFetchedAt, '2026-12-25T19:00:00.000Z');
  assert.equal(mergeSnapshotSubject(null, dbSubject), dbSubject);
  assert.equal(mergeSnapshotSubject(snapshotSubject, null).syncedAt, '2026-12-25T18:30:00.000Z');
});

test('snapshot episode overlay restores missing precise-time fields without losing detail titles', () => {
  const snapshotEpisode = sampleSnapshot().episodes[0];
  const fromSnapshotOnly = mergeSnapshotEpisode(snapshotEpisode, null);
  assert.equal(fromSnapshotOnly.airTimeUtc, '2026-10-05T13:00:00.000Z');
  assert.equal(fromSnapshotOnly.hasExactTime, true);
  const merged = mergeSnapshotEpisode(snapshotEpisode, {
    id: '1:1',
    subjectId: '1',
    title: '第一话标题',
    airDate: '2026-10-05',
    displayDateKey: '',
    airTimeUtc: null,
    hasExactTime: false
  });
  assert.equal(merged.title, '第一话标题');
  assert.equal(merged.airTimeUtc, '2026-10-05T13:00:00.000Z');
  assert.equal(merged.hasExactTime, true);
  assert.equal(merged.displayDateKey, '2026-10-05');
  assert.equal(mergeSnapshotEpisode(null, { id: '2:1' }).id, '2:1');
});

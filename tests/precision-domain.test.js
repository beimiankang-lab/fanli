const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyPreciseTimes,
  matchAnilistMedia,
  normalizeTitle
} = require('../shared/precision');
const { buildAiringSnapshot, buildTodayView, buildWeekView } = require('../shared/airing');

function unixSeconds(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}

function makeMedia(overrides) {
  const custom = overrides || {};
  return {
    id: 204011,
    title: { native: 'PSYREN -サイレン-', romaji: 'PSYREN', english: 'PSYREN', userPreferred: 'PSYREN' },
    synonyms: [],
    episodes: 10,
    startDate: { year: 2026, month: 10, day: 5 },
    airingSchedule: {
      nodes: [
        { episode: 1, airingAt: unixSeconds('2026-10-05T14:00:00.000Z') },
        { episode: 2, airingAt: unixSeconds('2026-10-12T14:00:00.000Z') }
      ]
    },
    ...custom
  };
}

const psYrenSubject = {
  id: '614640',
  name: 'PSYREN -サイレン-',
  nameCn: 'PSYREN -决战游戏-',
  firstAirDate: '2026-10-05',
  totalEpisodes: 12
};

test('titles normalize width, case and punctuation, and a synonym can match a subject', () => {
  assert.equal(normalizeTitle('  PSYREN -サイレン-  '), 'psyrenサイレン');
  assert.equal(normalizeTitle('ＴＩＴＬＥ！'), 'title');
  assert.equal(normalizeTitle('  '), '');

  const subject = { id: '1', name: 'Title', firstAirDate: '2026-10-05', totalEpisodes: 12 };
  const media = makeMedia({
    id: 7,
    title: { native: 'ＴＩＴＬＥ！', romaji: 'Different Romanization', english: '', userPreferred: '' },
    synonyms: ['title (2026)'],
    startDate: { year: 2026, month: 10, day: 6 },
    airingSchedule: { nodes: [{ episode: 1, airingAt: unixSeconds('2026-10-06T10:00:00.000Z') }] }
  });
  const result = matchAnilistMedia(subject, [media]);
  assert.equal(result.status, 'matched');
  assert.equal(result.mediaId, '7');
  assert.deepEqual(result.episodeTimes, [
    { episodeNumber: 1, airTimeUtc: '2026-10-06T10:00:00.000Z' }
  ]);
});

test('the real PSYREN sample matches its exact native title and returns ISO UTC times', () => {
  const result = matchAnilistMedia(psYrenSubject, [makeMedia()]);
  assert.equal(result.status, 'matched');
  assert.equal(result.mediaId, '204011');
  assert.deepEqual(result.episodeTimes, [
    { episodeNumber: 1, airTimeUtc: '2026-10-05T14:00:00.000Z' },
    { episodeNumber: 2, airTimeUtc: '2026-10-12T14:00:00.000Z' }
  ]);
});

test('the restart sample keeps its schedule even when the first Beijing date rolls over', () => {
  const restartMedia = makeMedia({
    id: 160803,
    title: { native: '魔法少女育成計画 restart', romaji: 'Mahou Shoujo Ikusei Keikaku restart', english: 'Magical Girl Raising Project restart', userPreferred: '魔法少女育成計画 restart' },
    episodes: 12,
    startDate: { year: 2026, month: 10, day: 6 },
    airingSchedule: {
      nodes: [{ episode: 1, airingAt: unixSeconds('2026-10-05T17:00:00.000Z') }]
    }
  });
  const result = matchAnilistMedia({ id: '418229', name: '魔法少女育成計画 restart', firstAirDate: '2026-10-05', totalEpisodes: 12 }, [restartMedia]);
  assert.equal(result.status, 'matched');
  assert.equal(result.episodeTimes[0].airTimeUtc, '2026-10-05T17:00:00.000Z');
});

test('a wrong season or a date more than one day away is never accepted just because the title matches', () => {
  const titleMismatch = matchAnilistMedia(psYrenSubject, [makeMedia({ title: { native: 'PSYREN 2', romaji: '', english: '', userPreferred: '' } })]);
  assert.deepEqual(titleMismatch, { status: 'no_match', reason: 'title_mismatch' });

  const dateMismatch = matchAnilistMedia({ ...psYrenSubject, firstAirDate: '2026-10-08' }, [makeMedia()]);
  assert.deepEqual(dateMismatch, { status: 'no_match', reason: 'date_mismatch' });

  const missingDate = matchAnilistMedia({ ...psYrenSubject, firstAirDate: null }, [makeMedia()]);
  assert.deepEqual(missingDate, { status: 'no_match', reason: 'missing_subject_date' });

  const noCandidates = matchAnilistMedia(psYrenSubject, null);
  assert.deepEqual(noCandidates, { status: 'no_match', reason: 'title_mismatch' });
});

test('a title-and-date match without usable schedule nodes is reported as no_time, not guessed', () => {
  const noSchedule = makeMedia({ airingSchedule: { nodes: [] } });
  assert.deepEqual(matchAnilistMedia(psYrenSubject, [noSchedule]), {
    status: 'no_time',
    reason: 'schedule_empty',
    mediaId: '204011',
    mediaTitle: 'PSYREN -サイレン-'
  });

  const invalidNodes = makeMedia({
    airingSchedule: { nodes: [{ episode: 0, airingAt: 1791295200 }, { episode: 1, airingAt: null }, { episode: 2, airingAt: 'bad' }] }
  });
  const result = matchAnilistMedia(psYrenSubject, [invalidNodes]);
  assert.equal(result.status, 'no_time');
  assert.equal('episodeTimes' in result, false);
});

test('when several title-and-date candidates exist, a timed schedule wins over a date-only candidate', () => {
  const untimed = makeMedia({
    id: 1,
    title: { native: 'Twin', romaji: '', english: '', userPreferred: '' },
    episodes: 12,
    airingSchedule: { nodes: [] }
  });
  const timed = makeMedia({
    id: 2,
    title: { native: 'Twin', romaji: '', english: '', userPreferred: '' },
    episodes: 12,
    airingSchedule: { nodes: [{ episode: 1, airingAt: unixSeconds('2026-10-05T15:00:00.000Z') }] }
  });
  const subject = { id: '9', name: 'Twin', firstAirDate: '2026-10-05', totalEpisodes: 12 };
  assert.equal(matchAnilistMedia(subject, [untimed, timed]).mediaId, '2');
  assert.equal(matchAnilistMedia(subject, [timed, untimed]).mediaId, '2');
});

test('applying precise times fills gaps, updates Beijing grouping, and never overwrites an existing exact time', () => {
  const snapshot = {
    subjects: [
      { id: '1', name: 'A', airTimeUtc: '2026-10-01T00:00:00.000Z', hasExactTime: true },
      { id: '2', name: 'B', airTimeUtc: null, hasExactTime: false }
    ],
    episodes: [
      { id: 'e1', subjectId: '1', number: 1, airDate: '2026-10-01', displayDateKey: '2026-10-01', airTimeUtc: '2026-10-01T00:00:00.000Z', hasExactTime: true },
      { id: 'e2', subjectId: '1', number: 2, airDate: '2026-10-08', displayDateKey: '2026-10-08', airTimeUtc: null, hasExactTime: false },
      { id: 'e3', subjectId: '2', number: 1, airDate: '2026-10-05', displayDateKey: '2026-10-05', airTimeUtc: null, hasExactTime: false }
    ]
  };
  const result = applyPreciseTimes(snapshot, {
    subjects: [{ id: '1', airTimeUtc: '2026-09-30T00:00:00.000Z' }],
    episodes: [
      { id: 'e1', subjectId: '1', number: 1, airTimeUtc: '2026-10-02T00:00:00.000Z' },
      { id: 'different-row-id', subjectId: '1', number: 2, airTimeUtc: '2026-10-08T13:00:00.000Z' },
      { id: 'e3', subjectId: '2', number: 1, airTimeUtc: '2026-10-05T17:00:00.000Z' }
    ]
  });

  assert.equal(result.appliedEpisodes, 2);
  assert.equal(result.alreadyExactEpisodes, 1);
  assert.equal(result.exactEpisodeCount, 3);
  assert.deepEqual(result.appliedEpisodeIds, ['e2', 'e3']);

  const [first, second, third] = snapshot.episodes;
  assert.equal(first.airTimeUtc, '2026-10-01T00:00:00.000Z');
  assert.equal(first.hasExactTime, true);
  assert.equal(second.airTimeUtc, '2026-10-08T13:00:00.000Z');
  assert.equal(second.hasExactTime, true);
  assert.equal(second.displayDateKey, '2026-10-08');
  assert.equal(third.airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(third.hasExactTime, true);
  assert.equal(third.displayDateKey, '2026-10-06');

  // The cached subject's earlier fact is kept, not replaced by later episode times.
  assert.equal(snapshot.subjects[0].airTimeUtc, '2026-09-30T00:00:00.000Z');
  assert.equal(snapshot.subjects[0].hasExactTime, true);
  assert.equal(snapshot.subjects[1].airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(snapshot.subjects[1].hasExactTime, true);
});

test('invalid precise values never erase known times or promote unknown ones', () => {
  const snapshot = {
    subjects: [{ id: '1', airTimeUtc: null, hasExactTime: false }],
    episodes: [
      { id: 'e1', subjectId: '1', number: 1, airDate: '2026-10-05', displayDateKey: '2026-10-05', airTimeUtc: null, hasExactTime: false },
      { id: 'e2', subjectId: '1', number: 2, airDate: '2026-10-06', displayDateKey: '2026-10-06', airTimeUtc: '2026-10-06T13:00:00.000Z', hasExactTime: true }
    ]
  };
  const result = applyPreciseTimes(snapshot, {
    subjects: [{ id: '1', airTimeUtc: 'not-a-time' }],
    episodes: [
      { subjectId: '1', number: 1, airTimeUtc: 'not-a-time' },
      { id: 'e2', subjectId: '1', number: 2, airTimeUtc: '2030-01-01T00:00:00.000Z' }
    ]
  });
  assert.equal(result.appliedEpisodes, 0);
  assert.equal(result.alreadyExactEpisodes, 1);
  assert.equal(snapshot.episodes[0].airTimeUtc, null);
  assert.equal(snapshot.episodes[0].hasExactTime, false);
  assert.equal(snapshot.episodes[0].displayDateKey, '2026-10-05');
  assert.equal(snapshot.episodes[1].airTimeUtc, '2026-10-06T13:00:00.000Z');
  assert.equal(snapshot.subjects[0].hasExactTime, true);
  assert.equal(snapshot.subjects[0].airTimeUtc, '2026-10-06T13:00:00.000Z');
});

test('after matching, Today and the weekly calendar group by Beijing day and sort exact times first', () => {
  const nowIso = '2026-10-06T04:00:00.000Z';
  const calendar = [
    { weekday: { id: 1 }, items: [
      { id: 418229, name: '魔法少女育成計画 restart', air_weekday: 1 },
      { id: 614640, name: 'PSYREN -サイレン-', air_weekday: 1 }
    ] },
    { weekday: { id: 2 }, items: [{ id: 101, name: '夜のテスト', air_weekday: 2 }] }
  ];
  const detailsById = {
    '418229': { id: 418229, type: 2, name: '魔法少女育成計画 restart', name_cn: '魔法少女育成计划 restart', platform: 'TV', meta_tags: ['日本', 'TV'], date: '2026-10-05', eps: 12, images: { large: 'https://img.example/restart.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-21' }] },
    '614640': { id: 614640, type: 2, name: 'PSYREN -サイレン-', name_cn: 'PSYREN -决战游戏-', platform: 'TV', meta_tags: ['日本', 'TV'], date: '2026-10-05', eps: 12, images: { large: 'https://img.example/psyren.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-28' }] },
    '101': { id: 101, type: 2, name: '夜のテスト', name_cn: '夜之测试', platform: 'TV', meta_tags: ['日本', 'TV'], date: '2026-10-06', eps: 12, images: { large: 'https://img.example/101.jpg' }, infobox: [{ key: '播放结束', value: '2026-12-22' }] }
  };
  const episodesById = {
    '418229': [{ id: 'restart-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-05' }],
    '614640': [{ id: 'psyren-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-05' }],
    '101': [{ id: 'night-e1', type: 0, ep: 1, name: '第1话', airdate: '2026-10-06' }]
  };
  const snapshot = buildAiringSnapshot({ calendar, detailsById, episodesById, now: new Date(nowIso) });

  const restartMedia = makeMedia({
    id: 160803,
    title: { native: '魔法少女育成計画 restart', romaji: '', english: '', userPreferred: '' },
    episodes: 12,
    startDate: { year: 2026, month: 10, day: 6 },
    airingSchedule: { nodes: [{ episode: 1, airingAt: unixSeconds('2026-10-05T17:00:00.000Z') }] }
  });
  const subjectsById = new Map(snapshot.subjects.map((subject) => [subject.id, subject]));
  const restartMatch = matchAnilistMedia(subjectsById.get('418229'), [restartMedia]);
  const psyrenMatch = matchAnilistMedia(subjectsById.get('614640'), [makeMedia({ airingSchedule: { nodes: [{ episode: 1, airingAt: unixSeconds('2026-10-05T14:00:00.000Z') }] } })]);
  assert.equal(restartMatch.status, 'matched');
  assert.equal(psyrenMatch.status, 'matched');

  const applied = applyPreciseTimes(snapshot, {
    episodes: [
      ...restartMatch.episodeTimes.map((item) => ({ subjectId: '418229', number: item.episodeNumber, airTimeUtc: item.airTimeUtc })),
      ...psyrenMatch.episodeTimes.map((item) => ({ subjectId: '614640', number: item.episodeNumber, airTimeUtc: item.airTimeUtc }))
    ],
    subjects: []
  });
  assert.equal(applied.appliedEpisodes, 2);

  const today = buildTodayView({ now: new Date(nowIso), episodes: snapshot.episodes, subjects: snapshot.subjects });
  assert.equal(today.dateKey, '2026-10-06');
  assert.deepEqual(today.items.map((item) => item.subjectId), ['418229', '101']);
  assert.equal(today.items[0].timeText, '01:00');
  assert.equal(today.items[0].isTimeUnknown, false);
  assert.equal(today.items[0].dateKey, '2026-10-06');
  assert.equal(today.items[1].timeText, '具体时刻未定');
  assert.equal(today.items[1].isTimeUnknown, true);

  const week = buildWeekView({ now: new Date(nowIso), weekStart: '2026-10-05', episodes: snapshot.episodes, subjects: snapshot.subjects });
  const monday = week.days.find((day) => day.dateKey === '2026-10-05');
  const tuesday = week.days.find((day) => day.dateKey === '2026-10-06');
  assert.deepEqual(monday.items.map((item) => item.subjectId), ['614640']);
  assert.equal(monday.items[0].timeText, '22:00');
  assert.deepEqual(tuesday.items.map((item) => item.subjectId), ['418229', '101']);
  assert.deepEqual(tuesday.items.map((item) => item.timeText), ['01:00', '具体时刻未定']);

  assert.equal(subjectsById.get('418229').hasExactTime, true);
  assert.equal(subjectsById.get('418229').airTimeUtc, '2026-10-05T17:00:00.000Z');
  assert.equal(subjectsById.get('101').hasExactTime, false);
  assert.equal(subjectsById.get('101').airTimeUtc, null);
});

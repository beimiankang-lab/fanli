const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LAG_NOTICE,
  buildDetailView,
  extractProduction,
  mergeDetailEpisodes,
  mergeDetailSubject,
  normalizeDetailBundle,
  normalizeDetailSubject
} = require('../shared/detail');

const FIXED_NOW = '2026-12-24T16:00:00.000Z';

function rawSubject(overrides) {
  return Object.assign({
    id: 253,
    type: 2,
    platform: 'TV',
    name: 'ソードアート・オンライン',
    name_cn: '刀剑神域',
    summary: '主角桐人进入了名为「艾恩葛朗特」的死亡游戏。',
    date: '2012-07-08',
    eps: 25,
    total_episodes: 25,
    meta_tags: ['TV', '日本'],
    images: { large: 'https://img.example/253.jpg', medium: 'https://img.example/253-m.jpg' },
    rating: { score: 8.2, rank: 123, total: 12345 },
    tags: [{ name: '轻改', count: 1000 }, { name: '战斗', count: 500 }, { name: '轻改', count: 5 }, { name: '   ' }],
    infobox: [
      { key: '导演', value: '伊藤智彦' },
      { key: '动画制作', value: 'A-1 Pictures' },
      { key: '原作', value: [{ v: '川原砾' }, { v: 'abec' }] },
      { key: '音乐', value: '梶浦由记' },
      { key: '别名', value: 'SAO' },
      { key: '时长', value: 24 },
      { key: '', value: '忽略' }
    ]
  }, overrides || {});
}

function rawBundle() {
  return {
    subject: rawSubject(),
    persons: [
      { id: 100, name: '伊藤智彦', relation: '导演', images: { small: 'https://img.example/p100.jpg' } },
      { id: 100, name: '伊藤智彦', relation: '分镜', images: {} },
      { id: 101, name: '川原砾', relation: '原作', images: {} },
      { id: 102, name: '', relation: '忽略空名字' }
    ],
    characters: [
      {
        id: 200,
        name: '桐人 / 桐谷和人',
        relation: '主角',
        images: { grid: 'https://img.example/c200.jpg' },
        actors: [
          { id: 300, name: '松冈祯丞', images: {} },
          { id: 301, name: '户松遥', images: {} },
          { id: 302, name: '   ' }
        ]
      },
      { id: 201, name: '亚丝娜', relation: '主角', images: {}, actors: [] },
      { id: 200, name: '重复角色', relation: '忽略', images: {} }
    ],
    related: [
      { id: 38, name: 'ソードアート・オンラインII', name_cn: '刀剑神域 第二季', type: 2, relation: '续集', images: { large: 'https://img.example/38.jpg' } },
      { id: 918, name: 'Sword Art Online', name_cn: '', type: 1, relation: '原案', images: {} },
      { id: 38, name: '重复关联', name_cn: '', type: 2, relation: '重复', images: {} },
      { id: null, name: '没有编号', name_cn: '', type: 2, relation: '忽略', images: {} }
    ],
    episodes: [
      { id: 'e1', type: 0, ep: 1, name: 'Area 01', name_cn: '圈内事件', airdate: '2012-07-08', duration: '24m' },
      { id: 'e2', type: 0, ep: 2, name: 'Beater', name_cn: '', airdate: '2012-07-15' },
      { id: 'special', type: 1, ep: 99, name: 'Special', airdate: '2012-08-01' },
      { id: 'e3', type: 0, ep: 3, name: '无日期一集', name_cn: '', airdate: '' }
    ]
  };
}

test('detail normalization extracts rating, tags, production credits, staff, characters, related items and main episodes', () => {
  const bundle = normalizeDetailBundle(rawBundle(), FIXED_NOW);

  assert.ok(bundle);
  assert.equal(bundle.subject.id, '253');
  assert.equal(bundle.subject.displayName, '刀剑神域');
  assert.equal(bundle.subject.originalName, undefined);
  assert.equal(bundle.subject.summary, '主角桐人进入了名为「艾恩葛朗特」的死亡游戏。');
  assert.equal(bundle.subject.coverUrl, 'https://img.example/253.jpg');
  assert.equal(bundle.subject.firstAirDate, '2012-07-08');
  assert.equal(bundle.subject.totalEpisodes, 25);
  assert.equal(bundle.subject.isJapanese, true);
  assert.equal(bundle.subject.detailFetchedAt, FIXED_NOW);

  assert.deepEqual(bundle.subject.rating, { score: 8.2, rank: 123, total: 12345 });
  assert.deepEqual(bundle.subject.tags, [{ name: '轻改', count: 1000 }, { name: '战斗', count: 500 }]);
  assert.deepEqual(bundle.subject.infobox.map((entry) => entry.key), ['导演', '动画制作', '原作', '音乐', '别名', '时长']);
  assert.equal(bundle.subject.infobox[2].value, '川原砾 / abec');
  assert.equal(bundle.subject.infobox[5].value, '24');
  assert.deepEqual(bundle.subject.production, [
    { label: '导演', value: '伊藤智彦' },
    { label: '动画制作', value: 'A-1 Pictures' },
    { label: '原作', value: '川原砾 / abec' },
    { label: '音乐', value: '梶浦由记' }
  ]);

  assert.equal(bundle.subject.staff.length, 3);
  assert.equal(bundle.subject.staff[0].name, '伊藤智彦');
  assert.equal(bundle.subject.staff[0].relation, '导演');
  assert.equal(bundle.subject.staff[0].imageUrl, 'https://img.example/p100.jpg');
  assert.equal(new Set(bundle.subject.staff.map((member) => member.id)).size, 3);
  assert.equal(bundle.subject.characters.length, 2);
  assert.equal(bundle.subject.characters[0].actorText, '松冈祯丞 / 户松遥');
  assert.equal(bundle.subject.characters[1].actorText, '');
  assert.equal(bundle.subject.related.length, 2);
  assert.equal(bundle.subject.related[0].displayName, '刀剑神域 第二季');
  assert.equal(bundle.subject.related[0].typeLabel, '动画');
  assert.equal(bundle.subject.related[0].metaText, '续集 · 动画');
  assert.equal(bundle.subject.related[1].metaText, '原案 · 书籍');

  assert.equal(bundle.episodes.length, 3);
  assert.deepEqual(bundle.episodes.map((episode) => episode.number), [1, 2, 3]);
  assert.equal(bundle.episodes[0].title, '圈内事件');
  assert.equal(bundle.episodes[0].duration, '24m');
  assert.equal(bundle.episodes[1].title, 'Beater');
  assert.equal(bundle.episodes[1].airDate, '2012-07-15');
  assert.equal(bundle.episodes[1].displayDateKey, '2012-07-15');
  assert.equal(bundle.episodes[1].airTimeUtc, null);
  assert.equal(bundle.episodes[1].hasExactTime, false);
  assert.equal(bundle.episodes[2].airDate, null);
  assert.equal(bundle.episodes[2].displayDateKey, '');

  assert.equal(normalizeDetailBundle(null, FIXED_NOW), null);
  assert.equal(normalizeDetailSubject(null, FIXED_NOW), null);
  assert.deepEqual(extractProduction([]), []);
});

test('normalizeDetailBundle tolerates missing optional collections without inventing data', () => {
  const bundle = normalizeDetailBundle({
    subject: rawSubject({ eps: undefined, total_episodes: undefined, rating: null, tags: null, infobox: null, images: null }),
    persons: null,
    characters: undefined,
    related: 'not-an-array',
    episodes: null
  }, FIXED_NOW);

  assert.ok(bundle);
  assert.equal(bundle.subject.coverUrl, '');
  assert.deepEqual(bundle.subject.rating, { score: null, rank: null, total: 0 });
  assert.deepEqual(bundle.subject.tags, []);
  assert.deepEqual(bundle.subject.infobox, []);
  assert.deepEqual(bundle.subject.production, []);
  assert.deepEqual(bundle.subject.staff, []);
  assert.deepEqual(bundle.subject.characters, []);
  assert.deepEqual(bundle.subject.related, []);
  assert.deepEqual(bundle.episodes, []);
  assert.equal(bundle.subject.totalEpisodes, null);
});

test('detail merge preserves sync-owned subject fields and verified exact times while updating profile fields', () => {
  const detail = normalizeDetailBundle(rawBundle(), FIXED_NOW);
  const existingSubject = {
    _id: 'db-subject-253',
    id: '253',
    name: '同步时的旧名字',
    platform: 'TV',
    type: 2,
    metaTags: ['TV', '日本', '轻改'],
    isJapanese: true,
    airWeekday: 7,
    airingStatus: 'airing',
    isAiring: true,
    episodeCount: 25,
    airTimeUtc: null,
    hasExactTime: false,
    syncedAt: '2026-12-23T20:00:00.000Z',
    endDate: '2026-12-24',
    searchCachedAt: '2026-12-24T01:00:00.000Z'
  };
  const merged = mergeDetailSubject(existingSubject, detail.subject);

  assert.equal(merged._id, undefined);
  assert.equal(merged.name, 'ソードアート・オンライン');
  assert.equal(merged.displayName, '刀剑神域');
  assert.equal(merged.summary, detail.subject.summary);
  assert.equal(merged.staff.length, 3);
  assert.equal(merged.characters.length, 2);
  assert.equal(merged.detailFetchedAt, FIXED_NOW);
  for (const field of ['platform', 'type', 'metaTags', 'isJapanese', 'airWeekday', 'airingStatus', 'isAiring', 'episodeCount', 'airTimeUtc', 'hasExactTime', 'syncedAt', 'endDate', 'searchCachedAt']) {
    assert.deepEqual(merged[field], existingSubject[field], `${field} must survive detail merge`);
  }
  assert.equal(mergeDetailSubject(null, detail.subject).id, '253');
  assert.equal(mergeDetailSubject(existingSubject, null), null);

  const existingEpisodes = [
    {
      _id: 'db-ep-1',
      id: 'e1',
      subjectId: '253',
      number: 1,
      title: '旧的标题',
      airDate: '2012-07-08',
      displayDateKey: '2012-07-08',
      airTimeUtc: '2012-07-07T15:30:00.000Z',
      hasExactTime: true,
      updatedAt: '2026-12-23T20:00:00.000Z'
    },
    {
      _id: 'db-ep-2',
      id: 'e2',
      subjectId: '253',
      number: 2,
      title: '旧第二话',
      airDate: '2012-07-15',
      displayDateKey: '2012-07-15',
      airTimeUtc: 'not-a-date',
      hasExactTime: false,
      updatedAt: '2026-12-23T20:00:00.000Z'
    }
  ];
  const mergedEpisodes = mergeDetailEpisodes(existingEpisodes, detail.episodes);

  assert.equal(mergedEpisodes.length, 3);
  assert.equal(mergedEpisodes[0]._id, undefined);
  assert.equal(mergedEpisodes[0].title, '圈内事件');
  assert.equal(mergedEpisodes[0].airTimeUtc, '2012-07-07T15:30:00.000Z');
  assert.equal(mergedEpisodes[0].hasExactTime, true);
  assert.equal(mergedEpisodes[0].displayDateKey, '2012-07-07');
  assert.equal(mergedEpisodes[1]._id, undefined);
  assert.equal(mergedEpisodes[1].title, 'Beater');
  assert.equal(mergedEpisodes[1].airTimeUtc, null);
  assert.equal(mergedEpisodes[1].hasExactTime, false);
  assert.equal(mergedEpisodes[1].displayDateKey, '2012-07-15');
  assert.equal(mergedEpisodes[2].title, '无日期一集');
  assert.equal(mergedEpisodes[2].displayDateKey, '');

  assert.deepEqual(mergeDetailEpisodes(mergedEpisodes, detail.episodes), mergedEpisodes);
  assert.deepEqual(mergeDetailEpisodes(null, detail.episodes).map((episode) => episode.id), ['e1', 'e2', 'e3']);
});

test('detail view exposes complete display fields, Beijing exact times, honest unknown-time labels and source notices', () => {
  const detail = normalizeDetailBundle(rawBundle(), FIXED_NOW);
  const subject = mergeDetailSubject({
    id: '253',
    airingStatus: 'ended',
    isAiring: false,
    airTimeUtc: null,
    hasExactTime: false
  }, detail.subject);
  subject.detailFetchedAt = FIXED_NOW;
  const episodes = [
    Object.assign({}, detail.episodes[0], {
      airTimeUtc: '2012-07-07T15:30:00.000Z',
      hasExactTime: true,
      displayDateKey: '2012-07-07'
    }),
    detail.episodes[1],
    detail.episodes[2]
  ];
  const view = buildDetailView({
    subject,
    episodes,
    now: new Date('2026-12-25T00:00:00.000Z'),
    fromCache: true
  });

  assert.equal(view.fromCache, true);
  assert.equal(view.subject.displayName, '刀剑神域');
  assert.equal(view.subject.originalName, 'ソードアート・オンライン');
  assert.equal(view.subject.firstAirDateLabel, '2012-07-08 首播');
  assert.equal(view.subject.totalEpisodesLabel, '25话');
  assert.equal(view.subject.status, 'ended');
  assert.equal(view.subject.statusLabel, '已完结');
  assert.deepEqual(view.subject.rating, {
    score: 8.2,
    rank: 123,
    total: 12345,
    hasRating: true,
    scoreText: '8.2 分',
    rankText: 'Bangumi 排名 #123'
  });
  assert.deepEqual(view.subject.tags.map((tag) => tag.name), ['轻改', '战斗']);
  assert.equal(view.subject.production[0].label, '导演');
  assert.equal(view.subject.staff.length, 3);
  assert.equal(view.subject.characters.length, 2);
  assert.equal(view.subject.related[0].metaText, '续集 · 动画');
  assert.equal(view.subject.sourceLabel, 'Bangumi');
  assert.equal(view.subject.lagNotice, LAG_NOTICE);
  assert.equal(view.subject.detailFetchedAt, FIXED_NOW);
  assert.equal(view.subject.fetchedAtLabel, '资料更新于 2026-12-25 00:00');

  assert.equal(view.episodes.length, 3);
  assert.equal(view.episodes[0].numberLabel, '第1话');
  assert.equal(view.episodes[0].dateText, '2012-07-07 23:30');
  assert.equal(view.episodes[0].timeText, '北京时间');
  assert.equal(view.episodes[0].hasExactTime, true);
  assert.equal(view.episodes[1].dateText, '2012-07-15');
  assert.equal(view.episodes[1].timeText, '具体时刻未定');
  assert.equal(view.episodes[1].hasExactTime, false);
  assert.equal(view.episodes[1].airTimeUtc, null);
  assert.equal(view.episodes[2].dateText, '放送日期未定');
  assert.equal(view.episodes[2].timeText, '具体时刻未定');

  const sparse = buildDetailView({
    subject: { id: '900', name: '只有名字的番' },
    episodes: null,
    now: new Date('2026-12-25T00:00:00.000Z')
  });
  assert.equal(sparse.fromCache, false);
  assert.equal(sparse.subject.displayName, '只有名字的番');
  assert.equal(sparse.subject.originalName, '');
  assert.equal(sparse.subject.coverUrl, '');
  assert.equal(sparse.subject.summary, '');
  assert.equal(sparse.subject.totalEpisodesLabel, '话数未定');
  assert.equal(sparse.subject.rating.hasRating, false);
  assert.equal(sparse.subject.rating.scoreText, '暂无评分');
  assert.equal(sparse.subject.rating.rankText, '');
  assert.deepEqual(sparse.subject.tags, []);
  assert.deepEqual(sparse.subject.infobox, []);
  assert.deepEqual(sparse.subject.production, []);
  assert.deepEqual(sparse.subject.staff, []);
  assert.deepEqual(sparse.subject.characters, []);
  assert.deepEqual(sparse.subject.related, []);
  assert.deepEqual(sparse.episodes, []);
  assert.equal(sparse.subject.fetchedAtLabel, '');
});

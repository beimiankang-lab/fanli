const { buildAiringSnapshot } = require('../shared/airing');
const { applyPreciseTimes } = require('../shared/precision');
const { getBeijingDateKey, getWeekdayFromDateKey, addDaysToDateKey } = require('../shared/time');
const {
  getQuarterFromDateKey,
  getQuarterEndDateKey,
  getSeasonWindow,
  normalizeGenreList
} = require('../shared/seasons');

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_PAST_DAYS = 170;
const WINDOW_FUTURE_DAYS = 45;
const MAX_EPISODES_WITHOUT_TOTAL = 52;
const ANILIST_BATCH_SIZE = 30;
const ANILIST_QUERY = [
  'query ($ids: [Int]) {',
  '  Page(page: 1, perPage: 50) {',
  '    media(id_in: $ids, type: ANIME) {',
  '      id title { native romaji english } description(asHtml: false)',
  '      coverImage { extraLarge large } episodes countryOfOrigin genres',
  '    }',
  '  }',
  '}'
].join('\n');

function stripDescription(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseBroadcast(item) {
  const parts = String(item.broadcast || '').split('/');
  if (parts.length !== 3 || parts[0] !== 'R') {
    return null;
  }
  const start = new Date(parts[1]);
  const repeat = /^P(\d+)D$/.exec(parts[2]);
  if (Number.isNaN(start.getTime()) || !repeat) {
    return null;
  }
  const days = Number(repeat[1]);
  if (!Number.isFinite(days) || days <= 0) {
    return null;
  }
  return { start, periodMs: days * DAY_MS };
}

function siteId(item, siteName) {
  const site = (item.sites || []).find((entry) => entry && entry.site.toLowerCase() === siteName.toLowerCase());
  return site && /^\d+$/.test(String(site.id)) && Number(site.id) > 0 ? String(site.id) : null;
}

function getPublicSelectionBounds(nowDate) {
  const todayKey = getBeijingDateKey(nowDate);
  const historyKey = addDaysToDateKey(todayKey, -WINDOW_PAST_DAYS);
  const historyQuarter = getQuarterFromDateKey(historyKey);
  // Start at a quarter boundary so every quarter shown by the season index is
  // complete instead of a partial selection from the middle of that quarter.
  const lowerKey = historyQuarter
    ? `${historyQuarter.year}-${pad2(historyQuarter.startMonth)}-01`
    : historyKey;
  const baselineUpperKey = addDaysToDateKey(todayKey, WINDOW_FUTURE_DAYS);
  const seasonWindow = getSeasonWindow(nowDate);
  const nextQuarterEnd = seasonWindow ? getQuarterEndDateKey(seasonWindow.nextQuarter) : null;
  // The season index must be able to show the next quarter even when it is
  // more than 45 days away. Keep the regular window and extend through the
  // end of next season, so every next-season entry is available.
  const upperKey = nextQuarterEnd && nextQuarterEnd > baselineUpperKey
    ? nextQuarterEnd
    : baselineUpperKey;
  return { todayKey, lowerKey, upperKey };
}

function selectPublicItems(items, nowDate) {
  const { lowerKey, upperKey } = getPublicSelectionBounds(nowDate);
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || item.lang !== 'ja' || !['tv', 'web'].includes(item.type)) {
      return false;
    }
    if (!siteId(item, 'bangumi') || !item.begin) {
      return false;
    }
    const start = new Date(item.begin);
    if (Number.isNaN(start.getTime())) {
      return false;
    }
    const startKey = getBeijingDateKey(start);
    if (startKey < lowerKey || startKey > upperKey) {
      return false;
    }
    if (item.end) {
      const endKey = getBeijingDateKey(item.end);
      // Season lists include shows that already finished in the quarter.
      // Only reject an end date that contradicts the start date.
      if (endKey && endKey < startKey) {
        return false;
      }
    }
    return Boolean(parseBroadcast(item));
  });
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

async function fetchAnilistMetadata(ids, requestJson, logger) {
  const metadata = new Map();
  for (let start = 0; start < ids.length; start += ANILIST_BATCH_SIZE) {
    const batch = ids.slice(start, start + ANILIST_BATCH_SIZE);
    try {
      const payload = await requestJson('https://graphql.anilist.co', {
        headers: {
          'User-Agent': 'fanli/0.1.0 (https://github.com/beimiankang-lab/fanli)',
          Accept: 'application/json'
        },
        body: { query: ANILIST_QUERY, variables: { ids: batch.map(Number) } },
        timeoutMs: 15000
      });
      const media = payload && payload.data && payload.data.Page && Array.isArray(payload.data.Page.media)
        ? payload.data.Page.media
        : [];
      media.forEach((entry) => {
        if (entry && entry.id !== undefined && entry.id !== null) {
          metadata.set(String(entry.id), entry);
        }
      });
    } catch (error) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`[build-snapshot] AniList 资料批次失败，继续使用公开数据：${error && error.code ? error.code : error.message}`);
      }
    }
  }
  return metadata;
}

function buildPublicSnapshot({ items, anilistMetadata, nowDate }) {
  const selected = selectPublicItems(items, nowDate);
  const metadata = anilistMetadata || new Map();
  const detailsById = {};
  const episodesById = {};
  const calendar = Array.from({ length: 7 }, (_, index) => ({ weekday: { id: index + 1 }, items: [] }));
  const preciseEpisodes = [];
  const nowMs = nowDate.getTime();

  selected.forEach((item) => {
    const id = Number(siteId(item, 'bangumi'));
    const broadcast = parseBroadcast(item);
    if (!broadcast) {
      return;
    }
    const anilistId = siteId(item, 'anilist');
    const media = anilistId ? metadata.get(anilistId) : null;
    if (!media || media.countryOfOrigin !== 'JP') {
      return;
    }
    const start = broadcast.start;
    const startKey = getBeijingDateKey(start);
    const weekday = getWeekdayFromDateKey(startKey);
    if (!startKey || weekday === null) {
      return;
    }
    const bangumiWeekday = weekday === 0 ? 7 : weekday;
    const translated = item.titleTranslate && Array.isArray(item.titleTranslate['zh-Hans'])
      ? item.titleTranslate['zh-Hans'].filter((value) => typeof value === 'string' && value.trim())
      : [];
    const nameCn = translated.length ? translated[0].trim() : '';
    const title = media && media.title && media.title.native ? media.title.native : item.title;
    const knownTotal = media && Number.isFinite(Number(media.episodes)) && Number(media.episodes) > 0
      ? Math.trunc(Number(media.episodes))
      : null;
    const endTime = item.end && !Number.isNaN(new Date(item.end).getTime()) ? new Date(item.end).getTime() : null;
    const horizon = endTime && endTime > start.getTime() ? endTime + broadcast.periodMs : Math.max(endTime || 0, nowMs + 14 * DAY_MS);
    const generatedCount = Math.max(1, Math.floor((horizon - start.getTime()) / broadcast.periodMs) + 1);
    const episodeCount = knownTotal || Math.min(MAX_EPISODES_WITHOUT_TOTAL, generatedCount);
    const lastDate = new Date(start.getTime() + (episodeCount - 1) * broadcast.periodMs);
    const endDate = item.end && !Number.isNaN(new Date(item.end).getTime())
      ? getBeijingDateKey(item.end)
      : getBeijingDateKey(lastDate);
    const cover = media && media.coverImage ? (media.coverImage.extraLarge || media.coverImage.large || '') : '';
    const summary = media ? stripDescription(media.description) : '';
    const rawEpisodes = [];
    for (let number = 1; number <= episodeCount; number += 1) {
      const airTime = new Date(start.getTime() + (number - 1) * broadcast.periodMs);
      const airDate = getBeijingDateKey(airTime);
      rawEpisodes.push({
        id: `${id}:ep-${number}`,
        type: 0,
        ep: number,
        name: `第${number}话`,
        name_cn: '',
        airdate: airDate,
        duration: ''
      });
      preciseEpisodes.push({ subjectId: String(id), number, airTimeUtc: airTime.toISOString() });
    }
    episodesById[String(id)] = rawEpisodes;
    const rawDetail = {
      id,
      type: 2,
      platform: item.type.toUpperCase(),
      meta_tags: ['日本'],
      name: title || item.title || `未命名番剧 #${id}`,
      name_cn: nameCn,
      summary,
      eps: knownTotal || 0,
      genres: normalizeGenreList(media && media.genres),
      images: cover ? { large: cover } : {},
      date: startKey,
      infobox: []
    };
    if (endDate) {
      rawDetail.infobox.push({ key: '播放结束', value: endDate });
    }
    if (knownTotal) {
      rawDetail.infobox.push({ key: '话数', value: String(knownTotal) });
    }
    detailsById[String(id)] = rawDetail;
    calendar[bangumiWeekday - 1].items.push({
      id,
      type: 2,
      name: rawDetail.name,
      name_cn: nameCn,
      summary,
      air_date: startKey,
      air_weekday: bangumiWeekday,
      images: rawDetail.images
    });
  });

  const snapshot = buildAiringSnapshot({ calendar, detailsById, episodesById, now: nowDate });
  applyPreciseTimes(snapshot, { episodes: preciseEpisodes, subjects: [] });
  snapshot.summary.source = 'bangumi-data+anilist';
  snapshot.summary.selectedSubjects = selected.length;
  snapshot.summary.publicItems = Array.isArray(items) ? items.length : 0;
  snapshot.summary.anilistMatched = metadata.size;
  return snapshot;
}

async function createPublicSnapshot({ items, requestJson, now, logger }) {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const selected = selectPublicItems(items, nowDate);
  const anilistIds = [];
  const seen = new Set();
  selected.forEach((item) => {
    const anilistId = siteId(item, 'anilist');
    if (anilistId && !seen.has(anilistId)) {
      seen.add(anilistId);
      anilistIds.push(anilistId);
    }
  });
  let metadata = new Map();
  try {
    metadata = await fetchAnilistMetadata(anilistIds, requestJson, logger);
  } catch (error) {
    if (logger && typeof logger.warn === 'function') {
      logger.warn('[build-snapshot] AniList 资料不可用，继续仅使用公开数据');
    }
  }
  if (logger && typeof logger.info === 'function') {
    logger.info(`[build-snapshot] 公开数据候选 ${selected.length} 部，AniList 匹配 ${metadata.size} 部`);
  }
  const snapshot = buildPublicSnapshot({ items, anilistMetadata: metadata, nowDate });
  return { snapshot, selectedCount: selected.length, anilistCount: metadata.size };
}

module.exports = {
  parseBroadcast,
  getPublicSelectionBounds,
  selectPublicItems,
  fetchAnilistMetadata,
  buildPublicSnapshot,
  createPublicSnapshot
};

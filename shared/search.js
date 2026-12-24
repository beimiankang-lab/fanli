const { isSupportedJapaneseSubject } = require('./airing');
const { normalizeDateKey } = require('./time');

const SEARCH_RESULT_LIMIT = 20;

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveIntOrNull(value) {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function coverUrlFromSearch(raw) {
  const images = raw && raw.images && typeof raw.images === 'object' ? raw.images : {};
  const keys = ['large', 'common', 'medium', 'small', 'grid'];
  for (let index = 0; index < keys.length; index += 1) {
    const candidate = textOrEmpty(images[keys[index]]);
    if (candidate) {
      return candidate;
    }
  }
  return textOrEmpty(raw && raw.image);
}

/**
 * 把 Bangumi 搜索条目整理成搜索结果卡片与可合并进 subjects 的摘要缓存。
 * 只接受日本 TV/WEB 动画；不生成放送状态、集数等由 syncAiring 拥有的字段，
 * 这样后续合并缓存时不会覆盖已同步的完整条目。
 */
function normalizeSearchSubject(raw, cachedAt) {
  if (!raw || typeof raw !== 'object' || !isSupportedJapaneseSubject(raw)) {
    return null;
  }
  const bangumiId = positiveIntOrNull(raw.id);
  if (bangumiId === null) {
    return null;
  }
  const id = String(bangumiId);
  const name = textOrEmpty(raw.name);
  const nameCn = textOrEmpty(raw.name_cn) || textOrEmpty(raw.nameCn);
  const displayName = nameCn || name || `未命名番剧 #${id}`;
  const summary = textOrEmpty(raw.summary);
  const firstAirDate = normalizeDateKey(raw.date) || normalizeDateKey(raw.firstAirDate) || '';
  const coverUrl = coverUrlFromSearch(raw);
  const totalEpisodes =
    positiveIntOrNull(raw.eps) || positiveIntOrNull(raw.total_episodes) || null;
  const metaTags = Array.isArray(raw.meta_tags)
    ? raw.meta_tags.map(textOrEmpty).filter(Boolean)
    : [];

  return {
    item: {
      id,
      name,
      nameCn,
      displayName,
      coverUrl,
      firstAirDate
    },
    cacheDocument: {
      id,
      bangumiId,
      name,
      nameCn,
      displayName,
      summary,
      coverUrl,
      firstAirDate,
      totalEpisodes,
      isJapanese: true,
      metaTags,
      searchCachedAt: cachedAt
    }
  };
}

function buildSearchResponse(rawItems, options) {
  const settings = options || {};
  const cachedAt = typeof settings.cachedAt === 'string' ? settings.cachedAt : '';
  const items = [];
  const cacheDocuments = [];
  const seen = new Set();
  (Array.isArray(rawItems) ? rawItems : []).forEach((raw) => {
    const normalized = normalizeSearchSubject(raw, cachedAt);
    if (!normalized || seen.has(normalized.item.id)) {
      return;
    }
    seen.add(normalized.item.id);
    items.push(normalized.item);
    cacheDocuments.push(normalized.cacheDocument);
  });
  return { items, cacheDocuments };
}

module.exports = {
  SEARCH_RESULT_LIMIT,
  buildSearchResponse,
  normalizeSearchSubject
};

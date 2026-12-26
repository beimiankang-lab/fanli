/**
 * 动漫资讯的纯逻辑与展示契约。
 * 资讯随放送快照一起发布，云函数只读快照，不直接访问资讯来源。
 */
const NEWS_ITEM_LIMIT = 30;
const NEWS_SOURCE = 'gnn';
const NEWS_SOURCE_LABEL = '巴哈姆特 GNN · 动漫';
const NEWS_SUMMARY_LIMIT = 320;

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(value);
}

function normalizeNewsItem(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = textOrEmpty(raw.id);
  const title = textOrEmpty(raw.title);
  const url = textOrEmpty(raw.url);
  if (!id || !title || !isHttpUrl(url)) {
    return null;
  }
  const summary = textOrEmpty(raw.summary).slice(0, NEWS_SUMMARY_LIMIT);
  const coverRaw = textOrEmpty(raw.coverUrl);
  const publishedRaw = textOrEmpty(raw.publishedAt);
  const publishedAt = publishedRaw && !Number.isNaN(Date.parse(publishedRaw)) ? publishedRaw : '';
  return {
    id,
    title,
    summary,
    coverUrl: isHttpUrl(coverRaw) ? coverRaw : '',
    url,
    source: textOrEmpty(raw.source) || NEWS_SOURCE,
    sourceLabel: textOrEmpty(raw.sourceLabel) || NEWS_SOURCE_LABEL,
    publishedAt
  };
}

function normalizeNewsItems(rawItems, options) {
  const settings = options || {};
  const limit = Number.isInteger(settings.limit) && settings.limit > 0
    ? settings.limit
    : NEWS_ITEM_LIMIT;
  const items = [];
  const seen = new Set();
  (Array.isArray(rawItems) ? rawItems : []).forEach((raw) => {
    const item = normalizeNewsItem(raw);
    if (!item || seen.has(item.id)) {
      return;
    }
    seen.add(item.id);
    items.push(item);
  });
  return items.slice(0, limit);
}

function buildNewsResponse(snapshot) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const items = normalizeNewsItems(source.news);
  const summary = source.summary && typeof source.summary === 'object' ? source.summary : {};
  const fetchedAt = textOrEmpty(source.newsUpdatedAt) || textOrEmpty(summary.syncedAt);
  return {
    items,
    count: items.length,
    source: textOrEmpty(source.newsSource) || NEWS_SOURCE,
    sourceLabel: NEWS_SOURCE_LABEL,
    fetchedAt
  };
}

module.exports = {
  NEWS_ITEM_LIMIT,
  NEWS_SOURCE,
  NEWS_SOURCE_LABEL,
  NEWS_SUMMARY_LIMIT,
  buildNewsResponse,
  normalizeNewsItem,
  normalizeNewsItems
};

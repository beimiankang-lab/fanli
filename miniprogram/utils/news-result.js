const { formatBeijingDateTime } = require('./beijing-time');

const FALLBACK_NEWS_MESSAGE = '没能获取动漫资讯，请稍后重试。';
const FALLBACK_SOURCE_LABEL = '巴哈姆特 GNN · 动漫';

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
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function sanitizeNewsItem(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = textOrEmpty(raw.id);
  const title = textOrEmpty(raw.title);
  const url = textOrEmpty(raw.url);
  if (!id || !title || !isHttpUrl(url)) {
    return null;
  }
  return {
    id,
    title,
    summary: textOrEmpty(raw.summary),
    coverUrl: isHttpUrl(raw.coverUrl) ? textOrEmpty(raw.coverUrl) : '',
    url,
    sourceLabel: textOrEmpty(raw.sourceLabel) || FALLBACK_SOURCE_LABEL,
    publishedAt: textOrEmpty(raw.publishedAt),
    publishedLabel: formatBeijingDateTime(textOrEmpty(raw.publishedAt))
  };
}

function interpretNewsResult(result) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : FALLBACK_NEWS_MESSAGE;
    return { ok: false, message };
  }
  const data = result.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
    return { ok: false, message: '云端返回了无法识别的资讯数据，请稍后重试。' };
  }
  const items = data.items.map(sanitizeNewsItem).filter(Boolean);
  const fetchedAt = textOrEmpty(data.fetchedAt);
  return {
    ok: true,
    items,
    count: items.length,
    sourceLabel: textOrEmpty(data.sourceLabel) || FALLBACK_SOURCE_LABEL,
    fetchedAt,
    fetchedAtLabel: formatBeijingDateTime(fetchedAt)
  };
}

module.exports = {
  FALLBACK_NEWS_MESSAGE,
  FALLBACK_SOURCE_LABEL,
  interpretNewsResult,
  sanitizeNewsItem
};

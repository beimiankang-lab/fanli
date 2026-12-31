const { sanitizeProgress } = require('./progress');

const STATUS_LABELS = {
  airing: '连载中',
  ended: '已完结',
  upcoming: '即将开播',
  unknown: '状态未定'
};
const FALLBACK_FOLLOWS_MESSAGE = '没能获取我的追番，请稍后重试。';
const FALLBACK_MUTATION_MESSAGE = '收藏状态暂时没有更新，请稍后重试。';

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

function normalizeSubjectId(value) {
  const text = textOrEmpty(value);
  return /^[1-9]\d*$/.test(text) ? text : null;
}

function positiveInteger(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }
  const integer = Math.trunc(number);
  return integer > 0 ? integer : null;
}

function normalizeNextEpisode(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const number = positiveInteger(raw.number);
  const episodeLabel = textOrEmpty(raw.episodeLabel) || (number !== null ? `第${number}话` : '单集');
  const hasExactTime = raw.hasExactTime === true && Boolean(textOrEmpty(raw.airTimeUtc));
  const dateKey = textOrEmpty(raw.dateKey);
  const airTimeUtc = hasExactTime ? textOrEmpty(raw.airTimeUtc) : null;
  const timeText = textOrEmpty(raw.timeText) || (hasExactTime ? '' : '具体时刻未定');
  let displayText = textOrEmpty(raw.displayText);
  if (!displayText) {
    displayText = hasExactTime
      ? `${episodeLabel} · ${airTimeUtc}`
      : `${episodeLabel}${dateKey ? ` · ${dateKey}` : ''} · ${timeText || '具体时刻未定'}`;
  }
  return {
    episodeId: textOrEmpty(raw.episodeId),
    number,
    episodeLabel,
    dateKey,
    hasExactTime,
    airTimeUtc,
    timeText,
    displayText
  };
}

function sanitizeFollowItem(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const subjectId = normalizeSubjectId(raw.subjectId);
  if (!subjectId) {
    return null;
  }
  const status = STATUS_LABELS[raw.status] ? raw.status : 'unknown';
  const isEnded = raw.isEnded === true || status === 'ended';
  const nextEpisode = isEnded ? null : normalizeNextEpisode(raw.nextEpisode);
  let nextEpisodeText = textOrEmpty(raw.nextEpisodeText);
  if (!nextEpisodeText) {
    if (isEnded) {
      nextEpisodeText = '已完结，不再有下一集';
    } else if (nextEpisode) {
      nextEpisodeText = nextEpisode.displayText;
    } else {
      nextEpisodeText = '暂无下一集信息';
    }
  }
  const displayName = textOrEmpty(raw.displayName) || `未命名番剧 #${subjectId}`;
  const onsiteStatus = textOrEmpty(raw.onsiteStatus);
  const onsiteLabel = textOrEmpty(raw.onsiteLabel);
  const hasOnsite = Boolean(onsiteLabel) && (onsiteStatus === 'upcoming' || onsiteStatus === 'updated');
  const progress = sanitizeProgress(raw);
  return {
    subjectId,
    displayName,
    originalName: textOrEmpty(raw.originalName),
    coverUrl: isHttpUrl(raw.coverUrl) ? raw.coverUrl.trim() : '',
    status,
    statusLabel: textOrEmpty(raw.statusLabel) || STATUS_LABELS[status],
    isEnded,
    followedAt: textOrEmpty(raw.followedAt),
    nextEpisode,
    nextEpisodeText,
    ...progress,
    ...(hasOnsite ? { onsiteStatus, onsiteLabel } : {})
  };
}

function interpretFollowsResult(result) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : FALLBACK_FOLLOWS_MESSAGE;
    return { ok: false, message };
  }
  const data = result.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
    return { ok: false, message: '云端返回了无法识别的追番数据，请稍后重试。' };
  }
  const items = data.items.map(sanitizeFollowItem).filter(Boolean);
  return {
    ok: true,
    items,
    count: items.length
  };
}

function interpretFollowMutationResult(result) {
  if (!result || result.ok !== true || !result.data || typeof result.data !== 'object') {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : FALLBACK_MUTATION_MESSAGE;
    return { ok: false, message };
  }
  if (typeof result.data.followed !== 'boolean') {
    return { ok: false, message: FALLBACK_MUTATION_MESSAGE };
  }
  const followed = result.data.followed;
  return {
    ok: true,
    followed,
    subjectId: textOrEmpty(result.data.subjectId),
    progress: followed ? sanitizeProgress(result.data) : null
  };
}

module.exports = {
  FALLBACK_FOLLOWS_MESSAGE,
  FALLBACK_MUTATION_MESSAGE,
  STATUS_LABELS,
  interpretFollowMutationResult,
  interpretFollowsResult,
  normalizeNextEpisode,
  sanitizeFollowItem
};

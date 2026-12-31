const {
  formatBeijingDateTime,
  formatBeijingTime,
  getBeijingDateKey,
  getWeekStartDateKey,
  normalizeDateKey,
  toValidDate
} = require('./time');
const { UNKNOWN_TIME_LABEL, determineAiringStatus, resolveEpisodeDateKey } = require('./airing');
const { deriveOnsiteStatus } = require('./onsite-status');

const STATUS_LABELS = {
  airing: '连载中',
  ended: '已完结',
  upcoming: '即将开播',
  unknown: '状态未定'
};
const NO_NEXT_EPISODE_LABEL = '暂无下一集信息';
const ENDED_NEXT_EPISODE_LABEL = '已完结，不再有下一集';
const MAX_WATCHED_WITHOUT_TOTAL = 9999;

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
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

function parseWatchedThrough(value, totalEpisodes) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const number = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim()
      ? Number(value.trim())
      : NaN;
  if (!Number.isInteger(number) || number < 0 || number > MAX_WATCHED_WITHOUT_TOTAL) {
    return null;
  }
  const total = positiveInteger(totalEpisodes);
  if (total !== null && number > total) {
    return null;
  }
  return number;
}

function normalizeWatchedThrough(value, totalEpisodes) {
  const total = positiveInteger(totalEpisodes);
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return 0;
  }
  return Math.min(Math.trunc(number), total !== null ? total : MAX_WATCHED_WITHOUT_TOTAL);
}

function deriveProgress(follow, subject) {
  const total = positiveInteger(subject && subject.totalEpisodes);
  const watched = normalizeWatchedThrough(follow && follow.watchedThrough, total);
  const progressPercent = total !== null ? Math.min(100, Math.round((watched / total) * 100)) : 0;
  const isCompleted = total !== null && watched >= total;
  let progressText;
  if (watched === 0) {
    progressText = total !== null ? `还没开始看 · 全 ${total} 话` : '还没开始看';
  } else if (isCompleted) {
    progressText = `已看完 · 全 ${total} 话`;
  } else if (total !== null) {
    progressText = `看到第 ${watched} 话 / 共 ${total} 话`;
  } else {
    progressText = `看到第 ${watched} 话`;
  }
  return {
    watchedThrough: watched,
    totalEpisodes: total,
    progressPercent,
    progressText,
    isCompleted,
    canFinish: total !== null && watched < total,
    nextEpisodeNumber: total !== null && watched < total ? watched + 1 : null,
    remainingEpisodes: total !== null ? Math.max(total - watched, 0) : null
  };
}

function makeFollowId(openid, subjectId) {
  const owner = textOrEmpty(openid);
  const id = normalizeSubjectId(subjectId) || textOrEmpty(subjectId);
  return `${owner}_${id}`;
}

function createFollowRecord(input) {
  const options = input || {};
  const openid = textOrEmpty(options.openid);
  const subjectId = normalizeSubjectId(options.subjectId);
  const nowDate = toValidDate(options.now);
  if (!openid || !subjectId || !nowDate) {
    throw new TypeError('createFollowRecord requires openid, subjectId and a valid now value');
  }
  const nowIso = nowDate.toISOString();
  return {
    id: makeFollowId(openid, subjectId),
    openid,
    subjectId,
    followedAt: nowIso,
    watchedThrough: 0,
    progressUpdatedAt: null,
    updatedAt: nowIso
  };
}

function resolveAiringStatus(subject, episodes, todayKey) {
  if (subject && STATUS_LABELS[subject.airingStatus] && subject.airingStatus !== 'unknown') {
    return subject.airingStatus;
  }
  if (subject && subject.isAiring === false) {
    return 'ended';
  }
  if (subject && todayKey) {
    const computed = determineAiringStatus({
      firstAirDate: normalizeDateKey(subject.firstAirDate),
      endDate: normalizeDateKey(subject.endDate),
      totalEpisodes: positiveInteger(subject.totalEpisodes),
      episodes: Array.isArray(episodes) ? episodes : [],
      todayKey
    });
    if (STATUS_LABELS[computed]) {
      return computed;
    }
  }
  return 'airing';
}

function makeEpisodeLabel(number) {
  return number !== null ? `第${number}话` : '单集';
}

function deriveNextEpisode(subject, episodes, now) {
  const nowDate = toValidDate(now);
  if (!nowDate) {
    throw new TypeError('deriveNextEpisode requires a valid now value');
  }
  const rawEpisodes = Array.isArray(episodes) ? episodes : [];
  const todayKey = getBeijingDateKey(nowDate);
  const status = resolveAiringStatus(subject, rawEpisodes, todayKey);
  if (status === 'ended') {
    return null;
  }

  const candidates = [];
  rawEpisodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    const number = positiveInteger(episode.number);
    const exact = toValidDate(episode.airTimeUtc);
    let dateKey = '';
    let airTimeUtc = null;
    let timeText = UNKNOWN_TIME_LABEL;
    let sortTime = 0;
    let displayText = '';
    if (exact) {
      if (exact.getTime() <= nowDate.getTime()) {
        return;
      }
      dateKey = getBeijingDateKey(exact);
      if (!dateKey) {
        return;
      }
      airTimeUtc = exact.toISOString();
      timeText = formatBeijingTime(exact);
      sortTime = exact.getTime();
      displayText = `${makeEpisodeLabel(number)} · ${formatBeijingDateTime(exact)}（北京时间）`;
    } else {
      dateKey = normalizeDateKey(episode.displayDateKey) || normalizeDateKey(episode.airDate) || '';
      if (!dateKey || dateKey < todayKey) {
        return;
      }
      sortTime = Date.parse(`${dateKey}T00:00:00+08:00`);
      displayText = `${makeEpisodeLabel(number)} · ${dateKey} · ${UNKNOWN_TIME_LABEL}`;
    }
    candidates.push({
      episodeId: textOrEmpty(episode.id),
      number,
      episodeLabel: makeEpisodeLabel(number),
      dateKey,
      hasExactTime: Boolean(exact),
      airTimeUtc,
      timeText,
      displayText,
      sortTime
    });
  });

  candidates.sort((a, b) => {
    if (a.sortTime !== b.sortTime) {
      return a.sortTime - b.sortTime;
    }
    const aNumber = a.number === null ? Number.POSITIVE_INFINITY : a.number;
    const bNumber = b.number === null ? Number.POSITIVE_INFINITY : b.number;
    if (aNumber !== bNumber) {
      return aNumber - bNumber;
    }
    return a.episodeId < b.episodeId ? -1 : a.episodeId > b.episodeId ? 1 : 0;
  });
  if (candidates.length === 0) {
    return null;
  }
  const next = candidates[0];
  return {
    episodeId: next.episodeId,
    number: next.number,
    episodeLabel: next.episodeLabel,
    dateKey: next.dateKey,
    hasExactTime: next.hasExactTime,
    airTimeUtc: next.airTimeUtc,
    timeText: next.timeText,
    displayText: next.displayText
  };
}

function presentFollowItem(follow, subject, episodes, now) {
  const nowDate = toValidDate(now);
  if (!nowDate) {
    throw new TypeError('presentFollowItem requires a valid now value');
  }
  const raw = follow && typeof follow === 'object' ? follow : {};
  const subjectData = subject && typeof subject === 'object' ? subject : null;
  const subjectId = normalizeSubjectId(raw.subjectId) || normalizeSubjectId(subjectData && subjectData.id);
  if (!subjectId) {
    return null;
  }
  const todayKey = getBeijingDateKey(nowDate);
  let displayName = '';
  let originalName = '';
  let coverUrl = '';
  let status = 'unknown';
  let nextEpisode = null;
  if (subjectData) {
    const name = textOrEmpty(subjectData.name);
    const nameCn = textOrEmpty(subjectData.nameCn);
    displayName = textOrEmpty(subjectData.displayName) || nameCn || name || `未命名番剧 #${subjectId}`;
    originalName = textOrEmpty(subjectData.name);
    if (originalName === displayName) {
      originalName = '';
    }
    const rawCover = textOrEmpty(subjectData.coverUrl);
    coverUrl = /^https?:\/\//i.test(rawCover) ? rawCover : '';
    status = resolveAiringStatus(subjectData, episodes, todayKey);
    if (status !== 'ended') {
      nextEpisode = deriveNextEpisode(subjectData, episodes, nowDate);
    }
  } else {
    displayName = `未命名番剧 #${subjectId}`;
  }
  const isEnded = status === 'ended';
  let nextEpisodeText = NO_NEXT_EPISODE_LABEL;
  if (isEnded) {
    nextEpisodeText = ENDED_NEXT_EPISODE_LABEL;
  } else if (nextEpisode) {
    nextEpisodeText = nextEpisode.displayText;
  }
  const onsite = deriveFollowOnsiteStatus(subjectData, episodes, nextEpisode, nowDate);
  const progress = deriveProgress(raw, subjectData);
  return {
    subjectId,
    displayName,
    originalName,
    coverUrl,
    status,
    statusLabel: STATUS_LABELS[status] || '状态未定',
    isEnded,
    followedAt: textOrEmpty(raw.followedAt),
    nextEpisode,
    nextEpisodeText,
    onsiteStatus: onsite.status,
    onsiteLabel: onsite.label,
    ...progress
  };
}

function deriveFollowOnsiteStatus(subject, episodes, nextEpisode, nowDate) {
  const upcomingStatus = deriveOnsiteStatus(nextEpisode || {}, nowDate);
  if (upcomingStatus.status !== 'none') {
    return upcomingStatus;
  }
  if (!subject || !Array.isArray(episodes)) {
    return upcomingStatus;
  }
  const todayKey = getBeijingDateKey(nowDate);
  const weekStart = getWeekStartDateKey(todayKey);
  let fallback = upcomingStatus;
  episodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    const dateKey = resolveEpisodeDateKey(episode, subject, weekStart);
    if (dateKey !== todayKey) {
      return;
    }
    const status = deriveOnsiteStatus({
      ...episode,
      dateKey
    }, nowDate);
    if (status.status === 'updated') {
      fallback = status;
    } else if (status.status === 'upcoming' && fallback.status === 'none') {
      fallback = status;
    }
  });
  return fallback;
}

function compareFollows(a, b) {
  const aTime = textOrEmpty(a.followedAt);
  const bTime = textOrEmpty(b.followedAt);
  if (aTime !== bTime) {
    return aTime < bTime ? 1 : -1;
  }
  const aId = normalizeSubjectId(a.subjectId) || textOrEmpty(a.subjectId);
  const bId = normalizeSubjectId(b.subjectId) || textOrEmpty(b.subjectId);
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

function buildFollowItems(input) {
  const options = input || {};
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildFollowItems requires a valid now value');
  }
  const subjectsById = {};
  (Array.isArray(options.subjects) ? options.subjects : []).forEach((subject) => {
    if (!subject || typeof subject !== 'object') {
      return;
    }
    const id = normalizeSubjectId(subject.id);
    if (id) {
      subjectsById[id] = subject;
    }
  });
  const episodesBySubjectId = options.episodesBySubjectId && typeof options.episodesBySubjectId === 'object'
    ? options.episodesBySubjectId
    : {};
  const seen = new Set();
  const follows = [];
  (Array.isArray(options.follows) ? options.follows : []).forEach((follow) => {
    if (!follow || typeof follow !== 'object') {
      return;
    }
    const subjectId = normalizeSubjectId(follow.subjectId);
    if (!subjectId || seen.has(subjectId)) {
      return;
    }
    seen.add(subjectId);
    follows.push({ ...follow, subjectId });
  });
  follows.sort(compareFollows);
  return follows
    .map((follow) => {
      const subjectId = follow.subjectId;
      const episodes = Array.isArray(episodesBySubjectId[subjectId]) ? episodesBySubjectId[subjectId] : [];
      return presentFollowItem(follow, subjectsById[subjectId] || null, episodes, nowDate);
    })
    .filter(Boolean);
}

module.exports = {
  ENDED_NEXT_EPISODE_LABEL,
  NO_NEXT_EPISODE_LABEL,
  STATUS_LABELS,
  buildFollowItems,
  createFollowRecord,
  deriveNextEpisode,
  deriveProgress,
  makeFollowId,
  makeEpisodeLabel,
  normalizeWatchedThrough,
  normalizeSubjectId,
  parseWatchedThrough,
  presentFollowItem,
  resolveAiringStatus
};

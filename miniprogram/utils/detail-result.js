const { sanitizeProgress } = require('./progress');
const { emptyPersonalNote, sanitizePersonalNote } = require('./personal-note');

const FALLBACK_MESSAGE = '详情暂时不可用，请稍后重试。';
const FALLBACK_LAG_NOTICE = '资料来自 Bangumi 社区，可能滞后或缺失。';
const FALLBACK_PROGRESS_MESSAGE = '观看进度暂时没有保存，请稍后重试。';
const FALLBACK_NOTE_MESSAGE = '私人记录暂时没有保存，请稍后重试。';

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveInteger(value) {
  const number = finiteNumber(value);
  if (number === null || number <= 0) {
    return null;
  }
  return Math.trunc(number);
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function errorMessage(result, fallback) {
  return result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
    ? result.error.message.trim()
    : fallback;
}

function list(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
}

function sanitizeSubject(raw) {
  const subject = raw && typeof raw === 'object' ? raw : {};
  const id = textOrEmpty(subject.id);
  const name = textOrEmpty(subject.name);
  const nameCn = textOrEmpty(subject.nameCn);
  const displayName = textOrEmpty(subject.displayName) || nameCn || name || `未命名番剧${id ? ` #${id}` : ''}`;
  const originalName = textOrEmpty(subject.originalName) || (name && name !== displayName ? name : '');
  const firstAirDate = textOrEmpty(subject.firstAirDate);
  const totalEpisodes = positiveInteger(subject.totalEpisodes);
  const status = ['airing', 'ended', 'upcoming', 'unknown'].includes(subject.status)
    ? subject.status
    : 'unknown';
  const rawRating = subject.rating && typeof subject.rating === 'object' ? subject.rating : {};
  const ratingScore = finiteNumber(rawRating.score);
  const ratingRank = positiveInteger(rawRating.rank);
  const hasRating = Boolean(rawRating.hasRating) && ratingScore !== null && ratingScore > 0;
  const rating = {
    score: ratingScore,
    rank: ratingRank,
    total: positiveInteger(rawRating.total) || 0,
    hasRating,
    scoreText: textOrEmpty(rawRating.scoreText) || (hasRating ? `${ratingScore} 分` : '暂无评分'),
    rankText: textOrEmpty(rawRating.rankText) || (ratingRank !== null ? `Bangumi 排名 #${ratingRank}` : '')
  };
  return {
    id,
    name,
    nameCn,
    displayName,
    originalName,
    coverUrl: isHttpUrl(subject.coverUrl) ? subject.coverUrl.trim() : '',
    summary: textOrEmpty(subject.summary),
    firstAirDate,
    firstAirDateLabel: textOrEmpty(subject.firstAirDateLabel) || (firstAirDate ? `${firstAirDate} 首播` : '首播日期未定'),
    totalEpisodes,
    totalEpisodesLabel: textOrEmpty(subject.totalEpisodesLabel) || (totalEpisodes !== null ? `${totalEpisodes}话` : '话数未定'),
    status,
    statusLabel: textOrEmpty(subject.statusLabel) || '状态未定',
    rating,
    tags: list(subject.tags).map((tag) => ({ name: textOrEmpty(tag.name), count: positiveInteger(tag.count) || 0 })).filter((tag) => tag.name),
    infobox: list(subject.infobox).map((entry) => ({ key: textOrEmpty(entry.key), value: textOrEmpty(entry.value) })).filter((entry) => entry.key && entry.value),
    production: list(subject.production).map((entry) => ({ label: textOrEmpty(entry.label), value: textOrEmpty(entry.value) })).filter((entry) => entry.label && entry.value),
    staff: list(subject.staff).map((member) => ({
      id: textOrEmpty(member.id),
      name: textOrEmpty(member.name),
      relation: textOrEmpty(member.relation),
      imageUrl: isHttpUrl(member.imageUrl) ? member.imageUrl.trim() : ''
    })).filter((member) => member.name),
    characters: list(subject.characters).map((character) => {
      const actors = list(character.actors).map((actor) => ({
        id: textOrEmpty(actor.id),
        name: textOrEmpty(actor.name),
        imageUrl: isHttpUrl(actor.imageUrl) ? actor.imageUrl.trim() : ''
      })).filter((actor) => actor.name);
      return {
        id: textOrEmpty(character.id),
        name: textOrEmpty(character.name),
        relation: textOrEmpty(character.relation),
        imageUrl: isHttpUrl(character.imageUrl) ? character.imageUrl.trim() : '',
        actors,
        actorText: textOrEmpty(character.actorText) || actors.map((actor) => actor.name).join(' / ') || '声优未提供'
      };
    }).filter((character) => character.name),
    related: list(subject.related).map((item) => {
      const relation = textOrEmpty(item.relation);
      const typeLabel = textOrEmpty(item.typeLabel);
      return {
        id: textOrEmpty(item.id),
        name: textOrEmpty(item.name),
        nameCn: textOrEmpty(item.nameCn),
        displayName: textOrEmpty(item.displayName) || textOrEmpty(item.nameCn) || textOrEmpty(item.name) || '未命名条目',
        relation,
        typeLabel,
        metaText: textOrEmpty(item.metaText) || [relation, typeLabel].filter(Boolean).join(' · '),
        coverUrl: isHttpUrl(item.coverUrl) ? item.coverUrl.trim() : ''
      };
    }),
    sourceLabel: textOrEmpty(subject.sourceLabel) || 'Bangumi',
    lagNotice: textOrEmpty(subject.lagNotice) || FALLBACK_LAG_NOTICE,
    detailFetchedAt: textOrEmpty(subject.detailFetchedAt),
    fetchedAtLabel: textOrEmpty(subject.fetchedAtLabel)
  };
}

function sanitizeEpisode(raw, index) {
  const episode = raw && typeof raw === 'object' ? raw : {};
  const number = positiveInteger(episode.number);
  const numberLabel = textOrEmpty(episode.numberLabel) || (number !== null ? `第${number}话` : '单集');
  const airDate = textOrEmpty(episode.airDate);
  const parsedExact = textOrEmpty(episode.airTimeUtc) ? new Date(episode.airTimeUtc) : null;
  const hasExactTime = Boolean(episode.hasExactTime) && parsedExact !== null && !Number.isNaN(parsedExact.getTime());
  const id = textOrEmpty(episode.id) || `episode-${index + 1}`;
  return {
    id,
    number,
    numberLabel,
    title: textOrEmpty(episode.title) || numberLabel,
    originalTitle: textOrEmpty(episode.originalTitle),
    airDate,
    dateText: textOrEmpty(episode.dateText) || airDate || '放送日期未定',
    timeText: textOrEmpty(episode.timeText) || (hasExactTime ? '北京时间' : '具体时刻未定'),
    hasExactTime,
    airTimeUtc: hasExactTime ? parsedExact.toISOString() : null,
    duration: textOrEmpty(episode.duration)
  };
}

function interpretDetailResult(result) {
  if (!result || typeof result !== 'object') {
    return { ok: false, isNotFound: false, message: FALLBACK_MESSAGE };
  }
  if (result.ok === true) {
    return interpretSuccess(result.data);
  }
  if (result.error && typeof result.error === 'object') {
    return interpretDetailError(result);
  }
  return { ok: false, isNotFound: false, message: FALLBACK_MESSAGE };
}

function interpretSuccess(data) {
  if (!data || typeof data !== 'object' || !data.subject || typeof data.subject !== 'object' || Array.isArray(data.subject) || !Array.isArray(data.episodes)) {
    return { ok: false, isNotFound: false, message: FALLBACK_MESSAGE };
  }
  const subject = sanitizeSubject(data.subject);
  const isFollowed = data.isFollowed === true;
  return {
    ok: true,
    fromCache: data.fromCache === true,
    isFollowed,
    subject,
    episodes: data.episodes.filter((episode) => episode && typeof episode === 'object').map(sanitizeEpisode),
    progress: sanitizeProgress(data, subject.totalEpisodes),
    personalNote: sanitizePersonalNote(data.personalNote),
    noteLoadFailed: data.noteLoadFailed === true
  };
}

function interpretProgressResult(result) {
  if (!result || result.ok !== true || !result.data || typeof result.data !== 'object') {
    return { ok: false, message: errorMessage(result, FALLBACK_PROGRESS_MESSAGE) };
  }
  const data = result.data;
  if (!textOrEmpty(data.subjectId) || typeof data.watchedThrough !== 'number' || !Number.isInteger(data.watchedThrough)) {
    return { ok: false, message: FALLBACK_PROGRESS_MESSAGE };
  }
  return {
    ok: true,
    subjectId: textOrEmpty(data.subjectId),
    progress: sanitizeProgress(data)
  };
}

function interpretNoteResult(result) {
  if (!result || result.ok !== true || !result.data || typeof result.data !== 'object') {
    return { ok: false, message: errorMessage(result, FALLBACK_NOTE_MESSAGE) };
  }
  const data = result.data;
  if (!textOrEmpty(data.subjectId) || !Object.prototype.hasOwnProperty.call(data, 'hasContent')) {
    return { ok: false, message: FALLBACK_NOTE_MESSAGE };
  }
  return {
    ok: true,
    subjectId: textOrEmpty(data.subjectId),
    note: sanitizePersonalNote(data),
    deleted: data.deleted === true || data.removed === true
  };
}

function interpretDetailError(result) {
  const error = result && typeof result === 'object' && result.error && typeof result.error === 'object' ? result.error : {};
  return {
    ok: false,
    isNotFound: error.code === 'DETAIL_NOT_FOUND',
    message: textOrEmpty(error.message) || FALLBACK_MESSAGE
  };
}

module.exports = {
  FALLBACK_MESSAGE,
  FALLBACK_NOTE_MESSAGE,
  FALLBACK_PROGRESS_MESSAGE,
  emptyPersonalNote,
  interpretDetailResult,
  interpretDetailError,
  interpretNoteResult,
  interpretProgressResult,
  sanitizeEpisode,
  sanitizeSubject
};

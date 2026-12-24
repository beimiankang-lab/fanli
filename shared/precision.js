const {
  getBeijingDateKey,
  getUtcDayNumber,
  normalizeDateKey,
  toValidDate
} = require('./time');

const MAX_FIRST_AIR_DATE_GAP_DAYS = 1;

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function positiveIntOrNull(value) {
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

function normalizeExactTime(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const date = toValidDate(value);
  return date ? date.toISOString() : null;
}

function normalizeTitle(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function getSubjectTitleKeys(subject) {
  return [subject && subject.name, subject && subject.nameCn]
    .map(normalizeTitle)
    .filter(Boolean);
}

function getMediaTitleKeys(media) {
  const title = media && media.title && typeof media.title === 'object' ? media.title : {};
  const synonyms = media && Array.isArray(media.synonyms) ? media.synonyms : [];
  return [title.native, title.romaji, title.english, title.userPreferred]
    .concat(synonyms)
    .map(normalizeTitle)
    .filter(Boolean);
}

function getValidSchedule(media) {
  const rawNodes = media && media.airingSchedule && Array.isArray(media.airingSchedule.nodes)
    ? media.airingSchedule.nodes
    : [];
  const byNumber = new Map();
  rawNodes.forEach((node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    const number = positiveIntOrNull(node.episode);
    const seconds = Number(node.airingAt);
    if (number === null || !Number.isFinite(seconds) || seconds <= 0) {
      return;
    }
    const date = new Date(seconds * 1000);
    if (Number.isNaN(date.getTime())) {
      return;
    }
    if (!byNumber.has(number)) {
      byNumber.set(number, date);
    }
  });
  return Array.from(byNumber.entries())
    .map(([number, date]) => ({ number, date }))
    .sort((a, b) => a.number - b.number);
}

function getMediaStartDateKey(media) {
  const start = media && media.startDate && typeof media.startDate === 'object' ? media.startDate : null;
  if (!start || !Number.isInteger(start.year) || !Number.isInteger(start.month) || !Number.isInteger(start.day)) {
    return null;
  }
  return normalizeDateKey(`${start.year}-${start.month}-${start.day}`);
}

function getMediaFirstAiring(media, schedule) {
  if (schedule.length > 0) {
    const earliest = schedule.reduce((minimum, item) => (item.date < minimum ? item.date : minimum), schedule[0].date);
    const dateKey = getBeijingDateKey(earliest);
    if (dateKey) {
      return { dateKey, source: 'schedule' };
    }
  }
  const startDateKey = getMediaStartDateKey(media);
  return startDateKey ? { dateKey: startDateKey, source: 'startDate' } : null;
}

function getDateGapDays(a, b) {
  const aDay = getUtcDayNumber(a);
  const bDay = getUtcDayNumber(b);
  if (aDay === null || bDay === null) {
    return null;
  }
  return Math.abs(aDay - bDay);
}

function getMediaLabel(media) {
  const title = media && media.title && typeof media.title === 'object' ? media.title : {};
  return textOrEmpty(title.native) || textOrEmpty(title.romaji) || textOrEmpty(title.userPreferred) || textOrEmpty(title.english);
}

/**
 * Best-effort AniList match. A candidate is accepted only when a normalized
 * title (including synonyms) matches AND the first-air date corroborates it
 * within one calendar day in Beijing time. This keeps wrong seasons/remakes
 * from injecting plausible-looking but false clock times.
 */
function matchAnilistMedia(subject, candidates) {
  if (!subject || typeof subject !== 'object') {
    return { status: 'no_match', reason: 'invalid_subject' };
  }
  const subjectTitleKeys = getSubjectTitleKeys(subject);
  const subjectDate = normalizeDateKey(subject.firstAirDate);
  const list = Array.isArray(candidates) ? candidates : [];
  if (subjectTitleKeys.length === 0) {
    return { status: 'no_match', reason: 'missing_title' };
  }

  let titleMatched = false;
  let dateMatched = false;
  const evaluated = [];
  list.forEach((media) => {
    if (!media || typeof media !== 'object') {
      return;
    }
    const mediaTitleKeys = getMediaTitleKeys(media);
    if (!mediaTitleKeys.some((key) => subjectTitleKeys.indexOf(key) !== -1)) {
      return;
    }
    titleMatched = true;
    if (!subjectDate) {
      return;
    }
    const schedule = getValidSchedule(media);
    const firstAiring = getMediaFirstAiring(media, schedule);
    const gap = firstAiring ? getDateGapDays(subjectDate, firstAiring.dateKey) : null;
    if (gap === null || gap > MAX_FIRST_AIR_DATE_GAP_DAYS) {
      return;
    }
    dateMatched = true;
    const subjectEpisodes = positiveIntOrNull(subject.totalEpisodes) || positiveIntOrNull(subject.episodeCount);
    const mediaEpisodes = positiveIntOrNull(media.episodes);
    let score = gap === 0 ? 100 : 60;
    if (subjectEpisodes !== null && mediaEpisodes === subjectEpisodes) {
      score += 10;
    }
    if (subjectEpisodes !== null && schedule.length === subjectEpisodes) {
      score += 5;
    }
    if (schedule.length > 0) {
      score += 3;
    }
    evaluated.push({ media, schedule, score });
  });

  if (!titleMatched) {
    return { status: 'no_match', reason: 'title_mismatch' };
  }
  if (!subjectDate) {
    return { status: 'no_match', reason: 'missing_subject_date' };
  }
  if (!dateMatched || evaluated.length === 0) {
    return { status: 'no_match', reason: 'date_mismatch' };
  }

  evaluated.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const aId = Number(a.media.id);
    const bId = Number(b.media.id);
    if (Number.isFinite(aId) && Number.isFinite(bId) && aId !== bId) {
      return aId - bId;
    }
    return getMediaLabel(a.media) < getMediaLabel(b.media) ? -1 : 1;
  });
  const best = evaluated[0];
  const mediaId = positiveIntOrNull(best.media.id) === null ? '' : String(best.media.id);
  if (best.schedule.length === 0) {
    return {
      status: 'no_time',
      reason: 'schedule_empty',
      mediaId,
      mediaTitle: getMediaLabel(best.media)
    };
  }
  return {
    status: 'matched',
    mediaId,
    mediaTitle: getMediaLabel(best.media),
    episodeTimes: best.schedule.map((item) => ({
      episodeNumber: item.number,
      airTimeUtc: item.date.toISOString()
    }))
  };
}

function episodeTimeKey(subjectId, number) {
  return `${String(subjectId)}:${number}`;
}

/**
 * Fill missing exact times without overwriting any existing valid time, then
 * derive subject-level airTimeUtc/hasExactTime and the Beijing displayDateKey.
 */
function applyPreciseTimes(snapshot, precise) {
  const target = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const subjects = Array.isArray(target.subjects) ? target.subjects : [];
  const episodes = Array.isArray(target.episodes) ? target.episodes : [];
  const incoming = precise && typeof precise === 'object' ? precise : {};
  const incomingSubjects = Array.isArray(incoming.subjects) ? incoming.subjects : [];
  const incomingEpisodes = Array.isArray(incoming.episodes) ? incoming.episodes : [];

  const episodeTimeById = new Map();
  const episodeTimeBySubjectNumber = new Map();
  incomingEpisodes.forEach((item) => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const exact = normalizeExactTime(item.airTimeUtc);
    const subjectId = textOrEmpty(item.subjectId);
    if (!exact || !subjectId) {
      return;
    }
    const id = textOrEmpty(item.id);
    if (id && !episodeTimeById.has(id)) {
      episodeTimeById.set(id, exact);
    }
    const number = positiveIntOrNull(item.number !== undefined ? item.number : item.episodeNumber);
    if (number !== null) {
      const key = episodeTimeKey(subjectId, number);
      if (!episodeTimeBySubjectNumber.has(key)) {
        episodeTimeBySubjectNumber.set(key, exact);
      }
    }
  });

  const previousSubjectTimes = new Map();
  incomingSubjects.forEach((subject) => {
    if (!subject || typeof subject !== 'object') {
      return;
    }
    const id = textOrEmpty(subject.id !== undefined ? subject.id : subject._id);
    const exact = normalizeExactTime(subject.airTimeUtc);
    if (id && exact && !previousSubjectTimes.has(id)) {
      previousSubjectTimes.set(id, exact);
    }
  });

  let appliedEpisodes = 0;
  let alreadyExactEpisodes = 0;
  const appliedEpisodeIds = [];
  episodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    let exact = normalizeExactTime(episode.airTimeUtc);
    let filledFromInput = false;
    if (exact) {
      alreadyExactEpisodes += 1;
    } else {
      const id = textOrEmpty(episode.id);
      const number = positiveIntOrNull(episode.number);
      const candidate =
        (id && episodeTimeById.get(id)) ||
        (number !== null ? episodeTimeBySubjectNumber.get(episodeTimeKey(episode.subjectId, number)) : null);
      if (candidate) {
        exact = candidate;
        filledFromInput = true;
      }
    }
    if (exact) {
      episode.airTimeUtc = exact;
      episode.hasExactTime = true;
      episode.displayDateKey = getBeijingDateKey(exact) || normalizeDateKey(episode.airDate) || episode.displayDateKey || '';
      if (filledFromInput) {
        appliedEpisodes += 1;
        appliedEpisodeIds.push(String(episode.id));
      }
    } else {
      episode.airTimeUtc = null;
      episode.hasExactTime = false;
    }
  });

  const earliestEpisodeTimeBySubject = new Map();
  episodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    const exact = normalizeExactTime(episode.airTimeUtc);
    const subjectId = textOrEmpty(episode.subjectId);
    if (!exact || !subjectId) {
      return;
    }
    const previous = earliestEpisodeTimeBySubject.get(subjectId);
    if (!previous || exact < previous) {
      earliestEpisodeTimeBySubject.set(subjectId, exact);
    }
  });

  subjects.forEach((subject) => {
    if (!subject || typeof subject !== 'object') {
      return;
    }
    const id = textOrEmpty(subject.id);
    const candidates = [];
    const ownExact = normalizeExactTime(subject.airTimeUtc);
    if (ownExact) {
      candidates.push(ownExact);
    }
    const previousExact = previousSubjectTimes.get(id);
    if (previousExact) {
      candidates.push(previousExact);
    }
    const episodeExact = earliestEpisodeTimeBySubject.get(id);
    if (episodeExact) {
      candidates.push(episodeExact);
    }
    candidates.sort();
    subject.airTimeUtc = candidates.length > 0 ? candidates[0] : null;
    subject.hasExactTime = Boolean(subject.airTimeUtc);
  });

  return {
    appliedEpisodes,
    alreadyExactEpisodes,
    appliedEpisodeIds,
    exactEpisodeCount: episodes.filter((episode) => episode && episode.hasExactTime === true).length
  };
}

module.exports = {
  MAX_FIRST_AIR_DATE_GAP_DAYS,
  applyPreciseTimes,
  getMediaTitleKeys,
  getSubjectTitleKeys,
  getValidSchedule,
  matchAnilistMedia,
  normalizeExactTime,
  normalizeTitle
};

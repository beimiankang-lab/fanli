const {
  addDaysToDateKey,
  formatBeijingDateLabel,
  formatBeijingTime,
  getBeijingDateKey,
  getDateKeyForWeekdayInWeek,
  getWeekDateKeys,
  getWeekStartDateKey,
  normalizeDateKey,
  toValidDate
} = require('./time');
const { deriveOnsiteStatus } = require('./onsite-status');

const SUPPORTED_PLATFORMS = ['TV', 'WEB'];
const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const UNKNOWN_TIME_LABEL = '具体时刻未定';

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

function positiveIntOrNull(value) {
  const number = finiteNumber(value);
  if (number === null || number <= 0) {
    return null;
  }
  const integer = Math.trunc(number);
  return integer > 0 ? integer : null;
}

function isSupportedJapaneseSubject(detail) {
  if (!detail || typeof detail !== 'object') {
    return false;
  }
  if (finiteNumber(detail.type) !== 2) {
    return false;
  }
  const platform = textOrEmpty(detail.platform).toUpperCase();
  const tags = Array.isArray(detail.meta_tags) ? detail.meta_tags.map(textOrEmpty) : [];
  return SUPPORTED_PLATFORMS.indexOf(platform) !== -1 && tags.indexOf('日本') !== -1;
}

function getInfoboxValue(detail, key) {
  const infobox = detail && Array.isArray(detail.infobox) ? detail.infobox : [];
  const entry = infobox.find((item) => item && item.key === key);
  if (!entry) {
    return '';
  }
  const value = entry.value;
  if (typeof value === 'string') {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') {
          return item.trim();
        }
        if (item && typeof item === 'object') {
          return textOrEmpty(item.v !== undefined ? item.v : item.value);
        }
        return '';
      })
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  if (value && typeof value === 'object') {
    return textOrEmpty(value.v !== undefined ? value.v : value.value);
  }
  return textOrEmpty(value);
}

function parseTotalEpisodes(detail) {
  const fromEps = positiveIntOrNull(detail && detail.eps);
  if (fromEps !== null) {
    return fromEps;
  }
  const value = getInfoboxValue(detail, '话数');
  const match = value.match(/^(\d+)\s*(?:话|集)?$/);
  return match ? positiveIntOrNull(match[1]) : null;
}

function parseEndDate(detail) {
  return normalizeDateKey(getInfoboxValue(detail, '播放结束'));
}

function normalizeBangumiWeekday(value) {
  const number = positiveIntOrNull(value);
  return number !== null && number <= 7 ? number : null;
}

function pickCoverUrl(detail, calendarItem) {
  const images = [
    detail && detail.images,
    calendarItem && calendarItem.images
  ].filter(Boolean);
  for (const group of images) {
    for (const key of ['large', 'common', 'medium', 'small', 'grid']) {
      const url = textOrEmpty(group[key]);
      if (/^https?:\/\//i.test(url)) {
        return url;
      }
    }
  }
  return '';
}

function normalizeSubject(rawDetail, calendarEntry, nowIso) {
  const detail = rawDetail && typeof rawDetail === 'object' ? rawDetail : {};
  const entry = calendarEntry && typeof calendarEntry === 'object' ? calendarEntry : {};
  const calendarItem = entry.item && typeof entry.item === 'object' ? entry.item : {};
  const id = positiveIntOrNull(detail.id) || positiveIntOrNull(calendarItem.id);
  if (id === null) {
    return null;
  }
  const name = textOrEmpty(detail.name) || textOrEmpty(calendarItem.name);
  const nameCn = textOrEmpty(detail.name_cn) || textOrEmpty(calendarItem.name_cn);
  const metaTags = Array.isArray(detail.meta_tags) ? detail.meta_tags.map(textOrEmpty).filter(Boolean) : [];
  const seenGenres = new Set();
  const genres = [];
  (Array.isArray(detail.genres) ? detail.genres : []).forEach((entry) => {
    const genre = textOrEmpty(entry);
    const key = genre.toLowerCase();
    if (!genre || seenGenres.has(key) || key === 'hentai') {
      return;
    }
    seenGenres.add(key);
    genres.push(genre);
  });
  const type = finiteNumber(detail.type);
  return {
    id: String(id),
    bangumiId: id,
    type: type === null && calendarItem.type !== undefined ? finiteNumber(calendarItem.type) : type,
    platform: textOrEmpty(detail.platform).toUpperCase(),
    name,
    nameCn,
    displayName: nameCn || name || `未命名番剧 #${id}`,
    summary: textOrEmpty(detail.summary) || textOrEmpty(calendarItem.summary),
    coverUrl: pickCoverUrl(detail, calendarItem),
    firstAirDate: normalizeDateKey(detail.date) || normalizeDateKey(calendarItem.air_date),
    airWeekday:
      normalizeBangumiWeekday(calendarItem.air_weekday) ||
      normalizeBangumiWeekday(entry.weekdayId),
    endDate: parseEndDate(detail),
    totalEpisodes: parseTotalEpisodes(detail),
    airingStatus: 'airing',
    isAiring: true,
    isJapanese: metaTags.indexOf('日本') !== -1,
    metaTags,
    genres,
    episodeCount: 0,
    airTimeUtc: null,
    hasExactTime: false,
    syncedAt: nowIso,
    updatedAt: nowIso
  };
}

function normalizeEpisode(rawEpisode, subject, index, nowIso) {
  if (!rawEpisode || typeof rawEpisode !== 'object') {
    return null;
  }
  if (rawEpisode.type !== undefined && rawEpisode.type !== null && finiteNumber(rawEpisode.type) !== 0) {
    return null;
  }
  const episodeNumber =
    positiveIntOrNull(rawEpisode.ep) ||
    positiveIntOrNull(rawEpisode.sort) ||
    null;
  const airDate = normalizeDateKey(rawEpisode.airdate);
  const fallbackId = `${subject.id}:${episodeNumber !== null ? `ep-${episodeNumber}` : `episode-${index + 1}`}`;
  const rawId = rawEpisode.id !== undefined && rawEpisode.id !== null ? textOrEmpty(rawEpisode.id) : '';
  return {
    id: rawId || fallbackId,
    subjectId: String(subject.id),
    number: episodeNumber,
    title: textOrEmpty(rawEpisode.name_cn) || textOrEmpty(rawEpisode.name) || (episodeNumber !== null ? `第${episodeNumber}话` : '单集'),
    originalTitle: textOrEmpty(rawEpisode.name),
    airDate,
    // Episodes without an airdate can still be placed by the subject's
    // broadcast weekday. The API loads the '' bucket alongside dated rows.
    displayDateKey: airDate || '',
    // Bangumi's episode endpoint has no broadcast clock. Exact times are
    // intentionally left empty here and are filled by ticket #5 on a best-effort basis.
    airTimeUtc: null,
    hasExactTime: false,
    duration: textOrEmpty(rawEpisode.duration) || null,
    updatedAt: nowIso
  };
}

function normalizeEpisodes(rawEpisodes, subject, nowIso) {
  if (!Array.isArray(rawEpisodes)) {
    return [];
  }
  const seen = new Set();
  const episodes = [];
  rawEpisodes.forEach((rawEpisode, index) => {
    const episode = normalizeEpisode(rawEpisode, subject, index, nowIso);
    if (!episode) {
      return;
    }
    let id = episode.id;
    let suffix = 1;
    while (seen.has(id)) {
      id = `${episode.id}-${suffix}`;
      suffix += 1;
    }
    episode.id = id;
    seen.add(id);
    episodes.push(episode);
  });
  episodes.sort((a, b) => {
    const aNumber = a.number === null ? Number.POSITIVE_INFINITY : a.number;
    const bNumber = b.number === null ? Number.POSITIVE_INFINITY : b.number;
    if (aNumber !== bNumber) {
      return aNumber - bNumber;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return episodes;
}

function determineAiringStatus({ firstAirDate, endDate, totalEpisodes, episodes, todayKey }) {
  const datedEpisodes = (Array.isArray(episodes) ? episodes : [])
    .filter((episode) => typeof episode.airDate === 'string' && episode.airDate.length > 0)
    .slice()
    .sort((a, b) => (a.airDate < b.airDate ? -1 : a.airDate > b.airDate ? 1 : 0));
  const latestAirDate = datedEpisodes.length ? datedEpisodes[datedEpisodes.length - 1].airDate : null;

  if (endDate && endDate < todayKey) {
    return 'ended';
  }
  if (
    totalEpisodes !== null &&
    totalEpisodes !== undefined &&
    datedEpisodes.length >= totalEpisodes &&
    latestAirDate &&
    latestAirDate < todayKey
  ) {
    return 'ended';
  }
  if (firstAirDate && firstAirDate > todayKey) {
    return 'upcoming';
  }
  return 'airing';
}

function collectCalendarEntries(calendar) {
  const entries = [];
  (Array.isArray(calendar) ? calendar : []).forEach((day) => {
    if (!day || typeof day !== 'object' || !Array.isArray(day.items)) {
      return;
    }
    const weekdayId = day.weekday && typeof day.weekday === 'object' ? day.weekday.id : undefined;
    day.items.forEach((item) => {
      if (item && typeof item === 'object') {
        entries.push({ item, weekdayId });
      }
    });
  });
  return entries;
}

function buildAiringSnapshot(input) {
  const options = input || {};
  if (!Array.isArray(options.calendar)) {
    throw new TypeError('buildAiringSnapshot requires a calendar array');
  }
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildAiringSnapshot requires a valid now value');
  }
  const entries = collectCalendarEntries(options.calendar);
  if (entries.length === 0) {
    throw new Error('calendar contains no subjects');
  }
  const nowIso = nowDate.toISOString();
  const todayKey = getBeijingDateKey(nowDate);
  const detailsById = options.detailsById && typeof options.detailsById === 'object' ? options.detailsById : {};
  const episodesById = options.episodesById && typeof options.episodesById === 'object' ? options.episodesById : {};

  const seen = new Set();
  const subjects = [];
  const episodes = [];
  let skippedSubjects = 0;

  entries.forEach((entry) => {
    const id = positiveIntOrNull(entry.item.id);
    if (id === null) {
      skippedSubjects += 1;
      return;
    }
    const idKey = String(id);
    if (seen.has(idKey)) {
      return;
    }
    seen.add(idKey);

    const detail = detailsById[idKey];
    if (!isSupportedJapaneseSubject(detail)) {
      skippedSubjects += 1;
      return;
    }
    const subject = normalizeSubject(detail, entry, nowIso);
    if (!subject) {
      skippedSubjects += 1;
      return;
    }
    const subjectEpisodes = normalizeEpisodes(episodesById[idKey], subject, nowIso);
    const status = determineAiringStatus({
      firstAirDate: subject.firstAirDate,
      endDate: subject.endDate,
      totalEpisodes: subject.totalEpisodes,
      episodes: subjectEpisodes,
      todayKey
    });
    subject.airingStatus = status;
    subject.isAiring = status !== 'ended';
    subject.episodeCount = subjectEpisodes.length;
    subjects.push(subject);
    subjectEpisodes.forEach((episode) => episodes.push(episode));
  });

  subjects.sort((a, b) => Number(a.id) - Number(b.id));
  episodes.sort((a, b) => {
    if (a.subjectId !== b.subjectId) {
      return Number(a.subjectId) - Number(b.subjectId);
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const counts = { airing: 0, upcoming: 0, ended: 0 };
  subjects.forEach((subject) => {
    counts[subject.airingStatus] += 1;
  });

  return {
    subjects,
    episodes,
    activeSubjectIds: subjects.filter((subject) => subject.isAiring).map((subject) => subject.id),
    summary: {
      calendarSubjects: entries.length,
      includedSubjects: subjects.length,
      skippedSubjects,
      episodes: episodes.length,
      airingSubjects: counts.airing,
      upcomingSubjects: counts.upcoming,
      endedSubjects: counts.ended,
      syncedAt: nowIso
    }
  };
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareEpisodeTiebreakers(a, b) {
  const subjectCompare = compareText(String(a.subjectId), String(b.subjectId));
  if (subjectCompare !== 0) {
    return subjectCompare;
  }
  const aNumber = a.episodeNumber === null || a.episodeNumber === undefined ? Number.POSITIVE_INFINITY : a.episodeNumber;
  const bNumber = b.episodeNumber === null || b.episodeNumber === undefined ? Number.POSITIVE_INFINITY : b.episodeNumber;
  if (aNumber !== bNumber) {
    return aNumber - bNumber;
  }
  return compareText(a.id, b.id);
}

function getExactAirDate(episode) {
  if (!episode || typeof episode.airTimeUtc !== 'string' || episode.airTimeUtc.trim() === '') {
    return null;
  }
  const parsed = new Date(episode.airTimeUtc);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// One rule for both Today and the weekly calendar:
// 1. a valid exact instant is displayed in Beijing time and grouped by its Beijing day;
// 2. otherwise the date supplied by Bangumi (which has no broadcast clock) is used;
// 3. if even the date is absent, a known Bangumi weekday is placed in the requested week.
function resolveEpisodeDateKey(episode, subject, weekStart) {
  if (!episode || typeof episode !== 'object') {
    return null;
  }
  const exactDate = getExactAirDate(episode);
  if (exactDate) {
    return getBeijingDateKey(exactDate);
  }
  const storedDateKey = normalizeDateKey(episode.displayDateKey) || normalizeDateKey(episode.airDate);
  if (storedDateKey) {
    return storedDateKey;
  }
  const monday = getWeekStartDateKey(weekStart);
  const weekdayId = subject ? normalizeBangumiWeekday(subject.airWeekday) : null;
  if (!monday || weekdayId === null) {
    return null;
  }
  return getDateKeyForWeekdayInWeek(monday, weekdayId);
}

function buildAiringItem(episode, subject, dateKey, nowDate) {
  const exactDate = getExactAirDate(episode);
  const numberValue = finiteNumber(episode.number);
  const episodeNumber = numberValue !== null ? Math.trunc(numberValue) : null;
  const subjectId = String(episode.subjectId);
  const airTimeUtc = exactDate ? exactDate.toISOString() : null;
  const onsite = deriveOnsiteStatus({ airTimeUtc, dateKey }, nowDate);
  return {
    id: String(episode.id),
    subjectId,
    subjectName: textOrEmpty(subject.displayName) || textOrEmpty(subject.nameCn) || textOrEmpty(subject.name) || `未命名番剧 #${subjectId}`,
    subjectOriginalName: textOrEmpty(subject.name),
    coverUrl: textOrEmpty(subject.coverUrl),
    episodeNumber: episodeNumber !== null && episodeNumber > 0 ? episodeNumber : null,
    episodeLabel: episodeNumber !== null && episodeNumber > 0 ? `第${episodeNumber}话` : '单集',
    timeText: exactDate ? formatBeijingTime(exactDate) : UNKNOWN_TIME_LABEL,
    isTimeUnknown: !exactDate,
    dateKey,
    airTimeUtc,
    onsiteStatus: onsite.status,
    onsiteLabel: onsite.label
  };
}

function compareAiringItems(a, b) {
  const aExact = getExactAirDate({ airTimeUtc: a.airTimeUtc });
  const bExact = getExactAirDate({ airTimeUtc: b.airTimeUtc });
  if (Boolean(aExact) !== Boolean(bExact)) {
    return aExact ? -1 : 1;
  }
  if (aExact && bExact && aExact.getTime() !== bExact.getTime()) {
    return aExact.getTime() - bExact.getTime();
  }
  return compareEpisodeTiebreakers(a, b);
}

function buildTodayView(input) {
  const options = input || {};
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildTodayView requires a valid now value');
  }
  const todayKey = getBeijingDateKey(nowDate);
  const monday = getWeekStartDateKey(todayKey);
  const episodes = Array.isArray(options.episodes) ? options.episodes : [];
  const subjects = Array.isArray(options.subjects) ? options.subjects : [];
  const subjectMap = {};
  subjects.forEach((subject) => {
    if (subject && subject.id !== undefined && subject.id !== null) {
      subjectMap[String(subject.id)] = subject;
    }
  });

  const items = [];
  episodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    const subject = subjectMap[String(episode.subjectId)];
    if (!subject || subject.isAiring !== true || subject.airingStatus === 'ended') {
      return;
    }
    const dateKey = resolveEpisodeDateKey(episode, subject, monday);
    if (dateKey !== todayKey) {
      return;
    }
    items.push(buildAiringItem(episode, subject, dateKey, nowDate));
  });

  items.sort(compareAiringItems);
  return {
    dateKey: todayKey,
    dateLabel: formatBeijingDateLabel(nowDate),
    items
  };
}

function formatWeekRangeLabel(startDateKey, endDateKey) {
  const startKey = normalizeDateKey(startDateKey);
  const endKey = normalizeDateKey(endDateKey);
  if (!startKey || !endKey) {
    return '';
  }
  const [startYear, startMonth, startDay] = startKey.split('-').map(Number);
  const [endYear, endMonth, endDay] = endKey.split('-').map(Number);
  if (startYear === endYear) {
    return `${startYear}年${startMonth}月${startDay}日 – ${endMonth}月${endDay}日`;
  }
  return `${startYear}年${startMonth}月${startDay}日 – ${endYear}年${endMonth}月${endDay}日`;
}

function getDateKeyParts(dateKey) {
  const key = normalizeDateKey(dateKey);
  if (!key) {
    return null;
  }
  const [year, month, day] = key.split('-').map(Number);
  return {
    year,
    month,
    day,
    dateLabel: `${month}月${day}日`,
    monthDay: `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`
  };
}

function buildWeekView(input) {
  const options = input || {};
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildWeekView requires a valid now value');
  }
  const todayKey = getBeijingDateKey(nowDate);
  const rawWeekStart = options.weekStart;
  const anchorKey = rawWeekStart === undefined || rawWeekStart === null || rawWeekStart === ''
    ? todayKey
    : normalizeDateKey(rawWeekStart);
  if (!anchorKey) {
    throw new TypeError('buildWeekView requires a valid weekStart date');
  }
  const weekStart = getWeekStartDateKey(anchorKey);
  const weekEnd = addDaysToDateKey(weekStart, 6);
  const dayKeys = getWeekDateKeys(weekStart);
  const days = dayKeys.map((dateKey, index) => {
    const parts = getDateKeyParts(dateKey);
    return {
      dateKey,
      weekdayLabel: WEEKDAY_LABELS[index],
      dateLabel: parts.dateLabel,
      monthDay: parts.monthDay,
      isToday: dateKey === todayKey,
      count: 0,
      items: []
    };
  });
  const dayByKey = {};
  days.forEach((day) => {
    dayByKey[day.dateKey] = day;
  });

  const episodes = Array.isArray(options.episodes) ? options.episodes : [];
  const subjects = Array.isArray(options.subjects) ? options.subjects : [];
  const subjectMap = {};
  subjects.forEach((subject) => {
    if (subject && subject.id !== undefined && subject.id !== null) {
      subjectMap[String(subject.id)] = subject;
    }
  });

  episodes.forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    const subject = subjectMap[String(episode.subjectId)];
    if (!subject || subject.isAiring !== true || subject.airingStatus === 'ended') {
      return;
    }
    const dateKey = resolveEpisodeDateKey(episode, subject, weekStart);
    const day = dateKey ? dayByKey[dateKey] : null;
    if (!day) {
      return;
    }
    day.items.push(buildAiringItem(episode, subject, dateKey, nowDate));
  });

  let totalCount = 0;
  days.forEach((day) => {
    day.items.sort(compareAiringItems);
    day.count = day.items.length;
    totalCount += day.count;
  });

  return {
    weekStart,
    weekEnd,
    prevWeekStart: addDaysToDateKey(weekStart, -7),
    nextWeekStart: addDaysToDateKey(weekStart, 7),
    todayKey,
    rangeLabel: formatWeekRangeLabel(weekStart, weekEnd),
    days,
    totalCount
  };
}

function presentSyncStatus(rawStatus) {
  if (!rawStatus || typeof rawStatus !== 'object') {
    return { status: 'never', lastAttemptAt: null, lastSuccessAt: null };
  }
  const status = rawStatus.status === 'ok' || rawStatus.status === 'error' ? rawStatus.status : 'never';
  return {
    status,
    lastAttemptAt: typeof rawStatus.lastAttemptAt === 'string' ? rawStatus.lastAttemptAt : null,
    lastSuccessAt: typeof rawStatus.lastSuccessAt === 'string' ? rawStatus.lastSuccessAt : null
  };
}

module.exports = {
  SUPPORTED_PLATFORMS,
  UNKNOWN_TIME_LABEL,
  buildAiringSnapshot,
  buildTodayView,
  buildWeekView,
  collectCalendarEntries,
  determineAiringStatus,
  getInfoboxValue,
  isSupportedJapaneseSubject,
  normalizeEpisodes,
  normalizeSubject,
  parseEndDate,
  parseTotalEpisodes,
  presentSyncStatus,
  resolveEpisodeDateKey
};

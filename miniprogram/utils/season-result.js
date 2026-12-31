const DEFAULT_ERROR_MESSAGE = '没能获取季度新番，请稍后重试。';
const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 7, label: '周日' }
];

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function normalizeId(value) {
  const text = typeof value === 'number' ? String(value) : textOrEmpty(value);
  return /^[1-9]\d*$/.test(text) ? text : '';
}

function strings(value, max) {
  const seen = new Set();
  const result = [];
  (Array.isArray(value) ? value : []).forEach((entry) => {
    const text = textOrEmpty(entry);
    if (!text || seen.has(text) || (max && result.length >= max)) {
      return;
    }
    seen.add(text);
    result.push(text);
  });
  return result;
}

function sanitizeSeasonItem(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const subjectId = normalizeId(raw.subjectId);
  if (!subjectId) {
    return null;
  }
  const weekday = Number(raw.weekday);
  const safeWeekday = Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 ? weekday : null;
  const todayIndex = safeWeekday === null ? -1 : safeWeekday - 1;
  return {
    subjectId,
    title: textOrEmpty(raw.title) || `未命名番剧 #${subjectId}`,
    originalTitle: textOrEmpty(raw.originalTitle),
    coverUrl: /^https?:\/\//i.test(textOrEmpty(raw.coverUrl)) ? textOrEmpty(raw.coverUrl) : '',
    quarter: textOrEmpty(raw.quarter),
    quarterLabel: textOrEmpty(raw.quarterLabel),
    weekday: safeWeekday,
    weekdayLabel: safeWeekday === null ? '星期未定' : WEEKDAYS[todayIndex].label,
    airDate: textOrEmpty(raw.airDate),
    airDateLabel: textOrEmpty(raw.airDateLabel) || '日期未定',
    platform: textOrEmpty(raw.platform),
    platformLabel: textOrEmpty(raw.platformLabel) || '其他类型',
    genres: strings(raw.genres, 12),
    status: textOrEmpty(raw.status) || 'unknown',
    statusLabel: textOrEmpty(raw.statusLabel) || '状态未定',
    totalEpisodes: positiveInteger(raw.totalEpisodes) || 0,
    isCurrentSeason: raw.isCurrentSeason === true,
    isNextSeason: raw.isNextSeason === true
  };
}

function sanitizeQuarter(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const key = textOrEmpty(raw.key);
  if (!/^\d{4}-Q[1-4]$/.test(key)) {
    return null;
  }
  return {
    key,
    label: textOrEmpty(raw.label) || key,
    count: Math.max(0, Math.floor(Number(raw.count) || 0)),
    isCurrentSeason: raw.isCurrentSeason === true,
    isNextSeason: raw.isNextSeason === true
  };
}

function interpretSeasonIndexResult(result) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : DEFAULT_ERROR_MESSAGE;
    return { ok: false, message };
  }
  const data = result.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.quarters) || !Array.isArray(data.items)) {
    return { ok: false, message: '云端返回了无法识别的季度数据，请稍后重试。' };
  }
  const quarters = data.quarters.map(sanitizeQuarter).filter(Boolean);
  const items = data.items.map(sanitizeSeasonItem).filter(Boolean);
  return {
    ok: true,
    currentQuarter: textOrEmpty(data.currentQuarter),
    nextQuarter: textOrEmpty(data.nextQuarter),
    currentQuarterLabel: textOrEmpty(data.currentQuarterLabel),
    nextQuarterLabel: textOrEmpty(data.nextQuarterLabel),
    quarters,
    items
  };
}

function listQuarterGenres(index, quarterKey) {
  const seen = new Set();
  const genres = [];
  index.items.forEach((item) => {
    if (item.quarter !== quarterKey) {
      return;
    }
    item.genres.forEach((genre) => {
      if (!seen.has(genre)) {
        seen.add(genre);
        genres.push(genre);
      }
    });
  });
  return genres;
}

function filterSeasonItems(index, selection) {
  const options = selection || {};
  const quarterKeys = index.quarters.map((quarter) => quarter.key);
  let quarter = textOrEmpty(options.quarter);
  if (!quarterKeys.includes(quarter)) {
    quarter = [index.currentQuarter, index.nextQuarter].find((key) => quarterKeys.includes(key)) || quarterKeys[0] || '';
  }
  const genres = listQuarterGenres(index, quarter);
  const rawWeekday = Number(options.weekday);
  const weekday = Number.isInteger(rawWeekday) && rawWeekday >= 1 && rawWeekday <= 7 ? rawWeekday : 0;
  const genre = genres.includes(textOrEmpty(options.genre)) ? textOrEmpty(options.genre) : '';
  const items = index.items.filter((item) => (
    item.quarter === quarter
    && (weekday === 0 || item.weekday === weekday)
    && (genre === '' || item.genres.includes(genre))
  ));
  return { quarter, weekday, genre, items, genres };
}

function describeSeasonEmpty(selection, hasAnyItems) {
  if (!hasAnyItems) {
    return { title: '暂无季度新番数据', copy: '放送快照里还没有可展示的季度番剧，晚点同步后再来看看。' };
  }
  if (selection.weekday !== 0 || selection.genre !== '') {
    return { title: '没有符合筛选的番剧', copy: '换一个星期或去掉类型筛选，也许就能找到想看的番。' };
  }
  return { title: '这个季度暂时没有收录', copy: '可以切换到其他季度看看。' };
}

module.exports = {
  DEFAULT_ERROR_MESSAGE,
  WEEKDAYS,
  describeSeasonEmpty,
  filterSeasonItems,
  interpretSeasonIndexResult,
  listQuarterGenres,
  sanitizeSeasonItem
};

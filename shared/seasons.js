const {
  getBeijingDateKey,
  getWeekdayFromDateKey,
  normalizeDateKey,
  toValidDate
} = require('./time');

const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const PLATFORM_LABELS = { TV: 'TV 动画', WEB: 'WEB 动画' };
const SEASON_STATUS_LABELS = {
  airing: '连载中',
  ended: '已完结',
  upcoming: '即将开播',
  unknown: '状态未定'
};
const EXCLUDED_GENRES = ['hentai'];

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function normalizeGenreList(value) {
  const seen = new Set();
  const genres = [];
  (Array.isArray(value) ? value : []).forEach((entry) => {
    const genre = textOrEmpty(entry);
    const key = genre.toLowerCase();
    if (!genre || seen.has(key) || EXCLUDED_GENRES.indexOf(key) !== -1) {
      return;
    }
    seen.add(key);
    genres.push(genre);
  });
  return genres;
}

function getQuarterInfo(year, quarter) {
  if (!Number.isInteger(year) || year < 1900 || year > 2200 || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
    return null;
  }
  const startMonth = (quarter - 1) * 3 + 1;
  return {
    key: `${year}-Q${quarter}`,
    year,
    quarter,
    startMonth,
    endMonth: startMonth + 2,
    label: `${year}年${startMonth}月新番`
  };
}

function getQuarterFromDateKey(value) {
  const dateKey = normalizeDateKey(value);
  if (!dateKey) {
    return null;
  }
  const parts = dateKey.split('-').map(Number);
  return getQuarterInfo(parts[0], Math.floor((parts[1] - 1) / 3) + 1);
}

function parseQuarterKey(value) {
  const match = /^(\d{4})-Q([1-4])$/.exec(textOrEmpty(value));
  if (!match) {
    return null;
  }
  return getQuarterInfo(Number(match[1]), Number(match[2]));
}

function shiftQuarterKey(value, offset) {
  const info = parseQuarterKey(value);
  const steps = Number(offset);
  if (!info || !Number.isInteger(steps)) {
    return null;
  }
  const index = info.year * 4 + (info.quarter - 1) + steps;
  const year = Math.floor(index / 4);
  const quarter = ((index % 4) + 4) % 4 + 1;
  return getQuarterInfo(year, quarter).key;
}

function getQuarterEndDateKey(value) {
  const info = typeof value === 'object' && value ? value : parseQuarterKey(value);
  if (!info) {
    return null;
  }
  const lastDay = new Date(Date.UTC(info.year, info.endMonth, 0)).getUTCDate();
  return `${info.year}-${pad2(info.endMonth)}-${pad2(lastDay)}`;
}

function getSeasonWindow(now) {
  const nowDate = toValidDate(now);
  const todayKey = nowDate ? getBeijingDateKey(nowDate) : null;
  const current = todayKey ? getQuarterFromDateKey(todayKey) : null;
  if (!nowDate || !current) {
    return null;
  }
  const nextQuarter = shiftQuarterKey(current.key, 1);
  return {
    todayKey,
    currentQuarter: current.key,
    nextQuarter,
    currentQuarterLabel: current.label,
    nextQuarterLabel: parseQuarterKey(nextQuarter).label,
    currentQuarterEnd: getQuarterEndDateKey(current.key),
    nextQuarterEnd: getQuarterEndDateKey(nextQuarter)
  };
}

function normalizePlatform(value) {
  const platform = textOrEmpty(value).toUpperCase();
  return platform === 'TV' || platform === 'WEB' ? platform : '';
}

function resolveWeekday(subject) {
  const raw = Number(subject && subject.airWeekday);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 7) {
    return raw;
  }
  const dateKey = normalizeDateKey(subject && subject.firstAirDate);
  const weekday = dateKey ? getWeekdayFromDateKey(dateKey) : null;
  if (weekday === null) {
    return null;
  }
  return weekday === 0 ? 7 : weekday;
}

function resolveSeasonStatus(subject) {
  if (subject && subject.airingStatus !== 'unknown' && Object.prototype.hasOwnProperty.call(SEASON_STATUS_LABELS, subject.airingStatus)) {
    return subject.airingStatus;
  }
  if (subject && subject.isAiring === false) {
    return 'ended';
  }
  return 'airing';
}

function formatAirDateLabel(dateKey) {
  const parts = dateKey.split('-').map(Number);
  return `${parts[1]}月${parts[2]}日`;
}

function compareSeasonItems(a, b) {
  if (a.airDate !== b.airDate) {
    return a.airDate < b.airDate ? -1 : 1;
  }
  if (a.weekday !== b.weekday) {
    return a.weekday - b.weekday;
  }
  const aNumber = Number(a.subjectId);
  const bNumber = Number(b.subjectId);
  if (Number.isFinite(aNumber) && Number.isFinite(bNumber) && aNumber !== bNumber) {
    return aNumber - bNumber;
  }
  return a.subjectId < b.subjectId ? -1 : a.subjectId > b.subjectId ? 1 : 0;
}

function buildSeasonIndex(input) {
  const options = input || {};
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildSeasonIndex requires a valid now value');
  }
  const window = getSeasonWindow(nowDate);
  const currentQuarter = window ? window.currentQuarter : '';
  const nextQuarter = window ? window.nextQuarter : '';
  const seen = new Set();
  const items = [];
  (Array.isArray(options.subjects) ? options.subjects : []).forEach((subject) => {
    if (!subject || typeof subject !== 'object') {
      return;
    }
    const subjectId = positiveInteger(subject.id);
    if (subjectId === null || seen.has(String(subjectId))) {
      return;
    }
    const airDate = normalizeDateKey(subject.firstAirDate);
    const quarter = airDate ? getQuarterFromDateKey(airDate) : null;
    if (!quarter) {
      return;
    }
    seen.add(String(subjectId));
    const id = String(subjectId);
    const name = textOrEmpty(subject.name);
    const title = textOrEmpty(subject.displayName) || textOrEmpty(subject.nameCn) || name || `未命名番剧 #${id}`;
    const platform = normalizePlatform(subject.platform);
    const status = resolveSeasonStatus(subject);
    const rawCover = textOrEmpty(subject.coverUrl);
    const weekday = resolveWeekday(subject);
    items.push({
      subjectId: id,
      title,
      originalTitle: name && name !== title ? name : '',
      coverUrl: /^https?:\/\//i.test(rawCover) ? rawCover : '',
      quarter: quarter.key,
      quarterLabel: quarter.label,
      weekday,
      weekdayLabel: weekday === null ? '' : WEEKDAY_LABELS[weekday - 1],
      airDate,
      airDateLabel: formatAirDateLabel(airDate),
      platform,
      platformLabel: PLATFORM_LABELS[platform] || '其他类型',
      genres: normalizeGenreList(subject.genres),
      status,
      statusLabel: SEASON_STATUS_LABELS[status],
      totalEpisodes: positiveInteger(subject.totalEpisodes) || 0,
      isCurrentSeason: quarter.key === currentQuarter,
      isNextSeason: quarter.key === nextQuarter
    });
  });
  items.sort(compareSeasonItems);

  const counts = new Map();
  items.forEach((item) => {
    counts.set(item.quarter, (counts.get(item.quarter) || 0) + 1);
  });
  const orderedKeys = [];
  [currentQuarter, nextQuarter].forEach((key) => {
    if (key && counts.has(key) && orderedKeys.indexOf(key) === -1) {
      orderedKeys.push(key);
    }
  });
  Array.from(counts.keys())
    .sort()
    .reverse()
    .forEach((key) => {
      if (orderedKeys.indexOf(key) === -1) {
        orderedKeys.push(key);
      }
    });
  const quarters = orderedKeys.map((key) => {
    const info = parseQuarterKey(key);
    return {
      key,
      label: info ? info.label : key,
      count: counts.get(key) || 0,
      isCurrentSeason: key === currentQuarter,
      isNextSeason: key === nextQuarter
    };
  });

  return {
    currentQuarter,
    nextQuarter,
    currentQuarterLabel: window ? window.currentQuarterLabel : '',
    nextQuarterLabel: window ? window.nextQuarterLabel : '',
    quarters,
    items
  };
}

module.exports = {
  PLATFORM_LABELS,
  SEASON_STATUS_LABELS,
  WEEKDAY_LABELS,
  buildSeasonIndex,
  getQuarterEndDateKey,
  getQuarterFromDateKey,
  getQuarterInfo,
  getSeasonWindow,
  normalizeGenreList,
  parseQuarterKey,
  shiftQuarterKey
};

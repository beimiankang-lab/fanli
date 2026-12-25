const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function getBeijingParts(value) {
  const date = toValidDate(value);
  if (!date) {
    return null;
  }
  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds()
  };
}

function getBeijingDateKey(value) {
  const parts = getBeijingParts(value);
  return parts ? parts.dateKey : null;
}

function formatBeijingTime(value) {
  const parts = getBeijingParts(value);
  if (!parts) {
    return '';
  }
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function formatBeijingDateTime(value) {
  const parts = getBeijingParts(value);
  if (!parts) {
    return '';
  }
  return `${parts.dateKey} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function formatBeijingDateLabel(value) {
  const parts = getBeijingParts(value);
  if (!parts) {
    return '';
  }
  return `${parts.month}月${parts.day}日 · ${WEEKDAY_NAMES[parts.weekday]}`;
}

function normalizeDateKey(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const raw = value.trim();
  if (!raw) {
    return null;
  }
  let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (!match) {
    match = raw.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  }
  if (!match) {
    match = raw.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/);
  }
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function getUtcDayNumber(dateKey) {
  const normalized = normalizeDateKey(dateKey);
  if (!normalized) {
    return null;
  }
  const parts = normalized.split('-').map(Number);
  return Date.UTC(parts[0], parts[1] - 1, parts[2]) / DAY_MS;
}

function addDaysToDateKey(dateKey, days) {
  const dayNumber = getUtcDayNumber(dateKey);
  if (dayNumber === null || !Number.isFinite(days)) {
    return null;
  }
  const shifted = new Date((dayNumber + days) * DAY_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

function getWeekdayFromDateKey(dateKey) {
  const dayNumber = getUtcDayNumber(dateKey);
  if (dayNumber === null) {
    return null;
  }
  return new Date(dayNumber * DAY_MS).getUTCDay();
}

// Bangumi weekday ids are 1 (Monday) through 7 (Sunday), matching the
// "air_weekday" field and weekday ids returned with /calendar.
function getDateKeyForWeekdayInWeek(weekStartDateKey, bangumiWeekdayId) {
  if (!Number.isInteger(bangumiWeekdayId) || bangumiWeekdayId < 1 || bangumiWeekdayId > 7) {
    return null;
  }
  return addDaysToDateKey(weekStartDateKey, bangumiWeekdayId - 1);
}

// Weeks in the calendar always start on Monday (00:00 Beijing time).
function getWeekStartDateKey(dateKey) {
  const weekday = getWeekdayFromDateKey(dateKey);
  if (weekday === null) {
    return null;
  }
  return addDaysToDateKey(dateKey, -((weekday + 6) % 7));
}

function getWeekDateKeys(dateKey) {
  const weekStart = getWeekStartDateKey(dateKey);
  if (!weekStart) {
    return [];
  }
  return Array.from({ length: 7 }, (_, index) => addDaysToDateKey(weekStart, index));
}

module.exports = {
  BEIJING_OFFSET_MS,
  addDaysToDateKey,
  formatBeijingDateLabel,
  formatBeijingDateTime,
  formatBeijingTime,
  getBeijingDateKey,
  getBeijingParts,
  getDateKeyForWeekdayInWeek,
  getUtcDayNumber,
  getWeekDateKeys,
  getWeekStartDateKey,
  getWeekdayFromDateKey,
  normalizeDateKey,
  toValidDate
};

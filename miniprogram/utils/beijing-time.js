const BEIJING_OFFSET_MINUTES = 8 * 60;
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' || value.length === 0) {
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

  const shifted = new Date(date.getTime() + BEIJING_OFFSET_MINUTES * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes()
  };
}

function formatBeijingDateTime(value) {
  const parts = getBeijingParts(value);
  if (!parts) {
    return '';
  }
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function formatBeijingDateLabel(value) {
  const parts = getBeijingParts(value);
  if (!parts) {
    return '';
  }
  return `${parts.month}月${parts.day}日 · ${WEEKDAY_NAMES[parts.weekday]}`;
}

module.exports = {
  formatBeijingDateLabel,
  formatBeijingDateTime,
  getBeijingParts
};

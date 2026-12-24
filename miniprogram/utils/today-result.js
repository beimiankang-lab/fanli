const { formatBeijingDateTime } = require('./beijing-time');

const DEFAULT_ERROR_MESSAGE = '没能获取今日放送，请稍后重试。';

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const id = item.id !== undefined && item.id !== null ? String(item.id) : '';
  if (!id) {
    return null;
  }
  const isTimeUnknown = item.isTimeUnknown === true || !textOrEmpty(item.timeText);
  return {
    id,
    subjectId: item.subjectId !== undefined && item.subjectId !== null ? String(item.subjectId) : '',
    subjectName: textOrEmpty(item.subjectName) || '未命名番剧',
    coverUrl: textOrEmpty(item.coverUrl),
    episodeLabel: textOrEmpty(item.episodeLabel) || '单集',
    timeText: isTimeUnknown ? '具体时刻未定' : textOrEmpty(item.timeText),
    isTimeUnknown
  };
}

function interpretTodayResult(result) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : DEFAULT_ERROR_MESSAGE;
    return { ok: false, message };
  }
  const data = result.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
    return { ok: false, message: '云端返回了无法识别的今日放送数据，请稍后重试。' };
  }
  const items = data.items.map(normalizeItem).filter(Boolean);
  const rawSync = data.sync && typeof data.sync === 'object' ? data.sync : {};
  const syncState = rawSync.status === 'ok' || rawSync.status === 'error' ? rawSync.status : 'never';
  const lastSuccessAt = textOrEmpty(rawSync.lastSuccessAt);
  const lastSuccessLabel = lastSuccessAt ? formatBeijingDateTime(lastSuccessAt) : '';
  const syncLabel = lastSuccessLabel ? `数据更新于 ${lastSuccessLabel}` : '尚未同步放送表';
  let syncNotice = '';
  if (syncState === 'error') {
    syncNotice = items.length > 0
      ? '最近一次同步失败，以下为上次可用的放送数据。'
      : '最近一次同步失败，暂时没有可显示的放送数据。';
  }
  return {
    ok: true,
    dateKey: textOrEmpty(data.dateKey),
    dateLabel: textOrEmpty(data.dateLabel),
    items,
    count: items.length,
    syncState,
    syncLabel,
    syncNotice
  };
}

module.exports = {
  interpretTodayResult
};

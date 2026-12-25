const { formatBeijingDateTime } = require('./beijing-time');

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeAiringItem(item) {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const id = item.id !== undefined && item.id !== null ? String(item.id) : '';
  if (!id) {
    return null;
  }
  const isTimeUnknown = item.isTimeUnknown === true || !textOrEmpty(item.timeText);
  const onsiteStatus = textOrEmpty(item.onsiteStatus);
  const onsiteLabel = textOrEmpty(item.onsiteLabel);
  const hasOnsite = Boolean(onsiteLabel) && (onsiteStatus === 'upcoming' || onsiteStatus === 'updated');
  return {
    id,
    subjectId: item.subjectId !== undefined && item.subjectId !== null ? String(item.subjectId) : '',
    subjectName: textOrEmpty(item.subjectName) || '未命名番剧',
    coverUrl: textOrEmpty(item.coverUrl),
    episodeLabel: textOrEmpty(item.episodeLabel) || '单集',
    timeText: isTimeUnknown ? '具体时刻未定' : textOrEmpty(item.timeText),
    isTimeUnknown,
    ...(hasOnsite ? { onsiteStatus, onsiteLabel } : {})
  };
}

function presentSync(rawSync, hasItems) {
  const raw = rawSync && typeof rawSync === 'object' ? rawSync : {};
  const syncState = raw.status === 'ok' || raw.status === 'error' ? raw.status : 'never';
  const lastSuccessAt = textOrEmpty(raw.lastSuccessAt);
  const lastSuccessLabel = lastSuccessAt ? formatBeijingDateTime(lastSuccessAt) : '';
  const syncLabel = lastSuccessLabel ? `数据更新于 ${lastSuccessLabel}` : '尚未同步放送表';
  let syncNotice = '';
  if (syncState === 'error') {
    syncNotice = hasItems
      ? '最近一次同步失败，以下为上次可用的放送数据。'
      : '最近一次同步失败，暂时没有可显示的放送数据。';
  }
  return { syncState, syncLabel, syncNotice };
}

module.exports = {
  normalizeAiringItem,
  presentSync
};

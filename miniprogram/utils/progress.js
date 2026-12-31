const MAX_WATCHED_WITHOUT_TOTAL = 9999;

function nonNegativeInteger(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= MAX_WATCHED_WITHOUT_TOTAL ? number : null;
}

function positiveInteger(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function sanitizeProgress(raw, fallbackTotal) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const total = positiveInteger(data.totalEpisodes) || positiveInteger(fallbackTotal);
  const rawWatched = nonNegativeInteger(data.watchedThrough);
  const watched = rawWatched === null
    ? 0
    : total !== null ? Math.min(rawWatched, total) : rawWatched;
  const isCompleted = total !== null && watched >= total;
  const canFinish = total !== null && watched < total;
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
    progressPercent: total !== null ? Math.min(100, Math.round((watched / total) * 100)) : 0,
    progressText,
    isCompleted,
    canFinish,
    canIncrement: total === null ? watched < MAX_WATCHED_WITHOUT_TOTAL : watched < total,
    canDecrement: watched > 0,
    nextEpisodeNumber: canFinish ? watched + 1 : null,
    remainingEpisodes: total !== null ? Math.max(total - watched, 0) : null
  };
}

function emptyProgress(fallbackTotal) {
  return sanitizeProgress({}, fallbackTotal);
}

module.exports = {
  MAX_WATCHED_WITHOUT_TOTAL,
  emptyProgress,
  nonNegativeInteger,
  sanitizeProgress
};

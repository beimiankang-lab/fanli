const { normalizeAiringItem, presentSync } = require('./airing-view');
const { normalizeFollowedSubjectIds } = require('./follows-result');

const DEFAULT_ERROR_MESSAGE = '没能获取今日放送，请稍后重试。';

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
  const items = data.items.map(normalizeAiringItem).filter(Boolean);
  const sync = presentSync(data.sync, items.length > 0);
  return {
    ok: true,
    dateKey: typeof data.dateKey === 'string' ? data.dateKey.trim() : '',
    dateLabel: typeof data.dateLabel === 'string' ? data.dateLabel.trim() : '',
    items,
    count: items.length,
    followedSubjectIds: normalizeFollowedSubjectIds(data.followedSubjectIds),
    ...sync
  };
}

module.exports = {
  interpretTodayResult
};

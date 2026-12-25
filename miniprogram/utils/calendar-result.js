const { normalizeAiringItem, presentSync } = require('./airing-view');
const { normalizeFollowedSubjectIds } = require('./follows-result');

const DEFAULT_ERROR_MESSAGE = '没能获取这一周的放送安排，请稍后重试。';

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function interpretWeekResult(result) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
      ? result.error.message.trim()
      : DEFAULT_ERROR_MESSAGE;
    return { ok: false, message };
  }
  const data = result.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.days) || data.days.length !== 7) {
    return { ok: false, message: '云端返回了无法识别的周日历数据，请稍后重试。' };
  }
  const weekStart = textOrEmpty(data.weekStart);
  const weekEnd = textOrEmpty(data.weekEnd);
  const prevWeekStart = textOrEmpty(data.prevWeekStart);
  const nextWeekStart = textOrEmpty(data.nextWeekStart);
  const todayKey = textOrEmpty(data.todayKey);
  if (!weekStart || !weekEnd || !prevWeekStart || !nextWeekStart) {
    return { ok: false, message: '云端返回了无法识别的周日历数据，请稍后重试。' };
  }

  const days = [];
  for (const rawDay of data.days) {
    if (!rawDay || typeof rawDay !== 'object') {
      return { ok: false, message: '云端返回了无法识别的周日历数据，请稍后重试。' };
    }
    const dateKey = textOrEmpty(rawDay.dateKey);
    if (!dateKey) {
      return { ok: false, message: '云端返回了无法识别的周日历数据，请稍后重试。' };
    }
    const items = Array.isArray(rawDay.items)
      ? rawDay.items.map(normalizeAiringItem).filter(Boolean)
      : [];
    days.push({
      dateKey,
      weekdayLabel: textOrEmpty(rawDay.weekdayLabel),
      dateLabel: textOrEmpty(rawDay.dateLabel),
      monthDay: textOrEmpty(rawDay.monthDay),
      isToday: rawDay.isToday === true && dateKey === todayKey,
      count: items.length,
      items
    });
  }

  const totalCount = days.reduce((sum, day) => sum + day.count, 0);
  const sync = presentSync(data.sync, totalCount > 0);
  return {
    ok: true,
    weekStart,
    weekEnd,
    prevWeekStart,
    nextWeekStart,
    todayKey,
    rangeLabel: textOrEmpty(data.rangeLabel) || '本周',
    days,
    totalCount,
    followedSubjectIds: normalizeFollowedSubjectIds(data.followedSubjectIds),
    isCurrentWeek: Boolean(todayKey) && todayKey >= weekStart && todayKey <= weekEnd,
    ...sync
  };
}

function describeEmptySelection(outcome, day) {
  if (day && Array.isArray(day.items) && day.items.length > 0) {
    return { title: '', copy: '' };
  }
  const totalCount = outcome && Number.isFinite(outcome.totalCount) ? outcome.totalCount : 0;
  if (outcome && outcome.followedOnly === true) {
    if (!outcome.hasFollows) {
      return {
        title: '还没有追的番',
        copy: '你还没有收藏任何番剧。可以关闭“只看我追的”查看全部，或去搜索找到想追的番。'
      };
    }
    if (totalCount === 0) {
      return {
        title: '这一周没有你追的番',
        copy: '已收藏的番这一周没有放送上新。可以切换到其他周，或关闭“只看我追的”查看全部连载番。'
      };
    }
    return {
      title: '这一天没有你追的番',
      copy: '可以点选其他日期，或关闭“只看我追的”查看全部连载番。'
    };
  }
  if (totalCount === 0) {
    if (outcome && outcome.syncState === 'never') {
      return {
        title: '还没有同步过放送表',
        copy: '放送数据尚未加载。请先部署 syncAiring 云函数并手动触发一次同步，再来这里看看。'
      };
    }
    return {
      title: '这一周暂时没有放送记录',
      copy: '放送表已读取，这一周没有安排。可以切换到其他周看看。'
    };
  }
  return {
    title: '这一天没有放送上新',
    copy: '可以点选其他日期，或切换到上一周、下一周看看。'
  };
}

module.exports = {
  interpretWeekResult,
  describeEmptySelection
};

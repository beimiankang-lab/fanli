const { normalizeAiringItem, presentSync } = require('./airing-view');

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
  const followedSeen = new Set();
  const followedSubjectIds = [];
  (Array.isArray(data.followedSubjectIds) ? data.followedSubjectIds : []).forEach((value) => {
    const text = typeof value === 'number' ? String(value) : textOrEmpty(value);
    if (/^[1-9]\d*$/.test(text) && !followedSeen.has(text)) {
      followedSeen.add(text);
      followedSubjectIds.push(text);
    }
  });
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
    followedSubjectIds,
    isCurrentWeek: Boolean(todayKey) && todayKey >= weekStart && todayKey <= weekEnd,
    ...sync
  };
}

function filterWeekDays(outcome, onlyFollowed) {
  const sourceDays = outcome && Array.isArray(outcome.days) ? outcome.days : [];
  const followedIds = outcome && Array.isArray(outcome.followedSubjectIds) ? outcome.followedSubjectIds : [];
  const followedSet = new Set(followedIds);
  const countFollowed = (days) => days.reduce((sum, day) => (
    sum + day.items.filter((item) => followedSet.has(item.subjectId)).length
  ), 0);
  if (onlyFollowed !== true) {
    return {
      days: sourceDays,
      totalCount: outcome && Number.isFinite(outcome.totalCount) ? outcome.totalCount : 0,
      followedWeekCount: countFollowed(sourceDays)
    };
  }
  const days = sourceDays.map((day) => {
    const items = day.items.filter((item) => followedSet.has(item.subjectId));
    return { ...day, items, count: items.length };
  });
  const totalCount = days.reduce((sum, day) => sum + day.count, 0);
  return { days, totalCount, followedWeekCount: totalCount };
}

function describeEmptySelection(outcome, day, extra) {
  if (day && Array.isArray(day.items) && day.items.length > 0) {
    return { title: '', copy: '' };
  }
  const totalCount = outcome && Number.isFinite(outcome.totalCount) ? outcome.totalCount : 0;
  const options = extra && typeof extra === 'object' ? extra : {};
  if (options.onlyFollowed === true) {
    if (options.hasFollowed !== true) {
      return {
        title: '还没有追番',
        copy: '在番剧详情里点“收藏这部番”，就能只看自己追的放送。'
      };
    }
    if (totalCount === 0) {
      if (outcome && outcome.syncState === 'never') {
        return {
          title: '还没有同步过放送表',
          copy: '放送数据尚未加载。请确认 syncAiring 云函数已部署并同步过快照，稍后再来看看。'
        };
      }
      return {
        title: '这一周暂时没有放送记录',
        copy: '放送表已读取，这一周没有安排。可以切换到其他周看看。'
      };
    }
    if (options.followedWeekCount === 0) {
      return {
        title: '这一周没有你追的番',
        copy: '你收藏的番本周没有放送上新，切回“全部”看看其他番吧。'
      };
    }
    return {
      title: '这一天没有你追的番',
      copy: '可以点选其他日期，或切回“全部”看看当天的放送。'
    };
  }
  if (totalCount === 0) {
    if (outcome && outcome.syncState === 'never') {
      return {
        title: '还没有同步过放送表',
        copy: '放送数据尚未加载。请确认 syncAiring 云函数已部署并同步过快照，稍后再来看看。'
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
  describeEmptySelection,
  filterWeekDays
};

const { interpretWeekResult, describeEmptySelection } = require('../../utils/calendar-result');
const {
  describeAiringFilter,
  filterWeekDays,
  normalizeFollowedSubjectIds
} = require('../../utils/follows-result');

const CLOUD_ERROR_MESSAGE = '未能连接云端获取周日历。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';

function clampIndex(index, days) {
  const max = days.length - 1;
  if (!Number.isInteger(index) || max < 0) {
    return 0;
  }
  return Math.min(Math.max(index, 0), max);
}

function getInitialIndex(days) {
  const todayIndex = days.findIndex((day) => day.isToday === true);
  return todayIndex >= 0 ? todayIndex : 0;
}

Page({
  data: {
    status: 'loading',
    days: [],
    selectedIndex: 0,
    selectedDateKey: '',
    selectedWeekdayLabel: '',
    selectedDateLabel: '',
    selectedCount: 0,
    selectedItems: [],
    weekRangeLabel: '',
    weekCount: 0,
    followedOnly: false,
    hasFollows: false,
    filterDescription: '',
    todayKey: '',
    isCurrentWeek: false,
    syncState: 'never',
    syncLabel: '',
    syncNotice: '',
    errorMessage: '',
    emptyTitle: '',
    emptyCopy: '',
    prevWeekStart: '',
    nextWeekStart: ''
  },

  onShow() {
    this.loadWeek({});
  },

  loadWeek(request) {
    const params = request || {};
    const requestedWeekStart = typeof params.weekStart === 'string' ? params.weekStart : '';
    const previousIndex = typeof params.selectedIndex === 'number' ? params.selectedIndex : 0;
    this._requestId = (this._requestId || 0) + 1;
    const requestId = this._requestId;
    this._lastRequest = { weekStart: requestedWeekStart, selectedIndex: previousIndex };

    this.setData({ status: 'loading', errorMessage: '' });
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.showError('当前微信版本不支持云开发，请升级微信开发者工具或微信客户端后重试。', requestId);
      return;
    }

    const event = { action: 'getWeek' };
    if (requestedWeekStart) {
      event.weekStart = requestedWeekStart;
    }
    return wx.cloud.callFunction({ name: 'api', data: event }).then((response) => {
      if (requestId !== this._requestId) {
        return;
      }
      const outcome = interpretWeekResult(response && response.result);
      if (!outcome.ok) {
        this.showError(outcome.message, requestId);
        return;
      }
      const selectedIndex = requestedWeekStart
        ? clampIndex(previousIndex, outcome.days)
        : getInitialIndex(outcome.days);
      this.applyWeek(outcome, selectedIndex);
    }).catch((error) => {
      if (requestId !== this._requestId) {
        return;
      }
      console.error('[calendar] 读取周日历失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
    });
  },

  applyWeek(outcome, selectedIndex) {
    this._allWeek = outcome;
    this._followedIds = normalizeFollowedSubjectIds(outcome.followedSubjectIds);
    this.renderWeek(selectedIndex, this.data.followedOnly === true);
  },

  renderWeek(selectedIndex, followedOnly) {
    const outcome = this._allWeek;
    if (!outcome) {
      return;
    }
    const filteredOnly = followedOnly === true;
    const followedIds = Array.isArray(this._followedIds) ? this._followedIds : [];
    const hasFollows = followedIds.length > 0;
    const days = filterWeekDays(outcome.days, followedIds, filteredOnly);
    const totalCount = days.reduce((sum, day) => sum + day.count, 0);
    const index = clampIndex(selectedIndex, days);
    const day = days[index];
    const empty = describeEmptySelection({
      totalCount,
      syncState: outcome.syncState,
      followedOnly: filteredOnly,
      hasFollows
    }, day);
    this.setData({
      status: 'ready',
      days,
      selectedIndex: index,
      selectedDateKey: day.dateKey,
      selectedWeekdayLabel: day.weekdayLabel,
      selectedDateLabel: day.dateLabel,
      selectedCount: day.count,
      selectedItems: day.items,
      weekRangeLabel: outcome.rangeLabel,
      weekCount: totalCount,
      followedOnly: filteredOnly,
      hasFollows,
      filterDescription: describeAiringFilter(filteredOnly, hasFollows),
      todayKey: outcome.todayKey,
      isCurrentWeek: outcome.isCurrentWeek,
      syncState: outcome.syncState,
      syncLabel: outcome.syncLabel,
      syncNotice: outcome.syncNotice,
      errorMessage: '',
      emptyTitle: empty.title,
      emptyCopy: empty.copy,
      prevWeekStart: outcome.prevWeekStart,
      nextWeekStart: outcome.nextWeekStart
    });
  },

  showError(message, requestId) {
    if (requestId !== undefined && requestId !== this._requestId) {
      return;
    }
    this._allWeek = null;
    this._followedIds = [];
    this.setData({
      status: 'error',
      days: [],
      selectedCount: 0,
      selectedItems: [],
      hasFollows: false,
      filterDescription: '',
      syncNotice: '',
      errorMessage: message
    });
  },

  retryLoad() {
    this.loadWeek(this._lastRequest || {});
  },

  toggleFollowedOnly() {
    if (this.data.status !== 'ready' || !this._allWeek) {
      return;
    }
    this.renderWeek(this.data.selectedIndex, !this.data.followedOnly);
  },

  clearFollowedOnly() {
    if (this.data.status !== 'ready' || !this._allWeek || !this.data.followedOnly) {
      return;
    }
    this.renderWeek(this.data.selectedIndex, false);
  },

  handlePrevWeek() {
    if (this.data.status !== 'ready' || !this.data.prevWeekStart) {
      return;
    }
    this.loadWeek({
      weekStart: this.data.prevWeekStart,
      selectedIndex: this.data.selectedIndex
    });
  },

  handleNextWeek() {
    if (this.data.status !== 'ready' || !this.data.nextWeekStart) {
      return;
    }
    this.loadWeek({
      weekStart: this.data.nextWeekStart,
      selectedIndex: this.data.selectedIndex
    });
  },

  handleSelectDay(event) {
    if (this.data.status !== 'ready') {
      return;
    }
    const dataset = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset
      : {};
    const index = Number(dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= this.data.days.length) {
      return;
    }
    const day = this.data.days[index];
    const empty = describeEmptySelection({
      totalCount: this.data.weekCount,
      syncState: this.data.syncState,
      followedOnly: this.data.followedOnly,
      hasFollows: this.data.hasFollows
    }, day);
    this.setData({
      selectedIndex: index,
      selectedDateKey: day.dateKey,
      selectedWeekdayLabel: day.weekdayLabel,
      selectedDateLabel: day.dateLabel,
      selectedCount: day.count,
      selectedItems: day.items,
      emptyTitle: empty.title,
      emptyCopy: empty.copy
    });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/index' });
  },

  goDetail(event) {
    const dataset = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset
      : {};
    const subjectId = typeof dataset.subjectId === 'string' ? dataset.subjectId : '';
    if (!subjectId) {
      return;
    }
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(subjectId)}` });
  }
});

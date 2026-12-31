const {
  interpretWeekResult,
  describeEmptySelection,
  filterWeekDays
} = require('../../utils/calendar-result');

const CLOUD_ERROR_MESSAGE = '未能连接云端获取新番放送表。请确认云环境 ID 与 api 已部署，然后重试。';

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

function buildWeekView(outcome, selectedIndex, onlyFollowed) {
  const filtered = filterWeekDays(outcome, onlyFollowed === true);
  const days = filtered.days;
  const index = clampIndex(selectedIndex, days);
  const day = days[index];
  const empty = describeEmptySelection({
    totalCount: outcome.totalCount,
    syncState: outcome.syncState
  }, day, {
    onlyFollowed: onlyFollowed === true,
    followedWeekCount: filtered.followedWeekCount,
    hasFollowed: (outcome.followedSubjectIds || []).length > 0
  });
  return { days, index, day, empty, totalCount: filtered.totalCount, followedWeekCount: filtered.followedWeekCount };
}

function viewData(view, onlyFollowed, outcome) {
  return {
    days: view.days,
    selectedIndex: view.index,
    selectedDateKey: view.day.dateKey,
    selectedWeekdayLabel: view.day.weekdayLabel,
    selectedDateLabel: view.day.dateLabel,
    selectedCount: view.day.count,
    selectedItems: view.day.items,
    weekCount: view.totalCount,
    followedWeekCount: view.followedWeekCount,
    hasFollowed: (outcome.followedSubjectIds || []).length > 0,
    filterFollowed: onlyFollowed === true,
    errorMessage: '',
    emptyTitle: view.empty.title,
    emptyCopy: view.empty.copy
  };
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
    followedWeekCount: 0,
    hasFollowed: false,
    filterFollowed: false,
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
      this.applyWeek(outcome, selectedIndex, this.data.filterFollowed === true);
    }).catch((error) => {
      if (requestId !== this._requestId) {
        return;
      }
      console.error('[calendar] 读取新番放送表失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
    });
  },

  applyWeek(outcome, selectedIndex, onlyFollowed) {
    this._allWeek = outcome;
    const filter = onlyFollowed === true;
    const view = buildWeekView(outcome, selectedIndex, filter);
    this.setData({
      status: 'ready',
      weekRangeLabel: outcome.rangeLabel,
      todayKey: outcome.todayKey,
      isCurrentWeek: outcome.isCurrentWeek,
      syncState: outcome.syncState,
      syncLabel: outcome.syncLabel,
      syncNotice: outcome.syncNotice,
      prevWeekStart: outcome.prevWeekStart,
      nextWeekStart: outcome.nextWeekStart,
      ...viewData(view, filter, outcome)
    });
  },

  showError(message, requestId) {
    if (requestId !== undefined && requestId !== this._requestId) {
      return;
    }
    this._allWeek = null;
    this._weekView = null;
    this.setData({
      status: 'error',
      days: [],
      selectedCount: 0,
      selectedItems: [],
      followedWeekCount: 0,
      hasFollowed: false,
      syncNotice: '',
      errorMessage: message
    });
  },

  retryLoad() {
    this.loadWeek(this._lastRequest || {});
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
    if (this.data.status !== 'ready' || !this._allWeek) {
      return;
    }
    const dataset = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset
      : {};
    const index = Number(dataset.index);
    const days = this._allWeek.days || [];
    if (!Number.isInteger(index) || index < 0 || index >= days.length) {
      return;
    }
    const view = buildWeekView(this._allWeek, index, this.data.filterFollowed === true);
    this._weekView = view;
    this.setData(viewData(view, this.data.filterFollowed === true, this._allWeek));
  },

  toggleFollowedFilter() {
    if (this.data.status !== 'ready' || !this._allWeek) {
      return;
    }
    const next = this.data.filterFollowed !== true;
    const view = buildWeekView(this._allWeek, this.data.selectedIndex, next);
    this._weekView = view;
    this.setData(viewData(view, next, this._allWeek));
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/index' });
  },

  goSeason() {
    wx.navigateTo({ url: '/pages/season/index' });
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

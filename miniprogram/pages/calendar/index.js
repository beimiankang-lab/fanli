const { interpretWeekResult, describeEmptySelection } = require('../../utils/calendar-result');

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
      console.error('[calendar] 读取新番放送表失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
    });
  },

  applyWeek(outcome, selectedIndex) {
    this._allWeek = outcome;
    const days = outcome.days;
    const index = clampIndex(selectedIndex, days);
    const day = days[index];
    const empty = describeEmptySelection({
      totalCount: outcome.totalCount,
      syncState: outcome.syncState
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
      weekCount: outcome.totalCount,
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
    this.setData({
      status: 'error',
      days: [],
      selectedCount: 0,
      selectedItems: [],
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
    const day = days[index];
    const empty = describeEmptySelection({
      totalCount: this._allWeek.totalCount,
      syncState: this._allWeek.syncState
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

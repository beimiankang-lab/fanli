const config = require('../../config');
const { formatBeijingDateLabel } = require('../../utils/beijing-time');
const { interpretTodayResult } = require('../../utils/today-result');
const {
  describeAiringFilter,
  filterAiringRows
} = require('../../utils/follows-result');

const CLOUD_ERROR_MESSAGE = '未能连接云端获取今日放送。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';

Page({
  data: {
    brand: config.brand,
    dateLabel: '',
    status: 'loading',
    items: [],
    count: 0,
    followedOnly: false,
    hasFollows: false,
    filterDescription: '',
    syncState: 'never',
    syncLabel: '',
    syncNotice: '',
    errorMessage: ''
  },

  onShow() {
    this.loadToday();
  },

  loadToday() {
    const dateLabel = formatBeijingDateLabel(new Date());
    this.setData({
      status: 'loading',
      dateLabel,
      errorMessage: ''
    });

    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.showError('当前微信版本不支持云开发，请升级微信开发者工具或微信客户端后重试。');
      return;
    }

    return wx.cloud.callFunction({
      name: 'api',
      data: { action: 'getToday' }
    }).then((response) => {
      const outcome = interpretTodayResult(response && response.result);
      if (!outcome.ok) {
        this.showError(outcome.message);
        return;
      }
      this._allItems = outcome.items.slice();
      this._followedIds = outcome.followedSubjectIds.slice();
      const followedOnly = this.data.followedOnly === true;
      const hasFollows = this._followedIds.length > 0;
      const items = filterAiringRows(this._allItems, this._followedIds, followedOnly);
      this.setData({
        status: 'ready',
        dateLabel: outcome.dateLabel || dateLabel,
        items,
        count: items.length,
        followedOnly,
        hasFollows,
        filterDescription: describeAiringFilter(followedOnly, hasFollows),
        syncState: outcome.syncState,
        syncLabel: outcome.syncLabel,
        syncNotice: outcome.syncNotice,
        errorMessage: ''
      });
    }).catch((error) => {
      console.error('[today] 读取今日放送失败', error);
      this.showError(CLOUD_ERROR_MESSAGE);
    });
  },

  showError(message) {
    this._allItems = [];
    this._followedIds = [];
    this.setData({
      status: 'error',
      items: [],
      count: 0,
      hasFollows: false,
      filterDescription: '',
      syncNotice: '',
      errorMessage: message
    });
  },

  retryLoad() {
    this.loadToday();
  },

  applyVisibleItems(followedOnly) {
    const allItems = Array.isArray(this._allItems) ? this._allItems : [];
    const followedIds = Array.isArray(this._followedIds) ? this._followedIds : [];
    const filteredOnly = followedOnly === true;
    const hasFollows = followedIds.length > 0;
    const items = filterAiringRows(allItems, followedIds, filteredOnly);
    this.setData({
      followedOnly: filteredOnly,
      hasFollows,
      filterDescription: describeAiringFilter(filteredOnly, hasFollows),
      items,
      count: items.length
    });
  },

  toggleFollowedOnly() {
    if (this.data.status !== 'ready') {
      return;
    }
    this.applyVisibleItems(!this.data.followedOnly);
  },

  clearFollowedOnly() {
    if (this.data.status !== 'ready' || !this.data.followedOnly) {
      return;
    }
    this.applyVisibleItems(false);
  },

  goCalendar() {
    wx.switchTab({ url: '/pages/calendar/index' });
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

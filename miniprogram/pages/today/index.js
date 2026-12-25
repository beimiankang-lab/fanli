const config = require('../../config');
const { formatBeijingDateLabel } = require('../../utils/beijing-time');
const { interpretTodayResult } = require('../../utils/today-result');

const CLOUD_ERROR_MESSAGE = '未能连接云端获取今日放送。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';

Page({
  data: {
    brand: config.brand,
    dateLabel: '',
    status: 'loading',
    items: [],
    count: 0,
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
      this.setData({
        status: 'ready',
        dateLabel: outcome.dateLabel || dateLabel,
        items: outcome.items,
        count: outcome.count,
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
    this.setData({
      status: 'error',
      items: [],
      count: 0,
      syncNotice: '',
      errorMessage: message
    });
  },

  retryLoad() {
    this.loadToday();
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

const { interpretNewsResult } = require('../../utils/news-result');

const CLOUD_ERROR_MESSAGE = '资讯暂时没有响应，请确认云环境 ID 与 api 已部署，然后重试。';

Page({
  data: {
    status: 'loading',
    items: [],
    count: 0,
    sourceLabel: '',
    fetchedAtLabel: '',
    errorMessage: ''
  },

  onShow() {
    this.loadNews();
  },

  loadNews() {
    const requestId = (this._requestId || 0) + 1;
    this._requestId = requestId;
    this.setData({ status: 'loading', errorMessage: '' });

    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.showError('当前微信版本不支持云开发，请升级微信开发者工具或微信客户端后重试。', requestId);
      return;
    }

    return wx.cloud.callFunction({
      name: 'api',
      data: { action: 'getNews' }
    }).then((response) => {
      if (requestId !== this._requestId) {
        return;
      }
      const outcome = interpretNewsResult(response && response.result);
      if (!outcome.ok) {
        this.showError(outcome.message, requestId);
        return;
      }
      this.setData({
        status: 'ready',
        items: outcome.items,
        count: outcome.count,
        sourceLabel: outcome.sourceLabel,
        fetchedAtLabel: outcome.fetchedAtLabel,
        errorMessage: ''
      });
    }).catch((error) => {
      if (requestId !== this._requestId) {
        return;
      }
      console.error('[news] 读取动漫资讯失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
    });
  },

  showError(message, requestId) {
    if (requestId !== undefined && requestId !== this._requestId) {
      return;
    }
    this.setData({
      status: 'error',
      items: [],
      count: 0,
      errorMessage: message
    });
  },

  retryLoad() {
    this.loadNews();
  },

  refreshNews() {
    this.loadNews();
  },

  handleCopyLink(event) {
    const dataset = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset
      : {};
    const url = typeof dataset.url === 'string' ? dataset.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) {
      return;
    }
    wx.setClipboardData({
      data: url,
      success: () => {
        wx.showToast({ title: '原文链接已复制', icon: 'none' });
      },
      fail: () => {
        wx.showToast({ title: '复制失败，请重试', icon: 'none' });
      }
    });
  }
});

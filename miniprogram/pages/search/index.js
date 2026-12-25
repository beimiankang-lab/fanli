const { interpretSearchResult } = require('../../utils/search-result');

const CLOUD_ERROR_MESSAGE = '搜索暂时没有响应。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';
const EMPTY_KEYWORD_MESSAGE = '请输入关键词后再搜索。';

Page({
  data: {
    keyword: '',
    submittedKeyword: '',
    status: 'idle',
    items: [],
    count: 0,
    loadingRows: [1, 2, 3],
    noticeMessage: '',
    errorMessage: ''
  },

  handleInput(event) {
    const value = event && event.detail && typeof event.detail.value === 'string'
      ? event.detail.value
      : '';
    this.setData({
      keyword: value,
      noticeMessage: ''
    });
  },

  handleSubmit() {
    this.startSearch(this.data.keyword);
  },

  retrySearch() {
    this.startSearch(this.data.submittedKeyword || this.data.keyword);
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
  },

  startSearch(rawKeyword) {
    const keyword = typeof rawKeyword === 'string' ? rawKeyword.trim() : '';
    if (!keyword) {
      this.setData({ noticeMessage: EMPTY_KEYWORD_MESSAGE });
      return;
    }
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.setData({
        status: 'error',
        items: [],
        count: 0,
        errorMessage: CLOUD_ERROR_MESSAGE
      });
      return;
    }
    const requestId = (this._searchRequestId || 0) + 1;
    this._searchRequestId = requestId;
    this.setData({
      status: 'loading',
      submittedKeyword: keyword,
      items: [],
      count: 0,
      noticeMessage: '',
      errorMessage: ''
    });
    wx.cloud.callFunction({
      name: 'api',
      data: { action: 'search', keyword }
    }).then((response) => {
      if (this._searchRequestId !== requestId) {
        return;
      }
      const outcome = interpretSearchResult(response && response.result);
      if (!outcome.ok) {
        this.setData({
          status: 'error',
          items: [],
          count: 0,
          errorMessage: outcome.message
        });
        return;
      }
      this.setData({
        status: 'ready',
        items: outcome.items,
        count: outcome.count,
        errorMessage: ''
      });
    }).catch((error) => {
      if (this._searchRequestId !== requestId) {
        return;
      }
      if (typeof console !== 'undefined' && console.error) {
        console.error('[search] 搜索番剧失败', error);
      }
      this.setData({
        status: 'error',
        items: [],
        count: 0,
        errorMessage: CLOUD_ERROR_MESSAGE
      });
    });
  }
});

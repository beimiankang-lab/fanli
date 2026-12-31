const {
  WEEKDAYS,
  describeSeasonEmpty,
  filterSeasonItems,
  interpretSeasonIndexResult
} = require('../../utils/season-result');

const CLOUD_ERROR_MESSAGE = '未能连接云端获取季度新番。请确认云环境 ID 与 api 已部署，然后重试。';
const WEEKDAY_OPTIONS = [{ value: 0, label: '全部' }].concat(WEEKDAYS);

Page({
  data: {
    status: 'loading',
    errorMessage: '',
    currentQuarter: '',
    nextQuarter: '',
    currentQuarterLabel: '',
    nextQuarterLabel: '',
    quarterOptions: [],
    weekdayOptions: WEEKDAY_OPTIONS,
    genreOptions: [{ value: '', label: '全部类型' }],
    quarter: '',
    weekday: 0,
    genre: '',
    items: [],
    itemCount: 0,
    quarterLabel: '',
    selectionSummary: '',
    filtersActive: false,
    emptyTitle: '',
    emptyCopy: ''
  },

  onLoad() {
    this.loadSeason();
  },

  loadSeason() {
    this._requestId = (this._requestId || 0) + 1;
    const requestId = this._requestId;
    this.setData({ status: 'loading', errorMessage: '' });
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.showError('当前微信版本不支持云开发，请升级微信或开发者工具后重试。', requestId);
      return;
    }
    let request;
    try {
      request = wx.cloud.callFunction({ name: 'api', data: { action: 'getSeasonIndex' } });
    } catch (error) {
      console.error('[season] 读取季度新番失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
      return;
    }
    return Promise.resolve(request).then((response) => {
      if (requestId !== this._requestId) {
        return;
      }
      const outcome = interpretSeasonIndexResult(response && response.result);
      if (!outcome.ok) {
        this.showError(outcome.message, requestId);
        return;
      }
      this.applyIndex(outcome);
    }).catch((error) => {
      if (requestId !== this._requestId) {
        return;
      }
      console.error('[season] 读取季度新番失败', error);
      this.showError(CLOUD_ERROR_MESSAGE, requestId);
    });
  },

  showError(message, requestId) {
    if (requestId !== undefined && requestId !== this._requestId) {
      return;
    }
    this._index = null;
    this.setData({
      status: 'error',
      errorMessage: message,
      items: [],
      itemCount: 0
    });
  },

  applyIndex(index) {
    this._index = index;
    const quarterOptions = index.quarters.map((quarter) => ({
      ...quarter,
      badgeText: quarter.isCurrentSeason ? '本季' : (quarter.isNextSeason ? '下季' : '')
    }));
    const preferred = [index.currentQuarter, index.nextQuarter].find((key) => (
      quarterOptions.some((quarter) => quarter.key === key)
    )) || (quarterOptions[0] ? quarterOptions[0].key : '');
    const view = this.selectView(index, preferred, 0, '');
    this.setData({
      status: 'ready',
      errorMessage: '',
      currentQuarter: index.currentQuarter,
      nextQuarter: index.nextQuarter,
      currentQuarterLabel: index.currentQuarterLabel,
      nextQuarterLabel: index.nextQuarterLabel,
      quarterOptions,
      ...view
    });
  },

  selectView(index, quarter, weekday, genre) {
    const selection = filterSeasonItems(index, { quarter, weekday, genre });
    const genreOptions = [{ value: '', label: '全部类型' }].concat(
      selection.genres.map((value) => ({ value, label: value }))
    );
    const quarterInfo = index.quarters.find((entry) => entry.key === selection.quarter);
    const weekdayInfo = WEEKDAY_OPTIONS.find((entry) => entry.value === selection.weekday) || WEEKDAY_OPTIONS[0];
    const empty = describeSeasonEmpty(selection, index.items.length > 0);
    return {
      quarter: selection.quarter,
      weekday: selection.weekday,
      genre: selection.genre,
      genreOptions,
      items: selection.items,
      itemCount: selection.items.length,
      quarterLabel: quarterInfo ? quarterInfo.label : '',
      selectionSummary: `${weekdayInfo.label} · ${selection.genre || '全部类型'}`,
      filtersActive: selection.weekday !== 0 || selection.genre !== '',
      emptyTitle: empty.title,
      emptyCopy: empty.copy
    };
  },

  applySelection(quarter, weekday, genre) {
    if (!this._index) {
      return;
    }
    this.setData(this.selectView(this._index, quarter, weekday, genre));
  },

  handleSelectQuarter(event) {
    const quarter = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.key
      : '';
    if (!quarter) {
      return;
    }
    this.applySelection(quarter, this.data.weekday, this.data.genre);
  },

  handleSelectWeekday(event) {
    const weekday = Number(event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.value
      : 0);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 7) {
      return;
    }
    this.applySelection(this.data.quarter, weekday, this.data.genre);
  },

  handleSelectGenre(event) {
    const genre = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.value
      : '';
    this.applySelection(this.data.quarter, this.data.weekday, typeof genre === 'string' ? genre : '');
  },

  clearSeasonFilters() {
    this.applySelection(this.data.quarter, 0, '');
  },

  retryLoad() {
    this.loadSeason();
  },

  goDetail(event) {
    const subjectId = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.subjectId
      : '';
    if (!subjectId) {
      return;
    }
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(subjectId)}` });
  }
});

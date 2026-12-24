const config = require('../../config');
const { formatBeijingDateLabel } = require('../../utils/beijing-time');

Page({
  data: {
    brand: config.brand,
    dateLabel: ''
  },

  onShow() {
    const dateLabel = formatBeijingDateLabel(new Date());
    if (dateLabel !== this.data.dateLabel) {
      this.setData({ dateLabel });
    }
  },

  goCalendar() {
    wx.switchTab({ url: '/pages/calendar/index' });
  }
});

const config = require('./config');

App({
  onLaunch() {
    if (!wx.cloud) {
      console.warn('[fanli] 当前基础库不支持云开发，请升级微信或开发者工具。');
      return;
    }

    const options = { traceUser: false };
    if (config.cloudEnvId) {
      options.env = config.cloudEnvId;
    }

    try {
      wx.cloud.init(options);
    } catch (error) {
      console.error('[fanli] 云开发初始化失败', error);
    }
  }
});

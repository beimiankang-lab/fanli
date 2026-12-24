const config = require('../../config');
const { interpretHandshakeResult } = require('../../utils/handshake-result');

const CLOUD_VIEWS = {
  idle: {
    statusLabel: '未检测',
    cloudMessage: '点一下按钮，确认小程序能连上云函数与云数据库。',
    buttonLabel: '测试云端连接',
    isLoading: false
  },
  loading: {
    statusLabel: '连接中',
    cloudMessage: '正在向云函数打一次招呼。',
    buttonLabel: '正在连接…',
    isLoading: true
  },
  success: {
    statusLabel: '已连接',
    cloudMessage: '小程序、云函数和云数据库已经连通。',
    buttonLabel: '再次握手',
    isLoading: false
  },
  error: {
    statusLabel: '连接失败',
    cloudMessage: '暂时无法连接云端，请稍后重试。',
    buttonLabel: '重新连接',
    isLoading: false
  }
};

function cloudView(status, extra) {
  return Object.assign(
    { cloudStatus: status, handshakeAt: '' },
    CLOUD_VIEWS[status],
    extra || {}
  );
}

Page({
  data: Object.assign(
    { brand: config.brand },
    cloudView('idle')
  ),

  onCloudHandshake() {
    if (this.data.isLoading) {
      return;
    }

    if (!wx.cloud) {
      this.showCloudError('当前微信版本不支持云开发，请升级微信或开发者工具。');
      return;
    }

    this.setData(cloudView('loading'));

    wx.cloud.callFunction({
      name: 'api',
      data: { action: 'handshake' }
    }).then((res) => {
      const outcome = interpretHandshakeResult(res && res.result);
      if (!outcome.ok) {
        this.showCloudError(outcome.message);
        return;
      }

      this.setData(cloudView('success', { handshakeAt: outcome.handshakeAt }));
    }).catch((error) => {
      console.error('[fanli] 云端握手失败', error);
      this.showCloudError('未能连上云端。请确认已填好云环境 ID、已部署 api 云函数，并在开发者工具里选中了正确的云环境。');
    });
  },

  showCloudError(message) {
    this.setData(cloudView('error', { cloudMessage: message }));
  }
});

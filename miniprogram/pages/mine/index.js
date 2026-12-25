const config = require('../../config');
const { interpretHandshakeResult } = require('../../utils/handshake-result');
const {
  FALLBACK_MUTATION_MESSAGE,
  interpretFollowsResult,
  interpretFollowMutationResult
} = require('../../utils/follows-result');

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
    {
      brand: config.brand,
      followsStatus: 'loading',
      followsItems: [],
      followsCount: 0,
      followsMessage: '',
      unfollowBusyId: '',
      unfollowMessage: ''
    },
    cloudView('idle')
  ),

  onShow() {
    this.loadFollows();
  },

  loadFollows() {
    const requestId = (this._followsRequestId || 0) + 1;
    this._followsRequestId = requestId;
    this.setData({
      followsStatus: 'loading',
      followsMessage: '',
      unfollowBusyId: '',
      unfollowMessage: ''
    });

    if (!wx.cloud) {
      this.showFollowsError('当前微信版本不支持云开发，请升级微信或开发者工具。');
      return;
    }

    wx.cloud.callFunction({
      name: 'api',
      data: { action: 'getFollows' }
    }).then((res) => {
      if (requestId !== this._followsRequestId) {
        return;
      }
      const outcome = interpretFollowsResult(res && res.result);
      if (!outcome.ok) {
        this.showFollowsError(outcome.message);
        return;
      }
      this.setData({
        followsStatus: 'ready',
        followsItems: outcome.items,
        followsCount: outcome.count,
        followsMessage: ''
      });
    }).catch((error) => {
      if (requestId !== this._followsRequestId) {
        return;
      }
      console.error('[fanli] 读取追番失败', error);
      this.showFollowsError('追番列表暂时没有响应，请确认云环境 ID 与 api 已部署，然后重试。');
    });
  },

  showFollowsError(message) {
    this.setData({
      followsStatus: 'error',
      followsItems: [],
      followsCount: 0,
      followsMessage: message
    });
  },

  retryFollows() {
    this.loadFollows();
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/search/index' });
  },

  goDetail(event) {
    const subjectId = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.subjectId
      : '';
    if (!subjectId) {
      return;
    }
    wx.navigateTo({ url: `/pages/detail/index?id=${encodeURIComponent(subjectId)}` });
  },

  handleUnfollow(event) {
    const subjectId = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.subjectId
      : '';
    if (!subjectId || this.data.unfollowBusyId) {
      return;
    }
    if (!wx.cloud) {
      this.setData({ unfollowMessage: '当前微信版本不支持云开发，请升级微信或开发者工具。' });
      return;
    }

    const requestId = this._followsRequestId || 0;
    this.setData({ unfollowBusyId: subjectId, unfollowMessage: '' });
    wx.cloud.callFunction({
      name: 'api',
      data: { action: 'unfollow', subjectId }
    }).then((res) => {
      if (requestId !== this._followsRequestId) {
        return;
      }
      const outcome = interpretFollowMutationResult(res && res.result);
      if (!outcome.ok || outcome.followed) {
        this.setData({
          unfollowBusyId: '',
          unfollowMessage: outcome.ok ? FALLBACK_MUTATION_MESSAGE : outcome.message
        });
        return;
      }
      const followsItems = this.data.followsItems.filter((item) => item.subjectId !== subjectId);
      this.setData({
        followsItems,
        followsCount: followsItems.length,
        unfollowBusyId: '',
        unfollowMessage: ''
      });
    }).catch((error) => {
      if (requestId !== this._followsRequestId) {
        return;
      }
      console.error('[fanli] 取消收藏失败', error);
      this.setData({
        unfollowBusyId: '',
        unfollowMessage: '暂时没能取消收藏，请稍后重试。'
      });
    });
  },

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

const config = require('../../config');
const { interpretHandshakeResult } = require('../../utils/handshake-result');
const {
  FALLBACK_MUTATION_MESSAGE,
  interpretFollowsResult,
  interpretFollowMutationResult
} = require('../../utils/follows-result');
const {
  FALLBACK_AUTHORIZATION_MESSAGE,
  FALLBACK_REMINDER_MESSAGE,
  getConfiguredTemplateId,
  interpretAuthorizationResult,
  interpretQuotaResult,
  interpretReminderMutationResult,
  requestTemplateAuthorization
} = require('../../utils/reminder-result');

const CLOUD_QUOTA_ERROR_MESSAGE = '没能读取提醒额度，请确认云环境 ID 与 api 已部署，然后重试。';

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

function callSetReminder(subjectId, remind) {
  return Promise.resolve().then(() => wx.cloud.callFunction({
    name: 'api',
    data: { action: 'setReminder', subjectId, remind }
  }));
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
      unfollowMessage: '',
      reminderBusyId: '',
      reminderMessage: '',
      quotaStatus: 'loading',
      quotaConfigured: false,
      quotaTemplateId: '',
      quotaGranted: 0,
      quotaConsumed: 0,
      quotaRemaining: 0,
      quotaInvalid: false,
      quotaMessage: '',
      renewBusy: false,
      renewMessage: ''
    },
    cloudView('idle')
  ),

  onShow() {
    this.loadFollows();
    this.loadQuota();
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

  loadQuota() {
    const requestId = (this._quotaRequestId || 0) + 1;
    this._quotaRequestId = requestId;
    this.setData({
      quotaStatus: 'loading',
      quotaInvalid: false,
      quotaMessage: '',
      renewBusy: false,
      renewMessage: ''
    });
    if (!wx.cloud) {
      this.setData({
        quotaStatus: 'error',
        quotaInvalid: false,
        quotaMessage: '当前微信版本不支持云开发，请升级微信或开发者工具。'
      });
      return;
    }
    const templateId = getConfiguredTemplateId(config.subscribeTemplate);
    const data = { action: 'getQuota' };
    if (templateId) {
      data.templateId = templateId;
    }
    wx.cloud.callFunction({
      name: 'api',
      data
    }).then((res) => {
      if (requestId !== this._quotaRequestId) {
        return;
      }
      const outcome = interpretQuotaResult(res && res.result);
      if (!outcome.ok) {
        this.setData({
          quotaStatus: 'error',
          quotaConfigured: false,
          quotaInvalid: false,
          quotaMessage: outcome.message
        });
        return;
      }
      this.setData({
        quotaStatus: 'ready',
        quotaConfigured: outcome.configured === true,
        quotaTemplateId: outcome.templateId,
        quotaGranted: outcome.granted,
        quotaConsumed: outcome.consumed,
        quotaRemaining: outcome.remaining,
        quotaInvalid: outcome.invalid === true,
        quotaMessage: outcome.configured ? '' : outcome.message
      });
    }).catch((error) => {
      if (requestId !== this._quotaRequestId) {
        return;
      }
      console.error('[mine] 读取提醒额度失败', error);
      this.setData({
        quotaStatus: 'error',
        quotaConfigured: false,
        quotaInvalid: false,
        quotaMessage: CLOUD_QUOTA_ERROR_MESSAGE
      });
    });
  },

  retryQuota() {
    this.loadQuota();
  },

  updateFollowItem(subjectId, patch) {
    const followsItems = (this.data.followsItems || []).map((item) => (
      item.subjectId === subjectId ? Object.assign({}, item, patch) : item
    ));
    this.setData({ followsItems });
  },

  handleReminderToggle(event) {
    const subjectId = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.subjectId
      : '';
    const desired = Boolean(event && event.detail && event.detail.value);
    const item = (this.data.followsItems || []).find((entry) => entry.subjectId === subjectId);
    if (!item || item.isEnded) {
      return;
    }
    const current = item.remind === true;
    if (
      desired === current ||
      this.data.reminderBusyId ||
      this.data.unfollowBusyId
    ) {
      this.updateFollowItem(subjectId, { remind: current });
      return;
    }
    if (!wx.cloud) {
      this.updateFollowItem(subjectId, { remind: current });
      this.setData({ reminderMessage: FALLBACK_REMINDER_MESSAGE });
      return;
    }

    const requestId = this._followsRequestId || 0;
    const isStale = () => requestId !== (this._followsRequestId || 0);
    if (!desired) {
      this.setData({ reminderBusyId: subjectId, reminderMessage: '' });
      return callSetReminder(subjectId, false).then((response) => {
        if (isStale()) {
          return;
        }
        const outcome = interpretReminderMutationResult(response && response.result);
        if (!outcome.ok) {
          this.updateFollowItem(subjectId, { remind: true });
          this.setData({ reminderBusyId: '', reminderMessage: outcome.message });
          return;
        }
        this.updateFollowItem(subjectId, { remind: outcome.remind === true });
        this.setData({ reminderBusyId: '', reminderMessage: '' });
      }).catch((error) => {
        if (isStale()) {
          return;
        }
        console.error('[mine] 关闭提醒失败', error);
        this.updateFollowItem(subjectId, { remind: true });
        this.setData({ reminderBusyId: '', reminderMessage: FALLBACK_REMINDER_MESSAGE });
      });
    }

    const templateId = getConfiguredTemplateId(config.subscribeTemplate);
    this.updateFollowItem(subjectId, { remind: false });
    this.setData({ reminderBusyId: subjectId, reminderMessage: '' });
    return requestTemplateAuthorization(templateId, wx).then((authorization) => {
      if (isStale()) {
        return null;
      }
      if (!authorization.ok || !authorization.accepted) {
        this.updateFollowItem(subjectId, { remind: false });
        this.setData({
          reminderBusyId: '',
          reminderMessage: authorization.ok ? '' : authorization.message
        });
        return null;
      }
      return wx.cloud.callFunction({
        name: 'api',
        data: { action: 'recordSubscription', templateId, accepted: true }
      }).then((response) => {
        if (isStale()) {
          return null;
        }
        const recorded = interpretAuthorizationResult(response && response.result);
        if (!recorded.ok || !recorded.accepted) {
          this.updateFollowItem(subjectId, { remind: false });
          this.setData({
            reminderBusyId: '',
            reminderMessage: recorded.ok ? FALLBACK_AUTHORIZATION_MESSAGE : recorded.message
          });
          return null;
        }
        this.setData({
          quotaStatus: 'ready',
          quotaConfigured: true,
          quotaTemplateId: templateId,
          quotaGranted: recorded.granted,
          quotaConsumed: recorded.consumed,
          quotaRemaining: recorded.remaining,
          quotaInvalid: recorded.invalid === true,
          quotaMessage: ''
        });
        return callSetReminder(subjectId, true).then((reminderResponse) => {
          if (isStale()) {
            return;
          }
          const outcome = interpretReminderMutationResult(reminderResponse && reminderResponse.result);
          if (!outcome.ok) {
            this.updateFollowItem(subjectId, { remind: false });
            this.setData({ reminderBusyId: '', reminderMessage: outcome.message });
            return;
          }
          this.updateFollowItem(subjectId, { remind: outcome.remind === true });
          this.setData({ reminderBusyId: '', reminderMessage: '' });
        });
      });
    }).catch((error) => {
      if (isStale()) {
        return;
      }
      console.error('[mine] 开启提醒失败', error);
      this.updateFollowItem(subjectId, { remind: false });
      this.setData({ reminderBusyId: '', reminderMessage: FALLBACK_REMINDER_MESSAGE });
    });
  },

  handleRenew() {
    if (this.data.renewBusy) {
      return;
    }
    const requestId = this._quotaRequestId || 0;
    const isStale = () => requestId !== (this._quotaRequestId || 0);
    const templateId = this.data.quotaTemplateId || getConfiguredTemplateId(config.subscribeTemplate);
    if (!this.data.quotaConfigured || !templateId) {
      return;
    }
    if (!wx.cloud) {
      this.setData({ renewMessage: FALLBACK_AUTHORIZATION_MESSAGE });
      return;
    }
    this.setData({ renewBusy: true, renewMessage: '' });
    return requestTemplateAuthorization(templateId, wx).then((authorization) => {
      if (isStale()) {
        return null;
      }
      if (!authorization.ok || !authorization.accepted) {
        this.setData({
          renewBusy: false,
          renewMessage: authorization.ok ? '' : authorization.message
        });
        return null;
      }
      return wx.cloud.callFunction({
        name: 'api',
        data: { action: 'recordSubscription', templateId, accepted: true }
      }).then((response) => {
        if (isStale()) {
          return;
        }
        const outcome = interpretAuthorizationResult(response && response.result);
        if (!outcome.ok || !outcome.accepted) {
          this.setData({
            renewBusy: false,
            renewMessage: outcome.ok ? FALLBACK_AUTHORIZATION_MESSAGE : outcome.message
          });
          return;
        }
        this.setData({
          renewBusy: false,
          renewMessage: '',
          quotaStatus: 'ready',
          quotaConfigured: true,
          quotaGranted: outcome.granted,
          quotaConsumed: outcome.consumed,
          quotaRemaining: outcome.remaining,
          quotaInvalid: outcome.invalid === true,
          quotaMessage: ''
        });
      });
    }).catch((error) => {
      if (isStale()) {
        return;
      }
      console.error('[mine] 续订提醒失败', error);
      this.setData({ renewBusy: false, renewMessage: FALLBACK_AUTHORIZATION_MESSAGE });
    });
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
    if (!subjectId || this.data.unfollowBusyId || this.data.reminderBusyId) {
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

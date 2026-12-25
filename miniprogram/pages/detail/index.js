const config = require('../../config');
const { interpretDetailResult } = require('../../utils/detail-result');
const { interpretFollowMutationResult } = require('../../utils/follows-result');
const {
  FALLBACK_AUTHORIZATION_MESSAGE,
  FALLBACK_REMINDER_MESSAGE,
  getConfiguredTemplateId,
  interpretAuthorizationResult,
  interpretReminderMutationResult,
  requestTemplateAuthorization
} = require('../../utils/reminder-result');

const CLOUD_ERROR_MESSAGE = '详情暂时没有响应。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';
const NOT_FOUND_MESSAGE = '没有找到这部番剧。';
const PREVIEW_COUNT = 6;
const SUMMARY_PREVIEW_LENGTH = 160;

function callSetReminder(subjectId, remind) {
  return Promise.resolve()
    .then(() => wx.cloud.callFunction({
      name: 'api',
      data: { action: 'setReminder', subjectId, remind }
    }))
    .then((response) => interpretReminderMutationResult(response && response.result));
}

function makeSummaryPreview(summary) {
  const text = typeof summary === 'string' ? summary : '';
  return text.length > SUMMARY_PREVIEW_LENGTH ? `${text.slice(0, SUMMARY_PREVIEW_LENGTH)}…` : text;
}

function listToggleText(expanded, total, noun, unit) {
  return expanded ? `收起${noun}` : `展开全部 ${total} ${unit}`;
}

Page({
  data: {
    subjectId: '',
    status: 'loading',
    refreshing: false,
    fromCache: false,
    subject: null,
    episodes: [],
    isFollowed: false,
    followBusy: false,
    followMessage: '',
    reminderAvailable: false,
    remind: false,
    reminderBusy: false,
    reminderMessage: '',
    errorMessage: '',
    noticeMessage: '',
    summaryText: '',
    summaryCollapsible: false,
    summaryExpanded: false,
    visibleStaff: [],
    staffCollapsible: false,
    staffExpanded: false,
    staffToggleText: '',
    visibleCharacters: [],
    charactersCollapsible: false,
    charactersExpanded: false,
    charactersToggleText: '',
    visibleEpisodes: [],
    episodesCollapsible: false,
    episodesExpanded: false,
    episodesToggleText: '',
    visibleInfobox: [],
    infoboxCollapsible: false,
    infoboxExpanded: false,
    infoboxToggleText: ''
  },

  onLoad(options) {
    const raw = options && options.id !== undefined
      ? options.id
      : (options && options.subjectId !== undefined ? options.subjectId : '');
    let decoded = '';
    try {
      decoded = decodeURIComponent(raw === undefined || raw === null ? '' : String(raw));
    } catch (error) {
      decoded = '';
    }
    const subjectId = /^[1-9]\d*$/.test(decoded) ? decoded : '';
    this._detailRequestId = (this._detailRequestId || 0) + 1;
    if (!subjectId) {
      this.setData({
        subjectId: '',
        status: 'notFound',
        errorMessage: NOT_FOUND_MESSAGE
      });
      return;
    }
    this._subjectId = subjectId;
    this.setData({ subjectId });
    this.loadDetail(false);
  },

  loadDetail(refresh) {
    const subjectId = this._subjectId || this.data.subjectId;
    if (!subjectId) {
      return;
    }
    const requestId = (this._detailRequestId || 0) + 1;
    this._detailRequestId = requestId;
    const current = this.data || {};
    const hasContent = current.status === 'ready' && Boolean(current.subject);

    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.handleLoadFailure(CLOUD_ERROR_MESSAGE, requestId, hasContent);
      return;
    }
    if (hasContent) {
      this.setData({ refreshing: true, noticeMessage: '' });
    } else {
      this.setData({ status: 'loading', refreshing: false, errorMessage: '', noticeMessage: '' });
    }

    const data = { action: 'getDetail', subjectId };
    if (refresh === true) {
      data.refresh = true;
    }
    let request;
    try {
      request = wx.cloud.callFunction({ name: 'api', data });
    } catch (error) {
      console.error('[detail] 读取番剧详情失败', error);
      this.handleLoadFailure(CLOUD_ERROR_MESSAGE, requestId, hasContent);
      return;
    }
    return Promise.resolve(request).then((response) => {
      if (this._detailRequestId !== requestId) {
        return;
      }
      const outcome = interpretDetailResult(response && response.result);
      if (!outcome.ok) {
        if (hasContent) {
          this.setData({ refreshing: false, noticeMessage: outcome.message });
        } else {
          this.setData({
            status: outcome.isNotFound ? 'notFound' : 'error',
            refreshing: false,
            errorMessage: outcome.message
          });
        }
        return;
      }
      this.applyDetail(outcome);
    }).catch((error) => {
      console.error('[detail] 读取番剧详情失败', error);
      this.handleLoadFailure(CLOUD_ERROR_MESSAGE, requestId, hasContent);
    });
  },

  handleLoadFailure(message, requestId, hasContent) {
    if (requestId !== undefined && requestId !== this._detailRequestId) {
      return;
    }
    if (hasContent) {
      this.setData({ refreshing: false, noticeMessage: message });
      return;
    }
    this.setData({
      status: 'error',
      refreshing: false,
      subject: null,
      episodes: [],
      errorMessage: message
    });
  },

  applyDetail(outcome) {
    const subject = outcome.subject;
    const episodes = outcome.episodes;
    const staff = subject.staff || [];
    const characters = subject.characters || [];
    const infobox = subject.infobox || [];
    const summary = subject.summary || '';
    this.setData({
      status: 'ready',
      refreshing: false,
      fromCache: outcome.fromCache === true,
      subject,
      episodes,
      isFollowed: outcome.isFollowed === true,
      followBusy: false,
      followMessage: '',
      reminderAvailable: outcome.reminderAvailable === true,
      remind: outcome.remind === true,
      reminderBusy: false,
      reminderMessage: '',
      errorMessage: '',
      noticeMessage: '',
      summaryText: makeSummaryPreview(summary),
      summaryCollapsible: summary.length > SUMMARY_PREVIEW_LENGTH,
      summaryExpanded: false,
      visibleStaff: staff.slice(0, PREVIEW_COUNT),
      staffCollapsible: staff.length > PREVIEW_COUNT,
      staffExpanded: false,
      staffToggleText: listToggleText(false, staff.length, 'Staff', '位'),
      visibleCharacters: characters.slice(0, PREVIEW_COUNT),
      charactersCollapsible: characters.length > PREVIEW_COUNT,
      charactersExpanded: false,
      charactersToggleText: listToggleText(false, characters.length, '角色', '位'),
      visibleEpisodes: episodes.slice(0, PREVIEW_COUNT),
      episodesCollapsible: episodes.length > PREVIEW_COUNT,
      episodesExpanded: false,
      episodesToggleText: listToggleText(false, episodes.length, '单集', '集'),
      visibleInfobox: infobox.slice(0, PREVIEW_COUNT),
      infoboxCollapsible: infobox.length > PREVIEW_COUNT,
      infoboxExpanded: false,
      infoboxToggleText: listToggleText(false, infobox.length, '资料', '项')
    });
    if (typeof wx.setNavigationBarTitle === 'function') {
      wx.setNavigationBarTitle({ title: subject.displayName || '番剧详情' });
    }
  },

  toggleSummary() {
    const subject = this.data.subject;
    if (!subject || !this.data.summaryCollapsible) {
      return;
    }
    const expanded = !this.data.summaryExpanded;
    this.setData({
      summaryExpanded: expanded,
      summaryText: expanded ? subject.summary : makeSummaryPreview(subject.summary)
    });
  },

  toggleStaff() {
    const all = (this.data.subject && this.data.subject.staff) || [];
    if (!this.data.staffCollapsible) {
      return;
    }
    const expanded = !this.data.staffExpanded;
    this.setData({
      staffExpanded: expanded,
      visibleStaff: expanded ? all : all.slice(0, PREVIEW_COUNT),
      staffToggleText: listToggleText(expanded, all.length, 'Staff', '位')
    });
  },

  toggleCharacters() {
    const all = (this.data.subject && this.data.subject.characters) || [];
    if (!this.data.charactersCollapsible) {
      return;
    }
    const expanded = !this.data.charactersExpanded;
    this.setData({
      charactersExpanded: expanded,
      visibleCharacters: expanded ? all : all.slice(0, PREVIEW_COUNT),
      charactersToggleText: listToggleText(expanded, all.length, '角色', '位')
    });
  },

  toggleEpisodes() {
    const all = this.data.episodes || [];
    if (!this.data.episodesCollapsible) {
      return;
    }
    const expanded = !this.data.episodesExpanded;
    this.setData({
      episodesExpanded: expanded,
      visibleEpisodes: expanded ? all : all.slice(0, PREVIEW_COUNT),
      episodesToggleText: listToggleText(expanded, all.length, '单集', '集')
    });
  },

  toggleInfobox() {
    const all = (this.data.subject && this.data.subject.infobox) || [];
    if (!this.data.infoboxCollapsible) {
      return;
    }
    const expanded = !this.data.infoboxExpanded;
    this.setData({
      infoboxExpanded: expanded,
      visibleInfobox: expanded ? all : all.slice(0, PREVIEW_COUNT),
      infoboxToggleText: listToggleText(expanded, all.length, '资料', '项')
    });
  },

  handleRefresh() {
    if (this.data.status !== 'ready' || this.data.refreshing) {
      return;
    }
    this.loadDetail(true);
  },

  handleFollowToggle() {
    if (this.data.status !== 'ready' || this.data.followBusy || this.data.reminderBusy) {
      return;
    }
    const subjectId = this._subjectId || this.data.subjectId;
    if (!subjectId) {
      return;
    }
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.setData({ followMessage: '收藏状态暂时没有更新，请稍后重试。' });
      return;
    }
    const shouldFollow = !this.data.isFollowed;
    this.setData({ followBusy: true, followMessage: '' });
    return wx.cloud.callFunction({
      name: 'api',
      data: { action: shouldFollow ? 'follow' : 'unfollow', subjectId }
    }).then((response) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      const outcome = interpretFollowMutationResult(response && response.result);
      if (!outcome.ok) {
        this.setData({ followBusy: false, followMessage: outcome.message });
        return;
      }
      this.setData({
        isFollowed: outcome.followed,
        followBusy: false,
        followMessage: '',
        reminderAvailable: outcome.followed && !(this.data.subject && this.data.subject.status === 'ended'),
        remind: false,
        reminderBusy: false,
        reminderMessage: ''
      });
    }).catch((error) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      console.error('[detail] 更新收藏状态失败', error);
      this.setData({
        followBusy: false,
        followMessage: '收藏状态暂时没有更新，请稍后重试。'
      });
    });
  },

  handleReminderToggle(event) {
    const subjectId = this._subjectId || this.data.subjectId;
    const desired = Boolean(event && event.detail && event.detail.value);
    const current = this.data.remind === true;
    if (
      !subjectId ||
      this.data.status !== 'ready' ||
      !this.data.reminderAvailable ||
      this.data.reminderBusy ||
      this.data.followBusy
    ) {
      this.setData({ remind: current });
      return;
    }
    if (desired === current) {
      return;
    }
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.setData({ remind: current, reminderMessage: FALLBACK_REMINDER_MESSAGE });
      return;
    }

    const isStale = () => (this._subjectId || this.data.subjectId) !== subjectId;
    if (!desired) {
      this.setData({ reminderBusy: true, reminderMessage: '' });
      return callSetReminder(subjectId, false).then((outcome) => {
        if (isStale()) {
          return;
        }
        if (!outcome.ok) {
          this.setData({ remind: true, reminderBusy: false, reminderMessage: outcome.message });
          return;
        }
        this.setData({ remind: outcome.remind === true, reminderBusy: false, reminderMessage: '' });
      }).catch((error) => {
        if (isStale()) {
          return;
        }
        console.error('[detail] 更新提醒设置失败', error);
        this.setData({ remind: true, reminderBusy: false, reminderMessage: FALLBACK_REMINDER_MESSAGE });
      });
    }

    const templateId = getConfiguredTemplateId(config.subscribeTemplate);
    this.setData({ reminderBusy: true, reminderMessage: '' });
    return requestTemplateAuthorization(templateId, wx).then((authorization) => {
      if (isStale()) {
        return null;
      }
      if (!authorization.ok || !authorization.accepted) {
        this.setData({
          remind: false,
          reminderBusy: false,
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
          this.setData({
            remind: false,
            reminderBusy: false,
            reminderMessage: recorded.ok ? FALLBACK_AUTHORIZATION_MESSAGE : recorded.message
          });
          return null;
        }
        return callSetReminder(subjectId, true).then((outcome) => {
          if (isStale()) {
            return;
          }
          if (!outcome.ok) {
            this.setData({ remind: false, reminderBusy: false, reminderMessage: outcome.message });
            return;
          }
          this.setData({ remind: outcome.remind === true, reminderBusy: false, reminderMessage: '' });
        });
      });
    }).catch((error) => {
      if (isStale()) {
        return;
      }
      console.error('[detail] 更新提醒设置失败', error);
      this.setData({ remind: false, reminderBusy: false, reminderMessage: FALLBACK_REMINDER_MESSAGE });
    });
  },

  retryLoad() {
    this.loadDetail(false);
  },

  goBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: '/pages/today/index' })
    });
  }
});

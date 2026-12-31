const {
  interpretDetailResult,
  interpretProgressResult,
  interpretNoteResult
} = require('../../utils/detail-result');
const { interpretFollowMutationResult } = require('../../utils/follows-result');
const { emptyProgress } = require('../../utils/progress');
const {
  MAX_NOTE_LENGTH,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  emptyPersonalNote,
  noteDraftFrom,
  sanitizePersonalNote,
  sanitizeRating
} = require('../../utils/personal-note');

const CLOUD_ERROR_MESSAGE = '详情暂时没有响应。请确认云环境 ID、api 与 syncAiring 已部署，然后重试。';
const NOT_FOUND_MESSAGE = '没有找到这部番剧。';
const PREVIEW_COUNT = 6;
const SUMMARY_PREVIEW_LENGTH = 160;
const STAR_OPTIONS = [1, 2, 3, 4, 5].map((value) => ({ value, label: '★' }));
const NOTE_FALLBACK_MESSAGE = '私人记录暂时没有保存，请稍后重试。';
const PROGRESS_FALLBACK_MESSAGE = '观看进度暂时没有保存，请稍后重试。';
const NOTE_LOAD_FAILED_MESSAGE = '私人记录暂时没读取成功，已暂停编辑，请重新读取后再修改。';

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
    progress: emptyProgress(),
    progressBusy: false,
    progressMessage: '',
    personalNote: emptyPersonalNote(),
    noteDraft: { rating: null, note: '', tags: [] },
    tagInput: '',
    noteEditing: false,
    noteBusy: false,
    noteLoadFailed: false,
    noteMessage: '',
    starOptions: STAR_OPTIONS,
    noteMaxLength: MAX_NOTE_LENGTH,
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
    const noteLoadFailed = outcome.noteLoadFailed === true;
    const personalNote = noteLoadFailed ? emptyPersonalNote() : (outcome.personalNote || emptyPersonalNote());
    this.setData({
      status: 'ready',
      refreshing: false,
      fromCache: outcome.fromCache === true,
      subject,
      episodes,
      isFollowed: outcome.isFollowed === true,
      followBusy: false,
      followMessage: '',
      progress: outcome.progress || emptyProgress(subject.totalEpisodes),
      progressBusy: false,
      progressMessage: '',
      personalNote,
      noteDraft: noteDraftFrom(personalNote),
      tagInput: personalNote.tags.join(' '),
      noteEditing: false,
      noteBusy: false,
      noteLoadFailed,
      noteMessage: noteLoadFailed ? NOTE_LOAD_FAILED_MESSAGE : '',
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
    if (this.data.status !== 'ready' || this.data.followBusy) {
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
        ...(outcome.followed && outcome.progress
          ? { progress: outcome.progress, progressMessage: '' }
          : { progress: emptyProgress((this.data.subject && this.data.subject.totalEpisodes) || null), progressMessage: '' })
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

  changeProgress(event) {
    if (this.data.status !== 'ready' || this.data.progressBusy) {
      return;
    }
    const action = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.action
      : '';
    const progress = this.data.progress || emptyProgress();
    const total = progress.totalEpisodes;
    let target = null;
    if (action === 'plus') {
      target = progress.watchedThrough + 1;
    } else if (action === 'minus') {
      target = progress.watchedThrough - 1;
    } else if (action === 'finish') {
      target = total;
    }
    if (!Number.isInteger(target) || target < 0 || target > 9999) {
      return;
    }
    if (target === progress.watchedThrough || (total !== null && target > total)) {
      return;
    }
    return this.saveProgress(target);
  },

  saveProgress(watchedThrough) {
    const subjectId = this._subjectId || this.data.subjectId;
    if (!subjectId) {
      return;
    }
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.setData({ progressMessage: PROGRESS_FALLBACK_MESSAGE });
      return;
    }
    this.setData({ progressBusy: true, progressMessage: '' });
    return wx.cloud.callFunction({
      name: 'api',
      data: { action: 'updateProgress', subjectId, watchedThrough }
    }).then((response) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      const outcome = interpretProgressResult(response && response.result);
      if (!outcome.ok) {
        this.setData({ progressBusy: false, progressMessage: outcome.message });
        return;
      }
      this.setData({
        progress: outcome.progress,
        progressBusy: false,
        progressMessage: ''
      });
    }).catch((error) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      console.error('[detail] 保存观看进度失败', error);
      this.setData({ progressBusy: false, progressMessage: PROGRESS_FALLBACK_MESSAGE });
    });
  },

  startNoteEdit() {
    if (this.data.status !== 'ready' || this.data.noteBusy || this.data.noteLoadFailed) {
      return;
    }
    const draft = noteDraftFrom(this.data.personalNote);
    draft.tags = draft.tags.slice();
    this.setData({
      noteEditing: true,
      noteDraft: draft,
      tagInput: draft.tags.join(' '),
      noteMessage: ''
    });
  },

  cancelNoteEdit() {
    if (this.data.noteBusy) {
      return;
    }
    const draft = noteDraftFrom(this.data.personalNote);
    this.setData({
      noteEditing: false,
      noteDraft: draft,
      tagInput: draft.tags.join(' '),
      noteMessage: ''
    });
  },

  handleRatingTap(event) {
    if (!this.data.noteEditing || this.data.noteBusy) {
      return;
    }
    const rating = sanitizeRating(event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.rating
      : null);
    if (rating === null) {
      return;
    }
    const next = this.data.noteDraft.rating === rating ? null : rating;
    this.setData({
      noteDraft: { ...this.data.noteDraft, rating: next }
    });
  },

  handleNoteInput(event) {
    if (!this.data.noteEditing || this.data.noteBusy) {
      return;
    }
    const value = event && event.detail && typeof event.detail.value === 'string'
      ? event.detail.value.slice(0, MAX_NOTE_LENGTH)
      : '';
    this.setData({
      noteDraft: { ...this.data.noteDraft, note: value }
    });
  },

  handleTagInput(event) {
    if (!this.data.noteEditing || this.data.noteBusy) {
      return;
    }
    const value = event && event.detail && typeof event.detail.value === 'string'
      ? event.detail.value
      : '';
    this.setData({ tagInput: value });
  },

  handleSaveNote() {
    if (this.data.status !== 'ready' || this.data.noteBusy || this.data.noteLoadFailed) {
      return;
    }
    const subjectId = this._subjectId || this.data.subjectId;
    if (!subjectId) {
      return;
    }
    const rawTags = String(this.data.tagInput || '').split(/[\s,，、#]+/).filter(Boolean);
    const seen = new Set();
    const tags = [];
    let tagsValid = true;
    rawTags.forEach((tag) => {
      if (tag.length > MAX_TAG_LENGTH) {
        tagsValid = false;
        return;
      }
      const key = tag.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(tag);
      }
    });
    if (!tagsValid || tags.length > MAX_TAGS) {
      this.setData({ noteMessage: '标签最多 5 个，每个最多 12 个字。' });
      return;
    }
    const note = sanitizePersonalNote({
      rating: sanitizeRating(this.data.noteDraft.rating),
      note: this.data.noteDraft.note,
      tags
    });
    if (!wx.cloud || typeof wx.cloud.callFunction !== 'function') {
      this.setData({ noteMessage: NOTE_FALLBACK_MESSAGE });
      return;
    }
    this.setData({ noteBusy: true, noteMessage: '' });
    return wx.cloud.callFunction({
      name: 'api',
      data: {
        action: 'saveNote',
        subjectId,
        rating: note.rating,
        note: note.note,
        tags: note.tags
      }
    }).then((response) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      const outcome = interpretNoteResult(response && response.result);
      if (!outcome.ok) {
        this.setData({ noteBusy: false, noteMessage: outcome.message });
        return;
      }
      const draft = noteDraftFrom(outcome.note);
      this.setData({
        personalNote: outcome.note,
        noteDraft: draft,
        tagInput: draft.tags.join(' '),
        noteEditing: false,
        noteBusy: false,
        noteLoadFailed: false,
        noteMessage: outcome.deleted ? '私人记录已清除。' : '私人记录已保存，仅自己可见。'
      });
    }).catch((error) => {
      if ((this._subjectId || this.data.subjectId) !== subjectId) {
        return;
      }
      console.error('[detail] 保存私人记录失败', error);
      this.setData({ noteBusy: false, noteMessage: NOTE_FALLBACK_MESSAGE });
    });
  },

  retryLoad() {
    this.loadDetail(false);
  },

  goBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: '/pages/calendar/index' })
    });
  }
});

const {
  addDaysToDateKey,
  getBeijingDateKey,
  getWeekStartDateKey,
  normalizeDateKey
} = require('./shared/time');
const { buildTodayView, buildWeekView, presentSyncStatus } = require('./shared/airing');
const { buildSearchResponse, SEARCH_RESULT_LIMIT } = require('./shared/search');
const { createSnapshotLookup } = require('./shared/snapshot');
const {
  buildDetailView,
  mergeDetailEpisodes,
  mergeDetailSubject,
  normalizeDetailBundle
} = require('./shared/detail');
const {
  buildFollowItems,
  createFollowRecord,
  deriveProgress,
  parseWatchedThrough
} = require('./shared/follows');
const {
  createNoteRecord,
  emptyNoteView,
  presentNote,
  validateNoteInput
} = require('./shared/notes');
const { buildSeasonIndex } = require('./shared/seasons');

const SERVICE_NAME = 'api';

function success(data) {
  return { ok: true, data };
}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * 创建 api 云函数的请求处理器。
 * 处理器只依赖注入的仓储与时钟，因此可以在本地用假实现验证；
 * 真实的微信云数据库连接留在 index.js 的薄入口里。
 */
function createApiHandler(options) {
  const optionsObject = options || {};
  const repository = optionsObject.repository;
  const searchSource = optionsObject.searchSource;
  const detailSource = optionsObject.detailSource;
  const getOpenid = optionsObject.getOpenid;
  const now = optionsObject.now || (() => new Date());
  const logger = optionsObject.logger || console;

  if (!repository || typeof repository.saveHandshake !== 'function') {
    throw new TypeError('createApiHandler requires repository.saveHandshake');
  }

  async function handshake() {
    const handshakeAt = now().toISOString();
    await repository.saveHandshake(handshakeAt);
    return success({
      service: SERVICE_NAME,
      handshakeAt
    });
  }

  async function readContextOpenid() {
    if (typeof getOpenid !== 'function') {
      return '';
    }
    const raw = await getOpenid();
    return typeof raw === 'string' ? raw.trim() : '';
  }

  async function readDetailResponse(detailView, subjectId) {
    const openid = await readContextOpenid();
    let follow = null;
    let note = null;
    let noteLoadFailed = false;
    if (openid && typeof repository.getFollow === 'function') {
      follow = await repository.getFollow(openid, subjectId);
      if (!follow || typeof follow !== 'object') {
        follow = null;
      }
    }
    if (openid && typeof repository.getNote === 'function') {
      try {
        note = await repository.getNote(openid, subjectId);
      } catch (error) {
        if (logger && typeof logger.warn === 'function') {
          logger.warn('[api] 读取私人笔记失败', error);
        }
        note = null;
        noteLoadFailed = true;
      }
    }
    const progress = deriveProgress(follow, detailView.subject);
    return success({
      ...detailView,
      isFollowed: Boolean(follow),
      ...progress,
      personalNote: note && typeof note === 'object' ? presentNote(note) : emptyNoteView(),
      noteLoadFailed
    });
  }

  async function getToday() {
    if (
      typeof repository.listEpisodesForDay !== 'function' ||
      typeof repository.getSubjectsByIds !== 'function' ||
      typeof repository.getSyncStatus !== 'function'
    ) {
      throw new Error('repository does not support getToday');
    }
    const nowDate = now();
    const dateKey = getBeijingDateKey(nowDate);
    if (!dateKey) {
      throw new Error('clock returned an invalid date');
    }
    const episodes = await repository.listEpisodesForDay(dateKey);
    const subjectIds = [];
    const seen = new Set();
    (Array.isArray(episodes) ? episodes : []).forEach((episode) => {
      const subjectId = episode && episode.subjectId !== undefined && episode.subjectId !== null
        ? String(episode.subjectId)
        : '';
      if (subjectId && !seen.has(subjectId)) {
        seen.add(subjectId);
        subjectIds.push(subjectId);
      }
    });
    const subjects = subjectIds.length ? await repository.getSubjectsByIds(subjectIds) : [];
    const view = buildTodayView({ episodes, subjects, now: nowDate });
    const sync = await repository.getSyncStatus();
    return success({
      ...view,
      sync: presentSyncStatus(sync)
    });
  }

  async function getWeek(event) {
    if (
      typeof repository.listEpisodesForRange !== 'function' ||
      typeof repository.getSubjectsByIds !== 'function' ||
      typeof repository.getSyncStatus !== 'function'
    ) {
      throw new Error('repository does not support getWeek');
    }
    const nowDate = now();
    const todayKey = getBeijingDateKey(nowDate);
    if (!todayKey) {
      throw new Error('clock returned an invalid date');
    }
    const rawWeekStart = event && typeof event === 'object' ? event.weekStart : undefined;
    let anchorDateKey = todayKey;
    if (rawWeekStart !== undefined && rawWeekStart !== null && rawWeekStart !== '') {
      const trimmedWeekStart = typeof rawWeekStart === 'string' ? rawWeekStart.trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedWeekStart)) {
        return failure('INVALID_ARGUMENT', 'weekStart 需要 YYYY-MM-DD 格式的有效日期。');
      }
      anchorDateKey = normalizeDateKey(trimmedWeekStart);
      if (!anchorDateKey) {
        return failure('INVALID_ARGUMENT', 'weekStart 需要 YYYY-MM-DD 格式的有效日期。');
      }
    }
    const weekStart = getWeekStartDateKey(anchorDateKey);
    const weekEnd = addDaysToDateKey(weekStart, 6);
    // A precise instant may fall on a different Beijing day than Bangumi's
    // date-only field. One extra day on each side lets the shared domain
    // apply the final grouping rule against the whole week.
    const episodes = await repository.listEpisodesForRange(
      addDaysToDateKey(weekStart, -1),
      addDaysToDateKey(weekEnd, 1)
    );
    const subjectIds = [];
    const seen = new Set();
    (Array.isArray(episodes) ? episodes : []).forEach((episode) => {
      const subjectId = episode && episode.subjectId !== undefined && episode.subjectId !== null
        ? String(episode.subjectId)
        : '';
      if (subjectId && !seen.has(subjectId)) {
        seen.add(subjectId);
        subjectIds.push(subjectId);
      }
    });
    const subjects = subjectIds.length ? await repository.getSubjectsByIds(subjectIds) : [];
    const view = buildWeekView({ episodes, subjects, now: nowDate, weekStart });
    const sync = await repository.getSyncStatus();
    const followedSubjectIds = [];
    const openid = await readContextOpenid();
    if (openid && typeof repository.listFollowedSubjectIds === 'function') {
      const rawFollowedIds = await repository.listFollowedSubjectIds(openid);
      const followedSeen = new Set();
      (Array.isArray(rawFollowedIds) ? rawFollowedIds : []).forEach((value) => {
        const id = normalizeSubjectId(value);
        if (id && !followedSeen.has(id)) {
          followedSeen.add(id);
          followedSubjectIds.push(id);
        }
      });
    }
    return success({
      ...view,
      sync: presentSyncStatus(sync),
      followedSubjectIds
    });
  }

  async function getSeasonIndex() {
    if (typeof repository.getAiringSnapshot !== 'function') {
      throw new Error('repository does not support getSeasonIndex');
    }
    const snapshot = await repository.getAiringSnapshot();
    if (!snapshot || !Array.isArray(snapshot.subjects) || snapshot.subjects.length === 0) {
      return failure('SNAPSHOT_UNAVAILABLE', '季度新番数据还没准备好，请稍后再试。');
    }
    const index = buildSeasonIndex({
      subjects: snapshot.subjects,
      now: now()
    });
    return success(index);
  }

  async function search(event) {
    if (
      !searchSource ||
      typeof searchSource.searchSubjects !== 'function' ||
      typeof repository.upsertSearchSubjects !== 'function'
    ) {
      throw new Error('api handler does not support search');
    }
    const rawKeyword = event && typeof event === 'object' ? event.keyword : undefined;
    const keyword = typeof rawKeyword === 'string' ? rawKeyword.trim() : '';
    if (!keyword) {
      return failure('INVALID_ARGUMENT', '请输入关键词后再搜索。');
    }
    if (keyword.length > 100) {
      return failure('INVALID_ARGUMENT', '关键词太长了，请缩短到 100 个字符以内。');
    }
    let rawItems;
    try {
      rawItems = await searchSource.searchSubjects(keyword);
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[api] 搜索番剧失败', error);
      }
      return failure('SEARCH_UNAVAILABLE', '暂时无法搜索番剧，请稍后重试。');
    }
    const cachedAt = now().toISOString();
    const limitedItems = (Array.isArray(rawItems) ? rawItems : []).slice(0, SEARCH_RESULT_LIMIT);
    const result = buildSearchResponse(limitedItems, { cachedAt });
    if (result.cacheDocuments.length > 0) {
      await repository.upsertSearchSubjects(result.cacheDocuments);
    }
    return success({
      keyword,
      items: result.items,
      cachedAt
    });
  }

  function normalizeSubjectId(value) {
    const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    return /^[1-9]\d*$/.test(text) ? text : null;
  }

  async function getDetail(event) {
    const repositoryMethods = [
      'getSubjectById',
      'listEpisodesBySubjectId',
      'upsertDetailSubject',
      'upsertDetailEpisodes'
    ];
    if (repositoryMethods.some((method) => typeof repository[method] !== 'function')) {
      throw new Error('repository does not support getDetail');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const refresh = Boolean(event && event.refresh === true);
    const existingSubject = await repository.getSubjectById(subjectId);
    const existingEpisodes = await repository.listEpisodesBySubjectId(subjectId);
    const hasDetailCache = Boolean(
      existingSubject &&
      typeof existingSubject === 'object' &&
      typeof existingSubject.detailFetchedAt === 'string' &&
      existingSubject.detailFetchedAt.trim()
    );
    const nowDate = now();
    if (hasDetailCache && !refresh) {
      const detailView = buildDetailView({
        subject: existingSubject,
        episodes: existingEpisodes,
        now: nowDate,
        fromCache: true
      });
      return readDetailResponse(detailView, subjectId);
    }

    if (!detailSource || typeof detailSource.fetchSubjectBundle !== 'function') {
      throw new Error('api handler does not support getDetail');
    }

    let bundle;
    try {
      bundle = await detailSource.fetchSubjectBundle(subjectId);
    } catch (error) {
      if (error && error.code === 'BANGUMI_DETAIL_NOT_FOUND') {
        return failure('DETAIL_NOT_FOUND', '没有找到这部番剧。');
      }
      if (logger && typeof logger.error === 'function') {
        logger.error('[api] 获取番剧详情失败', error);
      }
      if (existingSubject) {
        return readDetailResponse(buildDetailView({
          subject: existingSubject,
          episodes: existingEpisodes,
          now: nowDate,
          fromCache: true
        }), subjectId);
      }
      return failure('DETAIL_UNAVAILABLE', '暂时无法获取番剧详情，请稍后重试。');
    }

    const fetchedAt = nowDate.toISOString();
    const normalized = normalizeDetailBundle(bundle, fetchedAt);
    if (!normalized) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[api] 番剧详情数据无法识别');
      }
      if (existingSubject) {
        return readDetailResponse(buildDetailView({
          subject: existingSubject,
          episodes: existingEpisodes,
          now: nowDate,
          fromCache: true
        }), subjectId);
      }
      return failure('DETAIL_UNAVAILABLE', '暂时无法获取番剧详情，请稍后重试。');
    }

    const mergedSubject = mergeDetailSubject(existingSubject, normalized.subject);
    const mergedEpisodes = mergeDetailEpisodes(existingEpisodes, normalized.episodes);
    await repository.upsertDetailSubject(mergedSubject);
    if (mergedEpisodes.length > 0) {
      await repository.upsertDetailEpisodes(subjectId, mergedEpisodes);
    }
    const detailView = buildDetailView({
      subject: mergedSubject,
      episodes: mergedEpisodes,
      now: nowDate,
      fromCache: false
    });
    return readDetailResponse(detailView, subjectId);
  }

  async function getFollows() {
    if (
      typeof repository.listFollowsByOpenid !== 'function' ||
      typeof repository.getSubjectById !== 'function' ||
      typeof repository.listEpisodesBySubjectId !== 'function'
    ) {
      throw new Error('repository does not support getFollows');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const rawFollows = await repository.listFollowsByOpenid(openid);
    const follows = (Array.isArray(rawFollows) ? rawFollows : [])
      .filter((follow) => follow && typeof follow === 'object')
      .map((follow) => ({ ...follow }));
    const ids = [];
    const seen = new Set();
    follows.forEach((follow) => {
      const subjectId = normalizeSubjectId(follow.subjectId);
      if (subjectId && !seen.has(subjectId)) {
        seen.add(subjectId);
        ids.push(subjectId);
      }
    });
    const subjects = [];
    const episodesBySubjectId = {};
    const snapshot = typeof repository.getAiringSnapshot === 'function'
      ? await repository.getAiringSnapshot()
      : null;
    const lookup = createSnapshotLookup(snapshot);
    for (const subjectId of ids) {
      const snapshotSubject = lookup.subjectsById.get(subjectId) || null;
      const subject = snapshotSubject || await repository.getSubjectById(subjectId);
      if (!subject) {
        continue;
      }
      subjects.push(subject);
      const snapshotEpisodes = lookup.episodesBySubjectId.get(subjectId);
      const episodes = snapshotEpisodes || await repository.listEpisodesBySubjectId(subjectId);
      episodesBySubjectId[subjectId] = Array.isArray(episodes) ? episodes : [];
    }
    const items = buildFollowItems({
      follows,
      subjects,
      episodesBySubjectId,
      now: now()
    });
    return success({
      items,
      count: items.length
    });
  }

  async function follow(event) {
    if (
      typeof repository.getSubjectById !== 'function' ||
      typeof repository.getFollow !== 'function' ||
      typeof repository.saveFollow !== 'function'
    ) {
      throw new Error('repository does not support follow');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const subject = await repository.getSubjectById(subjectId);
    if (!subject) {
      return failure('SUBJECT_NOT_FOUND', '没有找到这部番剧，请先同步或搜索后再收藏。');
    }
    const existing = await repository.getFollow(openid, subjectId);
    if (existing) {
      const existingProgress = deriveProgress(existing, subject);
      return success({
        followed: true,
        subjectId,
        followedAt: existing.followedAt || '',
        alreadyFollowed: true,
        ...existingProgress
      });
    }
    const record = createFollowRecord({ openid, subjectId, now: now() });
    await repository.saveFollow(record);
    const newProgress = deriveProgress(record, subject);
    return success({
      followed: true,
      subjectId,
      followedAt: record.followedAt,
      alreadyFollowed: false,
      ...newProgress
    });
  }

  async function unfollow(event) {
    if (typeof repository.deleteFollow !== 'function') {
      throw new Error('repository does not support unfollow');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const removed = await repository.deleteFollow(openid, subjectId);
    return success({
      followed: false,
      subjectId,
      removed: Boolean(removed)
    });
  }

  async function updateProgress(event) {
    if (
      typeof repository.getSubjectById !== 'function' ||
      typeof repository.getFollow !== 'function' ||
      typeof repository.saveFollow !== 'function'
    ) {
      throw new Error('repository does not support updateProgress');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const subject = await repository.getSubjectById(subjectId);
    if (!subject) {
      return failure('SUBJECT_NOT_FOUND', '没有找到这部番剧，暂时不能记录进度。');
    }
    const follow = await repository.getFollow(openid, subjectId);
    if (!follow || typeof follow !== 'object') {
      return failure('FOLLOW_NOT_FOUND', '请先追番，再记录看到第几话。');
    }
    const watchedThrough = parseWatchedThrough(event && event.watchedThrough, subject.totalEpisodes);
    if (watchedThrough === null) {
      return failure('INVALID_PROGRESS', '观看进度需要是 0 到总集数之间的整数。');
    }
    const progressUpdatedAt = now().toISOString();
    const record = {
      ...follow,
      watchedThrough,
      progressUpdatedAt,
      updatedAt: progressUpdatedAt
    };
    await repository.saveFollow(record);
    return success({
      subjectId,
      ...deriveProgress(record, subject),
      progressUpdatedAt
    });
  }

  function noteValidationMessage(code) {
    if (code === 'INVALID_RATING') {
      return '评分需要是 1 到 5 星之间的整数，或留空。';
    }
    if (code === 'INVALID_NOTE') {
      return '私人笔记不能超过 1000 个字符。';
    }
    if (code === 'INVALID_TAGS') {
      return '标签最多 5 个，每个最多 12 个字符。';
    }
    return '私人记录的内容无法保存，请检查后再试。';
  }

  async function saveNote(event) {
    if (
      typeof repository.getSubjectById !== 'function' ||
      typeof repository.getNote !== 'function' ||
      typeof repository.saveNote !== 'function' ||
      typeof repository.deleteNote !== 'function'
    ) {
      throw new Error('repository does not support saveNote');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const validation = validateNoteInput({
      rating: event && event.rating,
      note: event && event.note,
      tags: event && event.tags
    });
    if (!validation.ok) {
      return failure(validation.code, noteValidationMessage(validation.code));
    }
    const subject = await repository.getSubjectById(subjectId);
    if (!subject) {
      return failure('SUBJECT_NOT_FOUND', '没有找到这部番剧，暂时不能保存私人记录。');
    }
    const existing = await repository.getNote(openid, subjectId);
    if (!validation.value.rating && !validation.value.note && validation.value.tags.length === 0) {
      const removed = existing ? await repository.deleteNote(openid, subjectId) : 0;
      return success({
        subjectId,
        ...emptyNoteView(),
        deleted: Boolean(removed || existing)
      });
    }
    const record = createNoteRecord({
      openid,
      subjectId,
      now: now(),
      ...validation.value
    });
    if (existing && typeof existing.createdAt === 'string' && existing.createdAt.trim()) {
      record.createdAt = existing.createdAt.trim();
    }
    await repository.saveNote(record);
    return success({
      subjectId,
      ...presentNote(record),
      deleted: false
    });
  }

  async function deleteNote(event) {
    if (typeof repository.deleteNote !== 'function') {
      throw new Error('repository does not support deleteNote');
    }
    const subjectId = normalizeSubjectId(event && event.subjectId);
    if (!subjectId) {
      return failure('INVALID_ARGUMENT', 'subjectId 需要是有效的番剧 ID。');
    }
    const openid = await readContextOpenid();
    if (!openid) {
      return failure('UNAUTHENTICATED', '无法识别微信身份，请稍后重试。');
    }
    const removed = await repository.deleteNote(openid, subjectId);
    return success({
      subjectId,
      ...emptyNoteView(),
      removed: Boolean(removed)
    });
  }

  async function handle(event) {
    const action = event && typeof event === 'object' ? event.action : undefined;

    try {
      if (action === 'handshake') {
        return await handshake();
      }
      if (action === 'getToday') {
        return await getToday();
      }
      if (action === 'getWeek') {
        return await getWeek(event);
      }
      if (action === 'getSeasonIndex') {
        return await getSeasonIndex();
      }
      if (action === 'search') {
        return await search(event);
      }
      if (action === 'getDetail') {
        return await getDetail(event);
      }
      if (action === 'getFollows') {
        return await getFollows();
      }
      if (action === 'follow') {
        return await follow(event);
      }
      if (action === 'unfollow') {
        return await unfollow(event);
      }
      if (action === 'updateProgress') {
        return await updateProgress(event);
      }
      if (action === 'saveNote') {
        return await saveNote(event);
      }
      if (action === 'deleteNote') {
        return await deleteNote(event);
      }
      return failure('UNKNOWN_ACTION', '不支持的接口操作。');
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[api] 请求处理失败', error);
      }
      return failure('INTERNAL_ERROR', '服务暂时不可用，请稍后重试。');
    }
  }

  return { handle };
}

module.exports = { createApiHandler };

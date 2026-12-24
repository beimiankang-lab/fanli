const {
  addDaysToDateKey,
  getBeijingDateKey,
  getWeekStartDateKey,
  normalizeDateKey
} = require('./shared/time');
const { buildTodayView, buildWeekView, presentSyncStatus } = require('./shared/airing');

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
    return success({
      ...view,
      sync: presentSyncStatus(sync)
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

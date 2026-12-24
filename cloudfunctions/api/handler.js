const { getBeijingDateKey } = require('./shared/time');
const { buildTodayView, presentSyncStatus } = require('./shared/airing');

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

  async function handle(event) {
    const action = event && typeof event === 'object' ? event.action : undefined;

    try {
      if (action === 'handshake') {
        return await handshake();
      }
      if (action === 'getToday') {
        return await getToday();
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

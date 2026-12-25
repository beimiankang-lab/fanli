function describeError(error) {
  if (!error) {
    return '未知错误';
  }
  const message = typeof error.message === 'string' && error.message.trim() ? error.message.trim() : '未知错误';
  return message.slice(0, 200);
}

function createSnapshotSyncHandler(options) {
  const settings = options || {};
  const repository = settings.repository;
  const dataSource = settings.dataSource;
  const now = settings.now || (() => new Date());
  const logger = settings.logger || console;

  if (
    !repository ||
    typeof repository.saveAiringSnapshot !== 'function' ||
    typeof repository.saveSyncStatus !== 'function' ||
    typeof repository.getSyncStatus !== 'function'
  ) {
    throw new TypeError('createSnapshotSyncHandler requires repository saveAiringSnapshot, saveSyncStatus and getSyncStatus');
  }
  if (!dataSource || typeof dataSource.fetchSnapshot !== 'function') {
    throw new TypeError('createSnapshotSyncHandler requires dataSource fetchSnapshot');
  }

  async function readPreviousStatus() {
    try {
      return await repository.getSyncStatus();
    } catch (error) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn('[syncAiring] 读取上次同步状态失败，将继续本次同步', error);
      }
      return null;
    }
  }

  async function runSync() {
    const attemptedAt = now().toISOString();
    const previous = await readPreviousStatus();
    try {
      const snapshot = await dataSource.fetchSnapshot();
      await repository.saveAiringSnapshot(snapshot);
      const summary = snapshot.summary && typeof snapshot.summary === 'object'
        ? snapshot.summary
        : { subjects: snapshot.subjects.length, episodes: snapshot.episodes.length };
      const record = {
        kind: 'syncAiring',
        status: 'ok',
        source: 'github-snapshot',
        lastAttemptAt: attemptedAt,
        lastSuccessAt: attemptedAt,
        message: '',
        errorCode: null,
        summary
      };
      await repository.saveSyncStatus(record);
      return { ok: true, data: { status: record, summary } };
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[syncAiring] 读取快照失败', error);
      }
      const message = describeError(error);
      const record = {
        kind: 'syncAiring',
        status: 'error',
        source: 'github-snapshot',
        lastAttemptAt: attemptedAt,
        lastSuccessAt: previous && typeof previous.lastSuccessAt === 'string' ? previous.lastSuccessAt : null,
        message,
        errorCode: error && typeof error.code === 'string' ? error.code : 'SNAPSHOT_ERROR',
        summary: previous && previous.summary && typeof previous.summary === 'object' ? previous.summary : null
      };
      try {
        await repository.saveSyncStatus(record);
      } catch (saveError) {
        if (logger && typeof logger.error === 'function') {
          logger.error('[syncAiring] 保存失败状态失败', saveError);
        }
      }
      return {
        ok: false,
        error: { code: 'SYNC_FAILED', message: '放送表同步失败，已保留上次可用数据，请稍后重试。' }
      };
    }
  }

  async function getStatus() {
    try {
      const raw = await repository.getSyncStatus();
      return { ok: true, data: raw || null };
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[syncAiring] 读取同步状态失败', error);
      }
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: '暂时无法读取同步状态，请稍后重试。' } };
    }
  }

  async function handle(event) {
    const action = event && typeof event === 'object' && typeof event.action === 'string' ? event.action : 'sync';
    if (action === 'sync') {
      return runSync();
    }
    if (action === 'status') {
      return getStatus();
    }
    return { ok: false, error: { code: 'UNKNOWN_ACTION', message: '不支持的同步操作。' } };
  }

  return { handle, runSync, getStatus };
}

module.exports = { createSnapshotSyncHandler };

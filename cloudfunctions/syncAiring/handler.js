const { buildAiringSnapshot, collectCalendarEntries, isSupportedJapaneseSubject, presentSyncStatus } = require('./shared/airing');
const { applyPreciseTimes, matchAnilistMedia } = require('./shared/precision');

const FETCH_CONCURRENCY = 4;
const DEFAULT_PRECISION_FAILURE_LIMIT = 3;

function success(data) {
  return { ok: true, data };
}

function failure(code, message) {
  return { ok: false, error: { code, message } };
}

function describeError(error) {
  if (!error) {
    return '未知错误';
  }
  const message = typeof error.message === 'string' && error.message.trim() ? error.message.trim() : '未知错误';
  return message.slice(0, 200);
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const runners = [];
  for (let i = 0; i < workerCount; i += 1) {
    runners.push(run());
  }
  await Promise.all(runners);
  return results;
}

function uniquePositiveIds(entries) {
  const ids = [];
  const seen = new Set();
  entries.forEach((entry) => {
    const id = Number(entry && entry.item && entry.item.id);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) {
      return;
    }
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

/**
 * syncAiring 云函数处理器。先完成全部外部读取，再一次性提交规范化快照，
 * 从而保证 Bangumi 请求或分页中途失败时不写入半成品、不覆盖上次可用数据。
 */
function createSyncAiringHandler(options) {
  const settings = options || {};
  const repository = settings.repository;
  const dataSource = settings.dataSource;
  const precisionSource = settings.precisionSource && typeof settings.precisionSource.searchMedia === 'function'
    ? settings.precisionSource
    : null;
  const precisionFailureLimit = Math.max(1, Math.trunc(Number(settings.precisionFailureLimit) || DEFAULT_PRECISION_FAILURE_LIMIT));
  const fetchConcurrency = Math.max(1, Math.min(8, Math.trunc(Number(settings.fetchConcurrency) || FETCH_CONCURRENCY)));
  const now = settings.now || (() => new Date());
  const logger = settings.logger || console;

  if (
    !repository ||
    typeof repository.commitAiringSnapshot !== 'function' ||
    typeof repository.saveSyncStatus !== 'function' ||
    typeof repository.getSyncStatus !== 'function'
  ) {
    throw new TypeError('createSyncAiringHandler requires repository commitAiringSnapshot, saveSyncStatus and getSyncStatus');
  }
  if (
    !dataSource ||
    typeof dataSource.fetchCalendar !== 'function' ||
    typeof dataSource.fetchSubject !== 'function' ||
    typeof dataSource.fetchEpisodes !== 'function'
  ) {
    throw new TypeError('createSyncAiringHandler requires dataSource fetchCalendar, fetchSubject and fetchEpisodes');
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

  async function readCachedPreciseTimes() {
    if (typeof repository.getCachedPreciseTimes !== 'function') {
      return { episodes: [], subjects: [] };
    }
    const cached = await repository.getCachedPreciseTimes();
    if (!cached || typeof cached !== 'object') {
      return { episodes: [], subjects: [] };
    }
    return {
      episodes: Array.isArray(cached.episodes) ? cached.episodes : [],
      subjects: Array.isArray(cached.subjects) ? cached.subjects : []
    };
  }

  async function enrichPreciseTimes(snapshot, preciseSummary) {
    if (!precisionSource) {
      return;
    }
    const subjectById = new Map(snapshot.subjects.map((subject) => [String(subject.id), subject]));
    const untimedSubjectIds = [];
    const seenUntimedSubjects = new Set();
    snapshot.episodes.forEach((episode) => {
      const subjectId = String(episode.subjectId);
      if (episode.hasExactTime === true || seenUntimedSubjects.has(subjectId) || !subjectById.has(subjectId)) {
        return;
      }
      seenUntimedSubjects.add(subjectId);
      untimedSubjectIds.push(subjectId);
    });
    untimedSubjectIds.sort((a, b) => {
      const aNumber = Number(a);
      const bNumber = Number(b);
      if (Number.isFinite(aNumber) && Number.isFinite(bNumber) && aNumber !== bNumber) {
        return aNumber - bNumber;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    });

    let consecutiveFailures = 0;
    for (const subjectId of untimedSubjectIds) {
      if (consecutiveFailures >= precisionFailureLimit) {
        preciseSummary.skippedSubjectIds.push(subjectId);
        continue;
      }
      const subject = subjectById.get(subjectId);
      const query = [subject.name, subject.nameCn, subject.displayName].find(
        (value) => typeof value === 'string' && value.trim().length > 0
      );
      if (!query) {
        preciseSummary.unmatchedSubjectIds.push(subjectId);
        continue;
      }
      preciseSummary.attemptedSubjects += 1;
      let candidates;
      try {
        candidates = await precisionSource.searchMedia(query);
      } catch (error) {
        consecutiveFailures += 1;
        preciseSummary.failedSubjects.push({
          subjectId,
          code: error && typeof error.code === 'string' ? error.code : 'ANILIST_ERROR'
        });
        if (logger && typeof logger.warn === 'function') {
          logger.warn(`[syncAiring] AniList 精确时刻查询失败（${subjectId}）`, error);
        }
        continue;
      }
      consecutiveFailures = 0;
      const match = matchAnilistMedia(subject, candidates);
      if (match.status === 'matched') {
        preciseSummary.matchedSubjects += 1;
        const applied = applyPreciseTimes(snapshot, {
          episodes: match.episodeTimes.map((item) => ({
            subjectId,
            number: item.episodeNumber,
            airTimeUtc: item.airTimeUtc
          })),
          subjects: []
        });
        preciseSummary.filledEpisodes += applied.appliedEpisodes;
      } else if (match.status === 'no_time') {
        preciseSummary.noTimeSubjectIds.push(subjectId);
      } else {
        preciseSummary.unmatchedSubjectIds.push(subjectId);
      }
    }
  }

  async function runSync() {
    const attemptedAt = now().toISOString();
    const previous = await readPreviousStatus();

    try {
      const calendar = await dataSource.fetchCalendar();
      const entries = collectCalendarEntries(calendar);
      if (entries.length === 0) {
        const error = new Error('放送日历为空');
        error.code = 'EMPTY_CALENDAR';
        throw error;
      }

      const ids = uniquePositiveIds(entries);
      const details = await mapWithConcurrency(ids, fetchConcurrency, (id) => dataSource.fetchSubject(id));
      const detailsById = {};
      ids.forEach((id, index) => {
        detailsById[String(id)] = details[index];
      });

      const supportedIds = ids.filter((id) => isSupportedJapaneseSubject(detailsById[String(id)]));
      const episodeLists = await mapWithConcurrency(supportedIds, fetchConcurrency, (id) => dataSource.fetchEpisodes(id));
      const episodesById = {};
      supportedIds.forEach((id, index) => {
        episodesById[String(id)] = episodeLists[index];
      });

      const snapshot = buildAiringSnapshot({
        calendar,
        detailsById,
        episodesById,
        now: new Date(attemptedAt)
      });
      if (snapshot.subjects.length === 0) {
        const error = new Error('放送日历中没有可用的日本连载番');
        error.code = 'EMPTY_CATALOG';
        throw error;
      }

      const preciseSummary = {
        provider: precisionSource ? 'anilist' : null,
        restoredCachedEpisodes: 0,
        attemptedSubjects: 0,
        matchedSubjects: 0,
        filledEpisodes: 0,
        noTimeSubjectIds: [],
        unmatchedSubjectIds: [],
        failedSubjects: [],
        skippedSubjectIds: []
      };
      // Restore previously verified times first. That both keeps them from
      // being lost until AniList responds and guarantees the best-effort pass
      // never overwrites a cached exact time.
      const cachedPrecise = await readCachedPreciseTimes();
      const restored = applyPreciseTimes(snapshot, cachedPrecise);
      preciseSummary.restoredCachedEpisodes = restored.appliedEpisodes;
      await enrichPreciseTimes(snapshot, preciseSummary);
      snapshot.summary.preciseTimes = preciseSummary;

      await repository.commitAiringSnapshot(snapshot);

      const record = {
        kind: 'syncAiring',
        status: 'ok',
        source: 'bangumi',
        lastAttemptAt: attemptedAt,
        lastSuccessAt: attemptedAt,
        message: '',
        errorCode: null,
        summary: snapshot.summary
      };
      await repository.saveSyncStatus(record);
      return success({
        ...presentSyncStatus(record),
        summary: snapshot.summary
      });
    } catch (error) {
      const record = {
        kind: 'syncAiring',
        status: 'error',
        source: 'bangumi',
        lastAttemptAt: attemptedAt,
        lastSuccessAt: previous && typeof previous.lastSuccessAt === 'string' ? previous.lastSuccessAt : null,
        message: describeError(error),
        errorCode: error && typeof error.code === 'string' ? error.code : 'SYNC_FAILED',
        summary: null
      };
      try {
        await repository.saveSyncStatus(record);
      } catch (saveError) {
        if (logger && typeof logger.error === 'function') {
          logger.error('[syncAiring] 记录失败同步状态时再次失败', saveError);
        }
      }
      if (logger && typeof logger.error === 'function') {
        logger.error('[syncAiring] 放送同步失败', error);
      }
      return failure('SYNC_FAILED', '放送表同步失败，已保留上次可用数据，请稍后重试。');
    }
  }

  async function getStatus() {
    try {
      const raw = await repository.getSyncStatus();
      const present = presentSyncStatus(raw);
      return success({
        ...present,
        summary: raw && raw.status === 'ok' && raw.summary && typeof raw.summary === 'object' ? raw.summary : null
      });
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[syncAiring] 读取同步状态失败', error);
      }
      return failure('INTERNAL_ERROR', '暂时无法读取同步状态，请稍后重试。');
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
    return failure('UNKNOWN_ACTION', '不支持的同步操作。');
  }

  return { handle, runSync, getStatus };
}

module.exports = { createSyncAiringHandler };

const cloud = require('wx-server-sdk');
const { createSyncAiringHandler } = require('./handler');
const { createBangumiDataSource } = require('./bangumi-source');
const { createAnilistSource } = require('./anilist-source');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const WRITE_CONCURRENCY = 20;

async function runInChunks(items, worker) {
  for (let start = 0; start < items.length; start += WRITE_CONCURRENCY) {
    await Promise.all(items.slice(start, start + WRITE_CONCURRENCY).map(worker));
  }
}

const READ_PAGE_SIZE = 100;
const READ_MAX_PAGES = 50;

async function fetchAllPages(buildQuery) {
  const all = [];
  for (let page = 0; page < READ_MAX_PAGES; page += 1) {
    const result = await buildQuery().skip(page * READ_PAGE_SIZE).limit(READ_PAGE_SIZE).get();
    const rows = result && Array.isArray(result.data) ? result.data : [];
    all.push(...rows);
    if (rows.length < READ_PAGE_SIZE) {
      break;
    }
  }
  return all;
}

function isDocumentNotFound(error) {
  const code = error && (error.errCode !== undefined ? error.errCode : error.code);
  const message = String(error && error.message ? error.message : '');
  return (
    code === 'DATABASE_DOCUMENT_NOT_EXIST' ||
    /not exist|does not exist|not found|记录不存在|不存在/i.test(message)
  );
}

async function upsertSnapshotDocument(collectionName, input) {
  const fields = Object.assign({}, input);
  delete fields._id;
  const document = db.collection(collectionName).doc(String(input.id));
  let exists = true;
  try {
    const result = await document.update({ data: fields });
    const updated = result && result.stats ? result.stats.updated : undefined;
    if (updated === 0) {
      try {
        await document.get();
      } catch (error) {
        if (isDocumentNotFound(error)) {
          exists = false;
        } else {
          throw error;
        }
      }
    }
  } catch (error) {
    if (!isDocumentNotFound(error)) {
      throw error;
    }
    exists = false;
  }
  if (!exists) {
    await document.set({ data: fields });
  }
}

const repository = {
  async commitAiringSnapshot(snapshot) {
    const includedIds = new Set(snapshot.subjects.map((subject) => String(subject.id)));
    const updatedAt = snapshot.summary && snapshot.summary.syncedAt ? snapshot.summary.syncedAt : new Date().toISOString();

    // Entries that have dropped out of Bangumi's airing calendar are no longer
    // active. Keep their cached documents for history, but never show them as airing.
    const activeSubjects = await fetchAllPages(() => db.collection('subjects').where({ isAiring: true }));
    const retired = activeSubjects.filter((subject) => !includedIds.has(String(subject._id)));
    await runInChunks(retired, (subject) => db.collection('subjects').doc(subject._id).update({
      data: {
        isAiring: false,
        airingStatus: 'ended',
        updatedAt
      }
    }));

    // Update known documents so detail-owned fields (staff, characters,
    // related entries, ratings and tags) survive the daily airing refresh.
    // Only create a full document when it does not exist yet.
    await runInChunks(snapshot.subjects, (subject) => upsertSnapshotDocument('subjects', subject));
    await runInChunks(snapshot.episodes, (episode) => upsertSnapshotDocument('episodes', episode));
  },

  async saveSyncStatus(status) {
    await db.collection('meta').doc('syncAiring').set({
      data: status
    });
  },

  async getSyncStatus() {
    try {
      const result = await db.collection('meta').doc('syncAiring').get();
      return result && result.data ? result.data : null;
    } catch (error) {
      const code = error && (error.errCode !== undefined ? error.errCode : error.code);
      const message = String(error && error.message ? error.message : '');
      if (code === 'DATABASE_DOCUMENT_NOT_EXIST' || /not exist|does not exist|not found|记录不存在|不存在/i.test(message)) {
        return null;
      }
      throw error;
    }
  },

  async getCachedPreciseTimes() {
    // Before the current snapshot is committed, these are the exact times
    // verified by earlier syncs. Keep them separate from Bangumi's date-only
    // rows so AniList can fill gaps without ever overwriting cached facts.
    const exactEpisodes = await fetchAllPages(() => db.collection('episodes').where({ hasExactTime: true }));
    const exactSubjects = await fetchAllPages(() => db.collection('subjects').where({ hasExactTime: true }));
    return {
      episodes: exactEpisodes.map((row) => ({
        id: row.id !== undefined && row.id !== null ? row.id : row._id,
        subjectId: row.subjectId,
        number: row.number,
        airTimeUtc: row.airTimeUtc
      })),
      subjects: exactSubjects.map((row) => ({
        id: row.id !== undefined && row.id !== null ? row.id : row._id,
        airTimeUtc: row.airTimeUtc
      }))
    };
  }
};

const syncAiring = createSyncAiringHandler({
  repository,
  dataSource: createBangumiDataSource(),
  precisionSource: createAnilistSource(),
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => syncAiring.handle(event);

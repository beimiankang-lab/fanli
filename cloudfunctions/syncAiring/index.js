const cloud = require('wx-server-sdk');
const { createSnapshotSyncHandler } = require('./snapshot-handler');
const { createSnapshotSource } = require('./snapshot-source');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

async function saveSyncStatus(status) {
  await db.collection('meta').doc('syncAiring').set({ data: status });
}

async function getSyncStatus() {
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
}

async function saveAiringSnapshot(snapshot) {
  const summary = snapshot && snapshot.summary && typeof snapshot.summary === 'object' ? snapshot.summary : {};
  const generatedAt = typeof summary.syncedAt === 'string' && summary.syncedAt ? summary.syncedAt : null;
  await db.collection('meta').doc('airingSnapshot').set({
    data: {
      kind: 'airingSnapshot',
      schemaVersion: 1,
      generatedAt,
      fetchedAt: new Date().toISOString(),
      payload: JSON.stringify(snapshot)
    }
  });
}

const syncAiring = createSnapshotSyncHandler({
  repository: { saveAiringSnapshot, saveSyncStatus, getSyncStatus },
  dataSource: createSnapshotSource(),
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => syncAiring.handle(event);

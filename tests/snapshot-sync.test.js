const test = require('node:test');
const assert = require('node:assert/strict');
const { createSnapshotSource, snapshotUrls } = require('../cloudfunctions/syncAiring/snapshot-source');
const { createSnapshotSyncHandler } = require('../cloudfunctions/syncAiring/snapshot-handler');

const NOW = new Date('2026-12-25T20:05:00.000Z');
const silentLogger = { info() {}, warn() {}, error() {} };

function makeSnapshot() {
  return {
    schemaVersion: 1,
    subjects: [{ id: '1', name: 'Sample' }],
    episodes: [{ id: '1:1', subjectId: '1', number: 1 }],
    summary: { syncedAt: '2026-12-25T18:30:00.000Z', subjects: 1, episodes: 1 }
  };
}

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

test('snapshot URLs use UTC dates with two fallback days and strip trailing slashes', () => {
  assert.deepEqual(snapshotUrls('https://cdn.example/snapshots///', new Date('2026-12-25T23:00:00.000Z')), [
    'https://cdn.example/snapshots/airing-2026-12-25.json',
    'https://cdn.example/snapshots/airing-2026-12-24.json',
    'https://cdn.example/snapshots/airing-2026-12-23.json'
  ]);
  assert.equal(snapshotUrls('https://cdn.example', new Date('invalid')).length, 0);
});

test('snapshot source falls back to yesterday when today file is not published yet', async () => {
  const calls = [];
  const snapshot = makeSnapshot();
  const legacySnapshot = Object.assign({}, snapshot, {
    news: [{ id: 'legacy-article', title: '旧版聚合内容' }],
    newsUpdatedAt: '2026-12-26T00:15:00.000Z',
    newsSource: 'gnn'
  });
  const source = createSnapshotSource({
    baseUrl: 'https://cdn.example/snapshots',
    now: () => new Date(NOW),
    requestJson: async (url, timeout) => {
      calls.push({ url, timeout });
      if (calls.length === 1) {
        throw codedError('SNAPSHOT_NOT_FOUND');
      }
      return { payload: JSON.stringify(legacySnapshot) };
    },
    timeoutMs: 2400,
    budgetMs: 10000
  });
  const result = await source.fetchSnapshot();
  assert.equal(result.subjects[0].id, '1');
  assert.deepEqual(result, snapshot);
  for (const field of ['news', 'newsUpdatedAt', 'newsSource']) {
    assert.equal(Object.prototype.hasOwnProperty.call(result, field), false, `${field} should be stripped before saving`);
  }
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /airing-2026-12-25\.json$/);
  assert.match(calls[1].url, /airing-2026-12-24\.json$/);
  assert.equal(calls[0].timeout, 2400);
});

test('snapshot source rejects incomplete payloads and surfaces the last coded error', async () => {
  const source = createSnapshotSource({
    baseUrl: 'https://cdn.example/snapshots',
    now: () => new Date(NOW),
    requestJson: async () => ({ subjects: [] }),
    budgetMs: 10000
  });
  await assert.rejects(() => source.fetchSnapshot(), (error) => error.code === 'SNAPSHOT_INVALID_RESPONSE');

  const unreachable = createSnapshotSource({
    baseUrl: 'https://cdn.example/snapshots',
    now: () => new Date(NOW),
    requestJson: async () => {
      throw codedError('SNAPSHOT_TIMEOUT');
    },
    budgetMs: 10000
  });
  await assert.rejects(() => unreachable.fetchSnapshot(), (error) => error.code === 'SNAPSHOT_TIMEOUT');
});

test('snapshot sync saves the snapshot before recording a successful status', async () => {
  const order = [];
  const snapshot = makeSnapshot();
  let savedSnapshot = null;
  let savedStatus = null;
  const handler = createSnapshotSyncHandler({
    repository: {
      async saveAiringSnapshot(value) {
        order.push('snapshot');
        savedSnapshot = value;
      },
      async saveSyncStatus(value) {
        order.push('status');
        savedStatus = value;
      },
      async getSyncStatus() {
        return null;
      }
    },
    dataSource: { async fetchSnapshot() { return snapshot; } },
    now: () => new Date(NOW),
    logger: silentLogger
  });
  const result = await handler.handle({ action: 'sync' });
  assert.equal(result.ok, true);
  assert.equal(savedSnapshot, snapshot);
  assert.deepEqual(order, ['snapshot', 'status']);
  assert.equal(savedStatus.status, 'ok');
  assert.equal(savedStatus.source, 'github-snapshot');
  assert.equal(savedStatus.lastAttemptAt, NOW.toISOString());
  assert.equal(savedStatus.lastSuccessAt, NOW.toISOString());
  assert.deepEqual(savedStatus.summary, snapshot.summary);
});

test('snapshot sync failure keeps the previous snapshot and last success timestamp', async () => {
  let savedStatus = null;
  let snapshotSaves = 0;
  const previous = { status: 'ok', lastSuccessAt: '2026-12-24T20:00:00.000Z', summary: { subjects: 3 } };
  const handler = createSnapshotSyncHandler({
    repository: {
      async saveAiringSnapshot() {
        snapshotSaves += 1;
      },
      async saveSyncStatus(value) {
        savedStatus = value;
      },
      async getSyncStatus() {
        return previous;
      }
    },
    dataSource: {
      async fetchSnapshot() {
        throw codedError('SNAPSHOT_TIMEOUT');
      }
    },
    now: () => new Date(NOW),
    logger: silentLogger
  });
  const result = await handler.runSync();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SYNC_FAILED');
  assert.equal(snapshotSaves, 0);
  assert.equal(savedStatus.status, 'error');
  assert.equal(savedStatus.errorCode, 'SNAPSHOT_TIMEOUT');
  assert.equal(savedStatus.lastAttemptAt, NOW.toISOString());
  assert.equal(savedStatus.lastSuccessAt, '2026-12-24T20:00:00.000Z');
  assert.deepEqual(savedStatus.summary, { subjects: 3 });
  assert.match(savedStatus.message, /SNAPSHOT_TIMEOUT/);
});

test('snapshot sync handles status and rejects unknown actions without touching the source', async () => {
  let calls = 0;
  const handler = createSnapshotSyncHandler({
    repository: {
      async saveAiringSnapshot() {},
      async saveSyncStatus() {},
      async getSyncStatus() {
        return { status: 'ok' };
      }
    },
    dataSource: {
      async fetchSnapshot() {
        calls += 1;
        return makeSnapshot();
      }
    },
    now: () => new Date(NOW),
    logger: silentLogger
  });
  assert.deepEqual(await handler.handle({ action: 'status' }), { ok: true, data: { status: 'ok' } });
  assert.equal((await handler.handle({ action: 'nope' })).error.code, 'UNKNOWN_ACTION');
  assert.equal(calls, 0);
});

test('the snapshot builder stays outside the mini program and runs from a daily Actions workflow', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/refresh-airing-snapshot.yml'), 'utf8');
  assert.match(workflow, /cron: '30 18 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /node scripts\/build-airing-snapshot\.js/);
  assert.match(workflow, /git push origin HEAD:snapshot/);
  const builder = fs.readFileSync(path.join(root, 'scripts/build-airing-snapshot.js'), 'utf8');
  assert.doesNotMatch(builder, /wx-server-sdk|wx\.cloud/);
  assert.match(builder, /createSyncAiringHandler/);
  assert.match(builder, /schemaVersion: 1/);
});

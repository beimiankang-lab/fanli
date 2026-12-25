const fs = require('node:fs');
const path = require('node:path');
const { createSyncAiringHandler } = require('../cloudfunctions/syncAiring/handler');
const { createBangumiDataSource } = require('../cloudfunctions/syncAiring/bangumi-source');
const { createAnilistSource } = require('../cloudfunctions/syncAiring/anilist-source');
const { parseAiringSnapshotDocument } = require('../shared/snapshot');

const DEFAULT_BANGUMI_BASE_URLS = [
  'https://api.agm.lat',
  'https://bgmapi.anibt.net',
  'https://api.bgm.tv'
];

function resolveBangumiBaseUrls() {
  const explicit = String(process.env.BANGUMI_BASE_URL || '').trim();
  if (explicit) {
    return [explicit];
  }
  return DEFAULT_BANGUMI_BASE_URLS;
}

function readPrevious(filePath) {
  if (!filePath) {
    return { episodes: [], subjects: [] };
  }
  try {
    const snapshot = parseAiringSnapshotDocument(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    if (!snapshot) {
      return { episodes: [], subjects: [] };
    }
    return {
      episodes: snapshot.episodes
        .filter((episode) => episode && episode.hasExactTime === true && episode.airTimeUtc)
        .map((episode) => ({
          subjectId: episode.subjectId,
          number: episode.number,
          airTimeUtc: episode.airTimeUtc
        })),
      subjects: snapshot.subjects
        .filter((subject) => subject && subject.hasExactTime === true && subject.airTimeUtc)
        .map((subject) => ({ id: subject.id, airTimeUtc: subject.airTimeUtc }))
    };
  } catch (error) {
    console.warn('[build-snapshot] 读取上次快照失败，忽略已有精确时刻缓存:', error.message);
    return { episodes: [], subjects: [] };
  }
}

async function main() {
  const outputPath = process.argv[2];
  if (!outputPath) {
    console.error('用法：node scripts/build-airing-snapshot.js <输出 JSON 路径>');
    process.exitCode = 1;
    return;
  }

  let capturedSnapshot = null;
  const repository = {
    async commitAiringSnapshot(snapshot) {
      capturedSnapshot = snapshot;
    },
    async saveSyncStatus() {},
    async getSyncStatus() {
      return null;
    },
    async getCachedPreciseTimes() {
      return readPrevious(process.env.PREVIOUS_SNAPSHOT_FILE || '');
    }
  };

  let result = null;
  for (const baseUrl of resolveBangumiBaseUrls()) {
    console.log(`[build-snapshot] 尝试 Bangumi 上游：${baseUrl}`);
    capturedSnapshot = null;
    const handler = createSyncAiringHandler({
      repository,
      dataSource: createBangumiDataSource({ baseUrl }),
      precisionSource: createAnilistSource(),
      now: () => new Date(),
      logger: console
    });
    result = await handler.runSync();
    if (result && result.ok === true && capturedSnapshot) {
      break;
    }
    console.warn(`[build-snapshot] 上游不可用：${baseUrl}`, JSON.stringify(result && result.error));
  }
  if (!result || result.ok !== true || !capturedSnapshot) {
    console.error('[build-snapshot] 所有 Bangumi 上游均失败；可设置 BANGUMI_BASE_URL 指向可用镜像后重试。');
    process.exitCode = 1;
    return;
  }

  const output = Object.assign({}, capturedSnapshot, {
    schemaVersion: 1,
    generator: 'fanli-github-actions'
  });
  const text = JSON.stringify(output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, text, 'utf8');
  console.log(
    `[build-snapshot] 已生成 ${output.subjects.length} 部番、${output.episodes.length} 集，${Buffer.byteLength(text, 'utf8')} 字节：${outputPath}`
  );
}

main().catch((error) => {
  console.error('[build-snapshot] 未捕获错误:', error);
  process.exitCode = 1;
});

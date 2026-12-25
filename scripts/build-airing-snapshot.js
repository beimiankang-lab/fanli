const fs = require('node:fs');
const path = require('node:path');
const { createSyncAiringHandler } = require('../cloudfunctions/syncAiring/handler');
const { createBangumiDataSource, defaultRequestJson } = require('../cloudfunctions/syncAiring/bangumi-source');
const { createAnilistSource } = require('../cloudfunctions/syncAiring/anilist-source');
const { parseAiringSnapshotDocument } = require('../shared/snapshot');

const DEFAULT_BANGUMI_BASE_URL = 'https://api.bgm.tv';
const REQUEST_ATTEMPTS = 4;
const REQUEST_RETRY_DELAY_MS = 500;

function isRetriable(error) {
  if (!error || typeof error.code !== 'string') {
    return false;
  }
  if (/(TIMEOUT|NETWORK_ERROR)$/.test(error.code)) {
    return true;
  }
  if (error.code.endsWith('HTTP_ERROR')) {
    const match = /HTTP (\d+)/.exec(error.message || '');
    if (match) {
      const status = Number(match[1]);
      return status === 429 || status >= 500;
    }
  }
  return false;
}

function createRetryingRequestJson(requestJson) {
  return async (url, options) => {
    let lastError;
    for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
      try {
        return await requestJson(url, options);
      } catch (error) {
        lastError = error;
        if (attempt >= REQUEST_ATTEMPTS || !isRetriable(error)) {
          throw error;
        }
        console.warn(`[build-snapshot] 请求暂时失败，${REQUEST_RETRY_DELAY_MS * attempt}ms 后重试（第 ${attempt + 1} 次）：${error.code}`);
        await new Promise((resolve) => setTimeout(resolve, REQUEST_RETRY_DELAY_MS * attempt));
      }
    }
    throw lastError;
  };
}

function resolveBangumiAttempts() {
  const baseUrl = String(process.env.BANGUMI_BASE_URL || DEFAULT_BANGUMI_BASE_URL).trim();
  return [{ label: baseUrl, baseUrl }];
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
  let lastAttempt = null;
  const retryingRequestJson = createRetryingRequestJson(defaultRequestJson);
  for (const attempt of resolveBangumiAttempts()) {
    lastAttempt = attempt;
    console.log(`[build-snapshot] 尝试 Bangumi 上游：${attempt.label}`);
    capturedSnapshot = null;
    const handler = createSyncAiringHandler({
      repository,
      dataSource: createBangumiDataSource({ baseUrl: attempt.baseUrl, requestJson: retryingRequestJson }),
      precisionSource: createAnilistSource({ requestJson: retryingRequestJson }),
      fetchConcurrency: 1,
      now: () => new Date(),
      logger: console
    });
    result = await handler.runSync();
    if (result && result.ok === true && capturedSnapshot) {
      break;
    }
    console.warn(`[build-snapshot] 上游不可用：${lastAttempt.label}`, JSON.stringify(result && result.error));
  }
  if (!result || result.ok !== true || !capturedSnapshot) {
    console.error('[build-snapshot] Bangumi 上游不可用；可通过 BANGUMI_BASE_URL 指定兼容上游后重试。');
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

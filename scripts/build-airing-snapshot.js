const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createSyncAiringHandler } = require('../cloudfunctions/syncAiring/handler');
const { createBangumiDataSource } = require('../cloudfunctions/syncAiring/bangumi-source');
const { createAnilistSource } = require('../cloudfunctions/syncAiring/anilist-source');
const { parseAiringSnapshotDocument } = require('../shared/snapshot');
const { createPublicSnapshot } = require('./build-public-snapshot');
const { createCurlRequestText, fetchAnimeNews } = require('./anime-news');

const DEFAULT_BANGUMI_BASE_URL = 'https://api.bgm.tv';
const REQUEST_ATTEMPTS = 4;
const REQUEST_RETRY_DELAY_MS = 500;

// GitHub-hosted runners have periodically hung on the first Node HTTPS
// request to Bangumi while the system curl works. Keep the cloud runtime on
// Node HTTPS and only use curl in this Actions-side builder.
function createCurlRequestJson() {
  return function curlRequestJson(url, options) {
    const settings = options || {};
    const prefix = /anilist/i.test(url) ? 'ANILIST' : 'BANGUMI';
    const label = prefix === 'ANILIST' ? 'AniList' : 'Bangumi';
    const timeoutMs = Number(settings.timeoutMs) || 10000;
    const args = ['-4', '--silent', '--show-error', '--max-time', String(Math.max(1, Math.ceil(timeoutMs / 1000)))];
    Object.keys(settings.headers || {}).forEach((name) => {
      args.push('-H', `${name}: ${settings.headers[name]}`);
    });
    if (settings.body !== undefined) {
      args.push('-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(settings.body));
    }
    args.push('--write-out', '\n%{http_code}', url);
    return new Promise((resolve, reject) => {
      execFile('curl', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          const failure = new Error(`${label} 请求失败：${error.code === 28 ? '超时' : (stderr || error.message).trim()}`);
          failure.code = error.code === 28 ? `${prefix}_TIMEOUT` : `${prefix}_NETWORK_ERROR`;
          reject(failure);
          return;
        }
        const splitAt = stdout.lastIndexOf('\n');
        const bodyText = splitAt >= 0 ? stdout.slice(0, splitAt) : '';
        const status = splitAt >= 0 ? Number(stdout.slice(splitAt + 1).trim()) : 0;
        if (!Number.isFinite(status) || status < 200 || status >= 300) {
          const failure = new Error(`${label} 返回 HTTP ${Number.isFinite(status) ? status : 0}`);
          failure.code = `${prefix}_HTTP_ERROR`;
          reject(failure);
          return;
        }
        try {
          resolve(JSON.parse(bodyText));
        } catch (parseError) {
          const failure = new Error(`${label} 返回了无法解析的数据`);
          failure.code = `${prefix}_INVALID_JSON`;
          reject(failure);
        }
      });
    });
  };
}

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
    return { episodes: [], subjects: [], news: [], newsUpdatedAt: '', newsSource: '' };
  }
  try {
    const snapshot = parseAiringSnapshotDocument(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    if (!snapshot) {
      return { episodes: [], subjects: [], news: [], newsUpdatedAt: '', newsSource: '' };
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
        .map((subject) => ({ id: subject.id, airTimeUtc: subject.airTimeUtc })),
      news: Array.isArray(snapshot.news) ? snapshot.news : [],
      newsUpdatedAt: typeof snapshot.newsUpdatedAt === 'string' ? snapshot.newsUpdatedAt : '',
      newsSource: typeof snapshot.newsSource === 'string' ? snapshot.newsSource : ''
    };
  } catch (error) {
    console.warn('[build-snapshot] 读取上次快照失败，忽略已有精确时刻缓存与资讯:', error.message);
    return { episodes: [], subjects: [], news: [], newsUpdatedAt: '', newsSource: '' };
  }
}

async function main() {
  const outputPath = process.argv[2];
  if (!outputPath) {
    console.error('用法：node scripts/build-airing-snapshot.js <输出 JSON 路径>');
    process.exitCode = 1;
    return;
  }

  const retryingRequestJson = createRetryingRequestJson(createCurlRequestJson());
  if (String(process.env.SNAPSHOT_SOURCE || '') === 'public') {
    console.log('[build-snapshot] 使用公开数据源：bangumi-data + AniList');
    const { items } = require('bangumi-data');
    const nowDate = new Date();
    const built = await createPublicSnapshot({ items, requestJson: retryingRequestJson, now: nowDate, logger: console });
    const snapshot = built.snapshot;
    if (!snapshot || !Array.isArray(snapshot.subjects) || snapshot.subjects.length === 0) {
      console.error('[build-snapshot] 公开数据没有生成任何可用的连载番');
      process.exitCode = 1;
      return;
    }
    const previous = readPrevious(process.env.PREVIOUS_SNAPSHOT_FILE || '');
    let news = [];
    let newsUpdatedAt = '';
    let newsSource = '';
    try {
      const newsResult = await fetchAnimeNews({ requestText: createCurlRequestText() });
      news = newsResult.items;
      newsUpdatedAt = nowDate.toISOString();
      newsSource = 'gnn';
      console.log(`[build-snapshot] 动漫资讯已更新：${news.length} 条（${newsResult.sourceUrl}）`);
    } catch (error) {
      console.warn(
        `[build-snapshot] 动漫资讯抓取失败，保留上次资讯（${previous.news.length} 条）：${error && error.code ? error.code : error.message}`
      );
      news = previous.news;
      newsUpdatedAt = previous.newsUpdatedAt;
      newsSource = previous.newsSource;
    }
    const publicOutput = Object.assign({}, snapshot, {
      schemaVersion: 1,
      generator: 'fanli-github-actions-public',
      news,
      newsUpdatedAt,
      newsSource
    });
    const publicText = JSON.stringify(publicOutput);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, publicText, 'utf8');
    console.log(
      `[build-snapshot] 已生成 ${publicOutput.subjects.length} 部番、${publicOutput.episodes.length} 集、${publicOutput.news.length} 条资讯，${Buffer.byteLength(publicText, 'utf8')} 字节：${outputPath}`
    );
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

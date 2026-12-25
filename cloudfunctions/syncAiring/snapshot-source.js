const https = require('https');
const zlib = require('zlib');
const { parseAiringSnapshotDocument } = require('./shared/snapshot');

const DEFAULT_SNAPSHOT_BASE_URL = 'https://testingcf.jsdelivr.net/gh/beimiankang-lab/fanli@snapshot/snapshots';
const DEFAULT_TIMEOUT_MS = 2400;
const DEFAULT_BUDGET_MS = 2700;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const FALLBACK_DAYS = 3;

function sourceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function formatUtcDateKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(value.getTime())) {
    return '';
  }
  return value.toISOString().slice(0, 10);
}

function snapshotUrls(baseUrl, now) {
  const normalizedBase = String(baseUrl || DEFAULT_SNAPSHOT_BASE_URL).replace(/\/+$/, '');
  const current = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(current.getTime())) {
    return [];
  }
  const urls = [];
  for (let offset = 0; offset < FALLBACK_DAYS; offset += 1) {
    const day = new Date(current.getTime() - offset * 24 * 60 * 60 * 1000);
    urls.push(`${normalizedBase}/airing-${formatUtcDateKey(day)}.json`);
  }
  return urls;
}

function defaultRequestJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (handler, value) => {
      if (settled) {
        return;
      }
      settled = true;
      handler(value);
    };
    const request = https.get(
      url,
      {
        headers: {
          'User-Agent': 'fanli-snapshot-sync/1.0',
          Accept: 'application/json',
          'Accept-Encoding': 'gzip'
        }
      },
      (response) => {
        const status = Number(response.statusCode);
        if (status === 404) {
          response.resume();
          finish(reject, sourceError('SNAPSHOT_NOT_FOUND', '快照文件尚未发布'));
          return;
        }
        if (!(status >= 200 && status < 300)) {
          response.resume();
          finish(reject, sourceError('SNAPSHOT_HTTP_ERROR', `快照源返回 HTTP ${status}`));
          return;
        }
        let stream = response;
        if (String(response.headers['content-encoding'] || '').toLowerCase() === 'gzip') {
          stream = response.pipe(zlib.createGunzip());
        }
        const chunks = [];
        let bytes = 0;
        stream.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            request.destroy();
            finish(reject, sourceError('SNAPSHOT_TOO_LARGE', '快照文件超过大小限制'));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8');
            finish(resolve, JSON.parse(text));
          } catch (error) {
            finish(reject, sourceError('SNAPSHOT_INVALID_RESPONSE', '快照文件不是有效 JSON'));
          }
        });
        stream.on('error', () => {
          finish(reject, sourceError('SNAPSHOT_NETWORK_ERROR', '读取快照响应失败'));
        });
      }
    );
    const timer = setTimeout(() => {
      request.destroy();
      finish(reject, sourceError('SNAPSHOT_TIMEOUT', '请求快照超时'));
    }, Math.max(50, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
    request.on('error', () => {
      clearTimeout(timer);
      finish(reject, sourceError('SNAPSHOT_NETWORK_ERROR', '无法连接快照源'));
    });
    request.on('close', () => clearTimeout(timer));
  });
}

function createSnapshotSource(options) {
  const settings = options || {};
  const baseUrl = settings.baseUrl || DEFAULT_SNAPSHOT_BASE_URL;
  const requestJson = typeof settings.requestJson === 'function' ? settings.requestJson : defaultRequestJson;
  const timeoutMs = Number(settings.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const budgetMs = Number(settings.budgetMs) || DEFAULT_BUDGET_MS;
  const now = settings.now || (() => new Date());

  async function fetchSnapshot() {
    const startedAt = Date.now();
    const urls = snapshotUrls(baseUrl, now());
    let lastError = null;
    for (const url of urls) {
      const remaining = budgetMs - (Date.now() - startedAt);
      if (remaining < 150) {
        break;
      }
      try {
        const payload = await requestJson(url, Math.min(timeoutMs, remaining));
        const snapshot = parseAiringSnapshotDocument(payload);
        if (!snapshot) {
          throw sourceError('SNAPSHOT_INVALID_RESPONSE', '快照内容不完整');
        }
        return snapshot;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || sourceError('SNAPSHOT_TIMEOUT', '请求快照超时');
  }

  return { fetchSnapshot, urls: () => snapshotUrls(baseUrl, now()) };
}

module.exports = {
  DEFAULT_SNAPSHOT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_BUDGET_MS,
  createSnapshotSource,
  defaultRequestJson,
  formatUtcDateKey,
  snapshotUrls
};

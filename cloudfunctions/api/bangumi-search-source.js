const https = require('https');
const { SEARCH_RESULT_LIMIT } = require('./shared/search');

const DEFAULT_BASE_URL = 'https://api.bgm.tv';
const DEFAULT_USER_AGENT = 'fanli/0.1.0 (https://github.com/beimiankang-lab/fanli)';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function searchError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function defaultRequestJson(url, options) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let request;
    function finish(error, value) {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    }

    try {
      const target = new URL(url);
      const transport = target.protocol === 'http:' ? require('http') : https;
      const bodyText = JSON.stringify(options.body || {});
      const headers = Object.assign({}, options.headers || {}, {
        'Content-Length': Buffer.byteLength(bodyText, 'utf8')
      });
      request = transport.request({
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers
      }, (response) => {
        const statusCode = response.statusCode || 0;
        if (statusCode < 200 || statusCode >= 300) {
          response.resume();
          finish(searchError('BANGUMI_SEARCH_HTTP_ERROR', `Bangumi 搜索返回 HTTP ${statusCode}`));
          return;
        }
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          raw += chunk;
          if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) {
            request.destroy();
            finish(searchError('BANGUMI_SEARCH_INVALID_RESPONSE', 'Bangumi 搜索响应超过可接受大小'));
          }
        });
        response.on('end', () => {
          if (settled) {
            return;
          }
          try {
            finish(null, JSON.parse(raw));
          } catch (error) {
            finish(searchError('BANGUMI_SEARCH_INVALID_JSON', 'Bangumi 搜索返回了无法解析的数据'));
          }
        });
        response.on('error', (error) => {
          finish(searchError('BANGUMI_SEARCH_NETWORK_ERROR', `Bangumi 搜索响应中断：${error.message}`));
        });
      });
      request.on('error', (error) => {
        finish(error && error.code && String(error.code).indexOf('BANGUMI_SEARCH_') === 0
          ? error
          : searchError('BANGUMI_SEARCH_NETWORK_ERROR', `Bangumi 搜索请求失败：${error.message}`));
      });
      request.setTimeout(options.timeoutMs || DEFAULT_TIMEOUT_MS, () => {
        request.destroy();
        finish(searchError('BANGUMI_SEARCH_TIMEOUT', 'Bangumi 搜索请求超时'));
      });
      request.end(bodyText);
    } catch (error) {
      finish(searchError('BANGUMI_SEARCH_NETWORK_ERROR', `Bangumi 搜索请求失败：${error.message}`));
    }
  });
}

function buildSearchUrl(baseUrl, limit) {
  const normalizedBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const safeLimit = Math.min(
    Math.max(Number.isInteger(limit) ? limit : SEARCH_RESULT_LIMIT, 1),
    SEARCH_RESULT_LIMIT
  );
  return `${normalizedBase}/v0/search/subjects?limit=${safeLimit}&offset=0`;
}

/**
 * Bangumi 搜索的薄适配层：只发起请求并检查外层响应。
 * 过滤、展示字段与缓存摘要由 shared/search.js 决定，方便离线测试。
 */
function createBangumiSearchSource(options) {
  const settings = options || {};
  const baseUrl = settings.baseUrl || DEFAULT_BASE_URL;
  const requestJson = typeof settings.requestJson === 'function' ? settings.requestJson : defaultRequestJson;
  const timeoutMs = Number(settings.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const limit = Math.min(
    Math.max(Number.isInteger(settings.limit) ? settings.limit : SEARCH_RESULT_LIMIT, 1),
    SEARCH_RESULT_LIMIT
  );
  const headers = {
    'User-Agent': settings.userAgent || DEFAULT_USER_AGENT,
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };

  async function searchSubjects(keyword) {
    const query = typeof keyword === 'string' ? keyword.trim() : '';
    if (!query) {
      throw searchError('BANGUMI_SEARCH_INVALID_QUERY', 'Bangumi 搜索缺少关键词');
    }
    let payload;
    try {
      payload = await requestJson(buildSearchUrl(baseUrl, limit), {
        method: 'POST',
        headers,
        timeoutMs,
        body: {
          keyword: query,
          sort: 'match',
          filter: { type: [2], nsfw: false }
        }
      });
    } catch (error) {
      if (error && error.code && String(error.code).indexOf('BANGUMI_SEARCH_') === 0) {
        throw error;
      }
      throw searchError(
        'BANGUMI_SEARCH_NETWORK_ERROR',
        `Bangumi 搜索请求失败：${error && error.message ? error.message : '未知错误'}`
      );
    }
    if (payload === null || typeof payload !== 'object') {
      throw searchError('BANGUMI_SEARCH_INVALID_RESPONSE', 'Bangumi 搜索返回了空响应');
    }
    if (!Array.isArray(payload.data)) {
      throw searchError('BANGUMI_SEARCH_INVALID_RESPONSE', 'Bangumi 搜索响应格式异常');
    }
    return payload.data;
  }

  return {
    searchSubjects,
    baseUrl
  };
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  buildSearchUrl,
  createBangumiSearchSource,
  defaultRequestJson
};

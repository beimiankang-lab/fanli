const https = require('https');

const DEFAULT_ENDPOINT = 'https://graphql.anilist.co';
const DEFAULT_USER_AGENT = 'fanli/0.1.0 (https://github.com/beimiankang-lab/fanli)';
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

// Keep this query narrow: AniList is only a best-effort source for exact
// airing clocks. Synopsis, staff, characters and ratings stay on Bangumi.
const SEARCH_QUERY = [
  'query ($search: String) {',
  '  Page(page: 1, perPage: 10) {',
  '    media(search: $search, type: ANIME) {',
  '      id',
  '      title { romaji english native userPreferred }',
  '      synonyms',
  '      format',
  '      status',
  '      episodes',
  '      startDate { year month day }',
  '      airingSchedule(perPage: 100) {',
  '        nodes { episode airingAt }',
  '      }',
  '    }',
  '  }',
  '}'
].join('\n');

function anilistError(code, message) {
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
        family: 4,
        headers
      }, (response) => {
        const statusCode = response.statusCode || 0;
        if (statusCode < 200 || statusCode >= 300) {
          response.resume();
          finish(anilistError('ANILIST_HTTP_ERROR', `AniList 返回 HTTP ${statusCode}`));
          return;
        }
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          raw += chunk;
          if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) {
            request.destroy();
            finish(anilistError('ANILIST_INVALID_RESPONSE', 'AniList 响应超过可接受大小'));
          }
        });
        response.on('end', () => {
          if (settled) {
            return;
          }
          try {
            finish(null, JSON.parse(raw));
          } catch (error) {
            finish(anilistError('ANILIST_INVALID_JSON', 'AniList 返回了无法解析的数据'));
          }
        });
        response.on('error', (error) => {
          finish(anilistError('ANILIST_NETWORK_ERROR', `AniList 响应中断：${error.message}`));
        });
      });
      request.on('error', (error) => {
        finish(error && error.code && String(error.code).indexOf('ANILIST_') === 0
          ? error
          : anilistError('ANILIST_NETWORK_ERROR', `AniList 请求失败：${error.message}`));
      });
      request.setTimeout(options.timeoutMs || DEFAULT_TIMEOUT_MS, () => {
        request.destroy();
        finish(anilistError('ANILIST_TIMEOUT', 'AniList 请求超时'));
      });
      request.end(bodyText);
    } catch (error) {
      finish(anilistError('ANILIST_NETWORK_ERROR', `AniList 请求失败：${error.message}`));
    }
  });
}

/**
 * AniList 的薄适配层。只做搜索请求与外层响应检查，匹配和回填规则在
 * shared/precision.js。网络/接口失败统一带 error.code，供上层按"尽力而为"
 * 的补全策略隔离；该适配层永远不参与放送表主流程的成败判定。
 */
function createAnilistSource(options) {
  const settings = options || {};
  const endpoint = settings.endpoint || DEFAULT_ENDPOINT;
  const requestJson = typeof settings.requestJson === 'function' ? settings.requestJson : defaultRequestJson;
  const timeoutMs = Number(settings.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const headers = {
    'User-Agent': settings.userAgent || DEFAULT_USER_AGENT,
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };

  async function searchMedia(search) {
    const keyword = typeof search === 'string' ? search.trim() : '';
    if (!keyword) {
      throw anilistError('ANILIST_INVALID_QUERY', 'AniList 精确时刻查询缺少关键词');
    }
    let payload;
    try {
      payload = await requestJson(endpoint, {
        headers,
        timeoutMs,
        body: {
          query: SEARCH_QUERY,
          variables: { search: keyword }
        }
      });
    } catch (error) {
      if (error && error.code && String(error.code).indexOf('ANILIST_') === 0) {
        throw error;
      }
      throw anilistError('ANILIST_NETWORK_ERROR', `AniList 请求失败：${error && error.message ? error.message : '未知错误'}`);
    }
    if (payload === null || typeof payload !== 'object') {
      throw anilistError('ANILIST_INVALID_RESPONSE', 'AniList 返回了空响应');
    }
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const first = payload.errors[0] && payload.errors[0].message ? payload.errors[0].message : '未知错误';
      throw anilistError('ANILIST_GRAPHQL_ERROR', `AniList 返回错误：${String(first).slice(0, 160)}`);
    }
    const media = payload.data && payload.data.Page && payload.data.Page.media;
    if (!Array.isArray(media)) {
      throw anilistError('ANILIST_INVALID_RESPONSE', 'AniList 搜索结果格式异常');
    }
    return media;
  }

  return {
    searchMedia,
    endpoint
  };
}

module.exports = {
  DEFAULT_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  SEARCH_QUERY,
  createAnilistSource,
  defaultRequestJson
};

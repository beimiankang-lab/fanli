const https = require('https');

const DEFAULT_BASE_URL = 'https://api.bgm.tv';
const DEFAULT_USER_AGENT = 'fanli/0.1.0 (https://github.com/beimiankang-lab/fanli)';
const DEFAULT_TIMEOUT_MS = 10000;

function bangumiError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function positiveIntOrNull(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }
  const integer = Math.trunc(number);
  return integer > 0 ? integer : null;
}

function defaultRequestJson(url, options) {
  return new Promise((resolve, reject) => {
    let settled = false;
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

    let request;
    try {
      request = https.get(url, { headers: options.headers, family: 4 }, (response) => {
        const statusCode = response.statusCode || 0;
        if (statusCode < 200 || statusCode >= 300) {
          response.resume();
          finish(bangumiError('BANGUMI_HTTP_ERROR', `Bangumi 返回 HTTP ${statusCode}`));
          return;
        }
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          raw += chunk;
          if (raw.length > 5 * 1024 * 1024) {
            request.destroy();
            finish(bangumiError('BANGUMI_INVALID_RESPONSE', 'Bangumi 响应超过可接受大小'));
          }
        });
        response.on('end', () => {
          try {
            finish(null, JSON.parse(raw));
          } catch (error) {
            finish(bangumiError('BANGUMI_INVALID_JSON', 'Bangumi 返回了无法解析的数据'));
          }
        });
        response.on('error', (error) => {
          finish(bangumiError('BANGUMI_NETWORK_ERROR', `Bangumi 响应中断：${error.message}`));
        });
      });
      request.on('error', (error) => {
        finish(error && error.code && String(error.code).indexOf('BANGUMI_') === 0
          ? error
          : bangumiError('BANGUMI_NETWORK_ERROR', `Bangumi 请求失败：${error.message}`));
      });
      request.setTimeout(options.timeoutMs || DEFAULT_TIMEOUT_MS, () => {
        request.destroy();
        finish(bangumiError('BANGUMI_TIMEOUT', 'Bangumi 请求超时'));
      });
    } catch (error) {
      finish(bangumiError('BANGUMI_NETWORK_ERROR', `Bangumi 请求失败：${error.message}`));
    }
  });
}

/**
 * Bangumi 的薄数据源适配层。它只负责发请求、按 Bangumi 的分页协议取数据，
 * 并检查最基本的外层响应结构；筛选与规范化由 shared/airing.js 的纯逻辑完成。
 */
function createBangumiDataSource(options) {
  const settings = options || {};
  const baseUrl = String(settings.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const requestJson = typeof settings.requestJson === 'function' ? settings.requestJson : defaultRequestJson;
  const pageSize = Math.min(100, Math.max(1, Number(settings.pageSize) || 100));
  const maxPages = Math.max(1, Number(settings.maxPages) || 30);
  const headers = {
    'User-Agent': settings.userAgent || DEFAULT_USER_AGENT,
    Accept: 'application/json'
  };
  const timeoutMs = Number(settings.timeoutMs) || DEFAULT_TIMEOUT_MS;

  async function getJson(path) {
    let payload;
    try {
      payload = await requestJson(`${baseUrl}${path}`, { headers, timeoutMs });
    } catch (error) {
      if (error && error.code && String(error.code).indexOf('BANGUMI_') === 0) {
        throw error;
      }
      throw bangumiError('BANGUMI_NETWORK_ERROR', `Bangumi 请求失败：${error && error.message ? error.message : '未知错误'}`);
    }
    if (payload === null || typeof payload !== 'object') {
      throw bangumiError('BANGUMI_INVALID_RESPONSE', 'Bangumi 返回了空响应');
    }
    return payload;
  }

  async function fetchCalendar() {
    const payload = await getJson('/calendar');
    if (!Array.isArray(payload)) {
      throw bangumiError('BANGUMI_INVALID_RESPONSE', 'Bangumi 放送日历格式异常');
    }
    return payload;
  }

  async function fetchSubject(subjectId) {
    const id = positiveIntOrNull(subjectId);
    if (id === null) {
      throw bangumiError('BANGUMI_INVALID_ID', 'Bangumi 条目 ID 无效');
    }
    const payload = await getJson(`/v0/subjects/${id}`);
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw bangumiError('BANGUMI_INVALID_RESPONSE', `Bangumi 条目 ${id} 格式异常`);
    }
    return payload;
  }

  async function fetchEpisodes(subjectId) {
    const id = positiveIntOrNull(subjectId);
    if (id === null) {
      throw bangumiError('BANGUMI_INVALID_ID', 'Bangumi 条目 ID 无效');
    }
    const result = [];
    let offset = 0;
    let pages = 0;
    let total = null;
    let reachedEnd = false;

    while (pages < maxPages) {
      const payload = await getJson(`/v0/episodes?subject_id=${id}&type=0&limit=${pageSize}&offset=${offset}`);
      if (!payload || !Array.isArray(payload.data)) {
        throw bangumiError('BANGUMI_INVALID_RESPONSE', `Bangumi 条目 ${id} 的单集格式异常`);
      }
      pages += 1;
      result.push(...payload.data);
      if (typeof payload.total === 'number' && Number.isFinite(payload.total)) {
        total = payload.total;
      }
      if (payload.data.length === 0) {
        reachedEnd = true;
        break;
      }
      if (total !== null && offset + payload.data.length >= total) {
        reachedEnd = true;
        break;
      }
      if (total === null && payload.data.length < pageSize) {
        reachedEnd = true;
        break;
      }
      offset += payload.data.length;
    }

    if (!reachedEnd && total !== null && result.length < total) {
      throw bangumiError('BANGUMI_INVALID_RESPONSE', `Bangumi 条目 ${id} 的单集分页未取完`);
    }
    return result;
  }

  return { fetchCalendar, fetchSubject, fetchEpisodes };
}

module.exports = {
  createBangumiDataSource,
  DEFAULT_BASE_URL,
  DEFAULT_USER_AGENT,
  defaultRequestJson
};

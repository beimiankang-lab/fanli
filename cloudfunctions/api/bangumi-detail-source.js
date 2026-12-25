const DEFAULT_BASE_URL = 'https://api.bgm.tv';
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 20;
const USER_AGENT = 'fanli/0.1.0 (https://github.com/beimiankang-lab/fanli)';

function sourceError(code, message, status) {
  const error = new Error(message);
  error.code = code;
  if (status !== undefined) {
    error.status = status;
  }
  return error;
}

function normalizeBaseUrl(baseUrl) {
  return String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function buildSubjectUrl(baseUrl, subjectId) {
  return `${normalizeBaseUrl(baseUrl)}/v0/subjects/${subjectId}`;
}

function buildPersonsUrl(baseUrl, subjectId) {
  return `${normalizeBaseUrl(baseUrl)}/v0/subjects/${subjectId}/persons`;
}

function buildCharactersUrl(baseUrl, subjectId) {
  return `${normalizeBaseUrl(baseUrl)}/v0/subjects/${subjectId}/characters`;
}

function buildRelatedUrl(baseUrl, subjectId) {
  return `${normalizeBaseUrl(baseUrl)}/v0/subjects/${subjectId}/subjects`;
}

function buildEpisodesUrl(baseUrl, subjectId, offset, limit) {
  return `${normalizeBaseUrl(baseUrl)}/v0/episodes?subject_id=${subjectId}&type=0&limit=${limit}&offset=${offset}`;
}

async function defaultRequestJson(url, options) {
  const config = options || {};
  const fetchImpl = config.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw sourceError('BANGUMI_DETAIL_NETWORK_ERROR', 'No fetch implementation is available');
  }
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': config.userAgent || USER_AGENT
      },
      signal: controller.signal
    });
  } catch (error) {
    if (error && (error.name === 'AbortError' || controller.signal.aborted)) {
      throw sourceError('BANGUMI_DETAIL_TIMEOUT', `Bangumi detail request timed out: ${url}`);
    }
    throw sourceError('BANGUMI_DETAIL_NETWORK_ERROR', `Bangumi detail request failed: ${url}`);
  } finally {
    clearTimeout(timer);
  }
  const status = response && Number.isFinite(Number(response.status)) ? Number(response.status) : 0;
  if (status === 404) {
    throw sourceError('BANGUMI_DETAIL_NOT_FOUND', `Bangumi subject was not found: ${url}`, status);
  }
  if (!response || !response.ok) {
    throw sourceError('BANGUMI_DETAIL_HTTP_ERROR', `Bangumi detail request returned HTTP ${status}: ${url}`, status);
  }
  try {
    return await response.json();
  } catch (error) {
    throw sourceError('BANGUMI_DETAIL_INVALID_JSON', `Bangumi detail response was not valid JSON: ${url}`);
  }
}

/**
 * Bangumi detail adapter. Only the network layer lives here; all persistence
 * and presentation decisions are made by the shared detail helpers and api
 * handler, which are testable without real HTTP.
 */
function createBangumiDetailSource(options) {
  const config = options || {};
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;
  const pageSize = Number.isFinite(config.pageSize) && config.pageSize > 0 ? Math.trunc(config.pageSize) : DEFAULT_PAGE_SIZE;
  const maxPages = Number.isFinite(config.maxPages) && config.maxPages > 0 ? Math.trunc(config.maxPages) : DEFAULT_MAX_PAGES;
  const requestJson = typeof config.requestJson === 'function'
    ? config.requestJson
    : (url) => defaultRequestJson(url, { fetchImpl: config.fetchImpl, timeoutMs });

  function parseId(rawId) {
    const text = typeof rawId === 'number' ? String(rawId) : typeof rawId === 'string' ? rawId.trim() : '';
    if (!/^[1-9]\d*$/.test(text)) {
      throw sourceError('BANGUMI_DETAIL_INVALID_ID', 'Subject id must be a positive integer');
    }
    return text;
  }

  async function fetchEpisodes(subjectId) {
    const all = [];
    let total = null;
    for (let page = 0; page < maxPages; page += 1) {
      const payload = await requestJson(buildEpisodesUrl(baseUrl, subjectId, page * pageSize, pageSize));
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
        throw sourceError('BANGUMI_DETAIL_INVALID_RESPONSE', 'Bangumi episodes response has no data array');
      }
      all.push(...payload.data);
      const numericTotal = Number(payload.total);
      if (Number.isFinite(numericTotal) && numericTotal >= 0) {
        total = numericTotal;
      }
      if (payload.data.length < pageSize) {
        break;
      }
      if (total !== null && all.length >= total) {
        break;
      }
    }
    return all;
  }

  async function fetchSubjectBundle(rawId) {
    const subjectId = parseId(rawId);
    const [subject, persons, characters, related] = await Promise.all([
      requestJson(buildSubjectUrl(baseUrl, subjectId)),
      requestJson(buildPersonsUrl(baseUrl, subjectId)),
      requestJson(buildCharactersUrl(baseUrl, subjectId)),
      requestJson(buildRelatedUrl(baseUrl, subjectId))
    ]);
    if (!subject || typeof subject !== 'object' || Array.isArray(subject)) {
      throw sourceError('BANGUMI_DETAIL_INVALID_RESPONSE', 'Bangumi subject response is not an object');
    }
    if (!Array.isArray(persons) || !Array.isArray(characters) || !Array.isArray(related)) {
      throw sourceError('BANGUMI_DETAIL_INVALID_RESPONSE', 'Bangumi detail sub-resource response is not an array');
    }
    const episodes = await fetchEpisodes(subjectId);
    return { subject, persons, characters, related, episodes };
  }

  return { fetchSubjectBundle };
}

module.exports = {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_PAGES,
  DEFAULT_PAGE_SIZE,
  DEFAULT_TIMEOUT_MS,
  USER_AGENT,
  buildCharactersUrl,
  buildEpisodesUrl,
  buildPersonsUrl,
  buildRelatedUrl,
  buildSubjectUrl,
  createBangumiDetailSource,
  defaultRequestJson
};

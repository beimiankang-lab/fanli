const { execFile } = require('node:child_process');
const {
  NEWS_ITEM_LIMIT,
  NEWS_SOURCE,
  NEWS_SOURCE_LABEL,
  normalizeNewsItem
} = require('../shared/news');

const GNN_ANIME_URL = 'https://acg.gamer.com.tw/news.php?p=anime';

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, decimal) => {
      const code = Number(decimal);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&hellip;/gi, '…')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–');
}

function cleanHtmlText(value) {
  return decodeHtmlEntities(String(value || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .replace(/&[a-z0-9#]{1,10}\.\.\.\s*$/i, '')
    .replace(/繼續閱讀\s*$/i, '')
    .trim();
}

function absoluteUrl(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }
  if (text.startsWith('//')) {
    return `https:${text}`;
  }
  if (/^https?:\/\//i.test(text)) {
    return text;
  }
  if (text.startsWith('/')) {
    return `https://gnn.gamer.com.tw${text}`;
  }
  return '';
}

function parseGnnAnimeNewsHtml(html, options) {
  const settings = options || {};
  const limit = Number.isInteger(settings.limit) && settings.limit > 0 ? settings.limit : NEWS_ITEM_LIMIT;
  const source = String(html || '');
  const blocks = source.split(/<div[^>]*class=["'][^"']*\bGN-lbox2B\b[^"']*["'][^>]*>/i).slice(1);
  const items = [];
  const seen = new Set();

  for (const block of blocks) {
    const titleMatch = /<h1[^>]*class=["'][^"']*\bGN-lbox2D\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!titleMatch) {
      continue;
    }
    const href = absoluteUrl(titleMatch[1]);
    const snMatch = /[?&]sn=(\d+)/i.exec(href);
    if (!snMatch) {
      continue;
    }
    const sn = snMatch[1];
    const id = `gnn-${sn}`;
    if (seen.has(id)) {
      continue;
    }
    const title = cleanHtmlText(titleMatch[2]);
    if (!title) {
      continue;
    }

    const summaryMatch = /<p[^>]*class=["'][^"']*\bGN-lbox2C\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const summary = summaryMatch
      ? cleanHtmlText(summaryMatch[1].replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, ' '))
      : '';

    const coverMatch = /<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(block);
    const coverUrl = coverMatch ? absoluteUrl(coverMatch[1]) : '';

    const item = normalizeNewsItem({
      id,
      title,
      summary,
      coverUrl,
      url: `https://gnn.gamer.com.tw/detail.php?sn=${sn}`,
      source: NEWS_SOURCE,
      sourceLabel: NEWS_SOURCE_LABEL,
      publishedAt: ''
    });
    if (!item) {
      continue;
    }
    seen.add(id);
    items.push(item);
    if (items.length >= limit) {
      break;
    }
  }
  return items;
}

function createCurlRequestText() {
  return function curlRequestText(url) {
    return new Promise((resolve, reject) => {
      execFile(
        'curl',
        ['-4', '-L', '--fail', '--silent', '--show-error', '--max-time', '25', url],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            const failure = new Error(`GNN 请求失败：${error.code === 28 ? '超时' : (stderr || error.message).trim()}`);
            failure.code = error.code === 28 ? 'NEWS_TIMEOUT' : 'NEWS_NETWORK_ERROR';
            reject(failure);
            return;
          }
          resolve(stdout);
        }
      );
    });
  };
}

async function fetchAnimeNews(options) {
  const settings = options || {};
  const requestText = typeof settings.requestText === 'function'
    ? settings.requestText
    : createCurlRequestText();
  const html = await requestText(GNN_ANIME_URL);
  const limit = Number.isInteger(settings.limit) && settings.limit > 0 ? settings.limit : NEWS_ITEM_LIMIT;
  const items = parseGnnAnimeNewsHtml(html, { limit });
  if (items.length === 0) {
    const failure = new Error('GNN 动漫分类页没有解析出任何资讯');
    failure.code = 'NEWS_EMPTY';
    throw failure;
  }
  return {
    items,
    sourceUrl: GNN_ANIME_URL
  };
}

module.exports = {
  GNN_ANIME_URL,
  cleanHtmlText,
  createCurlRequestText,
  decodeHtmlEntities,
  fetchAnimeNews,
  parseGnnAnimeNewsHtml
};

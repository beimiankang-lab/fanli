function textOf(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function dateKeyOrEmpty(value) {
  const text = textOf(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) {
    return '';
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return '';
  }
  return text;
}

function presentSearchItem(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  if (!id) {
    return null;
  }
  const name = textOf(raw.name);
  const nameCn = textOf(raw.nameCn) || textOf(raw.name_cn);
  const displayName = nameCn || name || `未命名番剧 #${id}`;
  const originalName = name && name !== displayName ? name : '';
  const firstAirDate = dateKeyOrEmpty(raw.firstAirDate) || dateKeyOrEmpty(raw.date);
  const coverUrl = textOf(raw.coverUrl);
  return {
    id,
    displayName,
    originalName,
    coverUrl: /^https?:\/\//i.test(coverUrl) ? coverUrl : '',
    firstAirDate,
    firstAirDateLabel: firstAirDate ? `${firstAirDate} 首播` : '首播日期未定'
  };
}

/**
 * 把 api 的搜索响应转换为搜索页可渲染的状态，同时区分失败与空结果。
 */
function interpretSearchResult(result) {
  if (
    !result ||
    typeof result !== 'object' ||
    result.ok !== true ||
    !result.data ||
    typeof result.data !== 'object' ||
    !Array.isArray(result.data.items)
  ) {
    const error = result && typeof result === 'object' && result.error && typeof result.error === 'object'
      ? result.error
      : {};
    const message = textOf(error.message) || '搜索暂时不可用，请稍后重试。';
    return { ok: false, message };
  }
  const items = result.data.items.map(presentSearchItem).filter(Boolean);
  return {
    ok: true,
    items,
    count: items.length,
    keyword: textOf(result.data.keyword)
  };
}

module.exports = {
  interpretSearchResult,
  presentSearchItem
};

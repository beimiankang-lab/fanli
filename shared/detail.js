const {
  formatBeijingDateTime,
  formatBeijingTime,
  getBeijingDateKey,
  normalizeDateKey,
  toValidDate
} = require('./time');
const {
  determineAiringStatus,
  normalizeEpisodes,
  normalizeSubject,
  UNKNOWN_TIME_LABEL
} = require('./airing');

const FALLBACK_TITLE = '未命名番剧';
const LAG_NOTICE = '资料来自 Bangumi 社区，可能滞后或缺失。';
const STATUS_LABELS = { airing: '连载中', ended: '已完结', upcoming: '即将开播' };
const RELATED_TYPE_LABELS = { 1: '书籍', 2: '动画', 3: '音乐', 4: '游戏', 6: '三次元' };
const PRODUCTION_KEYS = [
  ['导演', '导演'],
  ['动画制作', '动画制作'],
  ['制作', '制作公司'],
  ['製作', '製作'],
  ['系列构成', '系列构成'],
  ['原作', '原作'],
  ['人物设定', '角色设定'],
  ['音乐', '音乐']
];

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function positiveInteger(value) {
  const number = finiteNumber(value);
  if (number === null || number <= 0) {
    return null;
  }
  return Math.trunc(number);
}

function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function firstImageUrl(images) {
  if (!images || typeof images !== 'object') {
    return '';
  }
  for (const key of ['small', 'grid', 'medium', 'large']) {
    const url = textOrEmpty(images[key]);
    if (isHttpUrl(url)) {
      return url;
    }
  }
  return '';
}

function infoboxValueToText(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') {
          return item.trim();
        }
        if (item && typeof item === 'object') {
          return textOrEmpty(item.v !== undefined ? item.v : item.value);
        }
        return '';
      })
      .filter(Boolean)
      .join(' / ')
      .trim();
  }
  if (value && typeof value === 'object') {
    return textOrEmpty(value.v !== undefined ? value.v : value.value);
  }
  return '';
}

function normalizeRating(rawRating) {
  const rating = rawRating && typeof rawRating === 'object' ? rawRating : {};
  const score = finiteNumber(rating.score);
  const total = finiteNumber(rating.total);
  const rank = positiveInteger(rating.rank);
  return {
    score: score !== null ? score : null,
    rank,
    total: total !== null && total > 0 ? Math.trunc(total) : 0
  };
}

function normalizeTags(rawTags) {
  if (!Array.isArray(rawTags)) {
    return [];
  }
  const tags = [];
  const seen = new Set();
  rawTags.forEach((rawTag) => {
    if (typeof rawTag === 'string') {
      const name = textOrEmpty(rawTag);
      if (name && !seen.has(name)) {
        seen.add(name);
        tags.push({ name, count: 0 });
      }
      return;
    }
    if (!rawTag || typeof rawTag !== 'object') {
      return;
    }
    const name = textOrEmpty(rawTag.name);
    if (!name || seen.has(name)) {
      return;
    }
    seen.add(name);
    const count = finiteNumber(rawTag.count);
    tags.push({ name, count: count !== null && count > 0 ? Math.trunc(count) : 0 });
  });
  return tags;
}

function normalizeInfobox(rawInfobox) {
  if (!Array.isArray(rawInfobox)) {
    return [];
  }
  const entries = [];
  rawInfobox.forEach((entry) => {
    if (!entry || typeof entry !== 'object') {
      return;
    }
    const key = textOrEmpty(entry.key);
    const value = infoboxValueToText(entry.value);
    if (key && value) {
      entries.push({ key, value });
    }
  });
  return entries;
}

function extractProduction(infobox) {
  const entries = Array.isArray(infobox) ? infobox : [];
  const values = {};
  entries.forEach((entry) => {
    if (entry && entry.key && entry.value && !values[entry.key]) {
      values[entry.key] = entry.value;
    }
  });
  const production = [];
  PRODUCTION_KEYS.forEach(([key, label]) => {
    if (values[key]) {
      production.push({ label, value: values[key] });
    }
  });
  return production;
}

function normalizeStaffMembers(rawPersons) {
  if (!Array.isArray(rawPersons)) {
    return [];
  }
  const staff = [];
  const seen = new Set();
  rawPersons.forEach((rawPerson, index) => {
    if (!rawPerson || typeof rawPerson !== 'object') {
      return;
    }
    const name = textOrEmpty(rawPerson.name);
    if (!name) {
      return;
    }
    const relation = textOrEmpty(rawPerson.relation);
    const personId = positiveInteger(rawPerson.id);
    const key = `${personId === null ? name : personId}|${relation}|${index}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    staff.push({
      id: `${personId !== null ? String(personId) : name}:${relation || 'staff'}:${index}`,
      name,
      relation,
      imageUrl: firstImageUrl(rawPerson.images)
    });
  });
  return staff;
}

function normalizeCharacters(rawCharacters) {
  if (!Array.isArray(rawCharacters)) {
    return [];
  }
  const characters = [];
  const seen = new Set();
  rawCharacters.forEach((rawCharacter, index) => {
    if (!rawCharacter || typeof rawCharacter !== 'object') {
      return;
    }
    const name = textOrEmpty(rawCharacter.name);
    if (!name) {
      return;
    }
    const characterId = positiveInteger(rawCharacter.id);
    const key = characterId !== null ? String(characterId) : `${name}|${index}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const actors = [];
    (Array.isArray(rawCharacter.actors) ? rawCharacter.actors : []).forEach((rawActor) => {
      if (!rawActor || typeof rawActor !== 'object') {
        return;
      }
      const actorName = textOrEmpty(rawActor.name);
      if (!actorName) {
        return;
      }
      const actorId = positiveInteger(rawActor.id);
      actors.push({
        id: actorId !== null ? String(actorId) : '',
        name: actorName,
        imageUrl: firstImageUrl(rawActor.images)
      });
    });
    characters.push({
      id: characterId !== null ? String(characterId) : `${name}:${index}`,
      name,
      relation: textOrEmpty(rawCharacter.relation),
      imageUrl: firstImageUrl(rawCharacter.images),
      actors,
      actorText: actors.map((actor) => actor.name).join(' / ')
    });
  });
  return characters;
}

function normalizeRelatedSubjects(rawRelated) {
  if (!Array.isArray(rawRelated)) {
    return [];
  }
  const related = [];
  const seen = new Set();
  rawRelated.forEach((rawSubject) => {
    if (!rawSubject || typeof rawSubject !== 'object') {
      return;
    }
    const id = positiveInteger(rawSubject.id);
    if (id === null || seen.has(String(id))) {
      return;
    }
    seen.add(String(id));
    const name = textOrEmpty(rawSubject.name);
    const nameCn = textOrEmpty(rawSubject.name_cn);
    const type = finiteNumber(rawSubject.type);
    related.push({
      id: String(id),
      name,
      nameCn,
      displayName: nameCn || name || `未命名条目 #${id}`,
      relation: textOrEmpty(rawSubject.relation),
      type: type !== null ? Math.trunc(type) : null,
      typeLabel: type !== null ? RELATED_TYPE_LABELS[type] || '' : '',
      metaText: [textOrEmpty(rawSubject.relation), type !== null ? RELATED_TYPE_LABELS[type] || '' : ''].filter(Boolean).join(' · '),
      coverUrl: firstImageUrl(rawSubject.images)
    });
  });
  return related;
}

/**
 * Turn a Bangumi /v0/subjects/{id} payload into the fields owned by the detail
 * slice. Sync-owned fields are deliberately absent; mergeDetailSubject keeps
 * any of them that already exist on the subject document.
 */
function normalizeDetailSubject(rawSubject, nowIso) {
  if (!rawSubject || typeof rawSubject !== 'object') {
    return null;
  }
  const base = normalizeSubject(rawSubject, null, nowIso);
  if (!base) {
    return null;
  }
  const infobox = normalizeInfobox(rawSubject.infobox);
  return {
    id: base.id,
    bangumiId: base.bangumiId,
    type: base.type,
    platform: base.platform,
    name: base.name,
    nameCn: base.nameCn,
    displayName: base.displayName,
    summary: base.summary,
    coverUrl: base.coverUrl,
    firstAirDate: base.firstAirDate,
    endDate: base.endDate,
    totalEpisodes: base.totalEpisodes,
    isJapanese: base.isJapanese,
    metaTags: base.metaTags,
    rating: normalizeRating(rawSubject.rating),
    tags: normalizeTags(rawSubject.tags),
    infobox,
    production: extractProduction(infobox),
    staff: [],
    characters: [],
    related: [],
    source: 'bangumi',
    sourceLabel: 'Bangumi',
    detailFetchedAt: nowIso,
    updatedAt: nowIso
  };
}

function normalizeDetailBundle(bundle, nowIso) {
  if (!bundle || typeof bundle !== 'object') {
    return null;
  }
  const subject = normalizeDetailSubject(bundle.subject, nowIso);
  if (!subject) {
    return null;
  }
  subject.staff = normalizeStaffMembers(bundle.persons);
  subject.characters = normalizeCharacters(bundle.characters);
  subject.related = normalizeRelatedSubjects(bundle.related);
  const episodes = normalizeEpisodes(bundle.episodes, subject, nowIso);
  return { subject, episodes };
}

const PRESERVED_SUBJECT_FIELDS = [
  'type',
  'platform',
  'metaTags',
  'isJapanese',
  'airWeekday',
  'endDate',
  'airingStatus',
  'isAiring',
  'episodeCount',
  'airTimeUtc',
  'hasExactTime',
  'syncedAt'
];

function mergeDetailSubject(existingSubject, detailSubject) {
  if (!detailSubject) {
    return null;
  }
  const existing = existingSubject && typeof existingSubject === 'object' ? existingSubject : null;
  const merged = existing ? Object.assign({}, existing, detailSubject) : Object.assign({}, detailSubject);
  if (existing) {
    PRESERVED_SUBJECT_FIELDS.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(existing, field)) {
        merged[field] = existing[field];
      }
    });
  }
  delete merged._id;
  return merged;
}

function mergeDetailEpisodes(existingEpisodes, detailEpisodes) {
  const byId = new Map();
  const byNumber = new Map();
  (Array.isArray(existingEpisodes) ? existingEpisodes : []).forEach((episode) => {
    if (!episode || typeof episode !== 'object') {
      return;
    }
    if (episode.id !== undefined && episode.id !== null) {
      byId.set(String(episode.id), episode);
    }
    if (episode.number !== undefined && episode.number !== null) {
      byNumber.set(`${String(episode.subjectId)}:${episode.number}`, episode);
    }
  });
  return (Array.isArray(detailEpisodes) ? detailEpisodes : []).map((episode) => {
    const existing = byId.get(String(episode.id)) || byNumber.get(`${String(episode.subjectId)}:${episode.number}`);
    if (!existing) {
      return Object.assign({}, episode);
    }
    const merged = Object.assign({}, existing, episode);
    delete merged._id;
    const exact = toValidDate(existing.airTimeUtc);
    if (exact) {
      merged.airTimeUtc = exact.toISOString();
      merged.hasExactTime = true;
      merged.displayDateKey = getBeijingDateKey(exact) || episode.airDate || '';
    } else {
      merged.airTimeUtc = null;
      merged.hasExactTime = false;
      merged.displayDateKey = episode.airDate || '';
    }
    return merged;
  });
}

function buildDetailView(input) {
  const options = input || {};
  const subject = options.subject && typeof options.subject === 'object' ? options.subject : {};
  const nowDate = toValidDate(options.now);
  const todayKey = nowDate ? getBeijingDateKey(nowDate) : '';
  const rawEpisodes = Array.isArray(options.episodes) ? options.episodes : [];
  const subjectId = textOrEmpty(subject.id) || textOrEmpty(subject.bangumiId);
  const name = textOrEmpty(subject.name);
  const nameCn = textOrEmpty(subject.nameCn);
  const displayName = textOrEmpty(subject.displayName) || nameCn || name || `${FALLBACK_TITLE} #${subjectId || '?'}`;
  const originalName = name && name !== displayName ? name : '';
  const firstAirDate = normalizeDateKey(subject.firstAirDate) || '';
  const totalEpisodes = positiveInteger(subject.totalEpisodes);
  const status = STATUS_LABELS[subject.airingStatus]
    ? subject.airingStatus
    : determineAiringStatus({
        firstAirDate: firstAirDate || null,
        endDate: normalizeDateKey(subject.endDate),
        totalEpisodes,
        episodes: rawEpisodes,
        todayKey
      });
  const rating = normalizeRating(subject.rating);
  const ratingScore = rating.score;
  const tags = normalizeTags(subject.tags);
  const infobox = normalizeInfobox(subject.infobox);
  const production = Array.isArray(subject.production) && subject.production.length
    ? subject.production.filter((entry) => entry && entry.label && entry.value).map((entry) => ({ label: textOrEmpty(entry.label), value: textOrEmpty(entry.value) }))
    : extractProduction(infobox);
  const staff = Array.isArray(subject.staff) ? subject.staff.filter((member) => member && objectHasText(member.name)) : [];
  const characters = Array.isArray(subject.characters) ? subject.characters.filter((character) => character && objectHasText(character.name)) : [];
  const related = Array.isArray(subject.related) ? subject.related.filter((item) => item && objectHasText(item.displayName)) : [];
  const fetchedAt = textOrEmpty(subject.detailFetchedAt);
  const fetchedAtLabel = formatBeijingDateTime(fetchedAt) ? `资料更新于 ${formatBeijingDateTime(fetchedAt)}` : '';

  const episodes = rawEpisodes
    .filter((episode) => episode && typeof episode === 'object')
    .map((episode, index) => {
      const number = positiveInteger(episode.number);
      const airDate = normalizeDateKey(episode.airDate) || '';
      const exact = toValidDate(episode.airTimeUtc);
      const hasExactTime = Boolean(exact);
      const dateText = hasExactTime
        ? formatBeijingDateTime(exact)
        : airDate || '放送日期未定';
      return {
        id: textOrEmpty(episode.id) || `${subjectId}:view-${index + 1}`,
        number,
        numberLabel: number !== null ? `第${number}话` : '单集',
        title: textOrEmpty(episode.title) || (number !== null ? `第${number}话` : '单集'),
        originalTitle: textOrEmpty(episode.originalTitle),
        airDate,
        dateText,
        timeText: hasExactTime ? '北京时间' : UNKNOWN_TIME_LABEL,
        hasExactTime,
        airTimeUtc: hasExactTime ? exact.toISOString() : null,
        duration: textOrEmpty(episode.duration) || ''
      };
    })
    .sort((a, b) => {
      const aNumber = a.number === null ? Number.POSITIVE_INFINITY : a.number;
      const bNumber = b.number === null ? Number.POSITIVE_INFINITY : b.number;
      if (aNumber !== bNumber) {
        return aNumber - bNumber;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  return {
    subject: {
      id: subjectId,
      name,
      nameCn,
      displayName,
      originalName,
      coverUrl: isHttpUrl(subject.coverUrl) ? subject.coverUrl.trim() : '',
      summary: textOrEmpty(subject.summary),
      firstAirDate,
      firstAirDateLabel: firstAirDate ? `${firstAirDate} 首播` : '首播日期未定',
      totalEpisodes,
      totalEpisodesLabel: totalEpisodes !== null ? `${totalEpisodes}话` : '话数未定',
      status,
      statusLabel: STATUS_LABELS[status] || '状态未定',
      rating: {
        score: rating.score,
        rank: rating.rank,
        total: rating.total,
        hasRating: ratingScore !== null && ratingScore > 0,
        scoreText: ratingScore !== null && ratingScore > 0 ? `${ratingScore} 分` : '暂无评分',
        rankText: rating.rank !== null ? `Bangumi 排名 #${rating.rank}` : ''
      },
      tags,
      infobox,
      production,
      staff,
      characters,
      related,
      sourceLabel: 'Bangumi',
      lagNotice: LAG_NOTICE,
      detailFetchedAt: fetchedAt,
      fetchedAtLabel
    },
    episodes,
    fromCache: options.fromCache === true
  };
}

function objectHasText(value) {
  return typeof value === 'string' ? value.trim().length > 0 : Boolean(value);
}

module.exports = {
  LAG_NOTICE,
  buildDetailView,
  extractProduction,
  mergeDetailEpisodes,
  mergeDetailSubject,
  normalizeCharacters,
  normalizeDetailBundle,
  normalizeDetailSubject,
  normalizeInfobox,
  normalizeRating,
  normalizeRelatedSubjects,
  normalizeStaffMembers,
  normalizeTags
};

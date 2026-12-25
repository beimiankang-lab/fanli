const {
  formatBeijingTime,
  getBeijingDateKey,
  normalizeDateKey,
  toValidDate
} = require('./time');
const {
  makeEpisodeLabel,
  normalizeSubjectId,
  resolveAiringStatus
} = require('./follows');
const { normalizeTemplateId } = require('./reminders');

const REMINDER_LEAD_MS = 30 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const THING_FIELD_MAX_LENGTH = 20;
const SINGLE_REMINDER_PAGE_PREFIX = 'pages/detail/index';
const MULTI_REMINDER_PAGE = 'pages/today/index';

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function positiveInteger(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }
  return Math.floor(number);
}

function getWindowStartMs(value) {
  const date = toValidDate(value);
  if (!date) {
    return null;
  }
  return Math.floor(date.getTime() / WINDOW_MS) * WINDOW_MS;
}

function makeWindowKey(value) {
  const startMs = getWindowStartMs(value);
  return startMs === null ? '' : new Date(startMs).toISOString();
}

/**
 * 校验推送所需的模板配置。模板 ID、三个字段关键词缺一不可且不能重复。
 */
function resolveTemplateConfig(templateConfig) {
  const section = templateConfig && typeof templateConfig === 'object' && !Array.isArray(templateConfig)
    ? templateConfig.subscribeTemplate
    : null;
  if (!section || typeof section !== 'object' || Array.isArray(section)) {
    return null;
  }
  const templateId = normalizeTemplateId(section.id);
  const fields = section.fields && typeof section.fields === 'object' ? section.fields : {};
  const name = textOrEmpty(fields.name);
  const episode = textOrEmpty(fields.episode);
  const time = textOrEmpty(fields.time);
  if (!templateId || !name || !episode || !time) {
    return null;
  }
  if (new Set([name, episode, time]).size !== 3) {
    return null;
  }
  return {
    templateId,
    title: textOrEmpty(section.title),
    fields: { name, episode, time }
  };
}

function compareCandidates(a, b) {
  if (a.openid !== b.openid) {
    return a.openid < b.openid ? -1 : 1;
  }
  if (a.targetMs !== b.targetMs) {
    return a.targetMs - b.targetMs;
  }
  const aSubject = Number(a.subjectId);
  const bSubject = Number(b.subjectId);
  if (aSubject !== bSubject) {
    return aSubject - bSubject;
  }
  const aNumber = a.number === null ? Number.POSITIVE_INFINITY : a.number;
  const bNumber = b.number === null ? Number.POSITIVE_INFINITY : b.number;
  if (aNumber !== bNumber) {
    return aNumber - bNumber;
  }
  return a.episodeId < b.episodeId ? -1 : a.episodeId > b.episodeId ? 1 : 0;
}

/**
 * 从最新收藏、连载状态、单集与时钟推导当前 15 分钟窗口内的提醒候选。
 * 仅保留连载中、已收藏、remind === true、目标触发时刻尚未过去的条目。
 */
function buildReminderCandidates(input) {
  const options = input || {};
  const nowDate = toValidDate(options.now);
  if (!nowDate) {
    throw new TypeError('buildReminderCandidates requires a valid now value');
  }
  const nowMs = nowDate.getTime();
  const todayKey = getBeijingDateKey(nowDate);
  const currentWindowStartMs = getWindowStartMs(nowDate);
  const subjectsById = {};
  (Array.isArray(options.subjects) ? options.subjects : []).forEach((subject) => {
    if (!subject || typeof subject !== 'object') {
      return;
    }
    const id = normalizeSubjectId(subject.id);
    if (id) {
      subjectsById[id] = subject;
    }
  });
  const episodesBySubjectId = options.episodesBySubjectId && typeof options.episodesBySubjectId === 'object'
    ? options.episodesBySubjectId
    : {};
  const seenFollows = new Set();
  const seenEpisodes = new Set();
  const candidates = [];

  (Array.isArray(options.follows) ? options.follows : []).forEach((follow) => {
    if (!follow || typeof follow !== 'object' || follow.remind !== true) {
      return;
    }
    const openid = textOrEmpty(follow.openid);
    const subjectId = normalizeSubjectId(follow.subjectId);
    if (!openid || !subjectId) {
      return;
    }
    const followKey = `${openid}\u0000${subjectId}`;
    if (seenFollows.has(followKey)) {
      return;
    }
    seenFollows.add(followKey);

    const subject = subjectsById[subjectId];
    if (!subject) {
      return;
    }
    const episodes = Array.isArray(episodesBySubjectId[subjectId]) ? episodesBySubjectId[subjectId] : [];
    if (resolveAiringStatus(subject, episodes, todayKey) !== 'airing') {
      return;
    }
    const subjectName = textOrEmpty(subject.displayName) || textOrEmpty(subject.nameCn)
      || textOrEmpty(subject.name) || `未命名番剧 #${subjectId}`;

    episodes.forEach((episode) => {
      if (!episode || typeof episode !== 'object') {
        return;
      }
      const number = positiveInteger(episode.number);
      const episodeId = textOrEmpty(episode.id);
      // 同一部番的同一话只应提醒一次，即使缓存里出现了两条 id 不同的同话记录。
      const episodeKey = `${followKey}\u0000${number === null
        ? (episodeId || `${episode.displayDateKey || ''}:${episode.airTimeUtc || ''}`)
        : `number:${number}`}`;
      if (seenEpisodes.has(episodeKey)) {
        return;
      }

      const exact = toValidDate(episode.airTimeUtc);
      let targetMs;
      let kind;
      let dateKey;
      let airTimeUtc = null;
      let airTimeMs = null;
      let timeText;
      if (exact) {
        const airMs = exact.getTime();
        targetMs = airMs - REMINDER_LEAD_MS;
        kind = 'precise';
        dateKey = getBeijingDateKey(exact);
        airTimeUtc = exact.toISOString();
        airTimeMs = airMs;
        timeText = `${formatBeijingTime(exact)} 开播`;
      } else {
        dateKey = normalizeDateKey(episode.displayDateKey) || normalizeDateKey(episode.airDate);
        if (!dateKey || dateKey !== todayKey) {
          return;
        }
        targetMs = Date.parse(`${dateKey}T09:00:00+08:00`);
        if (!Number.isFinite(targetMs)) {
          return;
        }
        kind = 'date_only';
        timeText = '今日更新';
      }

      if (!dateKey || targetMs < nowMs) {
        return;
      }
      const windowStartMs = Math.floor(targetMs / WINDOW_MS) * WINDOW_MS;
      if (windowStartMs !== currentWindowStartMs) {
        return;
      }
      seenEpisodes.add(episodeKey);
      candidates.push({
        openid,
        subjectId,
        subjectName,
        episodeId,
        number,
        episodeLabel: makeEpisodeLabel(number),
        kind,
        targetMs,
        targetTimeUtc: new Date(targetMs).toISOString(),
        windowStartMs,
        windowEndMs: windowStartMs + WINDOW_MS,
        windowKey: new Date(windowStartMs).toISOString(),
        dateKey,
        airTimeUtc,
        airTimeMs,
        timeText,
        scheduleLabel: kind === 'precise' ? timeText : '今日更新'
      });
    });
  });

  candidates.sort(compareCandidates);
  return candidates;
}

function groupReminderCandidates(candidates, templateId) {
  const id = normalizeTemplateId(templateId);
  if (!id) {
    return [];
  }
  const groups = new Map();
  (Array.isArray(candidates) ? candidates : []).forEach((candidate) => {
    if (!candidate || !candidate.openid || !candidate.windowStartMs) {
      return;
    }
    const key = `${candidate.openid}\u0000${id}\u0000${candidate.windowStartMs}`;
    if (!groups.has(key)) {
      groups.set(key, {
        openid: candidate.openid,
        templateId: id,
        windowStartMs: candidate.windowStartMs,
        windowEndMs: candidate.windowStartMs + WINDOW_MS,
        windowKey: new Date(candidate.windowStartMs).toISOString(),
        items: []
      });
    }
    const plan = groups.get(key);
    plan.items.push(candidate);
    plan.items.sort(compareCandidates);
  });
  return Array.from(groups.values()).sort((a, b) => {
    if (a.windowStartMs !== b.windowStartMs) {
      return a.windowStartMs - b.windowStartMs;
    }
    return a.openid < b.openid ? -1 : a.openid > b.openid ? 1 : 0;
  });
}

function buildReminderPlan(input) {
  const options = input || {};
  const templateId = normalizeTemplateId(options.templateId);
  if (!templateId) {
    return [];
  }
  const candidates = buildReminderCandidates(options);
  return groupReminderCandidates(candidates, templateId);
}

function truncateThingValue(value, maxLength) {
  const characters = Array.from(textOrEmpty(value));
  if (characters.length <= maxLength) {
    return characters.join('');
  }
  return `${characters.slice(0, Math.max(0, maxLength - 1)).join('')}…`;
}

/**
 * 按集中配置的模板 ID 与字段关键词组装一条订阅消息。
 * 单部番落地详情，多部番落地今日；字段值遵守 thing 的 20 字符上限。
 */
function buildReminderMessage(plan, templateConfig) {
  const config = resolveTemplateConfig(templateConfig);
  if (!config || !plan || !Array.isArray(plan.items) || plan.items.length === 0) {
    return null;
  }
  const openid = textOrEmpty(plan.openid);
  if (!openid) {
    return null;
  }
  const items = plan.items;
  const names = items.map((item) => item.subjectName || `未命名番剧 #${item.subjectId}`);
  const episodes = items.map((item) => item.episodeLabel || '单集');
  const times = items.map((item) => (item.kind === 'precise' ? item.timeText : '今日更新'));
  const page = items.length === 1
    ? `${SINGLE_REMINDER_PAGE_PREFIX}?subjectId=${encodeURIComponent(items[0].subjectId)}`
    : MULTI_REMINDER_PAGE;
  return {
    touser: openid,
    templateId: config.templateId,
    page,
    data: {
      [config.fields.name]: { value: truncateThingValue(names.join('、'), THING_FIELD_MAX_LENGTH) },
      [config.fields.episode]: { value: truncateThingValue(episodes.join('、'), THING_FIELD_MAX_LENGTH) },
      [config.fields.time]: { value: truncateThingValue(times.join('、'), THING_FIELD_MAX_LENGTH) }
    }
  };
}

module.exports = {
  MULTI_REMINDER_PAGE,
  REMINDER_LEAD_MS,
  SINGLE_REMINDER_PAGE_PREFIX,
  THING_FIELD_MAX_LENGTH,
  WINDOW_MS,
  buildReminderCandidates,
  buildReminderMessage,
  buildReminderPlan,
  getWindowStartMs,
  groupReminderCandidates,
  makeWindowKey,
  resolveTemplateConfig,
  truncateThingValue
};

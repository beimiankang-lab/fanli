const { getBeijingDateKey, normalizeDateKey, toValidDate } = require('./time');

const REMINDER_LEAD_MS = 30 * 60 * 1000;

const ONSITE_STATUS = {
  NONE: 'none',
  UPCOMING: 'upcoming',
  UPDATED: 'updated'
};

const ONSITE_LABELS = {
  upcoming: '即将开播',
  updated: '已更新'
};

function emptyStatus(dateKey, airTimeUtc, thresholdUtc) {
  return {
    status: ONSITE_STATUS.NONE,
    label: '',
    airTimeUtc: airTimeUtc || null,
    dateKey: dateKey || '',
    thresholdUtc: thresholdUtc || null
  };
}

/**
 * 站内放送标记只取决于目标触发时刻 T、开播时刻与当前时间：
 * - 精确时刻：T 前 none；[T, 开播) upcoming；开播及以后 updated。
 * - 无精确时刻：按北京时间的放送日 09:00 起 updated，不推测时刻。
 * 额度、授权与推送结果都不参与这里的状态。
 */
function deriveOnsiteStatus(schedule, nowValue) {
  const source = schedule && typeof schedule === 'object' ? schedule : {};
  const exact = toValidDate(source.airTimeUtc);
  if (exact) {
    const airMs = exact.getTime();
    const airTimeUtc = exact.toISOString();
    const dateKey = getBeijingDateKey(exact) || '';
    const thresholdMs = airMs - REMINDER_LEAD_MS;
    const thresholdUtc = new Date(thresholdMs).toISOString();
    const nowDate = toValidDate(nowValue);
    if (!nowDate) {
      return emptyStatus(dateKey, airTimeUtc, thresholdUtc);
    }
    const nowMs = nowDate.getTime();
    if (nowMs < thresholdMs) {
      return emptyStatus(dateKey, airTimeUtc, thresholdUtc);
    }
    if (nowMs < airMs) {
      return {
        status: ONSITE_STATUS.UPCOMING,
        label: ONSITE_LABELS.upcoming,
        airTimeUtc,
        dateKey,
        thresholdUtc
      };
    }
    return {
      status: ONSITE_STATUS.UPDATED,
      label: ONSITE_LABELS.updated,
      airTimeUtc,
      dateKey,
      thresholdUtc
    };
  }

  const dateKey = normalizeDateKey(source.dateKey)
    || normalizeDateKey(source.displayDateKey)
    || normalizeDateKey(source.airDate)
    || '';
  if (!dateKey) {
    return emptyStatus('', null, null);
  }
  const thresholdMs = Date.parse(`${dateKey}T09:00:00+08:00`);
  if (!Number.isFinite(thresholdMs)) {
    return emptyStatus('', null, null);
  }
  const thresholdUtc = new Date(thresholdMs).toISOString();
  const nowDate = toValidDate(nowValue);
  if (!nowDate) {
    return emptyStatus(dateKey, null, thresholdUtc);
  }
  if (nowDate.getTime() < thresholdMs) {
    return emptyStatus(dateKey, null, thresholdUtc);
  }
  return {
    status: ONSITE_STATUS.UPDATED,
    label: ONSITE_LABELS.updated,
    airTimeUtc: null,
    dateKey,
    thresholdUtc
  };
}

module.exports = {
  ONSITE_LABELS,
  ONSITE_STATUS,
  REMINDER_LEAD_MS,
  deriveOnsiteStatus
};

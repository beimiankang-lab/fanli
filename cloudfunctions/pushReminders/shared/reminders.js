/**
 * 提醒额度账本纯逻辑。
 *
 * 一次成功授权 = 一枚一次性订阅消息额度；额度按模板 ID 分组，
 * 所有打开提醒的番共享，不绑定到具体番剧。
 */
function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function normalizeTemplateId(value) {
  const text = textOrEmpty(value);
  return text.length > 0 && text.length <= 256 ? text : '';
}

function nonNegativeInteger(value) {
  if (value === null || value === undefined || value === '') {
    return 0;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return 0;
  }
  return Math.floor(number);
}

function toIsoDate(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalizeLedgerEntry(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const entry = {
    granted: nonNegativeInteger(source.granted),
    consumed: nonNegativeInteger(source.consumed)
  };
  if (source.invalid === true) {
    entry.invalid = true;
  }
  return entry;
}

function normalizeUserRecord(raw, openid) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const owner = textOrEmpty(openid) || textOrEmpty(source.openid);
  const rawTemplates = source.templates && typeof source.templates === 'object' && !Array.isArray(source.templates)
    ? source.templates
    : {};
  const templates = {};
  Object.keys(rawTemplates).forEach((key) => {
    const id = normalizeTemplateId(key);
    if (id && Object.prototype.hasOwnProperty.call(rawTemplates, key)) {
      templates[id] = normalizeLedgerEntry(rawTemplates[key]);
    }
  });
  return {
    id: owner,
    openid: owner,
    templates,
    createdAt: textOrEmpty(source.createdAt),
    updatedAt: textOrEmpty(source.updatedAt)
  };
}

function getTemplateQuota(user, templateId) {
  const owner = user && typeof user === 'object' ? textOrEmpty(user.openid) : '';
  const normalizedUser = normalizeUserRecord(user, owner);
  const id = normalizeTemplateId(templateId);
  const entry = id && Object.prototype.hasOwnProperty.call(normalizedUser.templates, id)
    ? normalizedUser.templates[id]
    : { granted: 0, consumed: 0 };
  const invalid = entry.invalid === true;
  return {
    templateId: id,
    granted: entry.granted,
    consumed: entry.consumed,
    remaining: invalid ? 0 : Math.max(0, entry.granted - entry.consumed),
    ...(invalid ? { invalid: true } : {})
  };
}

function assertOpenid(value) {
  const openid = textOrEmpty(value);
  if (!openid) {
    throw new TypeError('reminder ledger requires openid');
  }
  return openid;
}

function prepareUser(user, openid, nowIso) {
  const existingOwner = user && typeof user === 'object' ? textOrEmpty(user.openid) : '';
  if (existingOwner && existingOwner !== openid) {
    throw new TypeError('reminder ledger user does not belong to openid');
  }
  const normalized = normalizeUserRecord(user, openid);
  return {
    ...normalized,
    createdAt: normalized.createdAt || nowIso,
    updatedAt: normalized.updatedAt || nowIso
  };
}

/**
 * 记录一次一次性订阅授权结果。只有 accepted === true 才加额度；
 * 拒绝或异常不改账本。未知模板由调用方（云函数入口）对照配置拦截。
 */
function applyAuthorization(user, options) {
  const source = options || {};
  const openid = assertOpenid(source.openid);
  const templateId = normalizeTemplateId(source.templateId);
  if (!templateId) {
    throw new TypeError('applyAuthorization requires templateId');
  }
  const existingOwner = user && typeof user === 'object' ? textOrEmpty(user.openid) : '';
  if (existingOwner && existingOwner !== openid) {
    throw new TypeError('reminder ledger user does not belong to openid');
  }
  const base = normalizeUserRecord(user, openid);
  if (source.accepted !== true) {
    return {
      accepted: false,
      changed: false,
      user: base,
      quota: getTemplateQuota(base, templateId)
    };
  }
  const nowIso = toIsoDate(source.now);
  if (!nowIso) {
    throw new TypeError('applyAuthorization requires a valid now value');
  }
  const current = prepareUser(user, openid, nowIso);
  const entry = Object.prototype.hasOwnProperty.call(current.templates, templateId)
    ? current.templates[templateId]
    : { granted: 0, consumed: 0 };
  // 用户重新授权后旧额度不再可信（例如 43101 失效过），只恢复这一次新授权的额度。
  const nextEntry = entry.invalid === true
    ? { granted: entry.granted + 1, consumed: Math.max(entry.consumed, entry.granted) }
    : { granted: entry.granted + 1, consumed: entry.consumed };
  const nextUser = {
    ...current,
    updatedAt: nowIso,
    templates: {
      ...current.templates,
      [templateId]: nextEntry
    }
  };
  return {
    accepted: true,
    changed: true,
    user: nextUser,
    quota: getTemplateQuota(nextUser, templateId)
  };
}

/**
 * 记录一次成功发送（消耗 1 枚额度）。额度为 0 时不扣减；
 * 真正的发送流程由 pushReminders 在成功回调后调用。
 */
function recordConsumption(user, options) {
  const source = options || {};
  const openid = assertOpenid(source.openid);
  const templateId = normalizeTemplateId(source.templateId);
  if (!templateId) {
    throw new TypeError('recordConsumption requires templateId');
  }
  const existingOwner = user && typeof user === 'object' ? textOrEmpty(user.openid) : '';
  if (existingOwner && existingOwner !== openid) {
    throw new TypeError('reminder ledger user does not belong to openid');
  }
  const base = normalizeUserRecord(user, openid);
  const currentQuota = getTemplateQuota(base, templateId);
  const nowIso = toIsoDate(source.now);
  if (!nowIso) {
    throw new TypeError('recordConsumption requires a valid now value');
  }
  if (currentQuota.remaining < 1) {
    return {
      consumed: false,
      changed: false,
      user: base,
      quota: currentQuota
    };
  }
  const current = prepareUser(user, openid, nowIso);
  const entry = current.templates[templateId];
  const nextEntry = {
    granted: entry.granted,
    consumed: entry.consumed + 1
  };
  const nextUser = {
    ...current,
    updatedAt: nowIso,
    templates: {
      ...current.templates,
      [templateId]: nextEntry
    }
  };
  return {
    consumed: true,
    changed: true,
    user: nextUser,
    quota: getTemplateQuota(nextUser, templateId)
  };
}

/**
 * 把某个模板标记为失效（例如发送返回 43101 用户无授权）。
 * 不改 granted / consumed，但剩余额度视为 0，并保留 invalid 标记供续订与界面提示。
 */
function invalidateTemplate(user, options) {
  const source = options || {};
  const openid = assertOpenid(source.openid);
  const templateId = normalizeTemplateId(source.templateId);
  if (!templateId) {
    throw new TypeError('invalidateTemplate requires templateId');
  }
  const existingOwner = user && typeof user === 'object' ? textOrEmpty(user.openid) : '';
  if (existingOwner && existingOwner !== openid) {
    throw new TypeError('reminder ledger user does not belong to openid');
  }
  const nowIso = toIsoDate(source.now);
  if (!nowIso) {
    throw new TypeError('invalidateTemplate requires a valid now value');
  }
  const current = prepareUser(user, openid, nowIso);
  const previous = Object.prototype.hasOwnProperty.call(current.templates, templateId)
    ? current.templates[templateId]
    : { granted: 0, consumed: 0 };
  const nextEntry = { ...previous, invalid: true };
  const nextUser = {
    ...current,
    updatedAt: nowIso,
    templates: {
      ...current.templates,
      [templateId]: nextEntry
    }
  };
  return {
    invalidated: true,
    changed: true,
    user: nextUser,
    quota: getTemplateQuota(nextUser, templateId)
  };
}

module.exports = {
  applyAuthorization,
  getTemplateQuota,
  invalidateTemplate,
  normalizeTemplateId,
  normalizeUserRecord,
  recordConsumption
};

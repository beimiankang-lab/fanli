const MISSING_TEMPLATE_MESSAGE = '订阅消息模板尚未配置，请先按 README 填写模板 ID。';
const UNSUPPORTED_API_MESSAGE = '当前微信版本不支持订阅消息，请升级微信后再试。';
const FALLBACK_QUOTA_MESSAGE = '没能读取提醒额度，请稍后重试。';
const FALLBACK_AUTHORIZATION_MESSAGE = '暂时没能记录这次订阅授权，请稍后重试。';
const FALLBACK_REMINDER_MESSAGE = '提醒设置暂时没有更新，请稍后重试。';

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function getConfiguredTemplateId(subscribeTemplate) {
  return subscribeTemplate && typeof subscribeTemplate === 'object'
    ? textOrEmpty(subscribeTemplate.id)
    : '';
}

function nonNegativeInteger(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    return 0;
  }
  return Math.trunc(number);
}

function errorMessageOf(result, fallback) {
  return result && result.error && typeof result.error.message === 'string' && result.error.message.trim()
    ? result.error.message.trim()
    : fallback;
}

function interpretSubscriptionCallback(result, templateId) {
  const id = textOrEmpty(templateId);
  if (!id) {
    return { ok: false, accepted: false, message: MISSING_TEMPLATE_MESSAGE };
  }
  const response = result && typeof result === 'object' ? result : {};
  if (response[id] === 'accept') {
    return { ok: true, accepted: true, message: '' };
  }
  return { ok: true, accepted: false, message: '' };
}

function requestTemplateAuthorization(templateId, wxApi) {
  const id = textOrEmpty(templateId);
  if (!id) {
    return Promise.resolve({ ok: false, accepted: false, message: MISSING_TEMPLATE_MESSAGE });
  }
  if (!wxApi || typeof wxApi.requestSubscribeMessage !== 'function') {
    return Promise.resolve({ ok: false, accepted: false, message: UNSUPPORTED_API_MESSAGE });
  }
  return new Promise((resolve) => {
    let resolved = false;
    const settle = (outcome) => {
      if (resolved) {
        return;
      }
      resolved = true;
      resolve(outcome);
    };
    try {
      const response = wxApi.requestSubscribeMessage({
        tmplIds: [id],
        success: (result) => settle(interpretSubscriptionCallback(result, id)),
        fail: () => settle({ ok: false, accepted: false, message: '' })
      });
      if (response && typeof response.then === 'function') {
        response.then((result) => settle(interpretSubscriptionCallback(result, id)))
          .catch(() => settle({ ok: false, accepted: false, message: '' }));
      }
    } catch (error) {
      settle({ ok: false, accepted: false, message: '' });
    }
  });
}

function interpretQuotaResult(result) {
  if (!result || result.ok !== true || !result.data || typeof result.data !== 'object') {
    return {
      ok: false,
      configured: false,
      templateId: '',
      granted: 0,
      consumed: 0,
      remaining: 0,
      message: errorMessageOf(result, FALLBACK_QUOTA_MESSAGE)
    };
  }
  const data = result.data;
  if (data.configured !== true) {
    return {
      ok: true,
      configured: false,
      templateId: '',
      granted: 0,
      consumed: 0,
      remaining: 0,
      message: MISSING_TEMPLATE_MESSAGE
    };
  }
  const templateId = textOrEmpty(data.templateId);
  if (!templateId) {
    return {
      ok: false,
      configured: false,
      templateId: '',
      granted: 0,
      consumed: 0,
      remaining: 0,
      message: FALLBACK_QUOTA_MESSAGE
    };
  }
  const granted = nonNegativeInteger(data.granted);
  const consumed = nonNegativeInteger(data.consumed);
  const invalid = data.invalid === true;
  return {
    ok: true,
    configured: true,
    templateId,
    granted,
    consumed,
    remaining: invalid ? 0 : Math.max(0, granted - consumed),
    ...(invalid ? { invalid: true } : {}),
    message: ''
  };
}

function interpretAuthorizationResult(result) {
  if (
    !result ||
    result.ok !== true ||
    !result.data ||
    typeof result.data !== 'object' ||
    typeof result.data.accepted !== 'boolean'
  ) {
    return {
      ok: false,
      accepted: false,
      granted: 0,
      consumed: 0,
      remaining: 0,
      message: errorMessageOf(result, FALLBACK_AUTHORIZATION_MESSAGE)
    };
  }
  const data = result.data;
  const granted = nonNegativeInteger(data.granted);
  const consumed = nonNegativeInteger(data.consumed);
  const invalid = data.invalid === true;
  return {
    ok: true,
    accepted: data.accepted === true,
    granted,
    consumed,
    remaining: invalid ? 0 : Math.max(0, granted - consumed),
    ...(invalid ? { invalid: true } : {}),
    message: ''
  };
}

function interpretReminderMutationResult(result) {
  if (
    !result ||
    result.ok !== true ||
    !result.data ||
    typeof result.data !== 'object' ||
    typeof result.data.remind !== 'boolean'
  ) {
    return {
      ok: false,
      subjectId: '',
      remind: false,
      changed: false,
      message: errorMessageOf(result, FALLBACK_REMINDER_MESSAGE)
    };
  }
  const data = result.data;
  return {
    ok: true,
    subjectId: textOrEmpty(data.subjectId),
    remind: data.remind === true,
    changed: data.changed === true,
    message: ''
  };
}

module.exports = {
  FALLBACK_AUTHORIZATION_MESSAGE,
  FALLBACK_QUOTA_MESSAGE,
  FALLBACK_REMINDER_MESSAGE,
  MISSING_TEMPLATE_MESSAGE,
  UNSUPPORTED_API_MESSAGE,
  getConfiguredTemplateId,
  interpretAuthorizationResult,
  interpretQuotaResult,
  interpretReminderMutationResult,
  interpretSubscriptionCallback,
  requestTemplateAuthorization
};

const {
  buildReminderMessage,
  buildReminderPlan,
  resolveTemplateConfig,
  makeWindowKey
} = require('./shared/push-plan');
const {
  getTemplateQuota,
  invalidateTemplate,
  recordConsumption
} = require('./shared/reminders');
const { normalizeSubjectId } = require('./shared/follows');
const { toValidDate } = require('./shared/time');

const NO_AUTHORIZATION_CODE = 43101;
const TEMPLATE_ERROR_CODES = new Set([40037, 41030, 43102, 43107, 45168, 47002, 47003]);

function textOrEmpty(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function readErrorCode(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const raw = value.errCode !== undefined ? value.errCode
    : value.errcode !== undefined ? value.errcode
      : value.code !== undefined ? value.code
        : value.errorCode;
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

function readErrorMessage(value) {
  if (!value) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value !== 'object') {
    return String(value);
  }
  for (const key of ['errMsg', 'errmsg', 'errmsg', 'message', 'msg']) {
    if (typeof value[key] === 'string' && value[key].trim()) {
      return value[key].trim();
    }
  }
  return '';
}

function classifySendFailure(code) {
  if (code === NO_AUTHORIZATION_CODE) {
    return 'no_authorization';
  }
  if (TEMPLATE_ERROR_CODES.has(code)) {
    return 'template_error';
  }
  return 'transient';
}

function makeSuccessLogId(openid, templateId, windowStartMs) {
  return `success_${templateId}_${openid}_${windowStartMs}`;
}

function makeTerminalLogId(openid, templateId, windowStartMs) {
  return `terminal_${templateId}_${openid}_${windowStartMs}`;
}

function uniqueSubjectIdsFromFollows(follows) {
  const ids = [];
  const seen = new Set();
  (Array.isArray(follows) ? follows : []).forEach((follow) => {
    const id = follow && typeof follow === 'object' ? normalizeSubjectId(follow.subjectId) : null;
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  });
  return ids;
}

function serializeItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    openid: item.openid,
    subjectId: item.subjectId,
    subjectName: item.subjectName,
    episodeId: item.episodeId,
    number: item.number,
    episodeLabel: item.episodeLabel,
    kind: item.kind,
    targetMs: item.targetMs,
    targetTimeUtc: item.targetTimeUtc,
    windowStartMs: item.windowStartMs,
    windowEndMs: item.windowEndMs,
    windowKey: item.windowKey,
    dateKey: item.dateKey,
    airTimeUtc: item.airTimeUtc,
    airTimeMs: item.airTimeMs,
    timeText: item.timeText,
    scheduleLabel: item.scheduleLabel
  }));
}

/**
 * 创建 pushReminders 处理器。所有外部能力通过参数注入，便于用假时钟、假仓储、假发送器测试。
 */
function createPushRemindersHandler(deps) {
  const options = deps || {};
  const repository = options.repository;
  const sender = options.sender;
  const templateConfig = options.templateConfig;
  const logger = options.logger || console;
  const now = typeof options.now === 'function' ? options.now : () => new Date();

  function requireRepository() {
    if (!repository || typeof repository !== 'object') {
      throw new TypeError('pushReminders requires a repository');
    }
    const required = [
      'listRemindFollows',
      'listFollowsByOpenid',
      'getSubjectsByIds',
      'listEpisodesBySubjectIds',
      'getUser',
      'saveUser',
      'getPushLog',
      'writePushLog'
    ];
    required.forEach((method) => {
      if (typeof repository[method] !== 'function') {
        throw new TypeError(`pushReminders repository is missing ${method}`);
      }
    });
  }

  function readClock() {
    const date = toValidDate(now());
    if (!date) {
      throw new TypeError('pushReminders now() must return a valid date');
    }
    return date;
  }

  async function loadPlans(follows, nowDate, templateId) {
    const subjectIds = uniqueSubjectIdsFromFollows(follows);
    if (subjectIds.length === 0) {
      return [];
    }
    const subjects = await repository.getSubjectsByIds(subjectIds);
    const episodesBySubjectId = await repository.listEpisodesBySubjectIds(subjectIds);
    return buildReminderPlan({
      now: nowDate,
      follows,
      subjects,
      episodesBySubjectId,
      templateId
    });
  }

  async function writeLog(record) {
    return repository.writePushLog(record);
  }

  async function logSkip(plan, category, reason, nowIso) {
    await writeLog({
      kind: 'skipped',
      status: 'skipped',
      openid: plan.openid,
      templateId: plan.templateId,
      windowStartMs: plan.windowStartMs,
      windowEndMs: plan.windowEndMs,
      windowKey: plan.windowKey,
      items: serializeItems(plan.items),
      category,
      reason,
      retryable: false,
      createdAt: nowIso
    });
  }

  async function trySend(message) {
    if (!sender || typeof sender.send !== 'function') {
      return { success: false, code: null, message: '订阅消息发送器不可用。' };
    }
    let response;
    try {
      response = await sender.send(message);
    } catch (error) {
      return {
        success: false,
        code: readErrorCode(error),
        message: readErrorMessage(error) || '发送订阅消息失败。'
      };
    }
    if (!response || typeof response !== 'object') {
      return { success: false, code: null, message: '发送器没有返回结果。' };
    }
    const code = readErrorCode(response);
    if (code === 0 || (code === null && response.success === true)) {
      return { success: true, code: 0, message: readErrorMessage(response) || 'ok' };
    }
    return {
      success: false,
      code,
      message: readErrorMessage(response) || '发送器返回了无法识别的结果。'
    };
  }

  async function processPlan(plan, runDate, config) {
    const successId = makeSuccessLogId(plan.openid, plan.templateId, plan.windowStartMs);
    const terminalId = makeTerminalLogId(plan.openid, plan.templateId, plan.windowStartMs);

    if (await repository.getPushLog(successId)) {
      return { outcome: 'skipped', reason: 'success_dedupe' };
    }
    if (await repository.getPushLog(terminalId)) {
      return { outcome: 'skipped', reason: 'terminal_failure_dedupe' };
    }

    // 发送前按最新收藏、提醒开关、连载状态与单集重新过滤。
    const latestNowDate = readClock();
    const latestFollows = await repository.listFollowsByOpenid(plan.openid);
    const freshPlans = await loadPlans(latestFollows, latestNowDate, plan.templateId);
    const freshPlan = freshPlans.find((candidate) => candidate.openid === plan.openid
      && candidate.windowStartMs === plan.windowStartMs) || null;
    if (!freshPlan || freshPlan.items.length === 0) {
      await logSkip(plan, 'FILTERED_OUT', '发送前的最新设置已不再满足提醒条件。', latestNowDate.toISOString());
      return { outcome: 'skipped', reason: 'filtered_out' };
    }

    if (await repository.getPushLog(successId)) {
      return { outcome: 'skipped', reason: 'success_dedupe' };
    }
    if (await repository.getPushLog(terminalId)) {
      return { outcome: 'skipped', reason: 'terminal_failure_dedupe' };
    }

    const user = await repository.getUser(plan.openid);
    const quota = getTemplateQuota(user, plan.templateId);
    if (!user || quota.remaining < 1) {
      const category = quota.invalid === true ? 'TEMPLATE_INVALID' : 'QUOTA_EMPTY';
      const reason = quota.invalid === true
        ? '该模板的提醒额度已失效，需要用户续订。'
        : '提醒额度不足，未调用发送接口。';
      await logSkip(freshPlan, category, reason, latestNowDate.toISOString());
      return { outcome: 'skipped', reason: quota.invalid === true ? 'template_invalid' : 'quota_empty' };
    }

    const message = buildReminderMessage(freshPlan, templateConfig);
    if (!message) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[pushReminders] 订阅消息模板配置不完整，本次未发送。');
      }
      await logSkip(freshPlan, 'TEMPLATE_NOT_CONFIGURED', '订阅消息模板配置不完整。', latestNowDate.toISOString());
      return { outcome: 'skipped', reason: 'template_missing' };
    }

    const attemptDate = readClock();
    const attemptedAt = attemptDate.toISOString();
    const attempt = await trySend(message);
    const attemptItems = serializeItems(freshPlan.items);
    const logBase = {
      openid: plan.openid,
      templateId: plan.templateId,
      windowStartMs: plan.windowStartMs,
      windowEndMs: plan.windowEndMs,
      windowKey: plan.windowKey,
      items: attemptItems,
      page: message.page,
      attemptedAt,
      createdAt: attemptedAt,
      errCode: attempt.code,
      errMsg: attempt.message,
      result: { errCode: attempt.code, errMsg: attempt.message }
    };

    if (attempt.success) {
      const successRecord = {
        ...logBase,
        id: successId,
        kind: 'success',
        status: 'success',
        category: 'success',
        terminal: true,
        retryable: false,
        sentAt: attemptedAt
      };
      // 先写去重记录，再扣额度；即使后续扣减失败也不会重复发送。
      await writeLog(successRecord);
      const consumption = recordConsumption(user, {
        openid: plan.openid,
        templateId: plan.templateId,
        now: attemptedAt
      });
      if (consumption.consumed && consumption.changed) {
        await repository.saveUser(consumption.user);
      }
      return { outcome: 'sent' };
    }

    const category = classifySendFailure(attempt.code);
    if (category === 'no_authorization') {
      const terminalRecord = {
        ...logBase,
        id: terminalId,
        kind: 'failure',
        status: 'failed',
        category,
        terminal: true,
        retryable: false
      };
      await writeLog(terminalRecord);
      const invalidation = invalidateTemplate(user, {
        openid: plan.openid,
        templateId: plan.templateId,
        now: attemptedAt
      });
      await repository.saveUser(invalidation.user);
      if (logger && typeof logger.warn === 'function') {
        logger.warn('[pushReminders] 用户无订阅授权，模板额度已置零并标记失效，本窗口不再重试。', {
          openid: plan.openid,
          templateId: plan.templateId,
          errCode: attempt.code,
          errMsg: attempt.message
        });
      }
      return { outcome: 'failed' };
    }

    if (category === 'template_error') {
      const terminalRecord = {
        ...logBase,
        id: terminalId,
        kind: 'failure',
        status: 'failed',
        category,
        terminal: true,
        retryable: false
      };
      await writeLog(terminalRecord);
      if (logger && typeof logger.warn === 'function') {
        logger.warn('[pushReminders] 订阅消息模板参数或配置有误，本窗口不再重试，请检查模板字段与页面路径。', {
          openid: plan.openid,
          templateId: plan.templateId,
          errCode: attempt.code,
          errMsg: attempt.message
        });
      }
      return { outcome: 'failed' };
    }

    await writeLog({
      ...logBase,
      kind: 'failure',
      status: 'failed',
      category,
      terminal: false,
      retryable: true
    });
    if (logger && typeof logger.warn === 'function') {
      logger.warn('[pushReminders] 订阅消息发送暂时失败，将在当前窗口的后续检查中重试。', {
        openid: plan.openid,
        templateId: plan.templateId,
        errCode: attempt.code,
        errMsg: attempt.message
      });
    }
    return { outcome: 'failed', retryable: true };
  }

  async function handle() {
    const config = resolveTemplateConfig(templateConfig);
    if (!config) {
      const message = '订阅消息模板未配置完整：请在 shared/template-config.js 与 miniprogram/config.js 填写 subscribeTemplate.id 及 fields.name / episode / time（三个字段关键词不可重复）。本次未发送任何提醒。';
      if (logger && typeof logger.error === 'function') {
        logger.error(`[pushReminders] ${message}`);
      }
      return {
        ok: false,
        error: 'TEMPLATE_NOT_CONFIGURED',
        message,
        sent: 0,
        failed: 0,
        skipped: 0
      };
    }

    const summary = {
      ok: true,
      templateId: config.templateId,
      windowKey: '',
      plans: 0,
      sent: 0,
      failed: 0,
      retryableFailed: 0,
      skipped: 0
    };

    try {
      requireRepository();
      const runDate = readClock();
      summary.windowKey = makeWindowKey(runDate);
      const reminds = await repository.listRemindFollows();
      const plans = await loadPlans(reminds, runDate, config.templateId);
      summary.plans = plans.length;
      for (const plan of plans) {
        try {
          const result = await processPlan(plan, runDate, config);
          if (result.outcome === 'sent') {
            summary.sent += 1;
          } else if (result.outcome === 'failed') {
            summary.failed += 1;
            if (result.retryable) {
              summary.retryableFailed += 1;
            }
          } else {
            summary.skipped += 1;
          }
        } catch (error) {
          summary.failed += 1;
          if (logger && typeof logger.error === 'function') {
            logger.error('[pushReminders] 处理某个提醒批次时出错，其余批次继续。', error);
          }
        }
      }
      return summary;
    } catch (error) {
      if (logger && typeof logger.error === 'function') {
        logger.error('[pushReminders] 推送任务运行失败', error);
      }
      return {
        ok: false,
        error: 'PUSH_RUN_FAILED',
        message: '提醒推送任务运行失败，请查看 pushLogs 与云函数日志。',
        templateId: config.templateId,
        windowKey: summary.windowKey,
        plans: summary.plans,
        sent: summary.sent,
        failed: summary.failed,
        skipped: summary.skipped
      };
    }
  }

  return { handle };
}

module.exports = {
  NO_AUTHORIZATION_CODE,
  TEMPLATE_ERROR_CODES,
  classifySendFailure,
  createPushRemindersHandler,
  makeSuccessLogId,
  makeTerminalLogId,
  readErrorCode,
  readErrorMessage
};

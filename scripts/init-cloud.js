#!/usr/bin/env node
'use strict';

const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ADMINONLY = 'ADMINONLY';

const COLLECTION_SPECS = [
  {
    name: 'meta',
    indexes: []
  },
  {
    name: 'subjects',
    indexes: []
  },
  {
    name: 'episodes',
    indexes: [
      { name: 'idx_episodes_subjectId', field: 'subjectId' },
      { name: 'idx_episodes_displayDateKey', field: 'displayDateKey' }
    ]
  },
  {
    name: 'follows',
    indexes: [
      { name: 'idx_follows_openid', field: 'openid' }
    ]
  },
  {
    name: 'notes',
    indexes: []
  }
];

/**
 * Read CloudBase credentials from the process environment.
 * Never accept credentials as repository files or command-line arguments.
 */
function readManagerConfig(env = process.env) {
  const envId = String(env.CLOUDBASE_ENV_ID || '').trim();
  const secretId = String(env.CLOUDBASE_SECRET_ID || '').trim();
  const secretKey = String(env.CLOUDBASE_SECRET_KEY || '').trim();
  const missing = [];
  if (!envId) missing.push('CLOUDBASE_ENV_ID');
  if (!secretId) missing.push('CLOUDBASE_SECRET_ID');
  if (!secretKey) missing.push('CLOUDBASE_SECRET_KEY');
  if (missing.length > 0) {
    throw new Error(
      `缺少环境变量 ${missing.join('、')}。请先在当前终端设置它们（不要写入仓库），再运行 npm run init:cloud。`
    );
  }
  return { envId, secretId, secretKey };
}

function validateLocalConfig({ envId, miniprogramConfig }) {
  const warnings = [];
  const problems = [];

  if (!miniprogramConfig || typeof miniprogramConfig !== 'object') {
    problems.push('无法读取 miniprogram/config.js。');
  } else if (miniprogramConfig.cloudEnvId !== envId) {
    warnings.push(
      miniprogramConfig.cloudEnvId
        ? 'miniprogram/config.js 的 cloudEnvId 与本次初始化的云环境 ID 不一致，请把两处改成同一个环境。'
        : `miniprogram/config.js 的 cloudEnvId 仍为空，请填入 ${envId}。`
    );
  }

  if (problems.length > 0) {
    throw new Error(problems.join(' '));
  }
  return warnings;
}

function buildIndexSchema(index) {
  return {
    IndexName: index.name,
    MgoKeySchema: {
      MgoIndexKeys: [{ Name: index.field, Direction: '1' }],
      MgoIsUnique: false
    }
  };
}

function existingIndexNames(description) {
  const indexes = description && Array.isArray(description.Indexes) ? description.Indexes : [];
  return new Set(indexes.map((index) => index && index.Name).filter(Boolean));
}

async function initializeCloudDatabase({ database, envId, miniprogramConfig, logger }) {
  const warnings = validateLocalConfig({ envId, miniprogramConfig });
  const report = { envId, collections: [], warnings };
  const log = (message) => {
    if (logger && typeof logger.log === 'function') logger.log(message);
  };

  for (const spec of COLLECTION_SPECS) {
    try {
      const creation = await database.createCollectionIfNotExists(spec.name, ADMINONLY);
      await database.modifySafeRule(spec.name, ADMINONLY);

      const collectionReport = {
        name: spec.name,
        created: Boolean(creation && creation.IsCreated),
        indexesCreated: [],
        indexesSkipped: []
      };

      if (spec.indexes.length > 0) {
        const description = await database.describeCollection(spec.name);
        const existing = existingIndexNames(description);
        for (const index of spec.indexes) {
          if (existing.has(index.name)) collectionReport.indexesSkipped.push(index.name);
          else collectionReport.indexesCreated.push(index.name);
        }
        if (collectionReport.indexesCreated.length > 0) {
          const createIndexes = spec.indexes
            .filter((index) => collectionReport.indexesCreated.includes(index.name))
            .map(buildIndexSchema);
          await database.updateCollection(spec.name, { CreateIndexes: createIndexes });
        }
      }

      report.collections.push(collectionReport);
      log(
        `集合 ${spec.name}：${collectionReport.created ? '已创建' : '已存在'}；` +
        `索引新建 ${collectionReport.indexesCreated.length} 个，保留 ${collectionReport.indexesSkipped.length} 个。`
      );
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      throw new Error(`初始化集合 ${spec.name} 失败：${message}`);
    }
  }

  return report;
}

function formatReport(report) {
  const collectionsCreated = report.collections.filter((item) => item.created).length;
  const indexesCreated = report.collections.reduce((sum, item) => sum + item.indexesCreated.length, 0);
  const indexesSkipped = report.collections.reduce((sum, item) => sum + item.indexesSkipped.length, 0);
  const lines = [
    `初始化完成：环境 ${report.envId}`,
    `集合 ${report.collections.length} 个（新建 ${collectionsCreated} 个），权限统一为 ADMINONLY。`,
    `索引新建 ${indexesCreated} 个，已存在并保留 ${indexesSkipped} 个。`
  ];
  if (report.warnings.length > 0) {
    lines.push('还需要手动处理：');
    for (const warning of report.warnings) lines.push(`- ${warning}`);
  }
  return lines.join('\n');
}

async function main() {
  const config = readManagerConfig(process.env);
  const CloudBase = require('@cloudbase/manager-node');
  const manager = new CloudBase({
    secretId: config.secretId,
    secretKey: config.secretKey,
    envId: config.envId
  });
  const miniprogramConfig = require(path.join(ROOT, 'miniprogram', 'config.js'));
  const report = await initializeCloudDatabase({
    database: manager.database,
    envId: config.envId,
    miniprogramConfig,
    logger: console
  });
  console.log(formatReport(report));
}

if (require.main === module) {
  main().catch((error) => {
    const message = error && error.message ? error.message : String(error);
    console.error(`初始化失败：${message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  COLLECTION_SPECS,
  readManagerConfig,
  validateLocalConfig,
  buildIndexSchema,
  initializeCloudDatabase,
  formatReport
};

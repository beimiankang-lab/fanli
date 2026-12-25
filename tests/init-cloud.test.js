const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const script = require('../scripts/init-cloud');

const COMPLETE_TEMPLATE = {
  subscribeTemplate: {
    id: 'template-id',
    title: '番历放送提醒',
    fields: { name: 'thing1', episode: 'thing2', time: 'time3' }
  }
};

function config(overrides = {}) {
  return {
    cloudEnvId: 'env-test',
    subscribeTemplate: JSON.parse(JSON.stringify(COMPLETE_TEMPLATE.subscribeTemplate)),
    ...overrides
  };
}

function makeFakeDatabase(seededIndexes = {}) {
  const state = new Map();
  for (const [name, indexes] of Object.entries(seededIndexes)) state.set(name, new Set(indexes));
  const calls = {
    createCollectionIfNotExists: [],
    modifySafeRule: [],
    describeCollection: [],
    updateCollection: []
  };
  return {
    state,
    calls,
    async createCollectionIfNotExists(name, aclTag) {
      calls.createCollectionIfNotExists.push({ name, aclTag });
      const existed = state.has(name);
      if (!existed) state.set(name, new Set());
      return { IsCreated: !existed };
    },
    async modifySafeRule(name, aclTag) {
      calls.modifySafeRule.push({ name, aclTag });
    },
    async describeCollection(name) {
      calls.describeCollection.push(name);
      if (!state.has(name)) throw new Error(`collection ${name} is missing`);
      return { Indexes: [...state.get(name)].map((indexName) => ({ Name: indexName })) };
    },
    async updateCollection(name, patch) {
      calls.updateCollection.push({ name, patch });
      assert.equal(state.has(name), true);
      assert.deepEqual(Object.keys(patch), ['CreateIndexes']);
      for (const index of patch.CreateIndexes) {
        assert.equal(typeof index.IndexName, 'string');
        assert.equal(index.MgoKeySchema.MgoIsUnique, false);
        assert.equal(index.MgoKeySchema.MgoIndexKeys.length, 1);
        assert.equal(index.MgoKeySchema.MgoIndexKeys[0].Direction, '1');
        state.get(name).add(index.IndexName);
      }
    }
  };
}

test('init:cloud covers every collection and query field used by the three cloud functions', () => {
  assert.deepEqual(script.COLLECTION_SPECS.map((item) => item.name), ['meta', 'subjects', 'episodes', 'follows', 'users', 'pushLogs']);
  const declared = new Set(script.COLLECTION_SPECS.map((item) => item.name));
  for (const relativePath of [
    'cloudfunctions/api/index.js',
    'cloudfunctions/syncAiring/index.js',
    'cloudfunctions/pushReminders/index.js'
  ]) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
    for (const match of source.matchAll(/db\.collection\('([^']+)'\)/g)) {
      assert.ok(declared.has(match[1]), `${relativePath} uses collection ${match[1]} not declared in init:cloud`);
    }
  }

  const indexFields = script.COLLECTION_SPECS.flatMap((item) => item.indexes.map((index) => `${item.name}.${index.field}`));
  assert.deepEqual(indexFields.sort(), [
    'episodes.displayDateKey',
    'episodes.hasExactTime',
    'episodes.subjectId',
    'follows.openid',
    'follows.remind',
    'subjects.hasExactTime',
    'subjects.isAiring'
  ]);
  assert.equal(script.COLLECTION_SPECS.find((item) => item.name === 'subjects').indexes[0].name, 'idx_subjects_isAiring');
});

test('initializeCloudDatabase is idempotent: creates all collections, ADMINONLY rules and indexes once without dropping anything', async () => {
  const database = makeFakeDatabase();
  const options = {
    database,
    envId: 'env-test',
    miniprogramConfig: config(),
    sharedTemplateConfig: COMPLETE_TEMPLATE
  };

  const first = await script.initializeCloudDatabase(options);
  assert.equal(first.envId, 'env-test');
  assert.deepEqual(first.warnings, []);
  assert.deepEqual(first.collections.map((item) => item.name), ['meta', 'subjects', 'episodes', 'follows', 'users', 'pushLogs']);
  assert.equal(first.collections.every((item) => item.created), true);
  assert.equal(database.calls.createCollectionIfNotExists.length, 6);
  assert.equal(database.calls.createCollectionIfNotExists.every((item) => item.aclTag === 'ADMINONLY'), true);
  assert.equal(database.calls.modifySafeRule.length, 6);
  assert.equal(database.calls.modifySafeRule.every((item) => item.aclTag === 'ADMINONLY'), true);
  assert.equal(database.calls.updateCollection.length, 3);
  assert.deepEqual(database.calls.describeCollection, ['subjects', 'episodes', 'follows']);
  assert.equal(first.collections.reduce((sum, item) => sum + item.indexesCreated.length, 0), 7);
  assert.equal(first.collections.reduce((sum, item) => sum + item.indexesSkipped.length, 0), 0);

  const subjectsPatch = database.calls.updateCollection.find((item) => item.name === 'subjects').patch;
  assert.deepEqual(subjectsPatch.CreateIndexes[0], {
    IndexName: 'idx_subjects_isAiring',
    MgoKeySchema: { MgoIndexKeys: [{ Name: 'isAiring', Direction: '1' }], MgoIsUnique: false }
  });
  for (const [name, indexes] of database.state.entries()) {
    const expected = script.COLLECTION_SPECS.find((item) => item.name === name).indexes.map((index) => index.name).sort();
    assert.deepEqual([...indexes].sort(), expected);
  }

  const second = await script.initializeCloudDatabase(options);
  assert.equal(second.collections.every((item) => item.created), false);
  assert.equal(second.collections.every((item) => item.indexesCreated.length === 0), true);
  assert.equal(second.collections.reduce((sum, item) => sum + item.indexesSkipped.length, 0), 7);
  assert.equal(database.calls.updateCollection.length, 3, 'second run must not update any collection');

  const text = script.formatReport(second);
  assert.match(text, /初始化完成：环境 env-test/);
  assert.match(text, /集合 6 个（新建 0 个）/);
  assert.match(text, /索引新建 0 个，已存在并保留 7 个/);
});

test('initializeCloudDatabase preserves existing indexes and only creates what is missing', async () => {
  const database = makeFakeDatabase({
    subjects: ['idx_subjects_isAiring', 'some_existing_index'],
    follows: ['idx_follows_openid'],
    users: []
  });
  const report = await script.initializeCloudDatabase({
    database,
    envId: 'env-test',
    miniprogramConfig: config(),
    sharedTemplateConfig: COMPLETE_TEMPLATE
  });

  assert.equal(report.collections.find((item) => item.name === 'subjects').created, false);
  assert.equal(report.collections.find((item) => item.name === 'users').created, false);
  assert.equal(report.collections.find((item) => item.name === 'episodes').created, true);
  const subjectsUpdate = database.calls.updateCollection.find((item) => item.name === 'subjects').patch;
  assert.deepEqual(subjectsUpdate.CreateIndexes.map((item) => item.IndexName), ['idx_subjects_hasExactTime']);
  const followsUpdate = database.calls.updateCollection.find((item) => item.name === 'follows').patch;
  assert.deepEqual(followsUpdate.CreateIndexes.map((item) => item.IndexName), ['idx_follows_remind']);
  assert.equal(database.state.get('subjects').has('some_existing_index'), true);
});

test('readManagerConfig validates and trims the three required environment variables', () => {
  assert.deepEqual(
    script.readManagerConfig({
      CLOUDBASE_ENV_ID: ' env-1 ',
      CLOUDBASE_SECRET_ID: ' id ',
      CLOUDBASE_SECRET_KEY: ' key '
    }),
    { envId: 'env-1', secretId: 'id', secretKey: 'key' }
  );
  assert.throws(
    () => script.readManagerConfig({ CLOUDBASE_ENV_ID: 'env-1' }),
    /缺少环境变量 CLOUDBASE_SECRET_ID、CLOUDBASE_SECRET_KEY/
  );
});

test('validateLocalConfig reports placeholder or mismatched settings without printing secret values', () => {
  const empty = { cloudEnvId: '', subscribeTemplate: { id: '', title: '', fields: { name: '', episode: '', time: '' } } };
  const warnings = script.validateLocalConfig({
    envId: 'env-test',
    miniprogramConfig: empty,
    sharedTemplateConfig: JSON.parse(JSON.stringify(empty))
  });
  assert.equal(warnings.some((item) => item.includes('cloudEnvId 仍为空')), true);
  assert.equal(warnings.some((item) => item.includes('模板仍为占位配置')), true);

  const mismatched = script.validateLocalConfig({
    envId: 'env-test',
    miniprogramConfig: config({ cloudEnvId: 'other-env' }),
    sharedTemplateConfig: COMPLETE_TEMPLATE
  });
  assert.equal(mismatched.some((item) => item.includes('与本次初始化的云环境 ID 不一致')), true);
  assert.equal(mismatched.some((item) => item.includes('template-id')), false);

  assert.throws(
    () => script.validateLocalConfig({ envId: 'env-test', miniprogramConfig: null, sharedTemplateConfig: COMPLETE_TEMPLATE }),
    /无法读取 miniprogram\/config\.js/
  );
});

test('root package exposes the single init command and pins the official CloudBase manager SDK', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['init:cloud'], 'node scripts/init-cloud.js');
  assert.equal(pkg.scripts.test, 'node --test');
  assert.match(pkg.devDependencies['@cloudbase/manager-node'], /^(\^|~)?5\.11\.0$/);
  assert.equal(fs.existsSync(path.join(ROOT, 'package-lock.json')), true);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const script = require('../scripts/init-cloud');

function config(overrides = {}) {
  return { cloudEnvId: 'env-test', ...overrides };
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

test('init:cloud covers the five collections and query fields used by the two cloud functions', () => {
  assert.deepEqual(script.COLLECTION_SPECS.map((item) => item.name), ['meta', 'subjects', 'episodes', 'follows', 'notes']);
  const declared = new Set(script.COLLECTION_SPECS.map((item) => item.name));
  for (const relativePath of [
    'cloudfunctions/api/index.js',
    'cloudfunctions/syncAiring/index.js'
  ]) {
    const source = fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
    for (const match of source.matchAll(/db\.collection\('([^']+)'\)/g)) {
      assert.ok(declared.has(match[1]), `${relativePath} uses collection ${match[1]} not declared in init:cloud`);
    }
  }

  const indexFields = script.COLLECTION_SPECS.flatMap((item) => item.indexes.map((index) => `${item.name}.${index.field}`));
  assert.deepEqual(indexFields.sort(), [
    'episodes.displayDateKey',
    'episodes.subjectId',
    'follows.openid'
  ]);
  assert.equal(script.COLLECTION_SPECS.find((item) => item.name === 'episodes').indexes[0].name, 'idx_episodes_subjectId');
  assert.equal(fs.existsSync(path.join(ROOT, 'cloudfunctions/pushReminders')), false);
});

test('initializeCloudDatabase is idempotent: creates all collections, ADMINONLY rules and indexes once without dropping anything', async () => {
  const database = makeFakeDatabase();
  const options = { database, envId: 'env-test', miniprogramConfig: config() };

  const first = await script.initializeCloudDatabase(options);
  assert.equal(first.envId, 'env-test');
  assert.deepEqual(first.warnings, []);
  assert.deepEqual(first.collections.map((item) => item.name), ['meta', 'subjects', 'episodes', 'follows', 'notes']);
  assert.equal(first.collections.every((item) => item.created), true);
  assert.equal(database.calls.createCollectionIfNotExists.length, 5);
  assert.equal(database.calls.createCollectionIfNotExists.every((item) => item.aclTag === 'ADMINONLY'), true);
  assert.equal(database.calls.modifySafeRule.length, 5);
  assert.equal(database.calls.modifySafeRule.every((item) => item.aclTag === 'ADMINONLY'), true);
  assert.equal(database.calls.updateCollection.length, 2);
  assert.deepEqual(database.calls.describeCollection, ['episodes', 'follows']);
  assert.equal(first.collections.reduce((sum, item) => sum + item.indexesCreated.length, 0), 3);
  assert.equal(first.collections.reduce((sum, item) => sum + item.indexesSkipped.length, 0), 0);

  const episodesPatch = database.calls.updateCollection.find((item) => item.name === 'episodes').patch;
  assert.deepEqual(episodesPatch.CreateIndexes[0], {
    IndexName: 'idx_episodes_subjectId',
    MgoKeySchema: { MgoIndexKeys: [{ Name: 'subjectId', Direction: '1' }], MgoIsUnique: false }
  });
  for (const [name, indexes] of database.state.entries()) {
    const expected = script.COLLECTION_SPECS.find((item) => item.name === name).indexes.map((index) => index.name).sort();
    assert.deepEqual([...indexes].sort(), expected);
  }

  const second = await script.initializeCloudDatabase(options);
  assert.equal(second.collections.every((item) => item.created), false);
  assert.equal(second.collections.every((item) => item.indexesCreated.length === 0), true);
  assert.equal(second.collections.reduce((sum, item) => sum + item.indexesSkipped.length, 0), 3);
  assert.equal(database.calls.updateCollection.length, 2, 'second run must not update any collection');

  const text = script.formatReport(second);
  assert.match(text, /初始化完成：环境 env-test/);
  assert.match(text, /集合 5 个（新建 0 个）/);
  assert.match(text, /索引新建 0 个，已存在并保留 3 个/);
});

test('initializeCloudDatabase preserves existing indexes and only creates what is missing', async () => {
  const database = makeFakeDatabase({
    episodes: ['idx_episodes_subjectId', 'some_existing_index'],
    follows: []
  });
  const report = await script.initializeCloudDatabase({
    database,
    envId: 'env-test',
    miniprogramConfig: config()
  });

  assert.equal(report.collections.find((item) => item.name === 'episodes').created, false);
  assert.equal(report.collections.find((item) => item.name === 'follows').created, false);
  assert.equal(report.collections.find((item) => item.name === 'subjects').created, true);
  const episodesUpdate = database.calls.updateCollection.find((item) => item.name === 'episodes').patch;
  assert.deepEqual(episodesUpdate.CreateIndexes.map((item) => item.IndexName), ['idx_episodes_displayDateKey']);
  const followsUpdate = database.calls.updateCollection.find((item) => item.name === 'follows').patch;
  assert.deepEqual(followsUpdate.CreateIndexes.map((item) => item.IndexName), ['idx_follows_openid']);
  assert.equal(database.state.get('episodes').has('some_existing_index'), true);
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

test('validateLocalConfig reports missing or mismatched env ids without printing secret values', () => {
  const empty = script.validateLocalConfig({ envId: 'env-test', miniprogramConfig: { cloudEnvId: '' } });
  assert.equal(empty.some((item) => item.includes('cloudEnvId 仍为空')), true);
  const mismatched = script.validateLocalConfig({
    envId: 'env-test',
    miniprogramConfig: config({ cloudEnvId: 'other-env' })
  });
  assert.equal(mismatched.some((item) => item.includes('与本次初始化的云环境 ID 不一致')), true);
  assert.equal(mismatched.some((item) => item.includes('env-test')), false);
  assert.throws(
    () => script.validateLocalConfig({ envId: 'env-test', miniprogramConfig: null }),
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

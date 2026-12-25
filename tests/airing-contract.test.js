const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('shared airing, time, precision, onsite, search, detail, follows and reminder modules are identical in the source and deployed copies', () => {
  for (const functionName of ['api', 'syncAiring', 'pushReminders']) {
    for (const fileName of ['time.js', 'airing.js', 'onsite-status.js']) {
      const source = read(`shared/${fileName}`);
      assert.equal(read(`cloudfunctions/${functionName}/shared/${fileName}`), source, `${functionName}/shared/${fileName} is stale`);
    }
  }
  assert.equal(read('cloudfunctions/api/shared/search.js'), read('shared/search.js'), 'api/shared/search.js is stale');
  assert.equal(read('cloudfunctions/api/shared/detail.js'), read('shared/detail.js'), 'api/shared/detail.js is stale');
  assert.equal(read('cloudfunctions/api/shared/follows.js'), read('shared/follows.js'), 'api/shared/follows.js is stale');
  assert.equal(read('cloudfunctions/pushReminders/shared/follows.js'), read('shared/follows.js'), 'pushReminders/shared/follows.js is stale');
  assert.equal(read('cloudfunctions/api/shared/reminders.js'), read('shared/reminders.js'), 'api/shared/reminders.js is stale');
  for (const functionName of ['api', 'syncAiring', 'pushReminders']) {
    assert.equal(
      read(`cloudfunctions/${functionName}/shared/snapshot.js`),
      read('shared/snapshot.js'),
      `${functionName}/shared/snapshot.js is stale`
    );
  }
  assert.equal(
    read('cloudfunctions/syncAiring/shared/precision.js'),
    read('shared/precision.js'),
    'syncAiring/shared/precision.js is stale'
  );
});

function listTextFiles(directory) {
  const extensions = new Set(['.js', '.json', '.wxml', '.wxss']);
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTextFiles(fullPath));
    } else if (extensions.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

test('AniList enrichment happens in the GitHub snapshot builder and is never called or imported from the mini program or api function', () => {
  for (const directory of ['miniprogram', 'cloudfunctions/api']) {
    for (const file of listTextFiles(path.join(ROOT, directory))) {
      const relative = path.relative(ROOT, file);
      assert.equal(
        /anilist-source|graphql\.anilist\.co|searchMedia/i.test(fs.readFileSync(file, 'utf8')),
        false,
        `${relative} must not call or import AniList`
      );
    }
  }
  const handler = read('cloudfunctions/syncAiring/handler.js');
  assert.match(handler, /matchAnilistMedia/);
  assert.match(handler, /applyPreciseTimes/);
  const builder = read('scripts/build-airing-snapshot.js');
  assert.match(builder, /createAnilistSource\(\)/);
  assert.match(builder, /getCachedPreciseTimes/);
  assert.match(read('cloudfunctions/syncAiring/index.js'), /createSnapshotSource\(\)/);
  assert.match(read('cloudfunctions/syncAiring/anilist-source.js'), /graphql\.anilist\.co/);
});

test('README documents the AniList fallback, cached exact-time fields and sync status bookkeeping', () => {
  const readme = read('README.md');
  for (const term of ['AniList', '具体时刻未定', 'hasExactTime', 'restoredCachedEpisodes', 'failedSubjects', 'skippedSubjectIds']) {
    assert.match(readme, new RegExp(term));
  }
});

test('syncAiring has a deployable daily 04:00 timer and only talks to the external source inside the cloud function', () => {
  const trigger = JSON.parse(read('cloudfunctions/syncAiring/config.json')).triggers;
  assert.equal(trigger.length, 1);
  assert.equal(trigger[0].type, 'timer');
  assert.equal(trigger[0].config, '0 0 4 * * * *');
  assert.equal(JSON.parse(read('cloudfunctions/syncAiring/package.json')).dependencies['wx-server-sdk'].includes('4.0.3'), true);

  for (const relativePath of ['miniprogram/pages/today/index.js', 'miniprogram/pages/today/index.wxml', 'miniprogram/utils/today-result.js', 'miniprogram/utils/beijing-time.js']) {
    const outsideCloud = read(relativePath);
    assert.equal(/api\.bgm\.tv|https:\/\/api\.bgm|\bhttps\.request\b/.test(outsideCloud), false, `${relativePath} must not call Bangumi directly`);
  }
  assert.match(read('miniprogram/pages/today/index.js'), /wx\.cloud\.callFunction\(\{[\s\S]*?action:\s*'getToday'/);
  assert.match(read('cloudfunctions/api/handler.js'), /action === 'getToday'/);
});

test('today page has explicit loading, empty, failed and ready states, plus a retry control', () => {
  const wxml = read('miniprogram/pages/today/index.wxml');
  assert.match(wxml, /status === 'loading'/);
  assert.match(wxml, /status === 'error'/);
  assert.match(wxml, /count === 0/);
  assert.match(wxml, /status === 'ready'/);
  assert.match(wxml, /bindtap="retryLoad"/);
  assert.match(wxml, /具体时刻未定/);
  assert.match(wxml, /syncNotice/);
});

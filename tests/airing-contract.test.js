const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('shared airing, time, onsite and snapshot modules are identical in the source and deployed copies', () => {
  for (const functionName of ['api', 'syncAiring']) {
    for (const fileName of ['time.js', 'airing.js', 'onsite-status.js', 'snapshot.js']) {
      const source = read(`shared/${fileName}`);
      assert.equal(read(`cloudfunctions/${functionName}/shared/${fileName}`), source, `${functionName}/shared/${fileName} is stale`);
    }
  }
  for (const fileName of ['search.js', 'detail.js', 'follows.js', 'notes.js', 'seasons.js']) {
    assert.equal(read(`cloudfunctions/api/shared/${fileName}`), read(`shared/${fileName}`), `api/shared/${fileName} is stale`);
  }
  assert.equal(
    read('cloudfunctions/syncAiring/shared/precision.js'),
    read('shared/precision.js'),
    'syncAiring/shared/precision.js is stale'
  );
  for (const forbidden of ['pushReminders', 'api/shared/reminders.js', 'shared/reminders.js', 'shared/push-plan.js', 'shared/template-config.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, forbidden.indexOf('cloudfunctions/') === 0 ? forbidden : forbidden)), false, `${forbidden} must be removed`);
  }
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

test('AniList enrichment happens in the GitHub snapshot builder and is never called from the mini program or api function', () => {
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
  const builder = read('scripts/build-airing-snapshot.js');
  assert.match(builder, /createAnilistSource\(/);
  assert.match(read('shared/precision.js'), /matchAnilistMedia/);
  assert.match(read('cloudfunctions/syncAiring/index.js'), /createSnapshotSource\(\)/);
  assert.match(read('cloudfunctions/syncAiring/snapshot-source.js'), /cdn\.jsdelivr\.net/);
  assert.match(read('cloudfunctions/syncAiring/anilist-source.js'), /graphql\.anilist\.co/);
});

test('README documents the snapshot pipeline, AniList fallback and cached exact-time fields', () => {
  const readme = read('README.md');
  for (const term of ['AniList', '具体时刻未定', 'hasExactTime', 'github-snapshot', 'airingSnapshot', 'bangumi-data']) {
    assert.match(readme, new RegExp(term));
  }
});

test('syncAiring has a deployable daily 04:00 timer and reads only the published snapshot from inside the cloud function', () => {
  const config = JSON.parse(read('cloudfunctions/syncAiring/config.json'));
  assert.equal(config.timeout, 60);
  assert.deepEqual(config.triggers, [{ name: 'dailySyncAiring', type: 'timer', config: '0 0 4 * * * *' }]);
  assert.equal(JSON.parse(read('cloudfunctions/syncAiring/package.json')).dependencies['wx-server-sdk'].includes('4.0.3'), true);

  for (const relativePath of ['miniprogram/pages/calendar/index.js', 'miniprogram/utils/beijing-time.js']) {
    const outsideCloud = read(relativePath);
    assert.equal(/api\.bgm\.tv|https:\/\/api\.bgm|\bhttps\.request\b|wx\.request\b/.test(outsideCloud), false, `${relativePath} must not fetch external data directly`);
  }
  assert.match(read('miniprogram/pages/search/index.js'), /wx\.cloud\.callFunction\(\{[\s\S]*?action: 'search'/);
  assert.doesNotMatch(read('cloudfunctions/api/handler.js'), /getNews|shared\/news/);
});

test('the airing tab has explicit loading, empty, failed and ready states, plus retry and in-app status controls', () => {
  const wxml = read('miniprogram/pages/calendar/index.wxml');
  assert.match(wxml, /status === 'loading'/);
  assert.match(wxml, /status === 'error'/);
  assert.match(wxml, /status === 'ready'/);
  assert.match(wxml, /bindtap="retryLoad"/);
  assert.match(wxml, /具体时刻未定/);
  assert.match(wxml, /syncNotice/);
  assert.match(wxml, /item\.onsiteLabel/);
});

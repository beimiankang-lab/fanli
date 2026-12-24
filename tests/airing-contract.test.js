const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('shared airing and time modules are identical in the source and both cloud functions', () => {
  for (const fileName of ['time.js', 'airing.js']) {
    const source = read(`shared/${fileName}`);
    assert.equal(read(`cloudfunctions/api/shared/${fileName}`), source, `api/shared/${fileName} is stale`);
    assert.equal(read(`cloudfunctions/syncAiring/shared/${fileName}`), source, `syncAiring/shared/${fileName} is stale`);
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
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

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

test('pushReminders is deployable with a five-minute timer, subscribe-message permission and wx-server-sdk 4.x', () => {
  const config = JSON.parse(read('cloudfunctions/pushReminders/config.json'));
  assert.equal(Array.isArray(config.permissions.openapi), true);
  assert.equal(config.permissions.openapi.includes('subscribeMessage.send'), true);
  assert.equal(config.triggers.length, 1);
  assert.equal(config.triggers[0].type, 'timer');
  assert.equal(config.triggers[0].config, '0 */5 * * * * *');
  const pkg = JSON.parse(read('cloudfunctions/pushReminders/package.json'));
  assert.equal(pkg.dependencies['wx-server-sdk'].includes('4.0.3'), true);

  const index = read('cloudfunctions/pushReminders/index.js');
  assert.match(index, /cloud\.openapi\.subscribeMessage\.send\(message\)/);
  assert.match(index, /createPushRemindersHandler\(/);
  assert.match(index, /exports\.main\s*=\s*async\s*\(event\)\s*=>\s*handler\.handle\(event\)/);
  assert.match(index, /DYNAMIC_CURRENT_ENV/);
});

test('all pushReminders shared modules are identical to their source and configuration copies stay aligned', () => {
  for (const fileName of ['time.js', 'airing.js', 'follows.js', 'reminders.js', 'push-plan.js', 'template-config.js']) {
    assert.equal(
      read(`cloudfunctions/pushReminders/shared/${fileName}`),
      read(`shared/${fileName}`),
      `pushReminders/shared/${fileName} is stale`
    );
  }
  for (const fileName of ['follows.js', 'reminders.js', 'template-config.js']) {
    assert.equal(
      read(`cloudfunctions/api/shared/${fileName}`),
      read(`shared/${fileName}`),
      `api/shared/${fileName} is stale`
    );
  }
  assert.equal(
    read('cloudfunctions/api/template-config.js').includes("require('./shared/template-config.js')"),
    true
  );
  assert.deepEqual(
    require('../miniprogram/config').subscribeTemplate,
    require('../shared/template-config').subscribeTemplate
  );
});

test('only pushReminders sends subscribe messages, and its testable handler has no direct WeChat or network dependency', () => {
  for (const directory of ['miniprogram', 'cloudfunctions/api', 'cloudfunctions/syncAiring']) {
    for (const file of listTextFiles(path.join(ROOT, directory))) {
      const relative = path.relative(ROOT, file);
      assert.equal(
        /subscribeMessage\.send|openapi\.subscribeMessage/.test(fs.readFileSync(file, 'utf8')),
        false,
        `${relative} must not send subscribe messages`
      );
    }
  }
  const handler = read('cloudfunctions/pushReminders/handler.js');
  assert.equal(/require\(['"]wx-server-sdk['"]\)/.test(handler), false);
  assert.equal(/\bhttps\.request\b|\bwx\.request\b|\bfetch\s*\(/.test(handler), false);
  assert.match(handler, /createPushRemindersHandler/);
  assert.match(handler, /function makeSuccessLogId/);
  assert.match(handler, /function makeTerminalLogId/);
  assert.match(read('cloudfunctions/pushReminders/shared/push-plan.js'), /buildReminderPlan/);
});

test('README documents the push timer, 15-minute batching, 30-minute lead, accounting, error handling and logs', () => {
  const readme = read('README.md');
  for (const term of [
    'pushReminders',
    'pushLogs',
    '每 5 分钟',
    '每 15 分钟',
    '0 */5 * * * * *',
    'subscribeMessage.send',
    '开播前 30 分钟',
    '09:00',
    '43101',
    '47003',
    'TEMPLATE_NOT_CONFIGURED',
    'miniprogramState'
  ]) {
    assert.equal(readme.includes(term), true, `README should mention ${term}`);
  }
});

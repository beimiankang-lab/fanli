const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

test('README is the delivery runbook: setup, init:cloud, deployment, test command, troubleshooting, privacy and launch checklist', () => {
  const readme = read('README.md');
  for (const term of [
    '当前状态',
    '#12',
    'npm test',
    'npm run init:cloud',
    'CLOUDBASE_ENV_ID',
    'CLOUDBASE_SECRET_ID',
    'CLOUDBASE_SECRET_KEY',
    'ADMINONLY',
    'scripts/init-cloud.js',
    '微信开发者工具',
    '上传并部署：云端安装依赖',
    '0 0 4 * * * *',
    '0 */5 * * * * *',
    'subscribeMessage.send',
    '43101',
    '47003',
    'TEMPLATE_NOT_CONFIGURED',
    'UNKNOWN_TEMPLATE',
    '常见错误码',
    '备案',
    '隐私保护指引',
    '模板申请',
    '真机验收',
    '反馈',
    'AppSecret'
  ]) {
    assert.ok(readme.includes(term), `README delivery runbook is missing: ${term}`);
  }
  assert.match(readme, /当前共有 \d+ 个本地测试/);
  assert.match(readme, /（\#12）|#12/);
  assert.match(readme, /cron|Cron/);
});

test('all three cloud functions, both timer trigger configs and the subscribe-message permission are present', () => {
  for (const functionName of ['api', 'syncAiring', 'pushReminders']) {
    for (const fileName of ['index.js', 'handler.js', 'package.json']) {
      assert.equal(fs.existsSync(path.join(ROOT, 'cloudfunctions', functionName, fileName)), true, `${functionName}/${fileName} is missing`);
    }
    const pkg = JSON.parse(read(`cloudfunctions/${functionName}/package.json`));
    assert.equal(pkg.dependencies['wx-server-sdk'].includes('4.0.3'), true, `${functionName} must use wx-server-sdk 4.0.3`);
  }

  const sync = JSON.parse(read('cloudfunctions/syncAiring/config.json'));
  assert.equal(sync.timeout, 60);
  assert.deepEqual(sync.triggers, [{ name: 'dailySyncAiring', type: 'timer', config: '0 0 4 * * * *' }]);

  const push = JSON.parse(read('cloudfunctions/pushReminders/config.json'));
  assert.equal(push.timeout, 60);
  assert.deepEqual(push.triggers, [{ name: 'pushRemindersEveryFiveMinutes', type: 'timer', config: '0 */5 * * * * *' }]);
  assert.deepEqual(push.permissions.openapi, ['subscribeMessage.send']);

  const api = JSON.parse(read('cloudfunctions/api/config.json'));
  assert.equal(api.timeout, 60);
});

test('private configuration is ignored and no secret-bearing config files are tracked in the working tree', () => {
  const gitignore = read('.gitignore');
  for (const term of ['node_modules/', '.env', 'project.private.config.json', '*.pem', '*.key']) {
    assert.ok(gitignore.includes(term), `.gitignore must cover ${term}`);
  }
  // WeChat DevTools creates project.private.config.json after importing the project.
  // It is covered by .gitignore above and must stay untracked; the other files must not exist at all.
  for (const forbidden of ['.env', '.env.local', 'private.key', 'private.pem']) {
    assert.equal(fs.existsSync(path.join(ROOT, forbidden)), false, `${forbidden} must not exist in the repository`);
  }
  const readme = read('README.md');
  assert.match(readme, /不要把 AppSecret|不要把它写进/);
});

test('the local regression suite still spans every vertical slice from today to in-app fallback markers', () => {
  const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((name) => name.endsWith('.test.js'));
  for (const marker of [
    'skeleton-contract.test.js',
    'airing-contract.test.js',
    'airing-domain.test.js',
    'bangumi-source.test.js',
    'precision-domain.test.js',
    'precision-sync.test.js',
    'search-domain.test.js',
    'detail-domain.test.js',
    'follows-domain.test.js',
    'follows-api.test.js',
    'reminders-domain.test.js',
    'reminder-api.test.js',
    'reminder-ui.test.js',
    'push-plan.test.js',
    'push-handler.test.js',
    'push-ledger.test.js',
    'push-contract.test.js',
    'onsite-status.test.js',
    'onsite-ui.test.js',
    'init-cloud.test.js'
  ]) {
    assert.ok(testFiles.includes(marker), `missing regression coverage: ${marker}`);
  }
  assert.ok(testFiles.length >= 30, 'the full slice regression suite should keep all slice test files');
});

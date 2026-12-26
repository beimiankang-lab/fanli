const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

test('README is the delivery runbook: three tabs, setup, init:cloud, deployment, test command, privacy and launch checklist', () => {
  const readme = read('README.md');
  for (const term of [
    '当前状态',
    '资讯',
    '新番',
    '我的',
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
    'refresh-airing-snapshot.yml',
    'GitHub Actions',
    'GNN',
    'bangumi-data',
    'AniList',
    '备案',
    '隐私保护指引',
    '真机验收',
    '反馈',
    'AppSecret',
    '常见错误码与排查'
  ]) {
    assert.ok(readme.includes(term), `README delivery runbook is missing: ${term}`);
  }
  assert.match(readme, /当前共有 \d+ 个本地测试/);
  assert.match(readme, /cron|Cron/);
  for (const retired of ['pushReminders', 'subscribeMessage.send', 'TEMPLATE_NOT_CONFIGURED', '额度账本', '提醒开关']) {
    assert.equal(readme.includes(retired), false, `README should not document removed reminder feature: ${retired}`);
  }
});

test('the two remaining cloud functions, the daily timer trigger and the snapshot workflow are present', () => {
  for (const functionName of ['api', 'syncAiring']) {
    for (const fileName of ['index.js', 'handler.js', 'package.json']) {
      assert.equal(fs.existsSync(path.join(ROOT, 'cloudfunctions', functionName, fileName)), true, `${functionName}/${fileName} is missing`);
    }
    const pkg = JSON.parse(read(`cloudfunctions/${functionName}/package.json`));
    assert.equal(pkg.dependencies['wx-server-sdk'].includes('4.0.3'), true, `${functionName} must use wx-server-sdk 4.0.3`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'cloudfunctions/pushReminders')), false, 'pushReminders has been retired');

  const sync = JSON.parse(read('cloudfunctions/syncAiring/config.json'));
  assert.equal(sync.timeout, 60);
  assert.deepEqual(sync.triggers, [{ name: 'dailySyncAiring', type: 'timer', config: '0 0 4 * * * *' }]);
  const api = JSON.parse(read('cloudfunctions/api/config.json'));
  assert.equal(api.timeout, 60);

  const workflow = read('.github/workflows/refresh-airing-snapshot.yml');
  assert.match(workflow, /cron: '30 18 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /node scripts\/build-airing-snapshot\.js/);
  assert.match(read('scripts/build-airing-snapshot.js'), /fetchAnimeNews/);
  assert.match(read('scripts/anime-news.js'), /gamer\.com\.tw/);
  assert.match(read('.github/workflows/refresh-airing-snapshot.yml'), /git push[^\n]*HEAD:snapshot/);
});

test('private configuration is ignored and no secret-bearing config files are tracked in the working tree', () => {
  const gitignore = read('.gitignore');
  for (const term of ['node_modules/', '.env', 'project.private.config.json', '*.pem', '*.key']) {
    assert.ok(gitignore.includes(term), `.gitignore must cover ${term}`);
  }
  for (const forbidden of ['.env', '.env.local', 'private.key', 'private.pem']) {
    assert.equal(fs.existsSync(path.join(ROOT, forbidden)), false, `${forbidden} must not exist in the repository`);
  }
  const readme = read('README.md');
  assert.match(readme, /不要把 AppSecret|不要把它写进/);
});

test('the local regression suite still spans the current vertical slices: news, airing, search, detail, follows and init', () => {
  const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((name) => name.endsWith('.test.js'));
  for (const marker of [
    'skeleton-contract.test.js',
    'airing-contract.test.js',
    'airing-domain.test.js',
    'precision-domain.test.js',
    'precision-sync.test.js',
    'search-domain.test.js',
    'search-api.test.js',
    'search-ui.test.js',
    'detail-domain.test.js',
    'detail-api.test.js',
    'detail-ui.test.js',
    'follows-domain.test.js',
    'follows-api.test.js',
    'follows-ui.test.js',
    'onsite-status.test.js',
    'onsite-ui.test.js',
    'calendar-contract.test.js',
    'snapshot-domain.test.js',
    'snapshot-sync.test.js',
    'public-snapshot.test.js',
    'news-domain.test.js',
    'news-api.test.js',
    'news-ui.test.js',
    'init-cloud.test.js',
    'delivery-contract.test.js'
  ]) {
    assert.ok(testFiles.includes(marker), `missing regression coverage: ${marker}`);
  }
  for (const removed of ['reminders-domain.test.js', 'reminder-api.test.js', 'reminder-ui.test.js', 'push-plan.test.js', 'push-handler.test.js', 'push-ledger.test.js', 'push-contract.test.js', 'onsite-api.test.js']) {
    assert.equal(testFiles.includes(removed), false, `retired reminder tests must be removed: ${removed}`);
  }
});

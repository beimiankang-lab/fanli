const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const MINIPROGRAM = path.join(ROOT, 'miniprogram');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
}

test('app.json declares the three tab pages, the search and detail subpages and light/dark theme variables resolve to assets', () => {
  const app = readJson('miniprogram/app.json');
  const theme = readJson('miniprogram/theme.json');
  const expectedPages = [
    'pages/news/index',
    'pages/calendar/index',
    'pages/mine/index',
    'pages/search/index',
    'pages/detail/index'
  ];

  assert.equal(app.darkmode, true);
  assert.equal(app.themeLocation, 'theme.json');
  assert.deepEqual(app.pages, expectedPages);
  assert.equal(app.tabBar.list.length, 3);
  assert.deepEqual(app.tabBar.list.map((entry) => entry.text), ['资讯', '新番', '我的']);
  assert.deepEqual(app.tabBar.list.map((entry) => entry.pagePath), ['pages/news/index', 'pages/calendar/index', 'pages/mine/index']);
  assert.deepEqual(Object.keys(theme.light).sort(), Object.keys(theme.dark).sort());

  for (const entry of app.tabBar.list) {
    assert.ok(app.pages.includes(entry.pagePath));
    for (const extension of ['.js', '.json', '.wxml', '.wxss']) {
      assert.ok(
        fs.existsSync(path.join(MINIPROGRAM, entry.pagePath + extension)),
        `missing ${entry.pagePath}${extension}`
      );
    }
  }

  for (const variable of ['tabNewsIcon', 'tabNewsIconActive', 'tabAnimeIcon', 'tabAnimeIconActive', 'tabMineIcon', 'tabMineIconActive']) {
    for (const mode of ['light', 'dark']) {
      const assetPath = theme[mode][variable];
      assert.ok(assetPath, `missing theme variable ${mode}.${variable}`);
      assert.ok(fs.existsSync(path.join(MINIPROGRAM, assetPath)), `missing asset ${assetPath}`);
    }
  }
});

test('project.config.json points WeChat DevTools at the mini program and cloud functions', () => {
  const project = readJson('project.config.json');

  assert.equal(project.compileType, 'miniprogram');
  assert.equal(project.miniprogramRoot, 'miniprogram/');
  assert.equal(project.cloudfunctionRoot, 'cloudfunctions/');
  assert.ok(fs.existsSync(path.join(ROOT, project.miniprogramRoot, 'app.js')));
  assert.ok(fs.existsSync(path.join(ROOT, project.cloudfunctionRoot, 'api', 'index.js')));
  assert.ok(fs.existsSync(path.join(ROOT, project.cloudfunctionRoot, 'api', 'package.json')));
});

test('brand config carries visible copy and a real icon without reminder template settings', () => {
  const config = require('../miniprogram/config');

  assert.equal(config.brand.name, '番历');
  assert.equal(config.brand.slogan, '今天播什么，一眼就知道。');
  assert.ok(fs.existsSync(path.join(MINIPROGRAM, config.brand.icon)));
  assert.equal('subscribeTemplate' in config, false);

  for (const relativePath of ['assets/brand/icon.png', 'assets/tabbar/news-light.png', 'assets/tabbar/anime-dark.png', 'assets/tabbar/mine-dark-active.png']) {
    const buffer = fs.readFileSync(path.join(MINIPROGRAM, relativePath));
    assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG', `${relativePath} is not PNG`);
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  interpretSearchResult,
  presentSearchItem
} = require('../miniprogram/utils/search-result');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('search page presentation shows Chinese name, original name and first-air date with graceful fallbacks', () => {
  const normalized = presentSearchItem({
    id: 1262,
    name: '魔法少女リリカルなのは',
    nameCn: '魔法少女奈叶',
    coverUrl: 'https://img.example/1262.jpg',
    firstAirDate: '2004-10-01'
  });
  assert.deepEqual(normalized, {
    id: '1262',
    displayName: '魔法少女奈叶',
    originalName: '魔法少女リリカルなのは',
    coverUrl: 'https://img.example/1262.jpg',
    firstAirDate: '2004-10-01',
    firstAirDateLabel: '2004-10-01 首播'
  });

  const originalOnly = presentSearchItem({ id: 7, name: '原名だけ', nameCn: '', coverUrl: 'javascript:alert(1)' });
  assert.equal(originalOnly.displayName, '原名だけ');
  assert.equal(originalOnly.originalName, '');
  assert.equal(originalOnly.coverUrl, '');
  assert.equal(originalOnly.firstAirDateLabel, '首播日期未定');

  const nameless = presentSearchItem({ id: 8, name: '', name_cn: '', firstAirDate: '2026-13-40' });
  assert.equal(nameless.displayName, '未命名番剧 #8');
  assert.equal(nameless.firstAirDate, '');
  assert.equal(presentSearchItem({ id: '' }), null);
  assert.equal(presentSearchItem(null), null);
});

test('client interpreter distinguishes failure from a successful empty result', () => {
  assert.deepEqual(interpretSearchResult({
    ok: true,
    data: {
      keyword: '魔法少女',
      items: [{ id: 1, nameCn: '魔法少女奈叶', name: '魔法少女リリカルなのは' }]
    }
  }), {
    ok: true,
    count: 1,
    keyword: '魔法少女',
    items: [{
      id: '1',
      displayName: '魔法少女奈叶',
      originalName: '魔法少女リリカルなのは',
      coverUrl: '',
      firstAirDate: '',
      firstAirDateLabel: '首播日期未定'
    }]
  });

  assert.deepEqual(interpretSearchResult({ ok: true, data: { keyword: '不存在', items: [] } }), {
    ok: true,
    items: [],
    count: 0,
    keyword: '不存在'
  });
  assert.deepEqual(interpretSearchResult({
    ok: false,
    error: { code: 'SEARCH_UNAVAILABLE', message: '暂时无法搜索番剧，请稍后重试。' }
  }), { ok: false, message: '暂时无法搜索番剧，请稍后重试。' });
  assert.deepEqual(interpretSearchResult(undefined), { ok: false, message: '搜索暂时不可用，请稍后重试。' });
  assert.deepEqual(interpretSearchResult({ ok: true, data: { items: 'not-an-array' } }), {
    ok: false,
    message: '搜索暂时不可用，请稍后重试。'
  });
});

test('search page is registered and calendar and mine expose discoverable search entries', () => {
  const app = JSON.parse(read('miniprogram/app.json'));
  assert.ok(app.pages.includes('pages/search/index'));

  const calendarWxml = read('miniprogram/pages/calendar/index.wxml');
  const calendarJs = read('miniprogram/pages/calendar/index.js');
  const calendarWxss = read('miniprogram/pages/calendar/index.wxss');
  assert.match(calendarWxml, /class="search-entry-btn"[^>]*bindtap="goSearch"[^>]*aria-label="搜索番剧"/);
  assert.match(calendarJs, /goSearch\(\)[\s\S]*wx\.navigateTo\(\{ url: '\/pages\/search\/index' \}\)/);
  assert.match(calendarWxss, /\.search-entry-btn\s*\{/);

  const mineWxml = read('miniprogram/pages/mine/index.wxml');
  const mineJs = read('miniprogram/pages/mine/index.js');
  assert.match(mineWxml, /去搜索想追的番/);
  assert.match(mineWxml, /再去找一部/);
  assert.match(mineWxml, /bindtap="goSearch"/);
  assert.match(mineJs, /goSearch\(\)[\s\S]*wx\.navigateTo\(\{ url: '\/pages\/search\/index' \}\)/);
  assert.equal(fs.existsSync(path.join(ROOT, 'miniprogram/pages/today/index.js')), false);
});

test('search page uses cloud proxy only and contains input, distinct states, retry and subject ids', () => {
  const js = read('miniprogram/pages/search/index.js');
  const wxml = read('miniprogram/pages/search/index.wxml');

  assert.match(js, /wx\.cloud\.callFunction/);
  assert.match(js, /name: 'api'/);
  assert.match(js, /action: 'search'/);
  assert.doesNotMatch(js, /wx\.request|api\.bgm\.tv|https?:\/\//);
  assert.match(js, /catch\(/);
  assert.match(js, /status: 'error'/);
  assert.match(js, /retrySearch\(\)/);
  assert.match(js, /startSearch\(rawKeyword\)/);
  assert.match(js, /\.trim\(\)/);
  assert.match(js, /EMPTY_KEYWORD_MESSAGE/);

  assert.match(wxml, /bindinput="handleInput"/);
  assert.match(wxml, /bindconfirm="handleSubmit"/);
  assert.match(wxml, /bindtap="handleSubmit"/);
  assert.match(wxml, /wx:if="\{\{status === 'idle'\}\}"/);
  assert.match(wxml, /wx:elif="\{\{status === 'loading'\}\}"/);
  assert.match(wxml, /wx:elif="\{\{status === 'error'\}\}"/);
  assert.match(wxml, /bindtap="retrySearch"/);
  assert.match(wxml, /wx:elif="\{\{status === 'ready' && count === 0\}\}"/);
  assert.match(wxml, /data-subject-id="\{\{item\.id\}\}"/);
  assert.match(wxml, /\{\{item\.displayName\}\}/);
  assert.match(wxml, /\{\{item\.originalName\}\}/);
  assert.match(wxml, /\{\{item\.firstAirDateLabel\}\}/);
  assert.match(wxml, /bindtap="goDetail"/);
  assert.match(js, /goDetail\(event\)[\s\S]*wx\.navigateTo\(\{ url: `\/pages\/detail\/index\?id=\$\{encodeURIComponent\(subjectId\)\}` \}\)/);
});

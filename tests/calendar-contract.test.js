const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('calendar page has a real week request, day selection, week switching and all page states', () => {
  const js = read('miniprogram/pages/calendar/index.js');
  const wxml = read('miniprogram/pages/calendar/index.wxml');
  const wxss = read('miniprogram/pages/calendar/index.wxss');

  assert.match(js, /wx\.cloud\.callFunction\(\{ name: 'api', data: event \}\)/);
  assert.match(js, /action: 'getWeek'/);
  assert.match(js, /weekStart: requestedWeekStart/);
  assert.match(js, /interpretWeekResult/);
  assert.match(js, /describeEmptySelection/);
  assert.match(js, /handlePrevWeek/);
  assert.match(js, /handleNextWeek/);
  assert.match(js, /handleSelectDay/);
  assert.match(wxml, /status === 'loading'/);
  assert.match(wxml, /status === 'error'/);
  assert.match(wxml, /status === 'ready'/);
  assert.match(wxml, /bindtap="retryLoad"/);
  assert.match(wxml, /bindtap="handlePrevWeek"/);
  assert.match(wxml, /bindtap="handleNextWeek"/);
  assert.match(wxml, /bindtap="handleSelectDay"/);
  assert.match(wxml, /wx:for="\{\{days\}\}"/);
  assert.match(wxml, /wx:for="\{\{selectedItems\}\}"/);
  assert.match(wxml, /day\.isToday/);
  assert.match(wxml, /selectedCount === 0/);
  assert.match(wxml, /selectedItems\.length - 1/);
  assert.match(wxml, /具体时刻未定/);
  assert.match(wxml, /syncNotice/);
  assert.match(wxss, /@import "\.\.\/\.\.\/styles\/airing-list\.wxss";/);
});

test('calendar and Today share one airing-list stylesheet and one client normalizer', () => {
  assert.match(read('miniprogram/pages/today/index.wxss'), /@import "\.\.\/\.\.\/styles\/airing-list\.wxss";/);
  const todayResult = read('miniprogram/utils/today-result.js');
  const calendarResult = read('miniprogram/utils/calendar-result.js');
  assert.match(todayResult, /require\('\.\/airing-view'\)/);
  assert.match(calendarResult, /require\('\.\/airing-view'\)/);
  const sharedStyles = read('miniprogram/styles/airing-list.wxss');
  for (const className of ['airing-row', 'airing-cover', 'airing-name', 'airing-episode', 'airing-time', 'sync-row', 'skeleton-row']) {
    assert.match(sharedStyles, new RegExp(`\\.${className}\\b`));
  }
});

test('calendar page never calls a third-party API or reads detail pages, and month view stays out of scope', () => {
  for (const relativePath of [
    'miniprogram/pages/calendar/index.js',
    'miniprogram/pages/calendar/index.wxml',
    'miniprogram/utils/calendar-result.js',
    'miniprogram/utils/airing-view.js'
  ]) {
    const source = read(relativePath);
    assert.equal(/api\.bgm\.tv|https:\/\/api\.bgm|\bhttps\.request\b|wx\.request\b/.test(source), false, `${relativePath} must not call third-party APIs`);
  }
  const js = read('miniprogram/pages/calendar/index.js');
  assert.equal(/getSubjectDetail|getDetail/.test(js), false);
  assert.match(js, /filterWeekDays/);
  assert.match(js, /describeAiringFilter/);
  assert.match(read('miniprogram/pages/calendar/index.wxml'), /只看我追的/);
  assert.match(read('miniprogram/pages/calendar/index.wxml'), /bindtap="toggleFollowedOnly"/);
});

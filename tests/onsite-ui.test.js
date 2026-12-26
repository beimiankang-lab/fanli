const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeAiringItem } = require('../miniprogram/utils/airing-view');
const { sanitizeFollowItem } = require('../miniprogram/utils/follows-result');

const ROOT = path.join(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('airing and follow normalizers keep only the two honest in-app marks', () => {
  const upcoming = normalizeAiringItem({
    id: 'e1',
    subjectId: '101',
    subjectName: '测试番',
    timeText: '23:00',
    onsiteStatus: 'upcoming',
    onsiteLabel: '即将开播'
  });
  assert.equal(upcoming.onsiteStatus, 'upcoming');
  assert.equal(upcoming.onsiteLabel, '即将开播');

  const updatedFollow = sanitizeFollowItem({
    subjectId: '101',
    displayName: '测试番',
    status: 'airing',
    onsiteStatus: 'updated',
    onsiteLabel: '已更新'
  });
  assert.equal(updatedFollow.onsiteStatus, 'updated');
  assert.equal(updatedFollow.onsiteLabel, '已更新');

  const forged = normalizeAiringItem({
    id: 'e2',
    onsiteStatus: 'none',
    onsiteLabel: '提醒已发送'
  });
  assert.equal('onsiteLabel' in forged, false);
  const noLabel = sanitizeFollowItem({ subjectId: '202', onsiteStatus: 'upcoming', onsiteLabel: '' });
  assert.equal('onsiteStatus' in noLabel, false);
});

test('the new airing and mine pages render in-app marks without reminder or quota controls', () => {
  const calendar = read('miniprogram/pages/calendar/index.wxml');
  const calendarJs = read('miniprogram/pages/calendar/index.js');
  const mine = read('miniprogram/pages/mine/index.wxml');
  const mineJs = read('miniprogram/pages/mine/index.js');
  const detail = read('miniprogram/pages/detail/index.wxml');
  const detailJs = read('miniprogram/pages/detail/index.js');
  const appStyle = read('miniprogram/app.wxss');
  const airingStyle = read('miniprogram/styles/airing-list.wxss');

  assert.match(calendar, /item\.onsiteLabel/);
  assert.match(calendar, /onsite-badge-\{\{item\.onsiteStatus\}\}/);
  assert.match(calendar, /selectedItems/);
  assert.match(mine, /item\.onsiteLabel/);
  assert.match(mine, /onsite-badge-\{\{item\.onsiteStatus\}\}/);
  for (const className of ['onsite-badge', 'onsite-badge-upcoming', 'onsite-badge-updated']) {
    assert.match(appStyle, new RegExp(`\\.${className}\\b`));
  }
  assert.match(airingStyle, /\.airing-onsite\b/);

  for (const source of [calendar, calendarJs, mine, mineJs, detail, detailJs]) {
    assert.equal(/提醒开关|提醒额度|续订提醒|开通提醒|setReminder|getQuota/.test(source), false, 'removed reminder UI must stay gone');
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'cloudfunctions/pushReminders')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'miniprogram/pages/today')), false);
});

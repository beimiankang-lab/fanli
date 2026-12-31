const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => JSON.parse(JSON.stringify(value));

function loadDetailPage(wx) {
  const filePath = path.join(ROOT, 'miniprogram/pages/detail/index.js');
  let definition = null;
  delete require.cache[require.resolve(filePath)];
  const previousPage = global.Page;
  global.Page = (config) => {
    definition = config;
  };
  global.wx = wx;
  try {
    require(filePath);
  } finally {
    global.Page = previousPage;
  }
  global.wx = wx;
  assert.ok(definition, 'detail page must call Page()');
  const page = Object.assign({}, definition);
  page.data = clone(definition.data);
  page.setData = function setData(patch) {
    Object.assign(this.data, patch);
  };
  return page;
}

function detailResponse(mode) {
  const data = {
    fromCache: mode === 'ok',
    isFollowed: true,
    subject: {
      id: '253',
      name: 'テスト',
      nameCn: '测试番',
      displayName: '测试番',
      totalEpisodes: 12
    },
    episodes: []
  };
  if (mode === 'ok') {
    data.progress = { watchedThrough: 3, totalEpisodes: 12 };
    data.personalNote = {
      rating: 4,
      note: '旧笔记',
      tags: ['治愈'],
      updatedAt: '2026-12-30T04:00:00.000Z'
    };
  }
  if (mode === 'failed') {
    data.noteLoadFailed = true;
  }
  return { result: { ok: true, data } };
}

test('detail page blocks note editing and saving after a note read failure, then recovers on reload', async (t) => {
  t.after(() => {
    delete global.wx;
  });
  const state = { mode: 'failed' };
  const calls = [];
  const wx = {
    cloud: {
      callFunction(request) {
        calls.push(clone(request));
        if (request.data.action === 'getDetail') {
          return Promise.resolve(detailResponse(state.mode));
        }
        if (request.data.action === 'saveNote') {
          return Promise.resolve({
            result: {
              ok: true,
              data: {
                subjectId: '253',
                hasContent: true,
                rating: request.data.rating,
                note: request.data.note,
                tags: request.data.tags,
                updatedAt: '2026-12-31T13:00:00.000Z'
              }
            }
          });
        }
        throw new Error('unexpected action ' + request.data.action);
      }
    },
    setNavigationBarTitle() {
      // Navigation title is not relevant to this test.
    }
  };
  const page = loadDetailPage(wx);

  page.onLoad({ id: '253' });
  await flush();
  assert.equal(page.data.status, 'ready');
  assert.equal(page.data.noteLoadFailed, true);
  assert.equal(page.data.noteEditing, false);
  assert.equal(page.data.personalNote.hasContent, false);
  assert.match(page.data.noteMessage, /已暂停编辑/);
  assert.match(page.data.noteMessage, /重新读取/);

  page.startNoteEdit();
  assert.equal(page.data.noteEditing, false, 'editing must stay closed while the existing note is unknown');
  page.handleSaveNote();
  await flush();
  assert.equal(calls.filter((call) => call.data.action === 'saveNote').length, 0);
  assert.equal(page.data.noteBusy, false);

  const markup = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/detail/index.wxml'), 'utf8');
  assert.match(markup, /<block wx:if="\{\{noteLoadFailed\}\}">/);
  const failureBlock = markup.slice(
    markup.indexOf('<block wx:if="{{noteLoadFailed}}">'),
    markup.indexOf('<block wx:else>', markup.indexOf('<block wx:if="{{noteLoadFailed}}">'))
  );
  for (const forbidden of ['添加私人记录', '编辑私人记录', 'startNoteEdit', '还没给这部番打分', '还没有写下私人笔记']) {
    assert.equal(failureBlock.includes(forbidden), false, `failure branch must not include ${forbidden}`);
  }
  assert.ok(failureBlock.includes('retryLoad'), 'failure branch should offer a reload action');
  assert.ok(failureBlock.includes('暂时无法确认这部番的私人记录内容'));

  state.mode = 'ok';
  await page.retryLoad();
  await flush();
  assert.equal(page.data.noteLoadFailed, false);
  assert.equal(page.data.noteMessage, '');
  assert.equal(page.data.personalNote.hasContent, true);
  assert.equal(page.data.personalNote.note, '旧笔记');

  page.startNoteEdit();
  assert.equal(page.data.noteEditing, true, 'editing becomes available after the note loads successfully');
  page.setData({
    noteDraft: { rating: 5, note: '新的笔记', tags: [] },
    tagInput: '原创'
  });
  await page.handleSaveNote();
  assert.equal(page.data.noteLoadFailed, false);
  assert.equal(page.data.noteEditing, false);
  assert.equal(page.data.personalNote.hasContent, true);
  assert.equal(page.data.personalNote.note, '新的笔记');
  assert.equal(page.data.personalNote.rating, 5);
  assert.deepEqual(page.data.personalNote.tags, ['原创']);
  assert.equal(page.data.noteMessage, '私人记录已保存，仅自己可见。');
  const saveCall = calls.find((call) => call.data.action === 'saveNote');
  assert.ok(saveCall);
  assert.equal(saveCall.data.subjectId, '253');
  assert.equal(saveCall.data.note, '新的笔记');
  assert.deepEqual(saveCall.data.tags, ['原创']);
});

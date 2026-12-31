const test = require('node:test');
const assert = require('node:assert/strict');
const {
  deriveProgress,
  normalizeWatchedThrough,
  parseWatchedThrough
} = require('../shared/follows');
const {
  MAX_NOTE_LENGTH,
  MAX_RATING,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  createNoteRecord,
  emptyNoteView,
  presentNote,
  validateNoteInput
} = require('../shared/notes');
const { emptyProgress, sanitizeProgress } = require('../miniprogram/utils/progress');
const {
  noteDraftFrom,
  sanitizePersonalNote,
  sanitizeRating
} = require('../miniprogram/utils/personal-note');

test('deriveProgress reports honest counts and percentages with or without a known total', () => {
  assert.deepEqual(deriveProgress(null, null), {
    watchedThrough: 0,
    totalEpisodes: null,
    progressPercent: 0,
    progressText: '还没开始看',
    isCompleted: false,
    canFinish: false,
    nextEpisodeNumber: null,
    remainingEpisodes: null
  });
  assert.deepEqual(deriveProgress({ watchedThrough: 0 }, { totalEpisodes: 12 }), {
    watchedThrough: 0,
    totalEpisodes: 12,
    progressPercent: 0,
    progressText: '还没开始看 · 全 12 话',
    isCompleted: false,
    canFinish: true,
    nextEpisodeNumber: 1,
    remainingEpisodes: 12
  });
  assert.deepEqual(deriveProgress({ watchedThrough: 5 }, { totalEpisodes: 12 }), {
    watchedThrough: 5,
    totalEpisodes: 12,
    progressPercent: 42,
    progressText: '看到第 5 话 / 共 12 话',
    isCompleted: false,
    canFinish: true,
    nextEpisodeNumber: 6,
    remainingEpisodes: 7
  });
  assert.deepEqual(deriveProgress({ watchedThrough: 99 }, { totalEpisodes: 12 }), {
    watchedThrough: 12,
    totalEpisodes: 12,
    progressPercent: 100,
    progressText: '已看完 · 全 12 话',
    isCompleted: true,
    canFinish: false,
    nextEpisodeNumber: null,
    remainingEpisodes: 0
  });
  assert.deepEqual(deriveProgress({ watchedThrough: -4 }, {}), {
    watchedThrough: 0,
    totalEpisodes: null,
    progressPercent: 0,
    progressText: '还没开始看',
    isCompleted: false,
    canFinish: false,
    nextEpisodeNumber: null,
    remainingEpisodes: null
  });
  assert.deepEqual(deriveProgress({ watchedThrough: 5 }, { totalEpisodes: 0 }), {
    watchedThrough: 5,
    totalEpisodes: null,
    progressPercent: 0,
    progressText: '看到第 5 话',
    isCompleted: false,
    canFinish: false,
    nextEpisodeNumber: null,
    remainingEpisodes: null
  });
  assert.equal(normalizeWatchedThrough(10, 4), 4);
  assert.equal(normalizeWatchedThrough('bad', 12), 0);
});

test('parseWatchedThrough only accepts whole in-range counts for the known total', () => {
  assert.equal(parseWatchedThrough(0, 12), 0);
  assert.equal(parseWatchedThrough('5', 12), 5);
  assert.equal(parseWatchedThrough(' 12 ', 12), 12);
  assert.equal(parseWatchedThrough(9999, null), 9999);
  for (const value of [null, undefined, '', '   ', true, false, -1, 1.5, '1.5', 'abc', 13, 10000, {}]) {
    assert.equal(parseWatchedThrough(value, 12), null, `value ${String(value)} should be rejected`);
  }
  assert.equal(parseWatchedThrough(10000, null), null);
  assert.equal(parseWatchedThrough(12, undefined), 12);
});

test('validateNoteInput normalizes rating, text and tags and rejects malformed values', () => {
  assert.equal(MAX_NOTE_LENGTH, 1000);
  assert.equal(MAX_RATING, 5);
  assert.equal(MAX_TAGS, 5);
  assert.equal(MAX_TAG_LENGTH, 12);
  assert.deepEqual(validateNoteInput({}), {
    ok: true,
    value: { rating: null, note: '', tags: [] }
  });
  assert.deepEqual(validateNoteInput({
    rating: ' 5 ',
    note: '  第一行\r\n第二行  ',
    tags: ['#神作', ' 神作 ', '原创', '#原创', '   ', 'a', 'A']
  }), {
    ok: true,
    value: { rating: 5, note: '第一行\n第二行', tags: ['神作', '原创', 'a'] }
  });
  assert.deepEqual(validateNoteInput({ rating: 1, note: 'a'.repeat(1000), tags: ['1', '2', '3', '4', '5'] }), {
    ok: true,
    value: { rating: 1, note: 'a'.repeat(1000), tags: ['1', '2', '3', '4', '5'] }
  });

  for (const rating of [0, 6, -1, 1.5, '0', '1.5', 'abc', true, false, [5], {}]) {
    assert.deepEqual(validateNoteInput({ rating }), { ok: false, code: 'INVALID_RATING' }, `rating ${String(rating)}`);
  }
  for (const note of [123, {}, 'a'.repeat(1001)]) {
    assert.deepEqual(validateNoteInput({ note }), { ok: false, code: 'INVALID_NOTE' });
  }
  for (const tags of [
    ['1', '2', '3', '4', '5', '6'],
    ['a'.repeat(13)],
    ['ok', 3],
    'not-an-array',
    {}
  ]) {
    assert.deepEqual(validateNoteInput({ tags }), { ok: false, code: 'INVALID_TAGS' });
  }
});

test('note views and records strip unsafe shape, keep created time and never invent content', () => {
  assert.deepEqual(emptyNoteView(), {
    rating: null,
    note: '',
    tags: [],
    updatedAt: '',
    hasContent: false
  });
  assert.deepEqual(presentNote({
    rating: true,
    note: '  记录  ',
    tags: ['#动画', '动画', 5, 'x'.repeat(100)],
    updatedAt: ' 2026-12-25T04:00:00.000Z '
  }), {
    rating: null,
    note: '记录',
    tags: ['动画'],
    updatedAt: '2026-12-25T04:00:00.000Z',
    hasContent: true
  });

  const now = new Date('2026-12-25T04:00:00.000Z');
  assert.deepEqual(createNoteRecord({
    openid: ' openid-A ',
    subjectId: '101',
    now,
    rating: '4',
    note: ' 好看 ',
    tags: ['#原创']
  }), {
    id: 'openid-A_101',
    openid: 'openid-A',
    subjectId: '101',
    rating: 4,
    note: '好看',
    tags: ['原创'],
    createdAt: '2026-12-25T04:00:00.000Z',
    updatedAt: '2026-12-25T04:00:00.000Z'
  });
  for (const input of [
    { openid: '', subjectId: '101', now, note: 'x' },
    { openid: 'openid-A', subjectId: '0', now, note: 'x' },
    { openid: 'openid-A', subjectId: '101', now: new Date('invalid'), note: 'x' },
    { openid: 'openid-A', subjectId: '101', now, rating: 9 }
  ]) {
    assert.throws(() => createNoteRecord(input), TypeError);
  }
});

test('client progress and note sanitizers mirror server shape without trusting malformed fields', () => {
  assert.deepEqual(sanitizeProgress({ watchedThrough: 5, totalEpisodes: 12 }), {
    watchedThrough: 5,
    totalEpisodes: 12,
    progressPercent: 42,
    progressText: '看到第 5 话 / 共 12 话',
    isCompleted: false,
    canFinish: true,
    canIncrement: true,
    canDecrement: true,
    nextEpisodeNumber: 6,
    remainingEpisodes: 7
  });
  assert.deepEqual(sanitizeProgress({ watchedThrough: 5, totalEpisodes: 'bad' }, 10), {
    watchedThrough: 5,
    totalEpisodes: 10,
    progressPercent: 50,
    progressText: '看到第 5 话 / 共 10 话',
    isCompleted: false,
    canFinish: true,
    canIncrement: true,
    canDecrement: true,
    nextEpisodeNumber: 6,
    remainingEpisodes: 5
  });
  assert.deepEqual(sanitizeProgress({ watchedThrough: 99, totalEpisodes: 12 }), {
    watchedThrough: 12,
    totalEpisodes: 12,
    progressPercent: 100,
    progressText: '已看完 · 全 12 话',
    isCompleted: true,
    canFinish: false,
    canIncrement: false,
    canDecrement: true,
    nextEpisodeNumber: null,
    remainingEpisodes: 0
  });
  assert.deepEqual(sanitizeProgress({ watchedThrough: 'bad', totalEpisodes: 'bad' }), {
    watchedThrough: 0,
    totalEpisodes: null,
    progressPercent: 0,
    progressText: '还没开始看',
    isCompleted: false,
    canFinish: false,
    canIncrement: true,
    canDecrement: false,
    nextEpisodeNumber: null,
    remainingEpisodes: null
  });
  assert.deepEqual(emptyProgress(3), {
    watchedThrough: 0,
    totalEpisodes: 3,
    progressPercent: 0,
    progressText: '还没开始看 · 全 3 话',
    isCompleted: false,
    canFinish: true,
    canIncrement: true,
    canDecrement: false,
    nextEpisodeNumber: 1,
    remainingEpisodes: 3
  });

  assert.equal(sanitizeRating(true), null);
  assert.equal(sanitizeRating(' 4 '), 4);
  assert.equal(sanitizeRating(0), null);
  const dirty = {
    rating: '3',
    note: 'x'.repeat(MAX_NOTE_LENGTH + 20),
    tags: ['#动画', '动画', 'x'.repeat(MAX_TAG_LENGTH + 1), '原创', '热血', '治愈', '悬疑', '科幻'],
    updatedAt: ' 2026-12-25T04:00:00.000Z '
  };
  const safe = sanitizePersonalNote(dirty);
  assert.equal(safe.rating, 3);
  assert.equal(safe.note.length, MAX_NOTE_LENGTH);
  assert.deepEqual(safe.tags, ['动画', '原创', '热血', '治愈', '悬疑']);
  assert.equal(safe.updatedAt, '2026-12-25T04:00:00.000Z');
  assert.equal(safe.hasContent, true);
  assert.equal(sanitizePersonalNote(null).hasContent, false);
  assert.deepEqual(noteDraftFrom(safe), { rating: 3, note: safe.note, tags: safe.tags });
});

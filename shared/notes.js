const MAX_NOTE_LENGTH = 1000;
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 12;
const MAX_RATING = 5;

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeSubjectId(value) {
  const text = textOrEmpty(value);
  return /^[1-9]\d*$/.test(text) ? text : null;
}

function makeNoteId(openid, subjectId) {
  const owner = textOrEmpty(openid);
  const id = normalizeSubjectId(subjectId) || textOrEmpty(subjectId);
  return `${owner}_${id}`;
}

function sanitizeRating(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^[1-5]$/.test(value.trim())
      ? Number(value.trim())
      : NaN;
  return Number.isInteger(number) && number >= 1 && number <= MAX_RATING ? number : null;
}

function sanitizeTags(value) {
  const seen = new Set();
  const tags = [];
  (Array.isArray(value) ? value : []).forEach((entry) => {
    if (typeof entry !== 'string') {
      return;
    }
    const tag = entry.trim().replace(/^#+/, '').trim();
    if (!tag || tag.length > MAX_TAG_LENGTH || tags.length >= MAX_TAGS) {
      return;
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    tags.push(tag);
  });
  return tags;
}

function sanitizeNoteText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function presentNote(record) {
  const raw = record && typeof record === 'object' ? record : {};
  const rating = sanitizeRating(raw.rating);
  const note = sanitizeNoteText(raw.note);
  const tags = sanitizeTags(raw.tags);
  const updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.trim() : '';
  return {
    rating,
    note,
    tags,
    updatedAt,
    hasContent: rating !== null || note.length > 0 || tags.length > 0
  };
}

function emptyNoteView() {
  return presentNote(null);
}

function normalizeNoteTextInput(value) {
  if (value === null || value === undefined) {
    return { ok: true, value: '' };
  }
  if (typeof value !== 'string') {
    return { ok: false, code: 'INVALID_NOTE' };
  }
  const note = value.replace(/\r\n/g, '\n').trim();
  if (note.length > MAX_NOTE_LENGTH) {
    return { ok: false, code: 'INVALID_NOTE' };
  }
  return { ok: true, value: note };
}

function normalizeTagInput(value) {
  if (value === null || value === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, code: 'INVALID_TAGS' };
  }
  const seen = new Set();
  const tags = [];
  for (let index = 0; index < value.length; index += 1) {
    if (typeof value[index] !== 'string') {
      return { ok: false, code: 'INVALID_TAGS' };
    }
    const tag = value[index].trim().replace(/^#+/, '').trim();
    if (!tag) {
      continue;
    }
    if (tag.length > MAX_TAG_LENGTH) {
      return { ok: false, code: 'INVALID_TAGS' };
    }
    const key = tag.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(tag);
    if (tags.length > MAX_TAGS) {
      return { ok: false, code: 'INVALID_TAGS' };
    }
  }
  return { ok: true, value: tags };
}

function validateNoteInput(input) {
  const options = input && typeof input === 'object' ? input : {};
  const rating = sanitizeRating(options.rating);
  if (options.rating !== null && options.rating !== undefined && options.rating !== '' && rating === null) {
    return { ok: false, code: 'INVALID_RATING' };
  }
  const note = normalizeNoteTextInput(options.note);
  if (!note.ok) {
    return note;
  }
  const tags = normalizeTagInput(options.tags);
  if (!tags.ok) {
    return tags;
  }
  return {
    ok: true,
    value: {
      rating,
      note: note.value,
      tags: tags.value
    }
  };
}

function createNoteRecord(input) {
  const options = input || {};
  const openid = textOrEmpty(options.openid);
  const subjectId = normalizeSubjectId(options.subjectId);
  const now = options.now instanceof Date ? options.now : new Date(options.now);
  if (!openid || !subjectId || Number.isNaN(now.getTime())) {
    throw new TypeError('createNoteRecord requires openid, subjectId and a valid now value');
  }
  const validation = validateNoteInput({
    rating: options.rating,
    note: options.note,
    tags: options.tags
  });
  if (!validation.ok) {
    throw new TypeError('createNoteRecord received invalid note content');
  }
  const nowIso = now.toISOString();
  return {
    id: makeNoteId(openid, subjectId),
    openid,
    subjectId,
    ...validation.value,
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

module.exports = {
  MAX_NOTE_LENGTH,
  MAX_RATING,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  createNoteRecord,
  emptyNoteView,
  makeNoteId,
  normalizeNoteTextInput,
  normalizeTagInput,
  presentNote,
  sanitizeRating,
  sanitizeTags,
  validateNoteInput
};

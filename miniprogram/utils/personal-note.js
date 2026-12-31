const MAX_NOTE_LENGTH = 1000;
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 12;
const MAX_RATING = 5;

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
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
    if (!tag || tag.length > MAX_TAG_LENGTH) {
      return;
    }
    const key = tag.toLowerCase();
    if (seen.has(key) || tags.length >= MAX_TAGS) {
      return;
    }
    seen.add(key);
    tags.push(tag);
  });
  return tags;
}

function sanitizePersonalNote(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const rating = sanitizeRating(data.rating);
  const note = textOrEmpty(data.note).slice(0, MAX_NOTE_LENGTH);
  const tags = sanitizeTags(data.tags);
  return {
    rating,
    note,
    tags,
    updatedAt: textOrEmpty(data.updatedAt),
    hasContent: rating !== null || note.length > 0 || tags.length > 0
  };
}

function emptyPersonalNote() {
  return sanitizePersonalNote(null);
}

function noteDraftFrom(note) {
  const safe = sanitizePersonalNote(note);
  return { rating: safe.rating, note: safe.note, tags: safe.tags.slice() };
}

module.exports = {
  MAX_NOTE_LENGTH,
  MAX_RATING,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  emptyPersonalNote,
  noteDraftFrom,
  sanitizePersonalNote,
  sanitizeRating,
  sanitizeTags
};

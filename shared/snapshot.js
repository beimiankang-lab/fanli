const SNAPSHOT_SUBJECT_FIELDS = [
  'type',
  'platform',
  'metaTags',
  'genres',
  'isJapanese',
  'airWeekday',
  'endDate',
  'airingStatus',
  'isAiring',
  'episodeCount',
  'totalEpisodes',
  'airTimeUtc',
  'hasExactTime',
  'syncedAt'
];

const RETIRED_NEWS_FIELDS = ['news', 'newsUpdatedAt', 'newsSource'];

function stripRetiredNewsFields(snapshot) {
  const hasRetiredField = RETIRED_NEWS_FIELDS.some((field) =>
    Object.prototype.hasOwnProperty.call(snapshot, field)
  );
  if (!hasRetiredField) {
    return snapshot;
  }
  const cleaned = Object.assign({}, snapshot);
  RETIRED_NEWS_FIELDS.forEach((field) => {
    delete cleaned[field];
  });
  return cleaned;
}

function parseAiringSnapshotDocument(row) {
  if (!row || typeof row !== 'object') {
    return null;
  }
  let snapshot = row;
  if (typeof row.payload === 'string') {
    try {
      snapshot = JSON.parse(row.payload);
    } catch (error) {
      return null;
    }
  } else if (row.payload && typeof row.payload === 'object') {
    snapshot = row.payload;
  }
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !Array.isArray(snapshot.subjects) ||
    !Array.isArray(snapshot.episodes) ||
    snapshot.subjects.length === 0
  ) {
    return null;
  }
  return stripRetiredNewsFields(snapshot);
}

function createSnapshotLookup(snapshot) {
  const subjectsById = new Map();
  const episodesBySubjectId = new Map();
  if (snapshot && typeof snapshot === 'object') {
    (Array.isArray(snapshot.subjects) ? snapshot.subjects : []).forEach((subject) => {
      if (subject && subject.id !== undefined && subject.id !== null) {
        subjectsById.set(String(subject.id), subject);
      }
    });
    (Array.isArray(snapshot.episodes) ? snapshot.episodes : []).forEach((episode) => {
      if (!episode || episode.subjectId === undefined || episode.subjectId === null) {
        return;
      }
      const key = String(episode.subjectId);
      if (!episodesBySubjectId.has(key)) {
        episodesBySubjectId.set(key, []);
      }
      episodesBySubjectId.get(key).push(episode);
    });
  }
  return { subjectsById, episodesBySubjectId };
}

function mergeSnapshotSubject(snapshotSubject, dbSubject) {
  if (!snapshotSubject || typeof snapshotSubject !== 'object') {
    return dbSubject || null;
  }
  if (!dbSubject || typeof dbSubject !== 'object') {
    return Object.assign({}, snapshotSubject);
  }
  const merged = Object.assign({}, snapshotSubject, dbSubject);
  SNAPSHOT_SUBJECT_FIELDS.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(snapshotSubject, field)) {
      merged[field] = snapshotSubject[field];
    }
  });
  return merged;
}

function mergeSnapshotEpisode(snapshotEpisode, dbEpisode) {
  if (!snapshotEpisode || typeof snapshotEpisode !== 'object') {
    return dbEpisode || null;
  }
  if (!dbEpisode || typeof dbEpisode !== 'object') {
    return Object.assign({}, snapshotEpisode);
  }
  const merged = Object.assign({}, dbEpisode);
  const snapshotHasExact = Boolean(snapshotEpisode.airTimeUtc);
  if (snapshotHasExact && !merged.airTimeUtc) {
    merged.airTimeUtc = snapshotEpisode.airTimeUtc;
    merged.hasExactTime = true;
    if (!merged.displayDateKey && snapshotEpisode.displayDateKey) {
      merged.displayDateKey = snapshotEpisode.displayDateKey;
    }
  } else if (!merged.airTimeUtc && snapshotEpisode.hasExactTime !== true) {
    merged.hasExactTime = false;
  }
  if (!merged.displayDateKey && snapshotEpisode.displayDateKey) {
    merged.displayDateKey = snapshotEpisode.displayDateKey;
  }
  if (!merged.airDate && snapshotEpisode.airDate) {
    merged.airDate = snapshotEpisode.airDate;
  }
  return merged;
}

module.exports = {
  SNAPSHOT_SUBJECT_FIELDS,
  parseAiringSnapshotDocument,
  createSnapshotLookup,
  mergeSnapshotSubject,
  mergeSnapshotEpisode
};

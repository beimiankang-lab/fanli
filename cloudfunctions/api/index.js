const cloud = require('wx-server-sdk');
const { createApiHandler } = require('./handler');
const { createBangumiSearchSource } = require('./bangumi-search-source');
const { createBangumiDetailSource } = require('./bangumi-detail-source');
const { makeFollowId } = require('./shared/follows');
const { makeNoteId } = require('./shared/notes');
const {
  parseAiringSnapshotDocument,
  createSnapshotLookup,
  mergeSnapshotSubject,
  mergeSnapshotEpisode
} = require('./shared/snapshot');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const READ_PAGE_SIZE = 100;
const READ_MAX_PAGES = 50;

async function fetchAllPages(buildQuery) {
  const all = [];
  for (let page = 0; page < READ_MAX_PAGES; page += 1) {
    const result = await buildQuery().skip(page * READ_PAGE_SIZE).limit(READ_PAGE_SIZE).get();
    const rows = result && Array.isArray(result.data) ? result.data : [];
    all.push(...rows);
    if (rows.length < READ_PAGE_SIZE) {
      break;
    }
  }
  return all;
}

function isDocumentNotFound(error) {
  const code = error && (error.errCode !== undefined ? error.errCode : error.code);
  const message = String(error && error.message ? error.message : '');
  return (
    code === 'DATABASE_DOCUMENT_NOT_EXIST' ||
    /not exist|does not exist|not found|记录不存在|不存在/i.test(message)
  );
}

async function upsertDocument(collectionName, input) {
  const id = String(input.id);
  const fields = Object.assign({}, input);
  delete fields._id;
  const document = db.collection(collectionName).doc(id);
  let exists = true;
  try {
    const result = await document.update({ data: fields });
    const updated = result && result.stats ? result.stats.updated : undefined;
    if (updated === 0) {
      try {
        await document.get();
      } catch (error) {
        if (isDocumentNotFound(error)) {
          exists = false;
        } else {
          throw error;
        }
      }
    }
  } catch (error) {
    if (!isDocumentNotFound(error)) {
      throw error;
    }
    exists = false;
  }
  if (!exists) {
    await document.set({ data: fields });
  }
}

let airingSnapshotCache = { value: null, expiresAt: 0 };

async function readAiringSnapshot() {
  if (Date.now() < airingSnapshotCache.expiresAt) {
    return airingSnapshotCache.value;
  }
  let value = null;
  try {
    const result = await db.collection('meta').doc('airingSnapshot').get();
    value = parseAiringSnapshotDocument(result && result.data);
  } catch (error) {
    if (!isDocumentNotFound(error)) {
      throw error;
    }
  }
  airingSnapshotCache = { value, expiresAt: Date.now() + 10000 };
  return value;
}

const api = createApiHandler({
  getOpenid: () => {
    const context = cloud.getWXContext() || {};
    return context.OPENID || '';
  },
  searchSource: createBangumiSearchSource(),
  detailSource: createBangumiDetailSource(),
  repository: {
    async saveHandshake(handshakeAt) {
      await db.collection('meta').doc('handshake').set({
        data: {
          kind: 'handshake',
          lastHandshakeAt: handshakeAt
        }
      });
    },

    async getSyncStatus() {
      try {
        const result = await db.collection('meta').doc('syncAiring').get();
        return result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async upsertSearchSubjects(cacheDocuments) {
      const documents = Array.isArray(cacheDocuments) ? cacheDocuments : [];
      for (let index = 0; index < documents.length; index += 1) {
        await upsertDocument('subjects', documents[index]);
      }
    },

    async getSubjectById(subjectId) {
      let dbSubject = null;
      try {
        const result = await db.collection('subjects').doc(String(subjectId)).get();
        dbSubject = result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          dbSubject = null;
        } else {
          throw error;
        }
      }
      const snapshot = await readAiringSnapshot();
      const lookup = createSnapshotLookup(snapshot);
      return mergeSnapshotSubject(lookup.subjectsById.get(String(subjectId)) || null, dbSubject);
    },

    async listEpisodesBySubjectId(subjectId) {
      const snapshot = await readAiringSnapshot();
      const lookup = createSnapshotLookup(snapshot);
      const snapshotEpisodes = lookup.episodesBySubjectId.get(String(subjectId)) || [];
      const dbRows = await fetchAllPages(() => db.collection('episodes').where({ subjectId: String(subjectId) }));
      const dbById = new Map();
      dbRows.forEach((row) => {
        const id = row && row.id !== undefined && row.id !== null ? String(row.id) : String(row && row._id);
        dbById.set(id, row);
      });
      const merged = snapshotEpisodes.map((episode) => {
        const key = episode && episode.id !== undefined && episode.id !== null ? String(episode.id) : '';
        const dbEpisode = dbById.get(key) || null;
        dbById.delete(key);
        return mergeSnapshotEpisode(episode, dbEpisode);
      });
      return merged.concat(Array.from(dbById.values()));
    },

    async getFollow(openid, subjectId) {
      try {
        const result = await db.collection('follows').doc(makeFollowId(openid, subjectId)).get();
        return result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async listFollowsByOpenid(openid) {
      return fetchAllPages(() => db.collection('follows').where({ openid }));
    },

    async listFollowedSubjectIds(openid) {
      const pages = await fetchAllPages(() => db.collection('follows').where({ openid }));
      return pages.map((row) => row && row.subjectId).filter((subjectId) => subjectId !== undefined && subjectId !== null);
    },

    async saveFollow(record) {
      await upsertDocument('follows', record);
    },

    async deleteFollow(openid, subjectId) {
      try {
        const result = await db.collection('follows').doc(makeFollowId(openid, subjectId)).remove();
        return Number(result && result.stats && result.stats.removed) || 0;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return 0;
        }
        throw error;
      }
    },

    async getNote(openid, subjectId) {
      try {
        const result = await db.collection('notes').doc(makeNoteId(openid, subjectId)).get();
        return result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async saveNote(record) {
      await upsertDocument('notes', record);
    },

    async deleteNote(openid, subjectId) {
      try {
        const result = await db.collection('notes').doc(makeNoteId(openid, subjectId)).remove();
        return Number(result && result.stats && result.stats.removed) || 0;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return 0;
        }
        throw error;
      }
    },

    async upsertDetailSubject(subject) {
      await upsertDocument('subjects', subject);
    },

    async upsertDetailEpisodes(subjectId, episodes) {
      const documents = Array.isArray(episodes) ? episodes : [];
      for (let index = 0; index < documents.length; index += 1) {
        await upsertDocument('episodes', documents[index]);
      }
    },

    async listEpisodesForDay(dayKey) {
      const snapshot = await readAiringSnapshot();
      if (snapshot) {
        return snapshot.episodes.slice();
      }
      const [dated, undated] = await Promise.all([
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: dayKey })),
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: '' }))
      ]);
      return dated.concat(undated);
    },

    async listEpisodesForRange(startKey, endKey) {
      const snapshot = await readAiringSnapshot();
      if (snapshot) {
        return snapshot.episodes.slice();
      }
      const range = command.gte(startKey).and(command.lte(endKey));
      const [dated, undated] = await Promise.all([
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: range })),
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: '' }))
      ]);
      return dated.concat(undated);
    },

    async getSubjectsByIds(ids) {
      const uniqueIds = Array.from(new Set((ids || []).map(String)));
      const subjects = [];
      const snapshot = await readAiringSnapshot();
      const lookup = createSnapshotLookup(snapshot);
      const missingIds = [];
      uniqueIds.forEach((id) => {
        const snapshotSubject = lookup.subjectsById.get(id);
        if (snapshotSubject) {
          subjects.push(snapshotSubject);
        } else {
          missingIds.push(id);
        }
      });
      for (let start = 0; start < missingIds.length; start += 20) {
        const chunk = missingIds.slice(start, start + 20);
        const result = await db.collection('subjects').where({ _id: command.in(chunk) }).limit(20).get();
        if (result && Array.isArray(result.data)) {
          subjects.push(...result.data);
        }
      }
      return subjects;
    },

    async getAiringSnapshot() {
      return readAiringSnapshot();
    }
  },
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => api.handle(event);

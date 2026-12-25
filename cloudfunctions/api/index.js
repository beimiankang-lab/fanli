const cloud = require('wx-server-sdk');
const { createApiHandler } = require('./handler');
const { createBangumiSearchSource } = require('./bangumi-search-source');
const { createBangumiDetailSource } = require('./bangumi-detail-source');
const { makeFollowId } = require('./shared/follows');
const templateConfig = require('./template-config');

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

const api = createApiHandler({
  getOpenid: () => {
    const context = cloud.getWXContext() || {};
    return context.OPENID || '';
  },
  searchSource: createBangumiSearchSource(),
  detailSource: createBangumiDetailSource(),
  templateConfig,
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
      try {
        const result = await db.collection('subjects').doc(String(subjectId)).get();
        return result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async listEpisodesBySubjectId(subjectId) {
      return fetchAllPages(() => db.collection('episodes').where({ subjectId: String(subjectId) }));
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
      const rows = await fetchAllPages(() => db.collection('follows').where({ openid }));
      const ids = [];
      const seen = new Set();
      rows.forEach((row) => {
        const subjectId = row && row.subjectId !== undefined && row.subjectId !== null
          ? String(row.subjectId)
          : '';
        if (subjectId && !seen.has(subjectId)) {
          seen.add(subjectId);
          ids.push(subjectId);
        }
      });
      return ids;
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

    async getUser(openid) {
      try {
        const result = await db.collection('users').doc(String(openid)).get();
        return result && result.data ? result.data : null;
      } catch (error) {
        if (isDocumentNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async saveUser(record) {
      await upsertDocument('users', record);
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
      const [dated, undated] = await Promise.all([
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: dayKey })),
        fetchAllPages(() => db.collection('episodes').where({ displayDateKey: '' }))
      ]);
      return dated.concat(undated);
    },

    async listEpisodesForRange(startKey, endKey) {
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
      for (let start = 0; start < uniqueIds.length; start += 20) {
        const chunk = uniqueIds.slice(start, start + 20);
        const result = await db.collection('subjects').where({ _id: command.in(chunk) }).limit(20).get();
        if (result && Array.isArray(result.data)) {
          subjects.push(...result.data);
        }
      }
      return subjects;
    }
  },
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => api.handle(event);

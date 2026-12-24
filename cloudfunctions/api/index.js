const cloud = require('wx-server-sdk');
const { createApiHandler } = require('./handler');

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

const api = createApiHandler({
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
        const code = error && (error.errCode !== undefined ? error.errCode : error.code);
        const message = String(error && error.message ? error.message : '');
        if (code === 'DATABASE_DOCUMENT_NOT_EXIST' || /not exist|does not exist|not found|记录不存在|不存在/i.test(message)) {
          return null;
        }
        throw error;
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

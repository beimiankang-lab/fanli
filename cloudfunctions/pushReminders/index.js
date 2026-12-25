const cloud = require('wx-server-sdk');
const { createPushRemindersHandler } = require('./handler');
const templateConfig = require('./shared/template-config');
const { parseAiringSnapshotDocument, createSnapshotLookup } = require('./shared/snapshot');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;
const READ_PAGE_SIZE = 100;
const READ_MAX_PAGES = 50;

function isDocumentNotFound(error) {
  const code = error && (error.errCode !== undefined ? error.errCode : error.code);
  const message = String(error && error.message ? error.message : '');
  return (
    code === 'DATABASE_DOCUMENT_NOT_EXIST' ||
    /not exist|does not exist|not found|记录不存在|不存在/i.test(message)
  );
}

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

async function upsertDocument(collectionName, record) {
  const id = String(record.id);
  const fields = Object.assign({}, record);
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

function chunk(values, size) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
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

const repository = {
  async listRemindFollows() {
    return fetchAllPages(() => db.collection('follows').where({ remind: true }));
  },

  async listFollowsByOpenid(openid) {
    return fetchAllPages(() => db.collection('follows').where({ openid: String(openid) }));
  },

  async getSubjectsByIds(ids) {
    const uniqueIds = Array.from(new Set((ids || []).map(String)));
    const subjects = [];
    const snapshot = await readAiringSnapshot();
    const lookup = createSnapshotLookup(snapshot);
    const missingIds = [];
    uniqueIds.forEach((id) => {
      const subject = lookup.subjectsById.get(id);
      if (subject) {
        subjects.push(subject);
      } else {
        missingIds.push(id);
      }
    });
    for (const part of chunk(missingIds, 20)) {
      const result = await db.collection('subjects').where({ _id: command.in(part) }).limit(20).get();
      if (result && Array.isArray(result.data)) {
        subjects.push(...result.data);
      }
    }
    return subjects;
  },

  async listEpisodesBySubjectIds(ids) {
    const uniqueIds = Array.from(new Set((ids || []).map(String)));
    const result = {};
    uniqueIds.forEach((id) => {
      result[id] = [];
    });
    const snapshot = await readAiringSnapshot();
    if (snapshot) {
      const lookup = createSnapshotLookup(snapshot);
      uniqueIds.forEach((id) => {
        result[id] = (lookup.episodesBySubjectId.get(id) || []).slice();
      });
      return result;
    }
    for (const part of chunk(uniqueIds, 20)) {
      const rows = await fetchAllPages(() => db.collection('episodes').where({ subjectId: command.in(part) }));
      rows.forEach((row) => {
        const subjectId = row && row.subjectId !== undefined && row.subjectId !== null ? String(row.subjectId) : '';
        if (subjectId && result[subjectId]) {
          result[subjectId].push(row);
        }
      });
    }
    return result;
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

  async getPushLog(id) {
    try {
      const result = await db.collection('pushLogs').doc(String(id)).get();
      return result && result.data ? result.data : null;
    } catch (error) {
      if (isDocumentNotFound(error)) {
        return null;
      }
      throw error;
    }
  },

  async writePushLog(record) {
    const fields = Object.assign({}, record);
    if (fields._id) {
      delete fields._id;
    }
    if (fields.id) {
      await upsertDocument('pushLogs', fields);
      return;
    }
    await db.collection('pushLogs').add({ data: fields });
  }
};

const sender = {
  send(message) {
    return cloud.openapi.subscribeMessage.send(message);
  }
};

const handler = createPushRemindersHandler({
  repository,
  sender,
  templateConfig,
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => handler.handle(event);

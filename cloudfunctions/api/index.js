const cloud = require('wx-server-sdk');
const { createApiHandler } = require('./handler');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const api = createApiHandler({
  repository: {
    async saveHandshake(handshakeAt) {
      await db.collection('meta').doc('handshake').set({
        data: {
          kind: 'handshake',
          lastHandshakeAt: handshakeAt
        }
      });
    }
  },
  now: () => new Date(),
  logger: console
});

exports.main = async (event) => api.handle(event);

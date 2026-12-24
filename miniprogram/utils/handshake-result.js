const { formatBeijingDateTime } = require('./beijing-time');

function interpretHandshakeResult(result) {
  const hasTimestamp = result
    && result.ok === true
    && result.data
    && typeof result.data.handshakeAt === 'string'
    && result.data.handshakeAt.length > 0;

  if (!hasTimestamp) {
    const cloudMessage = result && result.error && result.error.message;
    return {
      ok: false,
      message: typeof cloudMessage === 'string' && cloudMessage.length > 0
        ? cloudMessage
        : '云端没有返回预期的握手结果，请稍后重试。'
    };
  }

  return {
    ok: true,
    handshakeAt: formatBeijingDateTime(result.data.handshakeAt) || result.data.handshakeAt
  };
}

module.exports = { interpretHandshakeResult };

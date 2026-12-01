import { AccessError } from './auth.js';
import { notification, withNotificationTransaction } from './notifications.js';

const columns = `CAST(m.message_id AS CHAR) AS messageId, CAST(m.customer_user_id AS CHAR) AS customerId,
  CAST(m.sender_user_id AS CHAR) AS senderId, u.username AS senderName, u.role AS senderRole,
  m.request_id AS requestId, m.content AS text, m.sent_at AS sentAt`;
const invalid = (code, message) => new AccessError(400, code, message);

export function registerMessages(app, io, pool, auth, notifications, support) {
  // Shared across this user's sockets. No timer, polling, or background DB writes.
  const attempts = new Map();
  function limit(userId) {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const entry = attempts.get(userId) || { count: 0, until: now + 60000 };
    attempts.set(userId, entry);
    if (++entry.count > 30) throw new AccessError(429, 'RATE_LIMIT', 'Tối đa 30 lần gửi mỗi phút. Hãy thử lại sau.');
  }
  async function conversation(user, supplied) {
    const customerId = supplied === undefined && user.role === 'customer' ? user.userId : supplied;
    if (typeof customerId !== 'string' || !/^[1-9]\d{0,9}$/.test(customerId)) throw invalid('INVALID_CUSTOMER', 'Chọn một Customer hợp lệ.');
    if (user.role !== 'admin' && customerId !== user.userId) throw new AccessError(403, 'FORBIDDEN', 'Bạn chỉ được truy cập hội thoại của mình.');
    const [[customer]] = await pool.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE", [customerId]);
    if (!customer) throw invalid('INVALID_CUSTOMER', 'Customer không tồn tại hoặc đã bị vô hiệu hóa.');
    return customerId;
  }
  app.get('/api/messages', auth.middleware(), async (request, response) => {
    const customerId = await conversation(request.user, request.query.customerId);
    const before = request.query.before;
    if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,19}$/.test(before))) throw invalid('INVALID_CURSOR', 'Mốc lịch sử không hợp lệ.');
    const [rows] = await pool.execute(`SELECT ${columns} FROM messages m JOIN users u ON u.user_id = m.sender_user_id
      WHERE m.customer_user_id = ? ${before ? 'AND m.message_id < ?' : ''} ORDER BY m.message_id DESC LIMIT 51`, before ? [customerId, before] : [customerId]);
    const page = rows.slice(0, 50);
    response.json({ messages: page.reverse(), nextBefore: rows.length > 50 ? rows[49].messageId : null });
  });

  async function deliver(message) {
    // Account scope, independent of machine. Fresh auth also excludes directly revoked tokens.
    const candidates = [...io.sockets.sockets.values()].filter(socket => socket.data.user &&
      (socket.data.user.role === 'admin' || socket.data.user.userId === message.customerId));
    await Promise.all(candidates.map(async socket => {
      try {
        const user = await auth.authenticate(socket.data.token);
        if (socket.connected && (user.role === 'admin' || user.userId === message.customerId)) socket.emit('message:new', message);
      } catch (error) {
        if (error instanceof AccessError) socket.disconnect(true);
        // Already persisted: reconnect/history recovers missed delivery after a DB outage.
      }
    }));
  }
  io.on('connection', socket => {
    socket.on('message:send', async (payload, acknowledge) => {
      if (typeof acknowledge !== 'function') return;
      try {
        const user = await auth.authenticate(socket.data.token);
        limit(user.userId);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          Object.keys(payload).some(key => !['customerId', 'text', 'requestId'].includes(key))) throw invalid('INVALID_MESSAGE', 'Payload tin nhắn không hợp lệ.');
        const customerId = await conversation(user, payload.customerId);
        const text = typeof payload.text === 'string' ? payload.text.trim() : '';
        if (!text || text.length > 2000 || Buffer.byteLength(text, 'utf8') > 8000) throw invalid('INVALID_TEXT', 'Tin nhắn cần từ 1 đến 2000 ký tự và tối đa 8 KB.');
        if (typeof payload.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payload.requestId)) throw invalid('INVALID_REQUEST', 'Mã gửi tin không hợp lệ.');
        const requestId = payload.requestId.toLowerCase();
        const { message, notice, automatic, staff } = await withNotificationTransaction(pool, notifications, async connection => {
          const route = await support?.routeMessage(connection,{user,customerId,text,machineId:socket.data.machineId,requestId});
          if (route && !route.forward) return { automatic:route.message };
          let created = true;
          try {
            await connection.execute('INSERT INTO messages (customer_user_id, sender_user_id, request_id, content, sent_at) VALUES (?, ?, ?, ?, ?)', [customerId, user.userId, requestId, text, Date.now()]);
          } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
            created = false;
          }
          const [[message]] = await connection.execute(`SELECT ${columns} FROM messages m JOIN users u ON u.user_id = m.sender_user_id WHERE m.sender_user_id = ? AND m.request_id = ?`, [user.userId, requestId]);
          if (!message) throw new Error('MESSAGE_READ_FAILED');
          if (message.customerId !== customerId || message.text !== text) throw new AccessError(409, 'REQUEST_CONFLICT', 'Mã gửi đã thuộc một tin nhắn khác.');
          if (route?.log) await support.recordText(connection,user,requestId,route.log.hash);
          const outgoing = user.role === 'admin';
          const notice = created && await notifications?.record(connection, notification(outgoing ? 'support.reply' : 'support.request', message.messageId,
            outgoing ? customerId : 0, { conversationId: customerId, sender: message.senderName, machineId: socket.data.machineId },
            { at: message.sentAt, preview: message.text }));
          return { message, notice, staff:route?.staff };
        });
        if (automatic) {
          acknowledge({ok:true,support:automatic});
          await support.changed(customerId,false);
          return;
        }
        await notifications?.publish(notice);
        // Retrying also recovers a notification missed after INSERT/read failure.
        // Consumers merge by messageId; retransmission never creates another row.
        await deliver(message);
        acknowledge({ ok: true, message });
        if (support && staff) await support.changed(customerId);
      } catch (error) {
        acknowledge({ ok: false, code: error instanceof AccessError ? error.code : 'DATABASE_UNAVAILABLE',
          message: error instanceof AccessError ? error.message : 'Chưa xác nhận được tin nhắn. Tải lại lịch sử trước khi thử lại.' });
        if (error instanceof AccessError && error.status === 401) socket.disconnect(true);
      }
    });
  });
  return { limit };
}

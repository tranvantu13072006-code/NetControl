import { AccessError } from './auth.js';
import { notification, withNotificationTransaction } from './notifications.js';

const invalid = (code, message) => new AccessError(400, code, message);
const forbid = () => new AccessError(403, 'FORBIDDEN', 'Tài khoản không có quyền thực hiện thao tác này.');
function id(value, digits = 10) {
  if (typeof value !== 'string' || !new RegExp(`^[1-9]\\d{0,${digits - 1}}$`).test(value)) throw invalid('INVALID_ID', 'ID không hợp lệ.');
  return value;
}
function cursor(value) { return value === undefined ? null : id(value, 20); }
function input(payload, keys) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !keys.includes(key))) throw invalid('INVALID_PAYLOAD', 'Payload không hợp lệ.');
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!text || text.length > 2000 || Buffer.byteLength(text, 'utf8') > 8000) throw invalid('INVALID_TEXT', 'Tin nhắn cần 1–2000 ký tự, tối đa 8 KB.');
  if (typeof payload.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payload.requestId)) throw invalid('INVALID_REQUEST', 'Mã gửi không hợp lệ.');
  return { text, requestId: payload.requestId.toLowerCase() };
}
const directColumns = `CAST(d.message_id AS CHAR) AS messageId, CAST(d.sender_user_id AS CHAR) AS senderId,
  CAST(IF(d.sender_user_id = d.user_low, d.user_high, d.user_low) AS CHAR) AS recipientId,
  u.username AS senderName, d.content AS text, d.request_id AS requestId, d.sent_at AS sentAt`;
const announcementColumns = `CAST(a.announcement_id AS CHAR) AS announcementId, a.scope, a.content AS text,
  a.request_id AS requestId, a.sent_at AS sentAt, a.dispatched_at AS dispatchedAt,
  a.target_machine_ids AS targets, a.emitted_machine_ids AS emitted, u.username AS adminName`;
const announcement = row => ({ ...row, targets: JSON.parse(row.targets), emitted: row.emitted === null ? null : JSON.parse(row.emitted) });

export function registerCommunications(app, io, pool, auth, machines, limit, notifications) {
  async function peer(user, peerId) {
    if (user.role !== 'customer') throw forbid();
    id(peerId);
    if (peerId === user.userId) throw invalid('SELF_MESSAGE', 'Chọn Customer khác.');
    const [[row]] = await pool.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE", [peerId]);
    if (!row) throw invalid('INVALID_RECIPIENT', 'Customer không tồn tại hoặc không được nhận tin.');
    return [user.userId, peerId].sort((a, b) => Number(a) - Number(b));
  }
  const customerOnly = (request, _response, next) => request.user.role === 'customer' ? next() : next(forbid());
  app.get('/api/direct/peers', auth.middleware(), customerOnly, async (request, response) => {
    const after = cursor(request.query.after);
    const [rows] = await pool.execute(`SELECT CAST(user_id AS CHAR) AS userId, username FROM users
      WHERE role = 'customer' AND enabled = TRUE AND user_id <> ? ${after ? 'AND user_id > ?' : ''} ORDER BY user_id LIMIT 51`, after ? [request.user.userId, after] : [request.user.userId]);
    response.json({ peers: rows.slice(0, 50), nextAfter: rows.length > 50 ? rows[49].userId : null });
  });
  app.get('/api/direct/conversations', auth.middleware(), customerOnly, async (request, response) => {
    const before = cursor(request.query.before);
    const [rows] = await pool.execute(`SELECT CAST(u.user_id AS CHAR) AS userId, u.username, CAST(latest.last_id AS CHAR) AS lastMessageId
      FROM (SELECT IF(user_low = ?, user_high, user_low) AS peer_id, MAX(message_id) AS last_id
        FROM direct_messages WHERE user_low = ? OR user_high = ? GROUP BY peer_id) latest
      JOIN users u ON u.user_id = latest.peer_id WHERE u.enabled = TRUE ${before ? 'AND latest.last_id < ?' : ''}
      ORDER BY latest.last_id DESC LIMIT 51`, [request.user.userId, request.user.userId, request.user.userId, ...(before ? [before] : [])]);
    response.json({ conversations: rows.slice(0, 50), nextBefore: rows.length > 50 ? rows[49].lastMessageId : null });
  });
  app.get('/api/direct/messages', auth.middleware(), async (request, response) => {
    const pair = await peer(request.user, request.query.peerId), before = cursor(request.query.before);
    const [rows] = await pool.execute(`SELECT ${directColumns} FROM direct_messages d JOIN users u ON u.user_id = d.sender_user_id
      WHERE d.user_low = ? AND d.user_high = ? ${before ? 'AND d.message_id < ?' : ''} ORDER BY d.message_id DESC LIMIT 51`, [...pair, ...(before ? [before] : [])]);
    response.json({ messages: rows.slice(0, 50).reverse(), nextBefore: rows.length > 50 ? rows[49].messageId : null });
  });
  app.get('/api/admin/announcements', auth.middleware('admin'), async (request, response) => {
    const before = cursor(request.query.before);
    const [rows] = await pool.execute(`SELECT ${announcementColumns} FROM announcements a JOIN users u ON u.user_id = a.admin_user_id
      ${before ? 'WHERE a.announcement_id < ?' : ''} ORDER BY a.announcement_id DESC LIMIT 51`, before ? [before] : []);
    response.json({ announcements: rows.slice(0, 50).map(announcement), nextBefore: rows.length > 50 ? rows[49].announcementId : null });
  });

  async function directSend(user, payload) {
    if (user.role !== 'customer') throw forbid();
    const { text, requestId } = input(payload, ['peerId', 'text', 'requestId']);
    const pair = await peer(user, payload.peerId);
    const { message, notice } = await withNotificationTransaction(pool, notifications, async connection => {
      let created = true;
      try {
        await connection.execute('INSERT INTO direct_messages (user_low, user_high, sender_user_id, request_id, content, sent_at) VALUES (?, ?, ?, ?, ?, ?)', [...pair, user.userId, requestId, text, Date.now()]);
      } catch (error) { if (error.code !== 'ER_DUP_ENTRY') throw error; created = false; }
      const [[message]] = await connection.execute(`SELECT ${directColumns} FROM direct_messages d JOIN users u ON u.user_id = d.sender_user_id WHERE d.sender_user_id = ? AND d.request_id = ?`, [user.userId, requestId]);
      if (!message) throw new Error('MESSAGE_READ_FAILED');
      if (message.recipientId !== payload.peerId || message.text !== text) throw new AccessError(409, 'REQUEST_CONFLICT', 'Mã gửi đã thuộc một tin khác.');
      const notice = created && await notifications?.record(connection, notification('direct.message', message.messageId, message.recipientId,
        { conversationId: message.senderId, sender: message.senderName }, { at: message.sentAt, preview: message.text }));
      return { message, notice };
    });
    await notifications?.publish(notice);
    await Promise.all([...io.sockets.sockets.values()].filter(socket => pair.includes(socket.data.user?.userId)).map(async socket => {
      try {
        const identity = await auth.authenticate(socket.data.token);
        if (socket.connected && identity.role === 'customer' && pair.includes(identity.userId)) socket.emit('direct:new', message);
      } catch (error) { if (error instanceof AccessError) socket.disconnect(true); }
    }));
    return { message };
  }
  async function announce(user, payload) {
    if (user.role !== 'admin') throw forbid();
    const { text, requestId } = input(payload, ['scope', 'machineIds', 'text', 'requestId']);
    const catalog = machines.snapshot().machines;
    if (!['selected', 'broadcast'].includes(payload.scope)) throw invalid('INVALID_SCOPE', 'Chọn nhóm máy hoặc broadcast.');
    let targets;
    if (payload.scope === 'selected') {
      if (!Array.isArray(payload.machineIds) || !payload.machineIds.length || payload.machineIds.length > 100 || payload.machineIds.some(machineId => typeof machineId !== 'string' || !catalog.some(machine => machine.machineId === machineId))) throw invalid('INVALID_MACHINES', 'Danh sách máy đích không hợp lệ.');
      targets = [...new Set(payload.machineIds)].sort();
    } else {
      if (payload.machineIds !== undefined) throw invalid('INVALID_SCOPE', 'Broadcast lấy máy Online từ Server.');
      targets = catalog.filter(machine => machine.status === 'online').map(machine => machine.machineId).sort();
    }
    // Freeze connected socket IDs too: a newly connected offline machine gets no replay.
    const recipients = [...io.sockets.sockets.values()].filter(socket => socket.data.role === 'client' && targets.includes(socket.data.machineId));
    async function eligibleAccount(socket) {
      try {
        const identity = await auth.authenticate(socket.data.token);
        return socket.connected && identity.role === 'customer' ? identity.userId : null;
      } catch (error) {
        if (!(error instanceof AccessError)) throw error;
        return null;
      }
    }
    const candidates = recipients.filter(socket => socket.data.user?.role === 'customer');
    const authenticated = new Set();
    if (notifications) for (let start = 0; start < candidates.length; start += 5) {
      for (const id of await Promise.all(candidates.slice(start, start + 5).map(eligibleAccount))) if (id) authenticated.add(id);
    }
    const { saved, created, notices } = await withNotificationTransaction(pool, notifications, async connection => {
      let created = true;
      try {
        await connection.execute('INSERT INTO announcements (admin_user_id, request_id, scope, content, sent_at, target_machine_ids) VALUES (?, ?, ?, ?, ?, ?)', [user.userId, requestId, payload.scope, text, Date.now(), JSON.stringify(targets)]);
      } catch (error) { if (error.code !== 'ER_DUP_ENTRY') throw error; created = false; }
      const [[row]] = await connection.execute(`SELECT ${announcementColumns} FROM announcements a JOIN users u ON u.user_id = a.admin_user_id WHERE a.admin_user_id = ? AND a.request_id = ?`, [user.userId, requestId]);
      if (!row) throw new Error('ANNOUNCEMENT_READ_FAILED');
      const saved = announcement(row);
      if (saved.text !== text || saved.scope !== payload.scope || (payload.scope === 'selected' && JSON.stringify(saved.targets) !== JSON.stringify(targets))) throw new AccessError(409, 'REQUEST_CONFLICT', 'Mã gửi đã thuộc một thông báo khác.');
      const notices = [];
      if (created) for (const recipient of authenticated) {
        notices.push(await notifications?.record(connection, notification('announcement.sent', saved.announcementId, recipient,
          { scope: saved.scope }, { at: saved.sentAt, preview: text })));
      }
      return { saved, created, notices };
    });
    if (created) {
      const emitted = new Set();
      for (const socket of recipients) if (socket.connected) {
        socket.emit('announcement:new', { announcementId: saved.announcementId, scope: saved.scope, text: saved.text, sentAt: saved.sentAt });
        emitted.add(socket.data.machineId);
      }
      const dispatchedAt = Date.now();
      try {
        await pool.execute('UPDATE announcements SET dispatched_at = ?, emitted_machine_ids = ? WHERE announcement_id = ?', [dispatchedAt, JSON.stringify([...emitted].sort()), saved.announcementId]);
        saved.dispatchedAt = dispatchedAt; saved.emitted = [...emitted].sort();
      } catch { /* Saved, but dispatch audit is uncertain. Never replay on retry. */ }
    }
    for (const notice of notices) await notifications.publish(notice);
    return { announcement: saved };
  }
  io.on('connection', socket => {
    for (const [event, handler] of [['direct:send', directSend], ['announcement:send', announce]]) {
      socket.on(event, async (payload, acknowledge) => {
        if (typeof acknowledge !== 'function') return;
        try {
          const user = await auth.authenticate(socket.data.token);
          limit(user.userId);
          acknowledge({ ok: true, ...await handler(user, payload) });
        } catch (error) {
          acknowledge({ ok: false, code: error instanceof AccessError ? error.code : 'DATABASE_UNAVAILABLE', message: error instanceof AccessError ? error.message : 'Chưa rõ kết quả. Kiểm tra lịch sử trước khi thử lại.' });
          if (error instanceof AccessError && error.status === 401) socket.disconnect(true);
        }
      });
    }
  });
}

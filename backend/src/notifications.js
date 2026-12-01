import { AccessError } from './auth.js';

const day = 86_400_000;
export const notificationRetention = 30 * day;
const isId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const isKey = value => typeof value === 'string' && /^[a-zA-Z0-9:._-]{1,150}$/.test(value);
const audience = user => user.role === 'admin' ? '0' : user.userId;
const columns = `CAST(n.notification_id AS CHAR) AS id,n.event_key AS eventId,n.event_type AS type,n.entity_id AS entityId,
  n.created_at AS createdAt,n.metadata,r.read_at AS readAt,
  LEFT(COALESCE(m.content,d.content,a.content),180) AS preview`;
const joins = `FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.notification_id AND r.user_id=?
  LEFT JOIN messages m ON n.event_type IN ('support.request','support.reply') AND m.message_id=CAST(n.entity_id AS UNSIGNED)
  LEFT JOIN direct_messages d ON n.event_type='direct.message' AND d.message_id=CAST(n.entity_id AS UNSIGNED)
  LEFT JOIN announcements a ON n.event_type='announcement.sent' AND a.announcement_id=CAST(n.entity_id AS UNSIGNED)`;
const decode = row => {
  const { metadata, ...fields } = row;
  return { ...fields, data: JSON.parse(metadata) };
};

export function notification(type, entityId, recipient, data = {}, { at = Date.now(), key = '', preview } = {}) {
  return { eventId: `${type}:${entityId}${key ? `:${key}` : ''}`, type, entityId: String(entityId),
    recipient: String(recipient), createdAt: at, data, preview: preview?.slice(0, 180) ?? null };
}

export async function withNotificationTransaction(pool, notifications, operation) {
  if (!notifications?.durable) return operation(pool);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally { connection.release(); }
}

export async function registerNotifications(app, io, pool, auth, supportEnabled = false) {
  // The feature degrades to live delivery until both additive tables are installed.
  let durable = false;
  try {
    const [rows] = await pool.execute(`SELECT COUNT(*) AS count FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('notifications','notification_reads')`);
    durable = Number(rows?.[0]?.count) === 2;
  } catch { /* The inbox remains in live mode. */ }

  async function record(connection, event) {
    if (!event || !durable) return event;
    const [result] = await connection.execute(`INSERT INTO notifications (event_key,recipient_key,event_type,entity_id,created_at,metadata)
      VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE notification_id=notification_id`,
    [event.eventId, event.recipient, event.type, event.entityId, event.createdAt, JSON.stringify(event.data)]);
    // mysql2 enables CLIENT_FOUND_ROWS, so insertId, rather than affectedRows, distinguishes a no-op.
    return result.insertId ? { ...event, id: String(result.insertId), readAt: null } : null;
  }

  async function emit(name, eventAudience, payload, userId) {
    const candidates = [...io.sockets.sockets.values()].filter(socket => {
      const user = socket.data.user;
      return user && audience(user) === eventAudience && (!userId || user.userId === userId);
    });
    async function deliver(socket) {
      try {
        const user = await auth.authenticate(socket.data.token);
        if (socket.connected && audience(user) === eventAudience && (!userId || user.userId === userId)) socket.emit(name, payload);
      } catch (error) { if (error instanceof AccessError) socket.disconnect(true); }
    }
    for (let start = 0; start < candidates.length; start += 5) {
      await Promise.all(candidates.slice(start, start + 5).map(deliver));
    }
  }
  function publish(event) {
    if (!event) return;
    const { recipient, ...payload } = event;
    return emit('notification:new', recipient, payload);
  }

  const authenticate = auth.middleware();
  app.get('/api/notifications', authenticate, async (request, response) => {
    if (!durable) return response.json({ durable, notifications: [], unread: 0, conversations: [], nextBefore: null });
    const { before, filter = 'all' } = request.query;
    if ((before !== undefined && !isId(before)) || !['all', 'unread', 'action'].includes(filter)) throw new AccessError(400, 'INVALID_FILTER', 'Bộ lọc thông báo không hợp lệ.');
    const user = request.user, cutoff = Date.now() - notificationRetention;
    const scope = 'n.recipient_key=? AND n.created_at>=?';
    const args = [user.userId, audience(user), cutoff];
    const readJoin = 'FROM notifications n LEFT JOIN notification_reads r ON r.notification_id=n.notification_id AND r.user_id=?';
    const action = `((n.event_type='order.created' AND EXISTS (SELECT 1 FROM orders o WHERE o.order_id=CAST(n.entity_id AS UNSIGNED) AND o.status='pending'))
      OR (n.event_type='order.transfer' AND EXISTS (SELECT 1 FROM orders o WHERE o.order_id=CAST(n.entity_id AS UNSIGNED) AND o.status<>'cancelled' AND o.payment_status='pending_confirmation'))
      OR (n.event_type IN ('extension.created','extension.transfer') AND EXISTS (SELECT 1 FROM session_extensions e WHERE e.extension_id=CAST(n.entity_id AS UNSIGNED) AND e.status='pending' AND e.expires_at>?))
      ${supportEnabled ? `OR (n.event_type='support.incident' AND EXISTS (SELECT 1 FROM machine_support_incidents i WHERE i.incident_id=CAST(n.entity_id AS UNSIGNED) AND i.open_machine_id IS NOT NULL))
      OR (n.event_type='support.transfer' AND EXISTS (SELECT 1 FROM support_transfers t WHERE t.request_id=n.entity_id AND t.state='PENDING'))
      OR (n.event_type IN ('support.contact','support.order') AND EXISTS (SELECT 1 FROM support_cases c WHERE c.customer_user_id=CAST(JSON_UNQUOTE(JSON_EXTRACT(n.metadata,'$.conversationId')) AS UNSIGNED) AND c.state='WAITING_ADMIN'))` : ''})`;
    const [rows] = await pool.execute(`SELECT ${columns} ${joins} WHERE ${scope}
      ${filter === 'unread' ? 'AND r.notification_id IS NULL' : ''}
      ${filter === 'action' ? `AND ${action}` : ''} ${before ? 'AND n.notification_id<?' : ''}
      ORDER BY n.notification_id DESC LIMIT 31`, [...args, ...(filter === 'action' ? [Date.now()] : []), ...(before ? [before] : [])]);
    const [[count]] = await pool.execute(`SELECT COUNT(*) AS count ${readJoin} WHERE ${scope} AND r.notification_id IS NULL`, args);
    const [conversations] = await pool.execute(`SELECT n.event_type AS type,JSON_UNQUOTE(JSON_EXTRACT(n.metadata,'$.conversationId')) AS conversationId,
      COUNT(*) AS unread ${readJoin} WHERE ${scope} AND r.notification_id IS NULL
      AND n.event_type IN ('support.request','support.reply','direct.message') GROUP BY type,conversationId`, args);
    response.json({ durable, notifications: rows.slice(0, 30).map(decode), unread: Number(count.count), conversations,
      nextBefore: rows.length > 30 ? rows[29].id : null });
  });

  app.post('/api/notifications/read', authenticate, async (request, response) => {
    const keys = request.body?.eventIds;
    if (!Array.isArray(keys) || !keys.length || keys.length > 50 || !keys.every(isKey)) throw new AccessError(400, 'INVALID_EVENTS', 'Danh sách thông báo không hợp lệ.');
    if (!durable) return response.json({ durable, eventIds: [] });
    const user = request.user, recipient = audience(user), now = Date.now(), cutoff = now - notificationRetention;
    const placeholders = keys.map(() => '?').join(',');
    const [rows] = await pool.execute(`SELECT CAST(notification_id AS CHAR) AS id,event_key AS eventId FROM notifications
      WHERE recipient_key=? AND created_at>=? AND event_key IN (${placeholders})`, [recipient, cutoff, ...keys]);
    if (rows.length) {
      await pool.execute(`INSERT INTO notification_reads (user_id,notification_id,read_at) VALUES ${rows.map(() => '(?,?,?)').join(',')}
        ON DUPLICATE KEY UPDATE read_at=read_at`, rows.flatMap(row => [user.userId, row.id, now]));
    }
    const eventIds = rows.map(row => row.eventId);
    response.json({ durable, eventIds });
    if (eventIds.length) await emit('notification:read', recipient, { eventIds }, user.userId);
  });

  app.get('/api/notifications/announcements/:id', authenticate, async (request, response) => {
    const id = request.params.id;
    if (!durable || !isId(id) || request.user.role !== 'customer') throw new AccessError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Thông báo không còn khả dụng.');
    const [[row]] = await pool.execute(`SELECT a.content AS text,a.sent_at AS sentAt FROM notifications n JOIN announcements a
      ON a.announcement_id=CAST(n.entity_id AS UNSIGNED) WHERE n.recipient_key=? AND n.event_type='announcement.sent' AND n.entity_id=? AND n.created_at>=?`,
    [request.user.userId, id, Date.now() - notificationRetention]);
    if (!row) throw new AccessError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Thông báo không còn khả dụng.');
    response.json(row);
  });

  return { durable, record, publish, emit };
}

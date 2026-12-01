import { randomBytes } from 'node:crypto';
import { AccessError, tokenHash } from './auth.js';
import { SessionError, sessionColumns } from './db/sessions.js';
import { qrFor, storedQrUrl, validPaymentAmount } from './vietqr.js';
import { notification } from './notifications.js';

const validId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const fail = (code, message) => new SessionError(code, message);
const columns = `CAST(e.extension_id AS CHAR) AS extensionId, e.request_id AS requestId,
  CAST(e.session_id AS CHAR) AS sessionId, CAST(e.customer_user_id AS CHAR) AS customerId, u.username,
  CAST(e.package_id AS CHAR) AS packageId, e.package_name AS packageName, e.duration_minutes AS durationMinutes,
  e.amount_vnd AS amountVnd, e.payment_method AS paymentMethod, e.transfer_reference AS transferReference, e.payment_mode AS paymentMode,
  e.bank_bin AS bankBin, e.bank_name AS bankName, e.account_number AS accountNumber, e.account_name AS accountName,
  e.status, e.created_at AS createdAt, e.expires_at AS expiresAt, e.confirmed_at AS confirmedAt,
  CAST(e.confirmed_by AS CHAR) AS confirmedBy, e.applied_at AS appliedAt,
  e.original_session_deadline AS originalSessionDeadline, e.new_session_deadline AS newSessionDeadline,
  e.cancellation_reason AS cancellationReason,
  IF(s.status = 'active' AND s.expires_at > ? AND s.user_id = e.customer_user_id, s.machine_id, NULL) AS currentMachineId`;
const joins = 'FROM session_extensions e JOIN users u ON u.user_id = e.customer_user_id JOIN sessions s ON s.session_id = e.session_id';
function fields(payload, allowed) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !allowed.includes(key))) throw fail('INVALID_PAYLOAD', 'Dữ liệu gia hạn không hợp lệ.');
}

export async function registerExtensions(app, io, pool, auth, limit, sessions, payment, notifications) {
  let timer, stopped = false, maintenance = Promise.resolve();
  const operations = new Set();
  // Used for the advisory signal in compatibility mode before migration 011.
  const transferReports = new Map();
  const reportColumn = notifications?.durable ? `,(SELECT n.created_at FROM notifications n WHERE n.recipient_key=0
    AND n.event_key=CONCAT('extension.transfer:',e.extension_id)) AS durableReport` : '';
  function record(connection, type, row, recipient, at) {
    return notifications?.record(connection, notification(type, row.extensionId, recipient, {
      machineId: row.currentMachineId, amount: row.amountVnd, minutes: row.durationMinutes,
      method: row.paymentMethod, demo: row.paymentMode === 'demo',
    }, { at }));
  }
  const decorate = row => ({
    ...row,
    transferReportedAt: row.status === 'pending' && row.expiresAt > Date.now() ? row.durableReport ?? transferReports.get(row.extensionId)?.at ?? null : null,
    qrUrl: row.status === 'pending' && row.expiresAt > Date.now() && row.currentMachineId
      ? storedQrUrl(qrFor, row) : null,
  });
  async function read(target, id, locking = false) {
    const [[row]] = await target.execute(`SELECT ${columns}${reportColumn} ${joins} WHERE e.extension_id = ?${locking ? ' FOR UPDATE' : ''}`, [Date.now(), id]);
    return row && decorate(row);
  }
  async function publish(row) {
    await Promise.all([...io.sockets.sockets.values()].filter(socket => socket.data.user && (socket.data.user.role === 'admin' || socket.data.user.userId === row.customerId)).map(async socket => {
      try {
        const user = await auth.authenticate(socket.data.token);
        if (socket.connected && (user.role === 'admin' || user.userId === row.customerId)) socket.emit('extension:changed', { extensionId: row.extensionId });
      } catch (error) { if (error instanceof AccessError) socket.disconnect(true); }
    }));
  }
  function maintain() {
    const next = maintenance.then(async () => {
      clearTimeout(timer);
      const cutoff = Date.now(); // The update and notifications cover the same deadlines.
      for (const [id, report] of transferReports) if (report.expiresAt <= cutoff) transferReports.delete(id);
      const expire = async (connection, lock = false) => {
        const [due] = await connection.execute(`SELECT CAST(extension_id AS CHAR) AS extensionId, CAST(customer_user_id AS CHAR) AS customerId FROM session_extensions WHERE status = 'pending' AND expires_at <= ?${lock ? ' FOR UPDATE' : ''}`, [cutoff]);
        await connection.execute("UPDATE session_extensions SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?", [cutoff]);
        for (const row of due) row.notice = await record(connection, 'extension.expired', row, row.customerId, cutoff);
        return due;
      };
      const due = notifications?.durable ? await transaction(connection => expire(connection, true)) : await expire(pool);
      for (const row of due) { await publish(row); await notifications?.publish(row.notice); }
      const [[row]] = await pool.query("SELECT MIN(expires_at) AS deadline FROM session_extensions WHERE status = 'pending'");
      if (!stopped && row.deadline !== null) timer = setTimeout(() => { maintain().catch(() => {}); }, Math.min(2 ** 31 - 1, Math.max(1, row.deadline - Date.now()))).unref();
    });
    maintenance = next.catch(() => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(() => { maintain().catch(() => {}); }, 5000).unref();
    });
    return next;
  }
  await maintain(); // Persist expired requests and restore the nearest deadline after restart.
  app.get('/api/extensions/config', auth.middleware(), (_request, response) => {
    const { mode, message } = payment;
    response.json({ payment: { mode, message } });
  });
  app.get('/api/extensions', auth.middleware(), async (request, response) => {
    const before = request.query.before, status = request.query.status;
    if (before !== undefined && !validId(before)) throw new AccessError(400, 'INVALID_CURSOR', 'Mốc lịch sử không hợp lệ.');
    if (status !== undefined && !['pending','confirmed','cancelled','expired'].includes(status)) throw new AccessError(400, 'INVALID_STATUS', 'Trạng thái không hợp lệ.');
    await maintain();
    const own = request.user.role !== 'admin';
    const [rows] = await pool.execute(`SELECT ${columns}${reportColumn} ${joins} WHERE 1=1 ${own ? 'AND e.customer_user_id = ?' : ''} ${before ? 'AND e.extension_id < ?' : ''} ${status ? 'AND e.status = ?' : ''} ORDER BY e.extension_id DESC LIMIT 51`, [Date.now(), ...(own ? [request.user.userId] : []), ...(before ? [before] : []), ...(status ? [status] : [])]);
    response.json({ extensions: rows.slice(0,50).map(decorate), nextBefore: rows.length > 50 ? rows[49].extensionId : null });
  });
  app.get('/api/extensions/:extensionId', auth.middleware(), async (request, response) => {
    if (!validId(request.params.extensionId)) throw new AccessError(400, 'INVALID_EXTENSION', 'Mã yêu cầu không hợp lệ.');
    await maintain();
    const row = await read(pool, request.params.extensionId);
    if (!row || (request.user.role !== 'admin' && row.customerId !== request.user.userId)) throw new AccessError(404, 'EXTENSION_NOT_FOUND', 'Không tìm thấy yêu cầu của bạn.');
    response.json({ extension: row });
  });
  async function transaction(operation) {
    const connection = await pool.getConnection();
    try { await connection.beginTransaction(); const result = await operation(connection); await connection.commit(); return result; }
    catch (error) { await connection.rollback().catch(() => {}); throw error; }
    finally { connection.release(); }
  }
  async function lockToken(connection, user, socket) {
    // Logout cannot delete this token between authorization and commit.
    const [[identity]] = await connection.execute('SELECT expires_at AS expiresAt FROM auth_sessions WHERE token_hash = ? AND user_id = ? LOCK IN SHARE MODE', [tokenHash(socket.data.token), user.userId]);
    if (!identity || identity.expiresAt <= Date.now() || !socket.connected) throw fail('UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn/thu hồi. Đăng nhập lại trước khi xử lý.');
    return identity.expiresAt;
  }
  async function create(user, payload, socket) {
    if (user.role !== 'customer' || socket.data.role !== 'client') throw fail('FORBIDDEN', 'Chỉ Customer tại máy giữ phiên được tạo yêu cầu.');
    fields(payload, ['packageId', 'requestId', 'paymentMethod']);
    const method=payload.paymentMethod ?? 'bank_transfer';
    if (!['cash','bank_transfer'].includes(method)) throw fail('INVALID_PAYMENT_METHOD','Chọn tiền mặt hoặc chuyển khoản.');
    if (!validId(payload.packageId) || typeof payload.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payload.requestId)) throw fail('INVALID_REQUEST', 'Chọn gói và mã yêu cầu UUID hợp lệ.');
    return transaction(async connection => {
      const [[customer]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE FOR UPDATE", [user.userId]);
      if (!customer) throw fail('FORBIDDEN', 'Customer không còn hoạt động.');
      const [[existing]] = await connection.execute('SELECT CAST(extension_id AS CHAR) AS extensionId, CAST(customer_user_id AS CHAR) AS customerId, CAST(package_id AS CHAR) AS packageId, payment_method AS paymentMethod FROM session_extensions WHERE request_id = ?', [payload.requestId.toLowerCase()]);
      if (existing) {
        if (existing.customerId !== user.userId || existing.packageId !== payload.packageId || (existing.paymentMethod ?? 'bank_transfer') !== method) throw fail('REQUEST_CONFLICT', 'Mã yêu cầu đã được sử dụng.');
        return { extension: await read(connection, existing.extensionId) };
      }
      if (payment.mode === 'error') throw fail('QR_CONFIGURATION', payment.message);
      const [[session]] = await connection.execute("SELECT CAST(session_id AS CHAR) AS sessionId, machine_id AS machineId, expires_at AS expiresAt FROM sessions WHERE user_id = ? AND status = 'active' FOR UPDATE", [user.userId]);
      if (!session || session.expiresAt <= Date.now()) throw fail('SESSION_INACTIVE', 'Cần phiên đang hoạt động và còn thời gian để yêu cầu gia hạn.');
      if (session.machineId !== socket.data.machineId) throw fail('WRONG_MACHINE', 'Tạo yêu cầu tại máy đang giữ phiên của bạn.');
      const [[pack]] = await connection.execute('SELECT name, duration_minutes AS durationMinutes, price_vnd AS amountVnd FROM time_packages WHERE package_id = ? AND enabled = TRUE LOCK IN SHARE MODE', [payload.packageId]);
      if (!pack || !validPaymentAmount(pack.amountVnd)) throw fail('INVALID_PACKAGE', 'Gói đã ngừng áp dụng hoặc giá không hợp lệ.');
      const now = Date.now(), reference = `NCEXT${randomBytes(10).toString('hex').toUpperCase()}`;
      if (method === 'bank_transfer' && payment.mode === 'live' && !storedQrUrl(qrFor, {
        ...payment, paymentMode: 'live', amountVnd: pack.amountVnd, transferReference: reference,
      })) throw fail('QR_CONFIGURATION', 'Cấu hình VietQR chưa hợp lệ. Liên hệ Admin.');
      const [result] = await connection.execute(`INSERT INTO session_extensions (request_id, session_id, customer_user_id, package_id, package_name, duration_minutes, amount_vnd, transfer_reference, payment_mode, bank_bin, bank_name, account_number, account_name, created_at, expires_at, payment_method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [payload.requestId.toLowerCase(), session.sessionId, user.userId, payload.packageId, pack.name, pack.durationMinutes, pack.amountVnd, reference, payment.mode, method === 'cash' ? null : payment.bankBin ?? null, method === 'cash' ? null : payment.bankName ?? null, method === 'cash' ? null : payment.accountNumber ?? null, method === 'cash' ? null : payment.accountName ?? null, now, Math.min(now + 15 * 60000, session.expiresAt), method]);
      const row = await read(connection, String(result.insertId));
      await lockToken(connection, user, socket);
      if (!socket.connected || session.expiresAt <= Date.now()) throw fail('SESSION_INACTIVE', 'Phiên hết hạn hoặc mất kết nối trước khi lưu yêu cầu.');
      return { extension: row, notice: await record(connection, 'extension.created', row, 0, now) };
    });
  }
  async function reportTransfer(user, payload, socket) {
    if (user.role !== 'customer' || socket.data.role !== 'client') throw fail('FORBIDDEN', 'Chỉ Customer sở hữu yêu cầu được báo chuyển khoản.');
    fields(payload, ['extensionId']);
    if (!validId(payload.extensionId)) throw fail('INVALID_EXTENSION', 'Mã yêu cầu không hợp lệ.');
    const validate = row => {
      if (!row || row.customerId !== user.userId) throw fail('EXTENSION_NOT_FOUND', 'Không tìm thấy yêu cầu của bạn.');
      if (!socket.connected) throw fail('UNAUTHENTICATED', 'Kết nối đã đóng.');
      if (row.status !== 'pending' || row.expiresAt <= Date.now() || row.currentMachineId !== socket.data.machineId) {
        throw fail('EXTENSION_INELIGIBLE', 'Yêu cầu hoặc phiên không còn hợp lệ tại máy này. Hãy liên hệ Admin nếu đã chuyển tiền.');
      }
      if (row.paymentMode !== 'live' || row.paymentMethod === 'cash' || !row.qrUrl) {
        throw fail('QR_CONFIGURATION', 'Chỉ yêu cầu chuyển khoản LIVE hợp lệ mới có thể báo chuyển khoản.');
      }
    };
    if (notifications?.durable) {
      const result = await transaction(async connection => {
        const [[hint]] = await connection.execute('SELECT session_id AS sessionId FROM session_extensions WHERE extension_id=? AND customer_user_id=?', [payload.extensionId, user.userId]);
        if (!hint) throw fail('EXTENSION_NOT_FOUND', 'Không tìm thấy yêu cầu của bạn.');
        await connection.execute('SELECT user_id FROM users WHERE user_id=? FOR UPDATE', [user.userId]);
        await connection.execute('SELECT session_id FROM sessions WHERE session_id=? FOR UPDATE', [hint.sessionId]);
        const row = await read(connection, payload.extensionId, true);
        validate(row);
        const deadline = await lockToken(connection, user, socket);
        const [[existing]] = await connection.execute(`SELECT created_at AS at FROM notifications WHERE recipient_key=0
          AND event_key=? FOR UPDATE`, [`extension.transfer:${row.extensionId}`]);
        if (existing) return { extension: { ...row, transferReportedAt: existing.at } };
        const at = Date.now();
        const notice = await record(connection, 'extension.transfer', row, 0, at);
        if (!socket.connected || deadline <= Date.now() || row.expiresAt <= Date.now()) throw fail('EXTENSION_INELIGIBLE', 'Kết nối hoặc yêu cầu đã hết hạn. Hãy liên hệ Admin nếu đã chuyển tiền.');
        return { extension: { ...row, transferReportedAt: at }, notice };
      });
      if (result.notice) await publish(result.extension);
      return result;
    }
    const row = await read(pool, payload.extensionId);
    validate(row);
    if (transferReports.has(row.extensionId)) return { extension: decorate(row) };
    const at = Date.now();
    transferReports.set(row.extensionId, { at, expiresAt: row.expiresAt });
    await publish(row);
    return { extension: decorate(row), notice: await record(pool, 'extension.transfer', row, 0, at) };
  }
  async function change(user, payload, socket, confirming) {
    if (user.role !== 'admin') throw fail('FORBIDDEN', 'Chỉ Admin được xử lý yêu cầu gia hạn.');
    fields(payload, confirming ? ['extensionId', 'paymentChecked'] : ['extensionId', 'reason']);
    if (!validId(payload.extensionId)) throw fail('INVALID_EXTENSION', 'Mã yêu cầu không hợp lệ.');
    if (confirming && payload.paymentChecked !== true) throw fail('PAYMENT_UNCHECKED', 'Admin cần chủ động xác nhận đã đối chiếu bên ngoài (hoặc mô phỏng DEMO).');
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (!confirming && (!reason || reason.length > 200)) throw fail('INVALID_REASON', 'Hủy cần lý do từ 1 đến 200 ký tự.');
    const operation = async connection => {
      const [[admin]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'admin' AND enabled = TRUE LOCK IN SHARE MODE", [user.userId]);
      if (!admin) throw fail('FORBIDDEN', 'Admin không còn quyền xác nhận.');
      const [[hint]] = await connection.execute('SELECT customer_user_id AS customerId, session_id AS sessionId FROM session_extensions WHERE extension_id = ?', [payload.extensionId]);
      if (!hint) throw fail('EXTENSION_NOT_FOUND', 'Không tìm thấy yêu cầu.');
      // Same lock order as start/handoff/orders: Customer -> Session -> request.
      const [[customer]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE FOR UPDATE", [hint.customerId]);
      const [[session]] = await connection.execute(`SELECT ${sessionColumns} FROM sessions s LEFT JOIN users u ON u.user_id = s.user_id WHERE s.session_id = ? FOR UPDATE`, [hint.sessionId]);
      // A locking read sees the committed status after waiting for another writer,
      // even if the hint SELECT already established a REPEATABLE READ snapshot.
      const row = await read(connection, payload.extensionId, true);
      const tokenDeadline = await lockToken(connection, user, socket);
      if (row.status === (confirming ? 'confirmed' : 'cancelled')) return { extension: row, applied: false, session };
      if (row.status !== 'pending') throw fail('REQUEST_CLOSED', 'Yêu cầu đã đóng; nếu đã chuyển tiền, liên hệ Admin để xử lý thủ công.');
      const now = Date.now();
      if (confirming) {
        if (!customer || row.expiresAt <= now || !session || session.status !== 'active' || session.expiresAt <= now || session.userId !== row.customerId) throw fail('EXTENSION_INELIGIBLE', 'Customer không còn hoạt động hoặc yêu cầu/phiên đã hết hạn hay kết thúc. Không cộng giờ; cần đối chiếu và xử lý thủ công nếu đã chuyển tiền.');
        if (!validPaymentAmount(row.amountVnd)) throw fail('INVALID_PACKAGE', 'Số tiền đã lưu không hợp lệ. Kiểm tra yêu cầu trước khi đối chiếu.');
        if (row.paymentMode === 'live' && row.paymentMethod !== 'cash' && !storedQrUrl(qrFor, row)) {
          throw fail('QR_CONFIGURATION', 'Thông tin chuyển khoản đã lưu không hợp lệ. Cần xử lý thủ công.');
        }
        const deadline = session.expiresAt + row.durationMinutes * 60000;
        if (!Number.isSafeInteger(deadline)) throw fail('INVALID_DEADLINE', 'Deadline vượt giới hạn an toàn.');
        await connection.execute('UPDATE sessions SET expires_at = ? WHERE session_id = ?', [deadline, row.sessionId]);
        await connection.execute("UPDATE session_extensions SET status = 'confirmed', confirmed_at = ?, confirmed_by = ?, applied_at = ?, original_session_deadline = ?, new_session_deadline = ? WHERE extension_id = ?", [now, user.userId, now, session.expiresAt, deadline, row.extensionId]);
        const extension = await read(connection, row.extensionId);
        if (tokenDeadline <= Date.now() || !socket.connected) throw fail('UNAUTHENTICATED', 'Admin đã hết phiên đăng nhập trước khi commit; chưa cộng giờ.');
        if (session.expiresAt <= Date.now() || row.expiresAt <= Date.now()) throw fail('EXTENSION_INELIGIBLE', 'Phiên/yêu cầu hết hạn trong lúc xử lý. Transaction đã hủy; cần xử lý thủ công.');
        return { extension, session: { ...session, expiresAt: deadline }, applied: true,
          notice: await record(connection, 'extension.confirmed', extension, extension.customerId, now) };
      }
      await connection.execute("UPDATE session_extensions SET status = 'cancelled', cancellation_reason = ? WHERE extension_id = ?", [reason, row.extensionId]);
      const extension = await read(connection, row.extensionId);
      if (tokenDeadline <= Date.now() || !socket.connected) throw fail('UNAUTHENTICATED', 'Admin đã hết phiên đăng nhập trước khi commit; chưa hủy yêu cầu.');
      return { extension, applied: false, session, notice: await record(connection, 'extension.cancelled', extension, extension.customerId, now) };
    };
    const result = confirming ? await sessions.applyExtension(operation) : await transaction(operation);
    const { extension } = result;
    transferReports.delete(extension.extensionId);
    return result;
  }
  io.on('connection', socket => {
    for (const [event, operation] of [['extension:create', create], ['extension:report-transfer', reportTransfer], ['extension:confirm', (user, payload, sock) => change(user, payload, sock, true)], ['extension:cancel', (user, payload, sock) => change(user, payload, sock, false)]]) socket.on(event, async (payload, acknowledge) => {
      if (typeof acknowledge !== 'function' || stopped) return;
      const job = (async () => {
        try {
          const user = await auth.authenticate(socket.data.token);
          limit(user.userId);
          const { extension, notice } = await operation(user, payload, socket);
          await notifications?.publish(notice);
          if (event !== 'extension:report-transfer') {
            await publish(extension);
            await maintain();
          }
          acknowledge({ ok: true, extension });
        } catch (error) {
          const expected = error instanceof AccessError || error instanceof SessionError;
          acknowledge({ ok: false, code: expected ? error.code : 'DATABASE_UNAVAILABLE', message: expected ? error.message : 'Chưa rõ kết quả. Kiểm tra lịch sử; thử lại cùng mã yêu cầu, không tạo mã mới.' });
          if (error.code === 'UNAUTHENTICATED') socket.disconnect(true);
        }
      })();
      operations.add(job); job.finally(() => operations.delete(job));
    });
  });
  return { async close() { stopped = true; clearTimeout(timer); await Promise.allSettled([...operations]); await maintenance; clearTimeout(timer); } };
}

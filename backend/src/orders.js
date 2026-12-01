import { randomBytes } from 'node:crypto';
import { orderQrFor, storedQrUrl, validPaymentAmount } from './vietqr.js';
import { AccessError, tokenHash } from './auth.js';
import { notification } from './notifications.js';

const invalid = (code, message) => new AccessError(400, code, message);
const conflict = (code, message) => new AccessError(409, code, message);
const forbidden = () => new AccessError(403, 'FORBIDDEN', 'Tài khoản không có quyền xử lý đơn.');
const validId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
const columns = `CAST(o.order_id AS CHAR) AS orderId, CAST(o.customer_user_id AS CHAR) AS customerId,
  u.username, CAST(o.session_id AS CHAR) AS sessionId, o.machine_at_order AS machineAtOrder,
  IF(s.status = 'active' AND s.expires_at > ? AND s.user_id = o.customer_user_id, s.machine_id, NULL) AS currentMachineId,
  o.total_vnd AS totalVnd, o.status, o.created_at AS createdAt, o.updated_at AS updatedAt,
  o.cancellation_reason AS cancellationReason, o.request_id AS requestId,
  o.payment_method AS paymentMethod, o.payment_status AS paymentStatus, o.paid_at AS paidAt,
  CAST(o.payment_confirmed_by AS CHAR) AS paymentConfirmedBy, pu.username AS paymentConfirmedName,
  o.transfer_reported_at AS transferReportedAt, o.payment_reference AS paymentReference,
  o.payment_mode AS paymentMode, o.bank_bin AS bankBin, o.bank_name AS bankName,
  o.account_number AS accountNumber, o.account_name AS accountName`;
const itemColumns = `CAST(order_id AS CHAR) AS orderId, CAST(product_id AS CHAR) AS productId,
  quantity, product_name AS name, unit_price_vnd AS unitPriceVnd, line_total_vnd AS lineTotalVnd`;
const joins = 'FROM orders o JOIN users u ON u.user_id = o.customer_user_id JOIN sessions s ON s.session_id = o.session_id LEFT JOIN users pu ON pu.user_id = o.payment_confirmed_by';
const orderQueues = new Map([
  ['pending', "o.status = 'pending'"],
  ['transfers', "o.status <> 'cancelled' AND o.payment_status = 'pending_confirmation'"],
  ['preparing', "o.status = 'accepted'"],
]);

function fields(payload, allowed) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !allowed.includes(key))) throw invalid('INVALID_PAYLOAD', 'Payload đơn hàng không hợp lệ.');
}
function basket(payload) {
  fields(payload, ['items', 'requestId', 'paymentMethod']);
  if (payload.paymentMethod !== undefined && !['cash','bank_transfer'].includes(payload.paymentMethod)) throw invalid('INVALID_PAYMENT_METHOD', 'Chọn tiền mặt hoặc chuyển khoản.');
  if (typeof payload.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(payload.requestId)) throw invalid('INVALID_REQUEST', 'Mã đặt món không hợp lệ.');
  if (!Array.isArray(payload.items) || !payload.items.length || payload.items.length > 10) throw invalid('INVALID_ITEMS', 'Chọn từ 1 đến 10 sản phẩm.');
  const items = payload.items.map(item => {
    fields(item, ['productId', 'quantity']);
    if (!validId(item.productId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) throw invalid('INVALID_ITEMS', 'Số lượng mỗi sản phẩm cần từ 1 đến 20.');
    return { productId: item.productId, quantity: item.quantity };
  }).sort((a, b) => BigInt(a.productId) < BigInt(b.productId) ? -1 : 1);
  if (new Set(items.map(item => item.productId)).size !== items.length) throw invalid('INVALID_ITEMS', 'Mỗi sản phẩm chỉ xuất hiện một lần.');
  return { items, requestId: payload.requestId.toLowerCase() };
}

export function registerOrders(app, io, pool, auth, limit, payment = { mode: 'demo' }, notifications) {
  function record(connection, type, order, recipient, at) {
    return notifications?.record(connection, notification(type, order.orderId, recipient, {
      machineId: order.machineAtOrder, amount: order.totalVnd,
      itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0), demo: order.paymentMode === 'demo',
    }, { at }));
  }
  async function withItems(target, rows) {
    if (!rows.length) return [];
    const [items] = await target.execute(`SELECT ${itemColumns} FROM order_items WHERE order_id IN (${rows.map(() => '?').join(',')}) ORDER BY product_id`, rows.map(row => row.orderId));
    const [events] = await target.execute(`SELECT CAST(e.order_id AS CHAR) AS orderId, CAST(e.payment_event_id AS CHAR) AS eventId, e.event_type AS eventType, e.payment_method AS paymentMethod, e.amount_vnd AS amountVnd, e.occurred_at AS occurredAt, u.username AS actorName FROM order_payment_events e JOIN users u ON u.user_id=e.actor_user_id WHERE e.order_id IN (${rows.map(() => '?').join(',')}) ORDER BY e.payment_event_id`, rows.map(row => row.orderId));
    return rows.map(row => ({ ...row, qrUrl: row.paymentMethod === 'bank_transfer' && row.paymentStatus !== 'paid' && row.status !== 'cancelled' ? storedQrUrl(orderQrFor, row) : null, paymentEvents: events.filter(e => e.orderId === row.orderId).map(({orderId,...event}) => event), items: items.filter(item => item.orderId === row.orderId).map(({ orderId, ...item }) => item) }));
  }
  async function read(target, orderId) {
    const [rows] = await target.execute(`SELECT ${columns} ${joins} WHERE o.order_id = ?`, [Date.now(), orderId]);
    return (await withItems(target, rows))[0];
  }
  app.get('/api/products', auth.middleware(), async (request, response) => {
    const after = request.query.after;
    if (after !== undefined && !validId(after)) throw invalid('INVALID_CURSOR', 'Mốc menu không hợp lệ.');
    if (request.query.view === 'menu') {
      const q = request.query.q ?? '', category = request.query.category ?? '';
      if (typeof q !== 'string' || q.length > 80 || !['','food','drink'].includes(category)) throw invalid('INVALID_FILTER','Bộ lọc menu không hợp lệ.');
      const cursor = request.query.cursor;
      if (cursor !== undefined && (typeof cursor !== 'string' || !/^\d{1,10}:[1-9]\d{0,9}$/.test(cursor))) throw invalid('INVALID_CURSOR','Mốc menu không hợp lệ.');
      const clauses=[],args=[];
      if (request.query.includeUnavailable !== 'true') clauses.push('enabled=TRUE');
      if (q.trim()) {clauses.push('name LIKE ?');args.push(`%${q.trim()}%`);}
      if (category) {clauses.push('category=?');args.push(category);}
      if (cursor) {const [sort,id]=cursor.split(':');clauses.push('(display_order>? OR (display_order=? AND product_id>?))');args.push(sort,sort,id);}
      const [rows]=await pool.execute(`SELECT CAST(product_id AS CHAR) AS productId,name,price_vnd AS priceVnd,category,enabled,image_path AS imagePath,description,display_order AS displayOrder FROM products ${clauses.length ? 'WHERE '+clauses.join(' AND ') : ''} ORDER BY display_order,product_id LIMIT 51`,args);
      return response.json({products:rows.slice(0,50),nextCursor:rows.length>50 ? `${rows[49].displayOrder}:${rows[49].productId}` : null, samplePrices:true});
    }
    const [rows] = await pool.execute(`SELECT CAST(product_id AS CHAR) AS productId, name, price_vnd AS priceVnd, category
      FROM products WHERE enabled = TRUE ${after ? 'AND product_id > ?' : ''} ORDER BY product_id LIMIT 51`, after ? [after] : []);
    response.json({ products: rows.slice(0, 50), nextAfter: rows.length > 50 ? rows[49].productId : null });
  });
  app.get('/api/orders', auth.middleware(), async (request, response) => {
    const before = request.query.before;
    if (before !== undefined && !validId(before)) throw invalid('INVALID_CURSOR', 'Mốc đơn hàng không hợp lệ.');
    const own = request.user.role !== 'admin';
    if (own && request.query.queue !== undefined) throw forbidden();
    const extra = orderFilters(request.query);
    const [rows] = await pool.execute(`SELECT ${columns} ${joins} WHERE 1=1 ${own ? 'AND o.customer_user_id = ?' : ''}
      ${before ? 'AND o.order_id < ?' : ''} ${extra.sql} ORDER BY o.order_id DESC LIMIT 51`, [Date.now(), ...(own ? [request.user.userId] : []), ...(before ? [before] : []), ...extra.args]);
    response.json({ orders: await withItems(pool, rows.slice(0, 50)), nextBefore: rows.length > 50 ? rows[49].orderId : null });
  });
  app.get('/api/orders/:orderId', auth.middleware(), async (request, response) => {
    if (!validId(request.params.orderId)) throw invalid('INVALID_ORDER', 'Mã đơn không hợp lệ.');
    const order = await read(pool, request.params.orderId);
    if (!order || (request.user.role !== 'admin' && order.customerId !== request.user.userId)) throw new AccessError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng của bạn.');
    response.json({ order });
  });
  async function transaction(operation) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await operation(connection);
      await connection.commit();
      return result;
    } catch (error) { await connection.rollback().catch(() => {}); throw error; }
    finally { connection.release(); }
  }
  async function create(user, payload, socket) {
    if (user.role !== 'customer' || socket.data.role !== 'client') throw forbidden();
    const { items, requestId } = basket(payload);
    return transaction(async connection => {
      // Same first lock as Session start/transfer; no machine lock is required here.
      const [[customer]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE FOR UPDATE", [user.userId]);
      if (!customer) throw forbidden();
      const [[existing]] = await connection.execute('SELECT CAST(order_id AS CHAR) AS orderId FROM orders WHERE customer_user_id = ? AND request_id = ?', [user.userId, requestId]);
      if (existing) {
        const order = await read(connection, existing.orderId);
        if (payload.paymentMethod !== undefined && payload.paymentMethod !== order.paymentMethod) throw conflict('REQUEST_CONFLICT', 'Mã gửi đã thuộc phương thức thanh toán khác.');
        if (JSON.stringify(order.items.map(({ productId, quantity }) => ({ productId, quantity }))) !== JSON.stringify(items)) throw conflict('REQUEST_CONFLICT', 'Mã gửi đã thuộc một giỏ hàng khác.');
        return { order }; // A committed retry still works after expiry/handoff or product changes.
      }
      const [[session]] = await connection.execute("SELECT CAST(session_id AS CHAR) AS sessionId, machine_id AS machineId, expires_at AS expiresAt FROM sessions WHERE user_id = ? AND status = 'active' FOR UPDATE", [user.userId]);
      if (!session || session.expiresAt <= Date.now()) throw conflict('SESSION_INACTIVE', 'Cần phiên sử dụng còn thời gian để đặt món.');
      if (session.machineId !== socket.data.machineId) throw conflict('WRONG_MACHINE', 'Đặt món tại máy đang giữ phiên của bạn.');
      const [products] = await connection.execute(`SELECT CAST(product_id AS CHAR) AS productId, name, price_vnd AS priceVnd FROM products
        WHERE product_id IN (${items.map(() => '?').join(',')}) AND enabled = TRUE ORDER BY product_id LOCK IN SHARE MODE`, items.map(item => item.productId));
      if (products.length !== items.length) throw invalid('PRODUCT_UNAVAILABLE', 'Sản phẩm không tồn tại hoặc đã ngừng bán.');
      const lines = items.map(item => { const product = products.find(value => value.productId === item.productId); return { ...item, name: product.name, unitPriceVnd: product.priceVnd, lineTotalVnd: item.quantity * product.priceVnd }; });
      const total = lines.reduce((value, item) => value + item.lineTotalVnd, 0);
      if (!validPaymentAmount(total)) throw invalid('INVALID_TOTAL', 'Tổng tiền vượt giới hạn đơn hàng.');
      const method = payload.paymentMethod || 'cash';
      const bank = method === 'bank_transfer', live = bank && payment.mode === 'live';
      const paymentReference = bank ? `NCORD${randomBytes(10).toString('hex').toUpperCase()}` : null;
      if (bank && (payment.mode === 'error' || (live && !storedQrUrl(orderQrFor, {
        ...payment, paymentMode: 'live', totalVnd: total, paymentReference,
      })))) throw conflict('QR_CONFIGURATION', 'Chuyển khoản chưa khả dụng. Hãy chọn tiền mặt hoặc liên hệ Admin.');
      const now = Date.now();
      const [result] = await connection.execute("INSERT INTO orders (customer_user_id, session_id, machine_at_order, request_id, total_vnd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [user.userId, session.sessionId, session.machineId, requestId, total, now, now]);
      const orderId = String(result.insertId);
      for (const line of lines) await connection.execute('INSERT INTO order_items (order_id, product_id, quantity, product_name, unit_price_vnd, line_total_vnd) VALUES (?, ?, ?, ?, ?, ?)', [orderId, line.productId, line.quantity, line.name, line.unitPriceVnd, line.lineTotalVnd]);
      await connection.execute('UPDATE orders SET payment_method=?, payment_reference=?, payment_mode=?, bank_bin=?, bank_name=?, account_number=?, account_name=? WHERE order_id=?', [method, paymentReference, bank ? payment.mode : null, live ? payment.bankBin : null, live ? payment.bankName : null, live ? payment.accountNumber : null, live ? payment.accountName : null, orderId]);
      const order = await read(connection, orderId);
      if (session.expiresAt <= Date.now() || !socket.connected) throw conflict('SESSION_INACTIVE', 'Phiên hết hạn hoặc Client mất kết nối trước khi lưu đơn.');
      return { order, alertKind: 'created', notice: await record(connection, 'order.created', order, 0, now) };
    });
  }
  async function update(user, payload) {
    if (user.role !== 'admin') throw forbidden();
    fields(payload, ['orderId', 'status', 'expectedStatus', 'reason']);
    if (!validId(payload.orderId) || !['accepted', 'delivered', 'cancelled'].includes(payload.status) || !['pending', 'accepted', 'delivered', 'cancelled'].includes(payload.expectedStatus)) throw invalid('INVALID_STATUS', 'Trạng thái đơn không hợp lệ.');
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (payload.status === 'cancelled' ? !reason || reason.length > 200 : payload.reason !== undefined) throw invalid('INVALID_REASON', 'Hủy đơn cần lý do ngắn từ 1 đến 200 ký tự.');
    return transaction(async connection => {
      const [[row]] = await connection.execute('SELECT status, cancellation_reason AS reason FROM orders WHERE order_id = ? FOR UPDATE', [payload.orderId]);
      if (!row) throw new AccessError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
      if (row.status === payload.status && (row.status !== 'cancelled' || row.reason === reason)) return { order: await read(connection, payload.orderId) };
      if (row.status !== payload.expectedStatus) throw conflict('ORDER_CHANGED', 'Đơn đã được xử lý. Tải lại trạng thái mới nhất.');
      const allowed = { pending: ['accepted', 'cancelled'], accepted: ['delivered', 'cancelled'] };
      if (!allowed[row.status]?.includes(payload.status)) throw conflict('INVALID_TRANSITION', 'Không thể chuyển trạng thái đơn theo yêu cầu.');
      await connection.execute('UPDATE orders SET status = ?, updated_at = ?, cancellation_reason = ?, handled_by = ? WHERE order_id = ?', [payload.status, Date.now(), payload.status === 'cancelled' ? reason : null, user.userId, payload.orderId]);
      const order = await read(connection, payload.orderId);
      return { order, notice: await record(connection, `order.${payload.status}`, order, order.customerId, order.updatedAt) };
    });
  }
  async function paymentIdentity(connection, user, socket) {
    const [[identity]]=await connection.execute('SELECT a.expires_at AS expiresAt FROM auth_sessions a JOIN users u ON u.user_id=a.user_id WHERE a.token_hash=? AND a.user_id=? AND u.enabled=TRUE AND u.role=? LOCK IN SHARE MODE',[tokenHash(socket.data.token),user.userId,user.role]);
    if (!identity || identity.expiresAt<=Date.now() || !socket.connected) throw new AccessError(401,'UNAUTHENTICATED','Phiên đăng nhập đã hết hạn/thu hồi.');
    return identity.expiresAt;
  }
  async function paymentChange(user,payload,socket,confirming) {
    if (confirming ? user.role!=='admin' : user.role!=='customer') throw forbidden();
    fields(payload,confirming ? ['orderId','paymentMethod','paymentChecked'] : ['orderId']);
    if (!validId(payload.orderId)) throw invalid('INVALID_ORDER','Mã đơn không hợp lệ.');
    if (confirming && (payload.paymentChecked!==true || !['cash','bank_transfer'].includes(payload.paymentMethod))) throw invalid('PAYMENT_UNCHECKED','Cần xác nhận đã nhận đủ tiền, đúng phương thức.');
    return transaction(async connection=>{
      const [[row]] = await connection.execute(`SELECT customer_user_id AS customerId, status, total_vnd AS totalVnd,
        payment_method AS paymentMethod, payment_status AS paymentStatus, payment_mode AS paymentMode,
        payment_reference AS paymentReference, bank_bin AS bankBin, account_number AS accountNumber, account_name AS accountName
        FROM orders WHERE order_id=? FOR UPDATE`, [payload.orderId]);
      if (!row || (!confirming && String(row.customerId)!==user.userId)) throw new AccessError(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng của bạn.');
      const tokenDeadline=await paymentIdentity(connection,user,socket);
      if (confirming && row.paymentMethod && row.paymentMethod!==payload.paymentMethod) throw conflict('PAYMENT_METHOD_CHANGED','Phương thức không khớp đơn. Đọc lại trước khi xác nhận.');
      if (!confirming && row.paymentMethod!=='bank_transfer') throw conflict('INVALID_PAYMENT_METHOD','Chỉ đơn chuyển khoản mới được báo đã chuyển.');
      if (row.paymentStatus==='paid') return { order: await read(connection, payload.orderId) };
      if (row.status==='cancelled') throw conflict('ORDER_CANCELLED','Đơn đã hủy. Nếu đã nhận tiền, cần xử lý thủ công.');
      if (!validPaymentAmount(row.totalVnd)) throw invalid('INVALID_TOTAL', 'Số tiền đã lưu không hợp lệ. Kiểm tra đơn trước khi đối chiếu.');
      if (row.paymentMethod === 'bank_transfer' && (row.paymentMode === 'error' ||
          (row.paymentMode === 'live' && !storedQrUrl(orderQrFor, row)))) {
        throw conflict('QR_CONFIGURATION', 'Thông tin chuyển khoản đã lưu không hợp lệ. Cần xử lý thủ công.');
      }
      if (!confirming && row.paymentStatus==='pending_confirmation') return { order: await read(connection, payload.orderId) };
      const now=Date.now(), method=confirming ? payload.paymentMethod : 'bank_transfer';
      if (confirming) await connection.execute("UPDATE orders SET payment_method=?,payment_status='paid',paid_at=?,payment_confirmed_by=?,updated_at=? WHERE order_id=?",[method,now,user.userId,now,payload.orderId]);
      else await connection.execute("UPDATE orders SET payment_status='pending_confirmation',transfer_reported_at=?,updated_at=? WHERE order_id=?",[now,now,payload.orderId]);
      await connection.execute('INSERT INTO order_payment_events (order_id,actor_user_id,event_type,payment_method,amount_vnd,occurred_at) VALUES (?,?,?,?,?,?)',[payload.orderId,user.userId,confirming ? 'payment_confirmed' : 'transfer_reported',method,row.totalVnd,now]);
      const saved=await read(connection,payload.orderId);
      if (!socket.connected || tokenDeadline<=Date.now()) throw new AccessError(401,'UNAUTHENTICATED','Mất kết nối hoặc hết phiên trước khi lưu xác nhận.');
      const notice = await record(connection, confirming ? 'order.paid' : 'order.transfer', saved, confirming ? saved.customerId : 0, now);
      return { order: saved, notice, alertKind: confirming ? undefined : 'transfer_reported' };
    });
  }
  const reportTransfer=(user,payload,socket)=>paymentChange(user,payload,socket,false);
  const confirmPayment=(user,payload,socket)=>paymentChange(user,payload,socket,true);
  app.get('/api/admin/orders/work-queue', auth.middleware('admin'), async (_request, response) => {
    const pending = orderQueues.get('pending');
    const transfers = orderQueues.get('transfers');
    const preparing = orderQueues.get('preparing');
    const [[row]] = await pool.execute(`SELECT COUNT(CASE WHEN ${pending} THEN 1 END) AS pending,
      COUNT(CASE WHEN ${transfers} THEN 1 END) AS transfers,
      COUNT(CASE WHEN ${preparing} THEN 1 END) AS preparing,
      COUNT(*) AS orders,
      (SELECT COUNT(*) FROM session_extensions WHERE status = 'pending' AND expires_at > ?) AS renewals
      FROM orders o WHERE (${pending}) OR (${transfers}) OR (${preparing})`, [Date.now()]);
    response.json(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)])));
  });
  app.get('/api/admin/orders/summary',auth.middleware('admin'),async(request,response)=>{
    const date=request.query.date || vietnamDate(), {start,end}=dayRange(date);
    const [[row]]=await pool.execute(`SELECT COUNT(*) AS orderCount,
      COALESCE(SUM(CASE WHEN status<>'cancelled' THEN total_vnd ELSE 0 END),0) AS validVnd,
      COALESCE(SUM(CASE WHEN payment_status='paid' THEN total_vnd ELSE 0 END),0) AS receivedVnd,
      COALESCE(SUM(CASE WHEN payment_status='paid' AND payment_mode='demo' THEN total_vnd ELSE 0 END),0) AS demoConfirmedVnd,
      COALESCE(SUM(CASE WHEN status<>'cancelled' AND payment_status<>'paid' THEN total_vnd ELSE 0 END),0) AS outstandingVnd,
      COALESCE(SUM(CASE WHEN status<>'cancelled' AND payment_status='pending_confirmation' THEN 1 ELSE 0 END),0) AS pendingTransfers,
      COALESCE(SUM(CASE WHEN status='cancelled' AND payment_status='paid' THEN total_vnd ELSE 0 END),0) AS cancelledPaidVnd
      FROM orders WHERE created_at>=? AND created_at<?`,[start,end]);
    response.json({date,timeZone:'Asia/Ho_Chi_Minh',scope:'orders_created_on_date',...Object.fromEntries(Object.entries(row).map(([key,value])=>[key,Number(value)]))});
  });
  async function publish(order, kind) {
    const alert = kind && {
      kind, orderId: order.orderId, username: order.username, machineId: order.machineAtOrder,
      totalVnd: order.totalVnd, itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
      createdAt: order.createdAt, occurredAt: kind === 'created' ? order.createdAt : order.transferReportedAt,
      demo: order.paymentMode === 'demo',
    };
    await Promise.all([...io.sockets.sockets.values()].filter(socket => socket.data.user && (socket.data.user.role === 'admin' || socket.data.user.userId === order.customerId)).map(async socket => {
      try {
        const user = await auth.authenticate(socket.data.token);
        if (!socket.connected) return;
        if (user.role === 'admin' || user.userId === order.customerId) socket.emit('order:changed', { orderId: order.orderId });
        if (alert && user.role === 'admin' && socket.data.role === 'admin') socket.emit('order:alert', alert);
      } catch (error) { if (error instanceof AccessError) socket.disconnect(true); }
    }));
  }
  io.on('connection', socket => {
    for (const [event, operation] of [['order:create', create], ['order:update', update], ['order:report-transfer', reportTransfer], ['order:confirm-payment', confirmPayment]]) socket.on(event, async (payload, acknowledge) => {
      if (typeof acknowledge !== 'function') return;
      try {
        const user = await auth.authenticate(socket.data.token);
        limit(user.userId);
        const { order, alertKind, notice } = await operation(user, payload, socket);
        await notifications?.publish(notice);
        await publish(order, alertKind); // Commit has completed. Retries only invalidate the list.
        acknowledge({ ok: true, order });
      } catch (error) {
        acknowledge({ ok: false, code: error instanceof AccessError ? error.code : 'DATABASE_UNAVAILABLE', message: error instanceof AccessError ? error.message : 'Chưa rõ kết quả đặt món. Kiểm tra lịch sử trước khi thử lại cùng giỏ.' });
        if (error instanceof AccessError && error.status === 401) socket.disconnect(true);
      }
    });
  });
}

export const vietnamDate=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10);
export function dayRange(date) {
 if(typeof date!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(date)) throw invalid('INVALID_DATE','Ngày cần có dạng YYYY-MM-DD.');
 const utc=Date.parse(date+'T00:00:00Z');
 if(!Number.isFinite(utc)||new Date(utc).toISOString().slice(0,10)!==date) throw invalid('INVALID_DATE','Ngày không hợp lệ.');
 return {start:utc-7*3600000,end:utc-7*3600000+86400000};
}
function orderFilters(query) {
 const clauses=[],args=[];
 if (query.queue !== undefined) {
  const queue = orderQueues.get(query.queue);
  if (!queue) throw invalid('INVALID_FILTER', 'Hàng đợi đơn không hợp lệ.');
  clauses.push(queue);
 }
 if(query.customerId!==undefined && query.customerId!=='') {if(!validId(query.customerId))throw invalid('INVALID_CUSTOMER','Customer không hợp lệ.');clauses.push('o.customer_user_id=?');args.push(query.customerId);}
 if(query.date) {const {start,end}=dayRange(query.date);clauses.push('o.created_at>=? AND o.created_at<?');args.push(start,end);}
 for(const [param,column,allowed] of [['status','status',['pending','accepted','delivered','cancelled']],['paymentStatus','payment_status',['unpaid','pending_confirmation','paid']],['paymentMethod','payment_method',['cash','bank_transfer','unknown']]]) {
  if(query[param]===undefined||query[param]==='') continue;
  if(typeof query[param]!=='string'||!allowed.includes(query[param])) throw invalid('INVALID_FILTER','Bộ lọc đơn không hợp lệ.');
  if(query[param]==='unknown') clauses.push('o.payment_method IS NULL');
  else {clauses.push('o.'+column+'=?');args.push(query[param]);}
 }
 return {sql:clauses.map(c=>'AND '+c).join(' '),args};
}

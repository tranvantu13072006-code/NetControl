import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { regressionAccounts } from './helpers/accounts.js';
import { tokenHash } from '../src/auth.js';

async function eventually(check) {
  for (let n = 0; n < 250; n++) { if (await check()) return; await delay(20); }
  assert.fail('Realtime condition not reached');
}
test('Phase 5A — đơn món, transaction và quyền trên MariaDB thật', { timeout: 90000 }, async t => {
  const config = readConfig(), prefix = `qo_${randomBytes(5).toString('hex')}`;
  const machines = [1, 2, 3].map(n => `${prefix}-${n}`), products = [], sockets = [], inbox = new Map();
  let pool = createPool(config), server, port, accounts, admin, a, a2, b, guest, destination, session, order;
  let failItem = false, failCommit = false, slowRead = false;
  const observed = () => ({ query: pool.query.bind(pool), execute: pool.execute.bind(pool), async getConnection() {
    const connection = await pool.getConnection();
    return new Proxy(connection, { get(target, property) {
      if (property === 'execute') return async (sql, args) => {
        if (failItem && sql.startsWith('INSERT INTO order_items')) { failItem = false; throw new Error('Test-only item failure'); }
        const result = await target.execute(sql, args);
        if (slowRead && sql.startsWith('SELECT CAST(o.order_id')) { slowRead = false; await delay(450); }
        return result;
      };
      if (property === 'commit') return async () => { if (failCommit) { failCommit = false; throw new Error('Test-only commit failure'); } return target.commit(); };
      return typeof target[property] === 'function' ? target[property].bind(target) : target[property];
    } });
  } });
  async function request(path, token) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  }
  async function open(auth) {
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket); inbox.set(socket, []); socket.on('order:changed', event => inbox.get(socket).push(event));
    const ready = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.connect(); await ready; return socket;
  }
  const client = (machineId, index) => open({ role: 'client', machineId, ...(index === undefined ? {} : { token: accounts.customerTokens[index] }) });
  const emit = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  const payload = (extra = {}) => ({ requestId: randomUUID(), items: [{ productId: products[0], quantity: 2 }, { productId: products[1], quantity: 1 }], ...extra });
  const create = (socket = a, extra = {}) => emit(socket, 'order:create', payload(extra));
  const update = (status, expectedStatus = order.status, extra = {}, socket = admin) => emit(socket, 'order:update', { orderId: order.orderId, status, expectedStatus, ...extra });
  const own = (index = 0, suffix = '') => request(`/api/orders${suffix}`, accounts.customerTokens[index]);
  const one = (id = order.orderId, token = accounts.customerTokens[0]) => request(`/api/orders/${id}`, token);
  const count = async () => { const [[row]] = await pool.execute('SELECT COUNT(*) AS n FROM orders WHERE customer_user_id = ?', [accounts.customers[0].userId]); return row.n; };
  async function restart() {
    await server.close(); server = null; await pool.end(); pool = createPool(config);
    server = await createNetControlServer({ pool: observed(), config }); await server.listen(port);
    await eventually(() => [admin, a, a2, b, guest, ...(destination ? [destination] : [])].every(socket => socket.connected));
  }
  try {
    accounts = await regressionAccounts(pool);
    for (const machineId of machines) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [machineId, 'Phase 5A fixture']);
    for (const [n, category] of [[0, 'food'], [1, 'drink']]) {
      const [result] = await pool.execute('INSERT INTO products (name, price_vnd, category) VALUES (?, ?, ?)', [`${prefix}_${n}`, n ? 15000 : 10000, category]); products.push(String(result.insertId));
    }
    server = await createNetControlServer({ pool: observed(), config }); ({ port } = await server.listen(0));
    admin = await open({ role: 'admin', token: accounts.adminToken });
    a = await client(machines[0], 0); a2 = await client(machines[0], 0); b = await client(machines[1], 1); guest = await client(machines[2]);
    await t.test('Menu yêu cầu login, chỉ sản phẩm đang bán và không có dữ liệu riêng', async () => {
      const menu = (await request('/api/products', accounts.customerTokens[0])).body.products;
      assert.ok(menu.some(item => item.productId === products[0]));
      assert.ok(menu.every(item => Object.keys(item).sort().join(',') === 'category,name,priceVnd,productId'));
      assert.equal((await request('/api/products')).status, 401);
      assert.equal((await request('/api/products?after=bad', accounts.customerTokens[0])).status, 400);
    });
    await t.test('Guest/Admin/Customer chưa có phiên không đặt; không tin định danh/tiền giả', async () => {
      assert.equal((await create(guest)).code, 'UNAUTHENTICATED'); guest = await client(machines[2]);
      assert.equal((await create(admin)).code, 'FORBIDDEN'); assert.equal((await create(b)).code, 'SESSION_INACTIVE');
      for (const extra of [{ userId: accounts.customers[1].userId }, { machineId: machines[1] }, { sessionId: '1' }, { totalVnd: 1 }]) assert.equal((await create(a, extra)).code, 'INVALID_PAYLOAD');
      assert.equal((await create(a, { items: [{ productId: products[0], quantity: 1, priceVnd: 1 }] })).code, 'INVALID_PAYLOAD');
      assert.equal(await count(), 0);
    });
    session = (await emit(admin, 'session:start', { machineId: machines[0], userId: accounts.customers[0].userId, packageId: accounts.packages[30] })).session;
    await t.test('A đặt nhiều món: giá DB, tổng đúng, snapshot nguyên VNĐ, giữ Session/gói', async () => {
      const result = await create(); assert.equal(result.ok, true); order = result.order;
      assert.equal(order.totalVnd, 35000); assert.equal(order.status, 'pending'); assert.equal(order.customerId, accounts.customers[0].userId);
      assert.equal(order.sessionId, session.sessionId); assert.equal(order.machineAtOrder, machines[0]); assert.equal(order.currentMachineId, machines[0]);
      assert.deepEqual(order.items.map(item => item.lineTotalVnd), [20000, 15000]);
      assert.equal((await one()).body.order.totalVnd, 35000);
      const [[saved]] = await pool.execute('SELECT price_vnd, expires_at FROM sessions WHERE session_id = ?', [session.sessionId]);
      assert.equal(saved.price_vnd, session.priceVnd); assert.equal(saved.expires_at, session.expiresAt); assert.equal('paid' in order, false);
    });
    await t.test('Admin và nhiều socket A nhận realtime sau lưu; B/guest không nhận', async () => {
      await eventually(() => [admin, a, a2].every(socket => inbox.get(socket).some(event => event.orderId === order.orderId)));
      assert.equal(inbox.get(b).length, 0); assert.equal(inbox.get(guest).length, 0);
      assert.deepEqual(Object.keys(inbox.get(admin)[0]), ['orderId']);
      assert.ok((await request('/api/orders', accounts.adminToken)).body.orders.some(item => item.orderId === order.orderId));
    });
    await t.test('B không đọc/sửa A dù giả query/role; guest không đọc lịch sử', async () => {
      assert.equal((await one(order.orderId, accounts.customerTokens[1])).status, 404);
      assert.equal((await own(1, `?customerId=${accounts.customers[0].userId}`)).body.orders.length, 0);
      assert.equal((await update('accepted', 'pending', {}, b)).code, 'FORBIDDEN');
      assert.equal((await request('/api/orders')).status, 401);
      assert.equal((await update('accepted', 'pending', { role: 'admin' })).code, 'INVALID_PAYLOAD');
    });
    await t.test('Kiểm tra quantity/ID/giỏ/UUID và sản phẩm ngừng bán tại Server', async () => {
      for (const quantity of [0, -1, 21, 1.5, '2']) assert.equal((await create(a, { items: [{ productId: products[0], quantity }] })).code, 'INVALID_ITEMS');
      assert.equal((await create(a, { items: [] })).code, 'INVALID_ITEMS');
      assert.equal((await create(a, { items: [{ productId: products[0], quantity: 1 }, { productId: products[0], quantity: 1 }] })).code, 'INVALID_ITEMS');
      assert.equal((await create(a, { requestId: 'bad' })).code, 'INVALID_REQUEST');
      assert.equal((await create(a, { items: [{ productId: '4294967295', quantity: 1 }] })).code, 'PRODUCT_UNAVAILABLE');
      await pool.execute('UPDATE products SET enabled = FALSE WHERE product_id = ?', [products[1]]);
      assert.equal((await create()).code, 'PRODUCT_UNAVAILABLE');
      assert.ok(!(await request('/api/products', accounts.customerTokens[0])).body.products.some(item => item.productId === products[1]));
      await pool.execute('UPDATE products SET enabled = TRUE WHERE product_id = ?', [products[1]]);
      assert.equal(await count(), 1);
    });
    await t.test('Concurrent retry cùng requestId chỉ một đơn; khác giỏ bị conflict', async () => {
      const requestId = randomUUID(), initial = await count();
      const results = await Promise.all([create(a, { requestId }), create(a2, { requestId: requestId.toUpperCase() })]);
      assert.ok(results.every(value => value.ok)); assert.equal(results[0].order.orderId, results[1].order.orderId); assert.equal(await count(), initial + 1);
      assert.equal((await create(a, { requestId, items: [{ productId: products[0], quantity: 3 }] })).code, 'REQUEST_CONFLICT');
    });
    await t.test('Đổi giá/tên sản phẩm không đổi snapshot; retry đơn cũ giữ giá cũ', async () => {
      await pool.execute('UPDATE products SET price_vnd = 25000, name = ? WHERE product_id = ?', [`${prefix}_changed`, products[0]]);
      assert.deepEqual((await one()).body.order.items, order.items);
      assert.equal((await create(a, { requestId: order.requestId })).order.totalVnd, 35000);
      const latest = await create(); assert.equal(latest.order.totalVnd, 65000);
    });
    await t.test('Lỗi order_items/commit rollback cả đơn và chi tiết, không phát realtime', async () => {
      const initial = await count(), received = inbox.get(admin).length;
      failItem = true; assert.equal((await create()).code, 'DATABASE_UNAVAILABLE'); assert.equal(await count(), initial); assert.equal(inbox.get(admin).length, received);
      failCommit = true; assert.equal((await create()).code, 'DATABASE_UNAVAILABLE'); assert.equal(await count(), initial); assert.equal(inbox.get(admin).length, received);
      const [[orphans]] = await pool.query('SELECT COUNT(*) AS n FROM order_items i LEFT JOIN orders o ON o.order_id=i.order_id WHERE o.order_id IS NULL'); assert.equal(orphans.n, 0);
    });
    await t.test('Admin xác nhận rồi giao, Customer cập nhật; chuyển trạng thái sai bị chặn', async () => {
      assert.equal((await update('delivered', 'pending')).code, 'INVALID_TRANSITION');
      assert.equal((await update('accepted', 'pending')).order.status, 'accepted');
      await eventually(() => inbox.get(a).filter(event => event.orderId === order.orderId).length >= 3);
      assert.equal((await one()).body.order.status, 'accepted');
      assert.equal((await update('delivered', 'accepted')).order.status, 'delivered');
      assert.equal((await update('accepted', 'delivered')).code, 'INVALID_TRANSITION');
      assert.equal((await update('cancelled', 'delivered', { reason: 'Không hợp lệ' })).code, 'INVALID_TRANSITION');
      assert.equal((await one()).body.order.status, 'delivered');
    });
    await restart(); // Reset the shared per-minute limiter after deliberate malformed sends.
    await t.test('Hai yêu cầu Admin update gần nhau: khóa dòng và expectedStatus tránh ghi đè', async () => {
      order = (await create()).order;
      const results = await Promise.all([update('accepted', 'pending'), update('cancelled', 'pending', { reason: 'Hết món' })]);
      assert.equal(results.filter(value => value.ok).length, 1); assert.equal(results.filter(value => value.code === 'ORDER_CHANGED').length, 1);
      const saved = (await one()).body.order; assert.ok(['accepted', 'cancelled'].includes(saved.status));
    });
    await t.test('Hủy pending/accepted cần lý do; terminal không quay lại; update retry an toàn', async () => {
      order = (await create()).order;
      assert.equal((await update('cancelled', 'pending')).code, 'INVALID_REASON');
      assert.equal((await update('cancelled', 'pending', { reason: ' '.repeat(10) })).code, 'INVALID_REASON');
      assert.equal((await update('accepted', 'pending')).ok, true);
      const result = await update('cancelled', 'accepted', { reason: 'Sản phẩm tạm hết' }); assert.equal(result.ok, true); assert.equal(result.order.cancellationReason, 'Sản phẩm tạm hết');
      assert.equal((await update('cancelled', 'accepted', { reason: 'Sản phẩm tạm hết' })).ok, true);
      assert.equal((await update('accepted', 'cancelled')).code, 'INVALID_TRANSITION');
      await assert.rejects(pool.execute("UPDATE orders SET cancellation_reason = NULL WHERE order_id = ?", [order.orderId]), error => error.errno === 4025);
      const pending = (await create()).order;
      assert.equal((await emit(admin, 'order:update', { orderId: pending.orderId, status: 'cancelled', expectedStatus: 'pending', reason: 'Customer đổi ý' })).order.status, 'cancelled');
      await assert.rejects(pool.execute('UPDATE order_items SET quantity = 0 WHERE order_id = ?', [pending.orderId]), error => error.errno === 4025);
    });
    await t.test('Handoff: giữ Customer/Session/giá, Admin thấy máy hiện tại; máy cũ không đặt mới', async () => {
      order = (await create()).order; destination = await client(machines[2], 0);
      const moved = await emit(admin, 'session:transfer', { sessionId: session.sessionId, fromMachineId: machines[0], toMachineId: machines[2] }); assert.equal(moved.ok, true);
      const saved = (await one()).body.order;
      assert.equal(saved.currentMachineId, machines[2]); assert.equal(saved.machineAtOrder, machines[0]); assert.equal(saved.sessionId, order.sessionId); assert.equal(saved.totalVnd, order.totalVnd);
      assert.equal(saved.customerId, accounts.customers[0].userId); assert.equal(moved.session.expiresAt, session.expiresAt);
      assert.equal((await create()).code, 'WRONG_MACHINE'); assert.equal((await create(a, { requestId: order.requestId })).ok, true);
      assert.equal((await create(destination)).ok, true); assert.equal((await own(1)).body.orders.length, 0);
    });
    await t.test('Reconnect và restart pool/Backend giữ lịch sử, trạng thái, chi tiết/giá', async () => {
      const before = (await own()).body;
      destination.disconnect(); destination.connect(); await eventually(() => destination.connected); assert.deepEqual((await own()).body, before);
      await restart(); assert.deepEqual((await own()).body, before);
      const received = inbox.get(admin).length; assert.equal((await create(destination)).ok, true);
      await eventually(() => inbox.get(admin).length === received + 1);
    });
    await t.test('Lịch sử 50/trang đúng Customer và bounded items, cursor sai bị chặn', async () => {
      for (let n = 0; n < 55; n++) {
        const [result] = await pool.execute('INSERT INTO orders (customer_user_id, session_id, machine_at_order, request_id, total_vnd, created_at, updated_at) VALUES (?, ?, ?, ?, 10000, ?, ?)', [accounts.customers[0].userId, session.sessionId, machines[2], randomUUID(), Date.now(), Date.now()]);
        await pool.execute('INSERT INTO order_items (order_id, product_id, quantity, product_name, unit_price_vnd, line_total_vnd) VALUES (?, ?, 1, ?, 10000, 10000)', [String(result.insertId), products[0], 'Pagination fixture']);
      }
      const first = (await own()).body, next = (await own(0, `?before=${first.nextBefore}`)).body;
      assert.equal(first.orders.length, 50); assert.ok(next.orders.length > 0); assert.equal(next.nextBefore, null);
      assert.equal(new Set([...first.orders, ...next.orders].map(item => item.orderId)).size, first.orders.length + next.orders.length);
      assert.ok(first.orders.every(item => item.customerId === accounts.customers[0].userId && item.items.length === 1));
      assert.equal((await own(1)).body.orders.length, 0); assert.equal((await own(0, '?before=bad')).status, 400);
    });
    await t.test('Hết hạn trong transaction rollback, hết hạn/ended không tạo mới; retry đã lưu vẫn được', async () => {
      const initial = await count();
      await pool.execute('UPDATE sessions SET expires_at = ? WHERE session_id = ?', [Date.now() + 250, session.sessionId]);
      slowRead = true; assert.equal((await create(destination)).code, 'SESSION_INACTIVE'); assert.equal(await count(), initial);
      assert.equal((await create(destination)).code, 'SESSION_INACTIVE');
      assert.equal((await create(destination, { requestId: order.requestId })).ok, true);
      assert.equal((await one()).body.order.currentMachineId, null);
      const startedB = await emit(admin, 'session:start', { machineId: machines[1], userId: accounts.customers[1].userId, packageId: accounts.packages[30] });
      assert.equal(startedB.ok, true);
      assert.equal((await emit(admin, 'session:end', { sessionId: startedB.session.sessionId })).ok, true);
      assert.equal((await create(b)).code, 'SESSION_INACTIVE');
    });
    await t.test('Logout/thu hồi token không nhận đơn, B login cùng máy không thấy A', async () => {
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [tokenHash(accounts.customerTokens[0])]);
      assert.equal((await create(destination)).code, 'UNAUTHENTICATED');
      const replacement = await client(machines[2], 1), received = inbox.get(replacement).length;
      const snapshot = (await own(1)).body.orders; assert.equal(snapshot.length, 0);
      assert.equal((await update('accepted', 'pending')).ok, true);
      await delay(80); assert.equal(inbox.get(replacement).length, received); assert.equal((await own()).status, 401);
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [tokenHash(accounts.adminToken)]);
      assert.equal((await update('delivered', 'accepted')).code, 'UNAUTHENTICATED');
    });
  } finally {
    for (const socket of sockets) socket.disconnect(); if (server) await server.close();
    try {
      if (accounts) {
        for (const customer of accounts.customers) {
          await pool.execute('DELETE i FROM order_items i JOIN orders o ON o.order_id=i.order_id WHERE o.customer_user_id = ?', [customer.userId]);
          await pool.execute('DELETE FROM orders WHERE customer_user_id = ?', [customer.userId]);
        }
      }
      for (const machine of machines) await pool.execute('DELETE FROM session_transfers WHERE from_machine_id = ? OR to_machine_id = ?', [machine, machine]);
      for (const machine of machines) await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [machine]);
      for (const machine of machines) await pool.execute('DELETE FROM machines WHERE machine_id = ?', [machine]);
      for (const product of products) await pool.execute('DELETE FROM products WHERE product_id = ?', [product]);
      if (accounts) await accounts.cleanup(pool);
    } finally { await pool.end(); }
  }
});

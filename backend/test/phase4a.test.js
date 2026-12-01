import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { tokenHash } from '../src/auth.js';
import { regressionAccounts } from './helpers/accounts.js';

async function eventually(check) {
  for (let i = 0; i < 250; i++) { if (await check()) return; await delay(20); }
  assert.fail('Realtime/reconnect condition not reached');
}

test('Phase 4A — hội thoại theo Customer, quyền riêng tư và lưu bền vững', { timeout: 90000 }, async t => {
  const config = readConfig();
  let pool = createPool(config), accounts, server, port;
  const machines = [1, 2, 3].map(index => `qm_${randomBytes(5).toString('hex')}_${index}`);
  const sockets = [], inbox = new Map();
  let failInsert = false, failRead = false, admin, a, b, guest;
  const intercept = target => (sql, args) => {
      if ((failInsert && sql.startsWith('INSERT INTO messages')) || (failRead && sql.includes('WHERE m.sender_user_id'))) {
        failInsert = false; failRead = false; return Promise.reject(new Error('Test-only DB failure'));
      }
    return target.execute(sql, args);
  };
  const observed = () => ({
    query: pool.query.bind(pool), execute: intercept(pool),
    async getConnection() {
      const connection = await pool.getConnection();
      return { execute: intercept(connection), beginTransaction: connection.beginTransaction.bind(connection),
        commit: connection.commit.bind(connection), rollback: connection.rollback.bind(connection), release: connection.release.bind(connection) };
    },
  });
  async function open(auth) {
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket); inbox.set(socket, []);
    socket.on('message:new', message => inbox.get(socket).push(message));
    const ready = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.connect(); await ready; return socket;
  }
  const send = (socket, text, extra = {}) => socket.timeout(5000).emitWithAck('message:send', { text, requestId: randomUUID(), ...extra });
  async function request(path, token, method = 'GET') {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  }
  const history = (index = 0, suffix = '') => request(`/api/messages${suffix}`, accounts.customerTokens[index]);
  const count = async () => { const [[row]] = await pool.execute('SELECT COUNT(*) AS n FROM messages WHERE customer_user_id = ?', [accounts.customers[0].userId]); return row.n; };
  try {
    accounts = await regressionAccounts(pool);
    for (const id of machines) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [id, 'Phase 4A fixture']);
    server = await createNetControlServer({ pool: observed(), config }); ({ port } = await server.listen(0));
    admin = await open({ role: 'admin', token: accounts.adminToken });
    a = await open({ role: 'client', machineId: machines[0], token: accounts.customerTokens[0] });
    b = await open({ role: 'client', machineId: machines[1], token: accounts.customerTokens[1] });
    guest = await open({ role: 'client', machineId: machines[2] });

    await t.test('Admin → A lưu trước ack, A nhận realtime; B/guest không nhận', async () => {
      const result = await send(admin, 'Thông báo thử nghiệm', { customerId: accounts.customers[0].userId });
      assert.equal(result.ok, true); assert.equal(await count(), 1);
      await eventually(() => inbox.get(a).length === 1); await delay(80);
      assert.equal(result.message.senderRole, 'admin'); assert.deepEqual(inbox.get(a)[0], result.message);
      assert.equal(inbox.get(b).length, 0); assert.equal(inbox.get(guest).length, 0);
    });
    await t.test('A → bộ phận Admin; hai Admin thấy cùng hội thoại; B cách ly', async () => {
      const second = await open({ role: 'admin', token: accounts.adminToken });
      const result = await send(a, 'Đã nhận tin'); assert.equal(result.ok, true);
      await eventually(() => inbox.get(second).length === 1 && inbox.get(admin).length === 2);
      assert.equal(result.message.senderId, accounts.customers[0].userId); assert.equal(inbox.get(b).length, 0);
    });
    await t.test('HTTP đọc đúng phạm vi; A không đọc B; guest bị từ chối gửi/đọc', async () => {
      assert.equal((await history()).body.messages.length, 2); assert.equal((await history(1)).body.messages.length, 0);
      assert.equal((await history(0, `?customerId=${accounts.customers[1].userId}`)).status, 403);
      assert.equal((await request('/api/messages')).status, 401); assert.equal((await send(guest, 'Guest')).code, 'UNAUTHENTICATED');
      const read = await request(`/api/messages?customerId=${accounts.customers[0].userId}`, accounts.adminToken);
      assert.equal(read.body.messages.length, 2); assert.equal((await request('/api/messages', accounts.adminToken)).status, 400);
    });
    await t.test('Từ chối giả senderId/role/customerId và Admin không gửi đến Admin/ID sai', async () => {
      for (const extra of [{ senderId: '1' }, { role: 'admin' }, { userId: '1' }]) assert.equal((await send(a, 'Giả mạo', extra)).code, 'INVALID_MESSAGE');
      assert.equal((await send(a, 'Giả B', { customerId: accounts.customers[1].userId })).code, 'FORBIDDEN');
      assert.equal((await send(admin, 'Sai đích', { customerId: '0' })).ok, false);
      assert.equal((await send(admin, 'Sai đích', { customerId: '4294967295' })).ok, false);
      assert.equal(await count(), 2);
    });
    await t.test('Rỗng/quá dài/request sai bị chặn; văn bản HTML lưu nguyên dạng', async () => {
      for (const text of ['', ' \n\t ', 'a'.repeat(2001), '😀'.repeat(1001)]) assert.equal((await send(a, text)).code, 'INVALID_TEXT');
      assert.equal((await send(a, 'Hợp lệ', { requestId: 'bad' })).code, 'INVALID_REQUEST');
      const text = '<img src=x onerror=alert(1)><script>alert(1)</script>';
      assert.equal((await send(a, text)).message.text, text); assert.equal((await history()).body.messages.at(-1).text, text);
    });
    await t.test('Hai lần gửi cùng mã chỉ một Message ID/bản ghi; đổi nội dung cùng mã bị chặn', async () => {
      const requestId = randomUUID(), initial = await count(), received = inbox.get(a).length;
      const results = await Promise.all([send(a, 'Chống trùng', { requestId }), send(a, 'Chống trùng', { requestId })]);
      assert.ok(results.every(result => result.ok)); assert.equal(results[0].message.messageId, results[1].message.messageId);
      await eventually(() => inbox.get(a).length >= received + 2); assert.equal(new Set(inbox.get(a).slice(received).map(message => message.messageId)).size, 1); assert.equal(await count(), initial + 1);
      const upper = await send(a, 'Chống trùng', { requestId: requestId.toUpperCase() });
      assert.equal(upper.message.messageId, results[0].message.messageId); assert.equal(await count(), initial + 1);
      assert.equal((await send(a, 'Khác nội dung', { requestId })).code, 'REQUEST_CONFLICT');
    });
    await t.test('Lỗi INSERT không ack thành công/event; lỗi đọc sau INSERT thử lại không nhân đôi', async () => {
      const initial = await count(), received = inbox.get(a).length;
      failInsert = true; assert.equal((await send(admin, 'Lỗi lưu', { customerId: accounts.customers[0].userId })).code, 'DATABASE_UNAVAILABLE');
      assert.equal(await count(), initial); assert.equal(inbox.get(a).length, received);
      const requestId = randomUUID(); failRead = true;
      assert.equal((await send(admin, 'Lưu rồi mất ack', { customerId: accounts.customers[0].userId, requestId })).code, 'DATABASE_UNAVAILABLE');
      const [[{ enabled }]] = await pool.query("SELECT COUNT(*)=2 AS enabled FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('notifications','notification_reads')");
      assert.equal(await count(), enabled ? initial : initial + 1);
      const retry = await send(admin, 'Lưu rồi mất ack', { customerId: accounts.customers[0].userId, requestId });
      assert.equal(retry.ok, true); assert.equal(await count(), initial + 1);
      await eventually(() => inbox.get(a).some(message => message.messageId === retry.message.messageId));
      assert.equal((await history()).body.messages.at(-1).messageId, retry.message.messageId);
    });
    await t.test('Refresh/reconnect tải cùng lịch sử, không thêm bản ghi hay nhân listener', async () => {
      const initial = await count(), first = (await history()).body;
      a.disconnect(); a.connect(); await eventually(() => a.connected);
      assert.deepEqual((await history()).body, first); assert.deepEqual((await history()).body, first); assert.equal(await count(), initial);
      const received = inbox.get(a).length; await send(admin, 'Sau reconnect', { customerId: accounts.customers[0].userId });
      await eventually(() => inbox.get(a).length > received); assert.equal(inbox.get(a).length, received + 1);
    });
    await t.test('Handoff giữ hội thoại/tài khoản; đích mới nhận realtime, B vẫn cách ly', async () => {
      const destination = await open({ role: 'client', machineId: machines[2], token: accounts.customerTokens[0] });
      const started = await admin.timeout(5000).emitWithAck('session:start', { machineId: machines[0], userId: accounts.customers[0].userId, packageId: accounts.packages[30] });
      assert.equal(started.ok, true); const before = (await history()).body;
      const moved = await admin.timeout(5000).emitWithAck('session:transfer', { sessionId: started.session.sessionId, fromMachineId: machines[0], toMachineId: machines[2] });
      assert.equal(moved.ok, true); assert.equal(moved.session.expiresAt, started.session.expiresAt);
      assert.deepEqual((await history()).body, before);
      const result = await send(admin, 'Sau chuyển máy', { customerId: accounts.customers[0].userId });
      await eventually(() => inbox.get(destination).some(message => message.messageId === result.message.messageId)); assert.equal(inbox.get(b).length, 0);
    });
    await t.test('Restart Backend/pool giữ tin và socket reconnect đọc được đúng lịch sử', async () => {
      const before = (await history()).body;
      await server.close(); server = null; await pool.end(); pool = createPool(config);
      server = await createNetControlServer({ pool: observed(), config }); await server.listen(port);
      await eventually(() => sockets.filter(socket => socket !== guest).every(socket => socket.connected));
      assert.deepEqual((await history()).body, before);
    });
    await t.test('Phân trang 50 tin, cursor đúng, không lọt Customer khác', async () => {
      for (let index = 0; index < 55; index++) await pool.execute('INSERT INTO messages (customer_user_id, sender_user_id, request_id, content, sent_at) VALUES (?, ?, ?, ?, ?)', [accounts.customers[0].userId, accounts.customers[0].userId, randomUUID(), `Pagination fixture ${index}`, Date.now()]);
      const first = (await history()).body, next = (await history(0, `?before=${first.nextBefore}`)).body;
      assert.equal(first.messages.length, 50); assert.ok(next.messages.length > 0); assert.equal(next.nextBefore, null);
      assert.equal(new Set([...first.messages, ...next.messages].map(message => message.messageId)).size, await count());
      assert.equal((await history(1)).body.messages.length, 0); assert.equal((await history(0, '?before=bad')).status, 400);
    });
    await t.test('Token hết hạn/thu hồi không gửi, không tiếp tục nhận dữ liệu riêng', async () => {
      const expired = await open({ role: 'client', machineId: machines[1], token: accounts.customerTokens[2] });
      await pool.execute('UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?', [Date.now() - 1, tokenHash(accounts.customerTokens[2])]);
      assert.equal((await send(expired, 'Hết hạn')).code, 'UNAUTHENTICATED');
      // Direct revocation, even without calling logout, is checked before delivery.
      const revoked = await open({ role: 'client', machineId: machines[0], token: accounts.customerTokens[0] });
      await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [tokenHash(accounts.customerTokens[0])]);
      assert.equal((await send(revoked, 'Token thu hồi')).code, 'UNAUTHENTICATED');
      const received = inbox.get(a).length; await send(admin, 'Không gửi đến token cũ', { customerId: accounts.customers[0].userId });
      await eventually(() => !a.connected); assert.equal(inbox.get(a).length, received); assert.equal((await history()).status, 401);
    });
    await t.test('Logout A rồi B login cùng máy không đọc/nhận A; socket logout bị thu hồi', async () => {
      const sameMachineB = await open({ role: 'client', machineId: machines[0], token: accounts.customerTokens[1] });
      assert.equal((await history(1)).body.messages.length, 0);
      await send(admin, 'Tin A riêng', { customerId: accounts.customers[0].userId }); await delay(80); assert.equal(inbox.get(sameMachineB).length, 0);
      assert.equal((await request('/api/auth/logout', accounts.customerTokens[1], 'POST')).status, 200);
      await eventually(() => !b.connected && !sameMachineB.connected);
      const received = inbox.get(b).length; await send(admin, 'Sau logout B', { customerId: accounts.customers[1].userId });
      assert.equal(inbox.get(b).length, received); assert.equal((await history(1)).status, 401);
    });
    await t.test('Giới hạn gửi dùng chung tài khoản dù nhiều socket', async () => {
      const admin2 = await open({ role: 'admin', token: accounts.adminToken });
      const results = [];
      for (let index = 0; index < 31; index++) results.push(await send(index % 2 ? admin : admin2, ' ', { customerId: accounts.customers[0].userId }));
      assert.equal(results.at(-1).code, 'RATE_LIMIT');
    });
  } finally {
    for (const socket of sockets) socket.disconnect(); if (server) await server.close();
    if (accounts) for (const customer of accounts.customers) await pool.execute('DELETE FROM messages WHERE customer_user_id = ?', [customer.userId]);
    for (const id of machines) {
      await pool.execute('DELETE st FROM session_transfers st JOIN sessions s ON s.session_id = st.session_id WHERE s.machine_id = ?', [id]);
    }
    for (const id of machines) {
      await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [id]);
    }
    for (const id of machines) {
      await pool.execute('DELETE FROM machines WHERE machine_id = ?', [id]);
    }
    if (accounts) await accounts.cleanup(pool); await pool.end();
  }
});

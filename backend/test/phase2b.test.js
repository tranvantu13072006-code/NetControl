import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { createUser } from '../src/auth.js';

async function eventually(check, message, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await delay(20); }
  assert.fail(message);
}

test('Phase 2B — tài khoản, phân quyền, gói và chi phí trên MariaDB thật', { timeout: 90000 }, async t => {
  const config = readConfig();
  let pool = createPool(config);
  const prefix = `qb_${randomBytes(5).toString('hex')}`;
  const ids = [1, 2, 3].map(index => `${prefix}-${index}`);
  const password = randomBytes(24).toString('base64url');
  const userIds = [];
  const sockets = [];
  const states = new Map();
  let server, port, admin, a, b, adminToken, aToken, bToken, packageId, session, customerA, customerB;
  const current = socket => states.get(socket)?.sessions[ids[0]];
  async function request(path, token, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }
  async function open(auth, rejectCode) {
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket);
    socket.on('sessions:state', state => states.set(socket, state));
    const connecting = new Promise((resolve, reject) => {
      socket.once('connect', resolve); socket.once('connect_error', reject);
    });
    socket.connect();
    if (rejectCode) {
      await assert.rejects(connecting, error => error.data?.code === rejectCode);
      socket.disconnect(); sockets.splice(sockets.indexOf(socket), 1);
    } else { await connecting; await eventually(() => states.has(socket), 'Missing authenticated snapshot'); }
    return socket;
  }
  const command = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  const start = (machineId, userId, extra = {}) => command(admin, 'session:start', { machineId, userId, packageId, ...extra });
  async function restart() {
    await server.close(); server = null;
    await pool.end(); pool = createPool(config); states.clear();
    server = await createNetControlServer({ pool, config }); await server.listen(port);
    await eventually(() => sockets.every(socket => socket.connected && states.has(socket)), 'Authenticated reconnect after restart failed');
  }
  try {
    const initialAdmin = await createUser(pool, { username: `${prefix}_admin`, password }, 'admin');
    userIds.push(initialAdmin.userId);
    for (const machineId of ids) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [machineId, 'Phase 2B test fixture']);
    const [pack] = await pool.execute('INSERT INTO time_packages (name, duration_minutes, price_vnd) VALUES (?, 30, 5000)', [`${prefix}_pack`]);
    packageId = String(pack.insertId);
    server = await createNetControlServer({ pool, config }); ({ port } = await server.listen(0));

    await t.test('Đăng ký Customer, username unique và không tự chọn Admin; DB không lưu plaintext', async () => {
      for (const suffix of ['a', 'b']) {
        const result = await request('/api/auth/register', null, { username: `${prefix}_${suffix}`, password });
        assert.equal(result.status, 201); assert.equal(result.body.user.role, 'customer');
        userIds.push(result.body.user.userId);
        if (suffix === 'a') customerA = result.body.user; else customerB = result.body.user;
      }
      assert.equal((await request('/api/auth/register', null, { username: customerA.username.toUpperCase(), password })).status, 409);
      assert.equal((await request('/api/auth/register', null, { username: `${prefix}_evil`, password, role: 'admin' })).status, 400);
      assert.equal((await request('/api/auth/register', null, { username: 'a!', password })).status, 400);
      assert.equal((await request('/api/auth/register', null, { username: `${prefix}_empty`, password: '' })).status, 400);
      assert.equal((await request('/api/auth/register', null, { username: `${prefix}_long`, password: 'x'.repeat(129) })).status, 400);
      const short = await request('/api/auth/register', null, { username: `${prefix}_short`, password: 'x' });
      assert.equal(short.status, 201); userIds.push(short.body.user.userId);
      assert.equal((await request('/api/auth/login', null, { username: `${prefix}_short`, password: 'x' })).status, 200);
      const [[saved]] = await pool.execute('SELECT password_hash AS hash FROM users WHERE user_id = ?', [customerA.userId]);
      assert.notEqual(saved.hash, password); assert.match(saved.hash, /^scrypt\$32768\$8\$3\$/);
    });

    await t.test('Đăng nhập đúng/sai mật khẩu; Customer không được đăng nhập giao diện Admin', async () => {
      const login = username => request('/api/auth/login', null, { username, password });
      let result = await login(initialAdmin.username); assert.equal(result.status, 200); adminToken = result.body.token;
      result = await login(customerA.username); assert.equal(result.status, 200); aToken = result.body.token;
      result = await login(customerB.username); assert.equal(result.status, 200); bToken = result.body.token;
      assert.notEqual(aToken, bToken);
      assert.equal((await request('/api/auth/login', null, { username: customerA.username, password: `${password}wrong` })).status, 401);
      assert.equal((await request('/api/auth/login', null, { username: customerA.username, password, context: 'admin' })).status, 403);
      assert.equal((await request('/api/auth/login', null, { username: `${prefix}_missing`, password })).status, 401);
      const [[tokens]] = await pool.execute('SELECT token_hash AS hash FROM auth_sessions WHERE user_id = ? LIMIT 1', [customerA.userId]);
      assert.equal(tokens.hash.length, 64); assert.notEqual(tokens.hash, aToken);
    });

    await t.test('API Admin từ chối Customer/anonymous; Socket giả Admin bị từ chối ở Server', async () => {
      for (const path of ['/api/machines', '/api/admin/customers', '/api/admin/history']) {
        assert.equal((await request(path)).status, 401);
        assert.equal((await request(path, aToken)).status, 403);
        assert.equal((await request(path, adminToken)).status, 200);
      }
      await open({ role: 'admin' }, 'UNAUTHENTICATED');
      await open({ role: 'admin', token: aToken }, 'FORBIDDEN');
      admin = await open({ role: 'admin', token: adminToken });
      a = await open({ role: 'client', machineId: ids[0], token: aToken });
      b = await open({ role: 'client', machineId: ids[1], token: bToken });
      assert.equal((await command(b, 'session:start', { machineId: ids[0], userId: customerA.userId, packageId })).code, 'FORBIDDEN');
    });

    await t.test('Gói từ DB: Server bỏ qua giá/duration/deadline giả; User A nhận đúng phiên 30 phút', async () => {
      const result = await request('/api/packages', adminToken); assert.equal(result.status, 200);
      for (const [minutes, price] of [[30, 5000], [60, 10000], [120, 20000]]) {
        assert.ok(result.body.packages.some(pack => pack.name === `Gói ${minutes} phút` && pack.durationMinutes === minutes && pack.priceVnd === price));
      }
      const started = await start(ids[0], customerA.userId, { priceVnd: 1, durationMinutes: 999, expiresAt: 1, startedAt: 0 });
      assert.equal(started.ok, true); session = started.session;
      assert.equal(session.priceVnd, 5000); assert.equal(session.expiresAt - session.startedAt, 1800000);
      assert.equal(session.userId, customerA.userId); assert.equal(session.packageId, packageId); assert.equal(session.legacy, 0);
      await eventually(() => current(a)?.sessionId === session.sessionId, 'A did not receive own session');
      assert.deepEqual(current(a), current(admin));
    });

    await t.test('User B/guest không thấy riêng tư User A, kể cả giả URL máy hay query userId', async () => {
      assert.equal(states.get(b).sessions[ids[1]], null);
      assert.ok(!JSON.stringify(states.get(b)).includes(customerA.username));
      const impersonator = await open({ role: 'client', machineId: ids[0], token: bToken });
      assert.equal(current(impersonator), null);
      const guest = await open({ role: 'client', machineId: ids[0] });
      assert.equal(current(guest), null);
      assert.equal((await command(guest, 'session:end', { sessionId: session.sessionId })).code, 'FORBIDDEN');
      const history = await request(`/api/history?userId=${customerA.userId}`, bToken);
      assert.equal(history.body.sessions.length, 0);
      impersonator.disconnect(); guest.disconnect();
      sockets.splice(sockets.indexOf(impersonator), 1); sockets.splice(sockets.indexOf(guest), 1);
    });

    await t.test('Chặn máy trùng và Customer active trên hai máy; User B có phiên độc lập', async () => {
      const otherB = await open({ role: 'client', machineId: ids[0], token: bToken });
      const otherA = await open({ role: 'client', machineId: ids[2], token: aToken });
      try {
        assert.equal((await start(ids[0], customerB.userId)).code, 'SESSION_ACTIVE');
        assert.equal((await start(ids[2], customerA.userId)).code, 'USER_ACTIVE');
      } finally {
        for (const extra of [otherB, otherA]) { extra.disconnect(); sockets.splice(sockets.indexOf(extra), 1); }
      }
      const started = await start(ids[1], customerB.userId); assert.equal(started.ok, true);
      await eventually(() => states.get(b).sessions[ids[1]]?.userId === customerB.userId, 'B session missing');
      assert.equal(current(a).sessionId, session.sessionId);
      assert.equal((await command(b, 'session:end', { sessionId: session.sessionId })).code, 'FORBIDDEN');
    });

    await t.test('Thay giá gói không đổi giá/name snapshot và deadline của phiên đã mở', async () => {
      await pool.execute('UPDATE time_packages SET price_vnd = 8765, name = ? WHERE package_id = ?', [`${prefix}_renamed`, packageId]);
      const [[saved]] = await pool.execute('SELECT price_vnd AS price, package_name AS name, expires_at AS deadline FROM sessions WHERE session_id = ?', [session.sessionId]);
      assert.equal(saved.price, 5000); assert.equal(saved.name, `${prefix}_pack`); assert.equal(saved.deadline, session.expiresAt);
      const listing = await request('/api/packages', aToken);
      assert.equal(listing.body.packages.find(pack => pack.packageId === packageId).priceVnd, 8765);
    });

    await t.test('Restart Backend/pool: auth còn hợp lệ, giữ User/gói/giá/time, Client tự reconnect', async () => {
      await restart(); assert.deepEqual(current(a), session);
      assert.equal(states.get(b).sessions[ids[1]].priceVnd, 5000);
      assert.equal((await request('/api/auth/me', aToken)).body.user.userId, customerA.userId);
    });

    await t.test('Logout thu hồi token/socket, không mất phiên; đăng nhập lại nhận cùng deadline', async () => {
      assert.equal((await request('/api/auth/logout', aToken, {})).status, 200);
      await eventually(() => !a.connected, 'Logout did not disconnect authenticated socket');
      sockets.splice(sockets.indexOf(a), 1);
      assert.equal((await request('/api/auth/me', aToken)).status, 401);
      await open({ role: 'client', machineId: ids[0], token: aToken }, 'UNAUTHENTICATED');
      const login = await request('/api/auth/login', null, { username: customerA.username, password });
      aToken = login.body.token;
      a = await open({ role: 'client', machineId: ids[0], token: aToken });
      assert.equal(current(a).expiresAt, session.expiresAt);
      assert.ok(b.connected);
    });

    await t.test('Kết thúc sớm giữ giá gói, lưu lịch sử; reconnect nhận ended mới nhất', async () => {
      a.disconnect(); states.delete(a);
      const ended = await command(admin, 'session:end', { sessionId: session.sessionId });
      assert.equal(ended.ok, true); assert.equal(ended.session.status, 'ended'); assert.equal(ended.session.priceVnd, 5000);
      a.connect(); await eventually(() => current(a)?.status === 'ended', 'Reconnect did not receive ended session');
      const history = await request('/api/history', aToken);
      assert.equal(history.body.sessions[0].sessionId, session.sessionId); assert.equal(history.body.sessions[0].priceVnd, 5000);
      assert.ok(history.body.sessions.every(value => value.userId === customerA.userId));
      const next = await start(ids[0], customerA.userId); assert.equal(next.ok, true); assert.equal(next.session.priceVnd, 8765);
      await command(admin, 'session:end', { sessionId: next.session.sessionId });
      await command(admin, 'session:end', { sessionId: states.get(b).sessions[ids[1]].sessionId });
    });

    await t.test('Phiên có Customer hết hạn tự động, chi phí không đổi và thuộc đúng lịch sử', async () => {
      const now = Date.now(); const deadline = now + 1000;
      const [result] = await pool.execute('INSERT INTO sessions (machine_id, started_at, expires_at, user_id, package_id, package_name, price_vnd) VALUES (?, ?, ?, ?, ?, ?, ?)', [ids[1], now, deadline, customerB.userId, packageId, `${prefix}_expiry`, 5000]);
      await restart();
      await eventually(() => states.get(b).sessions[ids[1]]?.status === 'expired', 'Linked session did not expire');
      const expired = states.get(b).sessions[ids[1]];
      assert.equal(expired.endedAt, deadline); assert.equal(expired.priceVnd, 5000);
      assert.equal((await request('/api/history', bToken)).body.sessions[0].sessionId, String(result.insertId));
    });

    await t.test('Lịch sử có phân trang và vẫn lọc đúng Customer; token Admin logout không dùng lại', async () => {
      const now = Date.now();
      for (let i = 0; i < 51; i++) await pool.execute("INSERT INTO sessions (machine_id, started_at, expires_at, status, ended_at, user_id, package_id, package_name, price_vnd) VALUES (?, ?, ?, 'ended', ?, ?, ?, ?, ?)", [ids[0], now, now + 1800000, now + 1, customerA.userId, packageId, `${prefix}_history`, 8765]);
      const first = await request('/api/history', aToken); assert.equal(first.body.sessions.length, 50); assert.ok(first.body.nextBefore);
      const next = await request(`/api/history?before=${first.body.nextBefore}`, aToken);
      assert.ok(next.body.sessions.length > 0); assert.ok(next.body.sessions.every(value => value.userId === customerA.userId));
      assert.equal((await request('/api/admin/history?before=bad', adminToken)).status, 400);
      assert.equal((await request('/api/auth/logout', adminToken, {})).status, 200);
      await eventually(() => !admin.connected, 'Admin socket remains after logout');
      assert.equal((await request('/api/admin/history', adminToken)).status, 401);
    });
  } finally {
    for (const socket of sockets) socket.disconnect();
    if (server) await server.close();
    for (const machineId of ids) { await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [machineId]); await pool.execute('DELETE FROM machines WHERE machine_id = ?', [machineId]); }
    for (const userId of userIds) { await pool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [userId]); await pool.execute('DELETE FROM users WHERE user_id = ?', [userId]); }
    if (packageId) await pool.execute('DELETE FROM time_packages WHERE package_id = ?', [packageId]);
    await pool.end();
  }
});

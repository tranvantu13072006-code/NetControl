import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { regressionAccounts } from './helpers/accounts.js';
import { remainingSeconds, formatRemaining } from '../../frontend/src/components/sessionTime.js';

async function eventually(check, message, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail(message);
}

test('Phase 2A — phiên bền vững trên MariaDB thật', { timeout: 60000 }, async t => {
  const config = readConfig();
  let pool = createPool(config);
  const prefix = `T2A-${randomUUID().slice(0, 8)}`;
  const ids = [1, 2, 3].map(value => `${prefix}-${value}`);
  const sockets = [];
  let server;
  let port;
  let admin;
  const clients = [];
  const states = new Map();
  let active;
  let accounts;
  const start = () => admin.timeout(5000).emitWithAck('session:start', { machineId: ids[0], userId: accounts.customers[0].userId, packageId: accounts.packages[30] });
  const end = sessionId => admin.timeout(5000).emitWithAck('session:end', { sessionId });
  const current = socket => states.get(socket)?.sessions[ids[0]];
  async function open(auth) {
    auth = auth.role === 'admin' ? { ...auth, token: accounts.adminToken } : { ...auth, token: accounts.customerTokens[ids.indexOf(auth.machineId)] };
    const socket = io(`http://127.0.0.1:${port}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    sockets.push(socket);
    socket.on('sessions:state', state => states.set(socket, state));
    const connected = new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    socket.connect();
    await connected;
    await eventually(() => states.has(socket), 'Missing initial session snapshot');
    return socket;
  }
  async function restart() {
    await server.close();
    server = null;
    await pool.end();
    pool = createPool(config); // New pool and manager: recovery must come from MariaDB.
    states.clear();
    server = await createNetControlServer({ pool, config });
    await server.listen(port);
    await eventually(() => sockets.every(socket => socket.connected && states.has(socket)), 'Reconnect after restart failed');
  }
  try {
    await t.test('Cấu hình từ chối Backend hoặc DB root ngoài loopback', () => {
      const keys = ['DB_USER', 'ALLOW_DB_ROOT', 'HOST', 'DB_HOST'];
      const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
      try {
        process.env.DB_USER = 'root';
        process.env.ALLOW_DB_ROOT = 'true';
        process.env.HOST = '0.0.0.0';
        process.env.DB_HOST = '127.0.0.1';
        assert.throws(readConfig, /Root chỉ được dùng/);
        process.env.HOST = '127.0.0.1';
        process.env.DB_HOST = '192.168.1.10';
        assert.throws(readConfig, /Root chỉ được dùng/);
        process.env.DB_HOST = '127.0.0.1';
        process.env.ALLOW_DB_ROOT = 'false';
        assert.throws(readConfig, /Root chỉ được dùng/);
      } finally {
        for (const key of keys) {
          if (original[key] === undefined) delete process.env[key];
          else process.env[key] = original[key];
        }
      }
    });
    accounts = await regressionAccounts(pool);
    for (const id of ids) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [id, 'Phase 2A test fixture']);
    server = await createNetControlServer({ pool, config });
    ({ port } = await server.listen(0));
    admin = await open({ role: 'admin' });
    for (const machineId of ids) clients.push(await open({ role: 'client', machineId }));

    await t.test('Mở 30 phút, realtime tới đúng máy; hai Client khác vẫn rảnh', async () => {
      const before = Date.now();
      const result = await start();
      assert.equal(result.ok, true);
      active = result.session;
      assert.equal(active.expiresAt - active.startedAt, 1800000);
      assert.ok(active.startedAt >= before && active.startedAt <= Date.now());
      await eventually(() => current(clients[0])?.sessionId === active.sessionId, 'Client missed start event');
      assert.deepEqual(current(admin), current(clients[0]));
      assert.deepEqual(Object.keys(states.get(clients[0]).sessions), [ids[0]]);
      assert.equal(states.get(clients[1]).sessions[ids[1]], null);
      assert.equal(states.get(clients[2]).sessions[ids[2]], null);
      const [[saved]] = await pool.execute('SELECT status, expires_at AS deadline FROM sessions WHERE session_id = ?', [active.sessionId]);
      assert.equal(saved.status, 'active');
      assert.equal(saved.deadline, active.expiresAt);
    });

    await t.test('Đồng hồ theo Server/RTT, độc lập đồng hồ máy và không âm', async () => {
      const sent = performance.now();
      const state = await clients[0].timeout(5000).emitWithAck('sessions:sync');
      const received = performance.now();
      const anchor = { serverTimeMs: state.serverNow + (received - sent) / 2, monotonicAt: received };
      const seconds = remainingSeconds(active, anchor, performance.now());
      assert.ok(seconds >= 1798 && seconds <= 1800);
      assert.equal(remainingSeconds(active, anchor, received + 60000), seconds - 60);
      assert.equal(remainingSeconds(active, anchor, received + 1800001), 0);
      assert.equal(remainingSeconds(active, null, received), null);
      assert.equal(formatRemaining(1800), '00:30:00');
      assert.equal(formatRemaining(0), '00:00:00');
      // A wall clock offset (Date.now) is deliberately absent from the calculation.
      assert.equal(remainingSeconds({ status: 'active', expiresAt: 100000 }, { serverTimeMs: 40000, monotonicAt: 50 }, 50), 60);
    });

    await t.test('Từ chối phiên thứ hai; Client không được mở/kết thúc; kiểm tra đầu vào', async () => {
      assert.equal((await start()).code, 'SESSION_ACTIVE');
      assert.equal((await clients[0].timeout(5000).emitWithAck('session:end', { sessionId: active.sessionId })).code, 'FORBIDDEN');
      assert.equal((await clients[0].timeout(5000).emitWithAck('session:start', { machineId: ids[1], durationMinutes: 30 })).code, 'FORBIDDEN');
      // Phase 2B replaces client-provided duration with a database package ID.
      for (const packageId of [0, -1, 1.5, 'bad', '9999999999']) {
        assert.equal((await admin.timeout(5000).emitWithAck('session:start', { machineId: ids[1], userId: accounts.customers[1].userId, packageId })).code, 'INVALID_PACKAGE');
      }
      assert.equal((await admin.timeout(5000).emitWithAck('session:start', { machineId: 'MISSING', durationMinutes: 30 })).code, 'UNKNOWN_MACHINE');
      assert.equal((await end('invalid')).code, 'INVALID_SESSION');
    });

    await t.test('Restart Backend/pool giữ nguyên Session ID và deadline; Client tự reconnect', async () => {
      await restart();
      assert.deepEqual(current(clients[0]), active);
      assert.deepEqual(current(admin), active);
      assert.equal(current(clients[0]).expiresAt, active.expiresAt);
    });

    await t.test('Admin kết thúc, Client cập nhật; Client reconnect nhận trạng thái mới nhất', async () => {
      clients[0].disconnect();
      const result = await end(active.sessionId);
      assert.equal(result.ok, true);
      assert.equal(result.session.status, 'ended');
      assert.ok(result.session.endedAt >= active.startedAt && result.session.endedAt < active.expiresAt);
      await eventually(() => current(admin)?.status === 'ended', 'Admin missed end event');
      states.delete(clients[0]);
      clients[0].connect();
      await eventually(() => current(clients[0])?.status === 'ended', 'Client reconnect snapshot stale');
      const [[saved]] = await pool.execute('SELECT status, ended_at AS endedAt FROM sessions WHERE session_id = ?', [active.sessionId]);
      assert.equal(saved.status, 'ended');
      assert.equal(saved.endedAt, result.session.endedAt);
    });

    await t.test('Hai yêu cầu mở gần nhau: đúng một thành công, một xung đột', async () => {
      const otherAdmin = await open({ role: 'admin' });
      const results = await Promise.all([start(), otherAdmin.timeout(5000).emitWithAck('session:start', { machineId: ids[0], userId: accounts.customers[0].userId, packageId: accounts.packages[60] })]);
      assert.equal(results.filter(result => result.ok).length, 1);
      assert.equal(results.filter(result => result.code === 'SESSION_ACTIVE').length, 1);
      active = results.find(result => result.ok).session;
      const [[count]] = await pool.execute("SELECT COUNT(*) AS total FROM sessions WHERE machine_id = ? AND status = 'active'", [ids[0]]);
      assert.equal(count.total, 1);
      assert.equal((await end(active.sessionId)).ok, true);
      otherAdmin.disconnect();
      sockets.splice(sockets.indexOf(otherAdmin), 1);
    });

    await t.test('Ràng buộc MariaDB chặn hai INSERT độc lập, không phụ thuộc hàng đợi Server', async () => {
      const now = Date.now();
      const insert = () => pool.execute("INSERT INTO sessions (machine_id, started_at, expires_at) VALUES (?, ?, ?)", [ids[1], now, now + 60000]);
      const results = await Promise.allSettled([insert(), insert()]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(results.find(result => result.status === 'rejected').reason.code, 'ER_DUP_ENTRY');
      const [[saved]] = await pool.execute("SELECT CAST(session_id AS CHAR) AS id FROM sessions WHERE machine_id = ? AND status = 'active'", [ids[1]]);
      assert.equal((await end(saved.id)).ok, true);
    });

    await t.test('Hết hạn tự động: ghi expired và endedAt đúng deadline; phát realtime', async () => {
      // Short persisted fixture exercises the real timer without adding a seconds API to production.
      const now = Date.now();
      const deadline = now + 1200;
      await pool.execute('INSERT INTO sessions (machine_id, started_at, expires_at) VALUES (?, ?, ?)', [ids[0], now, deadline]);
      await restart();
      await eventually(() => current(clients[0])?.status === 'expired', 'Session did not expire');
      assert.equal(current(clients[0]).endedAt, deadline);
      assert.equal(current(admin).status, 'expired');
      const [[saved]] = await pool.execute('SELECT status, ended_at AS endedAt FROM sessions WHERE session_id = ?', [current(clients[0]).sessionId]);
      assert.equal(saved.status, 'expired');
      assert.equal(saved.endedAt, deadline);
    });

    await t.test('Hết hạn trong lúc Backend dừng: khôi phục expired, không đặt lại thời gian', async () => {
      await server.close();
      server = null;
      const now = Date.now();
      const deadline = now + 180;
      await pool.execute('INSERT INTO sessions (machine_id, started_at, expires_at) VALUES (?, ?, ?)', [ids[0], now, deadline]);
      await delay(250);
      await pool.end();
      pool = createPool(config);
      states.clear();
      server = await createNetControlServer({ pool, config });
      await server.listen(port);
      await eventually(() => current(clients[0])?.status === 'expired', 'Recovery missed expired session');
      assert.equal(current(clients[0]).startedAt, now);
      assert.equal(current(clients[0]).expiresAt, deadline);
      assert.equal(current(clients[0]).endedAt, deadline);
      const reused = await start();
      assert.equal(reused.ok, true); // Expired machine can be reused.
      await end(reused.session.sessionId);
    });

    await t.test('Lỗi đọc sau commit: không tạo lại phiên, tự khôi phục snapshot và lịch hết hạn', async () => {
      await server.close();
      states.clear();
      let failNextRead = false;
      const observedPool = {
        execute: pool.execute.bind(pool),
        getConnection: pool.getConnection.bind(pool),
        query(...args) {
          if (failNextRead && args[0].includes('current_session')) {
            failNextRead = false;
            const error = new Error('Test-only interrupted snapshot read');
            error.code = 'ECONNRESET';
            return Promise.reject(error);
          }
          return pool.query(...args);
        },
      };
      server = await createNetControlServer({ pool: observedPool, config });
      await server.listen(port);
      await eventually(() => sockets.every(socket => socket.connected && states.has(socket)), 'Recovery test reconnect failed');
      failNextRead = true;
      const result = await start();
      assert.equal(failNextRead, false, 'Snapshot failure injection must be exercised');
      assert.equal(result.ok, false);
      assert.equal(result.code, 'DATABASE_UNAVAILABLE');
      const [[saved]] = await pool.execute("SELECT CAST(session_id AS CHAR) AS id, expires_at AS deadline FROM sessions WHERE machine_id = ? AND status = 'active'", [ids[0]]);
      assert.ok(saved, 'Committed write must remain persisted');
      await eventually(() => current(clients[0])?.sessionId === saved.id, 'Snapshot recovery failed', 8000);
      assert.equal(current(clients[0]).expiresAt, saved.deadline);
      assert.equal((await start()).code, 'SESSION_ACTIVE');
      await end(saved.id);
    });
  } finally {
    for (const socket of sockets) socket.disconnect();
    if (server) await server.close();
    // Delete only this test run's private fixtures, never PC-01/02/03 or user sessions.
    for (const id of ids) {
      await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [id]);
      await pool.execute('DELETE FROM machines WHERE machine_id = ?', [id]);
    }
    if (accounts) await accounts.cleanup(pool);
    await pool.end();
  }
});

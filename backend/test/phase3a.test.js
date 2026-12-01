import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { regressionAccounts } from './helpers/accounts.js';

async function eventually(check, message, timeout = 7000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await delay(20); }
  assert.fail(message);
}

test('Phase 3A — chuyển chính Session, transaction và quyền trên MariaDB thật', { timeout: 90000 }, async t => {
  const config = readConfig();
  let pool = createPool(config);
  const prefix = `qt_${randomBytes(5).toString('hex')}`;
  const ids = [1, 2, 3, 4].map(index => `${prefix}-${index}`);
  const sockets = [];
  const states = new Map();
  let accounts, server, port, admin, source, destination, aSession, bSession;
  let failLog = false, updatedBeforeFailure = false, afterLog, failSnapshot = false;
  const observedPool = () => ({
    query(...args) {
      if (failSnapshot && args[0].includes('current_session')) {
        failSnapshot = false;
        const error = new Error('Test-only snapshot read failure'); error.code = 'ECONNRESET'; return Promise.reject(error);
      }
      return pool.query(...args);
    },
    execute: pool.execute.bind(pool),
    async getConnection() {
      const connection = await pool.getConnection();
      return {
        beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection),
        rollback: connection.rollback.bind(connection), release: connection.release.bind(connection),
        async execute(sql, parameters) {
          if (sql.startsWith('INSERT INTO session_transfers') && failLog) {
            failLog = false;
            const error = new Error('Test-only transfer log failure'); error.code = 'TEST_TRANSFER_LOG_FAILURE'; throw error;
          }
          const result = await connection.execute(sql, parameters);
          if (sql.startsWith('UPDATE sessions SET machine_id') && failLog) updatedBeforeFailure = true;
          if (sql.startsWith('INSERT INTO session_transfers') && afterLog) {
            const callback = afterLog; afterLog = null; await callback();
          }
          return result;
        },
      };
    },
  });
  const current = (socket, machineId) => states.get(socket)?.sessions[machineId];
  const command = (socket, event, payload) => socket.timeout(5000).emitWithAck(event, payload);
  const move = (session, from, to, socket = admin, extra = {}) => command(socket, 'session:transfer', { sessionId: session.sessionId, fromMachineId: from, toMachineId: to, ...extra });
  const start = (machineId, index) => command(admin, 'session:start', { machineId, userId: accounts.customers[index].userId, packageId: accounts.packages[30] });
  const end = session => command(admin, 'session:end', { sessionId: session.sessionId });
  async function saved(session) { const [[row]] = await pool.execute('SELECT * FROM sessions WHERE session_id = ?', [session.sessionId]); return row; }
  async function logCount(session) { const [[row]] = await pool.execute('SELECT COUNT(*) AS count FROM session_transfers WHERE session_id = ?', [session.sessionId]); return row.count; }
  async function open(auth, targetPort = port, tracked = true) {
    const socket = io(`http://127.0.0.1:${targetPort}`, { auth, forceNew: true, autoConnect: false, reconnectionDelay: 100, reconnectionDelayMax: 200 });
    if (tracked) sockets.push(socket);
    socket.on('sessions:state', state => states.set(socket, state));
    const connected = new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.connect(); await connected;
    await eventually(() => states.has(socket), 'Missing session snapshot');
    return socket;
  }
  const client = (machineId, index) => open({ role: 'client', machineId, ...(index === undefined ? {} : { token: accounts.customerTokens[index] }) });
  function remove(socket) { socket.disconnect(); states.delete(socket); sockets.splice(sockets.indexOf(socket), 1); }
  async function restart() {
    await server.close(); server = null; await pool.end(); pool = createPool(config); states.clear();
    server = await createNetControlServer({ pool: observedPool(), config }); await server.listen(port);
    await eventually(() => sockets.every(socket => socket.connected && states.has(socket)), 'Restart reconnect failed');
  }
  async function request(path, token) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: response.status, body: await response.json() };
  }
  try {
    accounts = await regressionAccounts(pool);
    for (const machineId of ids) await pool.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [machineId, 'Phase 3A fixture']);
    server = await createNetControlServer({ pool: observedPool(), config }); ({ port } = await server.listen(0));
    admin = await open({ role: 'admin', token: accounts.adminToken });
    source = await client(ids[0], 0);
    await client(ids[1], 1);
    aSession = (await start(ids[0], 0)).session; bSession = (await start(ids[1], 1)).session;
    assert.ok(aSession && bSession);
    // Higher ID than A, but the transferred active session must win the destination snapshot.
    const now = Date.now();
    await pool.execute("INSERT INTO sessions (machine_id, started_at, expires_at, status, ended_at) VALUES (?, ?, ?, 'ended', ?)", [ids[2], now - 20000, now + 20000, now - 1000]);

    await t.test('Customer không thể chuyển phiên hoặc giả Admin bằng payload; lịch sử chuyển chỉ Admin', async () => {
      const result = await move(aSession, ids[0], ids[2], source, { role: 'admin', adminUserId: '1' });
      assert.equal(result.code, 'FORBIDDEN'); assert.equal(await logCount(aSession), 0);
      assert.equal((await request('/api/admin/transfers')).status, 401);
      assert.equal((await request('/api/admin/transfers', accounts.customerTokens[0])).status, 403);
      assert.equal((await request('/api/admin/transfers?before=bad', accounts.adminToken)).status, 400);
    });

    await t.test('Từ chối máy trùng/không tồn tại/Offline/guest/sai Customer, không thay đổi phiên', async () => {
      const before = await saved(aSession);
      assert.equal((await move(aSession, ids[0], ids[0])).code, 'SAME_MACHINE');
      assert.equal((await move(aSession, ids[0], 'MISSING')).code, 'UNKNOWN_MACHINE');
      assert.equal((await move(aSession, ids[0], ids[3])).code, 'DESTINATION_OFFLINE');
      const guest = await client(ids[2]);
      assert.equal((await move(aSession, ids[0], ids[2])).code, 'CUSTOMER_NOT_PRESENT');
      const wrong = await client(ids[2], 1);
      assert.equal((await move(aSession, ids[0], ids[2])).code, 'CUSTOMER_NOT_PRESENT');
      remove(guest); remove(wrong);
      assert.deepEqual(await saved(aSession), before); assert.equal(await logCount(aSession), 0);
    });

    await t.test('Máy bận bị từ chối dù đúng Customer đã login; unique DB chặn UPDATE độc lập', async () => {
      const before = await saved(aSession);
      const loggedIn = await client(ids[1], 0);
      assert.equal((await move(aSession, ids[0], ids[1])).code, 'DESTINATION_BUSY');
      await assert.rejects(pool.execute('UPDATE sessions SET machine_id = ? WHERE session_id = ?', [ids[1], aSession.sessionId]), error => error.code === 'ER_DUP_ENTRY');
      assert.deepEqual(await saved(aSession), before); remove(loggedIn);
    });

    await t.test('Chuyển nguồn sang máy rảnh: giữ ID/User/start/deadline/gói/giá; log Admin đúng', async () => {
      destination = await client(ids[2], 0);
      const result = await move(aSession, ids[0], ids[2], admin, { priceVnd: 1, expiresAt: 1, userId: accounts.customers[1].userId, adminUserId: accounts.customers[1].userId });
      assert.equal(result.ok, true); assert.deepEqual(result.session, { ...aSession, machineId: ids[2] });
      // Independent Socket.IO peers may observe the same committed update on
      // different ticks. Wait for all asserted projections, not only the target.
      await eventually(() => current(destination, ids[2])?.sessionId === aSession.sessionId && current(admin, ids[2])?.sessionId === aSession.sessionId && current(source, ids[0]) === null && current(admin, ids[0]) === null, 'Peers did not receive the committed transfer projection');
      assert.deepEqual(current(destination, ids[2]), result.session);
      assert.equal(current(source, ids[0]), null); assert.equal(current(admin, ids[0]), null);
      assert.equal(current(admin, ids[1]).sessionId, bSession.sessionId);
      const [[logged]] = await pool.execute('SELECT from_machine_id AS source, to_machine_id AS destination, admin_user_id AS admin FROM session_transfers WHERE session_id = ?', [aSession.sessionId]);
      const identity = await request('/api/auth/me', accounts.adminToken);
      assert.equal(String(logged.admin), identity.body.user.userId); assert.equal(logged.source, ids[0]); assert.equal(logged.destination, ids[2]);
    });

    await t.test('Client nguồn sync/reconnect không nhận lại phiên; lịch sử không nhân đôi Session', async () => {
      source.disconnect(); states.delete(source); source.connect();
      await eventually(() => source.connected && states.has(source), 'Source reconnect failed');
      assert.equal(current(source, ids[0]), null);
      const snapshot = await source.timeout(5000).emitWithAck('sessions:sync'); assert.equal(snapshot.sessions[ids[0]], null);
      const history = await request('/api/history', accounts.customerTokens[0]);
      assert.equal(history.body.sessions.length, 1); assert.equal(history.body.sessions[0].machineId, ids[2]);
      assert.equal(history.body.sessions[0].sessionId, aSession.sessionId);
    });

    await t.test('Hai yêu cầu cùng nguồn: một chuyển, một SOURCE_CHANGED, chỉ một log mới', async () => {
      const otherAdmin = await open({ role: 'admin', token: accounts.adminToken });
      const results = await Promise.all([move(aSession, ids[2], ids[0]), move(aSession, ids[2], ids[0], otherAdmin)]);
      assert.equal(results.filter(result => result.ok).length, 1); assert.equal(results.filter(result => result.code === 'SOURCE_CHANGED').length, 1);
      assert.equal(await logCount(aSession), 2); assert.equal((await saved(aSession)).machine_id, ids[0]);
    });

    await t.test('Log INSERT lỗi sau UPDATE: rollback toàn bộ máy và lịch sử, giữ snapshot', async () => {
      const before = await saved(aSession); const count = await logCount(aSession);
      failLog = true; updatedBeforeFailure = false;
      const result = await move(aSession, ids[0], ids[2]);
      assert.equal(updatedBeforeFailure, true); assert.equal(failLog, false); assert.equal(result.code, 'DATABASE_UNAVAILABLE');
      assert.deepEqual(await saved(aSession), before); assert.equal(await logCount(aSession), count);
      assert.equal(current(admin, ids[0]).sessionId, aSession.sessionId);
    });

    await t.test('Customer rời máy đích trong transaction: rollback UPDATE và log', async () => {
      const before = await saved(aSession); const count = await logCount(aSession);
      afterLog = async () => { remove(destination); await eventually(() => !server.io.sockets.sockets.size || ![...server.io.sockets.sockets.values()].some(socket => socket.data.machineId === ids[2]), 'Destination remained connected'); };
      const result = await move(aSession, ids[0], ids[2]);
      assert.equal(afterLog, null); assert.equal(result.code, 'DESTINATION_OFFLINE');
      assert.deepEqual(await saved(aSession), before); assert.equal(await logCount(aSession), count);
      destination = await client(ids[2], 0);
    });

    await t.test('Restart sau chuyển giữ đúng máy/ID/deadline/giá và Client cũ không có quyền phiên', async () => {
      assert.equal((await move(aSession, ids[0], ids[2])).ok, true);
      const before = await saved(aSession); await restart(); assert.deepEqual(await saved(aSession), before);
      assert.deepEqual(current(destination, ids[2]), { ...aSession, machineId: ids[2] });
      assert.equal(current(source, ids[0]), null); assert.equal(await logCount(aSession), 3);
    });

    await t.test('Đọc sau commit lỗi: cache thu hồi máy cũ ngay, sync không hồi sinh và recovery không tạo log trùng', async () => {
      failSnapshot = true;
      const result = await move(aSession, ids[2], ids[0]);
      assert.equal(result.code, 'DATABASE_UNAVAILABLE'); assert.equal(failSnapshot, false);
      assert.equal((await saved(aSession)).machine_id, ids[0]);
      await eventually(() => states.get(destination)?.verified === false && current(source, ids[0])?.sessionId === aSession.sessionId && current(destination, ids[2]) === null, 'Committed move must revoke old cached session and publish as unverified');
      const stale = await destination.timeout(5000).emitWithAck('sessions:sync');
      assert.equal(stale.code, 'DATABASE_UNAVAILABLE');
      assert.equal(stale.sessions, undefined);
      const revision = states.get(admin).revision;
      await eventually(() => states.get(admin).revision > revision && states.get(destination)?.verified === true, 'Snapshot recovery did not publish', 8000);
      const recovered = (await destination.timeout(5000).emitWithAck('sessions:sync')).sessions[ids[2]];
      assert.notEqual(recovered?.sessionId, aSession.sessionId, 'The moved session cannot be resurrected at its old machine');
      assert.notEqual(recovered?.status, 'active', 'An older terminal snapshot is allowed, an active one is not');
      assert.equal((await move(aSession, ids[2], ids[0])).code, 'SOURCE_CHANGED'); assert.equal(await logCount(aSession), 4);
      assert.equal((await move(aSession, ids[0], ids[2])).ok, true);
    });

    await t.test('Kết thúc sau chuyển hiển thị đúng phiên dù máy đích có lịch sử ID lớn hơn', async () => {
      const result = await end(aSession); assert.equal(result.ok, true); assert.equal(result.session.priceVnd, aSession.priceVnd);
      await eventually(() => current(destination, ids[2])?.status === 'ended', 'Transferred session end not visible');
      assert.equal(current(destination, ids[2]).sessionId, aSession.sessionId);
      assert.equal((await move(aSession, ids[2], ids[0])).code, 'SESSION_INACTIVE');
    });

    await t.test('Hai manager/pool độc lập tranh máy đích: DB giữ đúng một active, không mất phiên', async () => {
      aSession = (await start(ids[0], 0)).session;
      const targetB = await client(ids[2], 1);
      const secondPool = createPool(config); let secondServer; const extra = [];
      try {
        secondServer = await createNetControlServer({ pool: secondPool, config }); const { port: secondPort } = await secondServer.listen(0);
        const secondAdmin = await open({ role: 'admin', token: accounts.adminToken }, secondPort, false); extra.push(secondAdmin);
        for (const index of [0, 1]) extra.push(await open({ role: 'client', machineId: ids[2], token: accounts.customerTokens[index] }, secondPort, false));
        const beforeA = await saved(aSession); const beforeB = await saved(bSession);
        const results = await Promise.all([move(aSession, ids[0], ids[2]), move(bSession, ids[1], ids[2], secondAdmin)]);
        assert.equal(results.filter(result => result.ok).length, 1); assert.equal(results.filter(result => result.code === 'DESTINATION_BUSY').length, 1);
        const [[{count}]] = await pool.execute("SELECT COUNT(*) AS count FROM sessions WHERE machine_id = ? AND status = 'active'", [ids[2]]); assert.equal(count, 1);
        const winner = results[0].ok ? aSession : bSession; const loser = results[0].ok ? bSession : aSession;
        assert.equal((await saved(winner)).machine_id, ids[2]);
        assert.deepEqual(await saved(loser), results[0].ok ? beforeB : beforeA);
        assert.equal(await logCount(winner), 1); assert.equal(await logCount(loser), 0);
        assert.equal((await saved(winner)).expires_at, winner.expiresAt); assert.equal((await saved(winner)).price_vnd, winner.priceVnd);
      } finally { for (const socket of extra) socket.disconnect(); if (secondServer) await secondServer.close(); await secondPool.end(); remove(targetB); }
      // First manager refreshes from DB; do not build a distributed presence/reconnect system.
      await restart(); await end(aSession); await end(bSession);
    });

    await t.test('Từ chối phiên legacy và hết hạn; timer sau chuyển vẫn kết thúc đúng deadline/giá', async () => {
      const now = Date.now();
      const [legacy] = await pool.execute('INSERT INTO sessions (machine_id, started_at, expires_at) VALUES (?, ?, ?)', [ids[3], now, now + 60000]);
      const legacySession = { sessionId: String(legacy.insertId) };
      assert.equal((await move(legacySession, ids[3], ids[2])).code, 'LEGACY_SESSION'); await end(legacySession);
      await client(ids[3], 2); await client(ids[2], 2);
      const started = await start(ids[3], 2); assert.equal(started.ok, true);
      const deadline = Date.now() + 2000;
      await pool.execute('UPDATE sessions SET expires_at = ? WHERE session_id = ?', [deadline, started.session.sessionId]);
      await restart(); const short = current(admin, ids[3]);
      assert.equal((await move(short, ids[3], ids[2])).ok, true);
      await eventually(() => current(admin, ids[2])?.status === 'expired', 'Transferred timer did not expire');
      assert.equal(current(admin, ids[2]).sessionId, short.sessionId); assert.equal(current(admin, ids[2]).endedAt, deadline);
      assert.equal(current(admin, ids[2]).priceVnd, short.priceVnd);
      assert.equal((await move(short, ids[2], ids[3])).code, 'SESSION_INACTIVE'); assert.equal(await logCount(short), 1);
    });
  } finally {
    for (const socket of sockets) socket.disconnect(); if (server) await server.close();
    for (const machineId of ids) await pool.execute('DELETE FROM session_transfers WHERE from_machine_id = ? OR to_machine_id = ?', [machineId, machineId]);
    for (const machineId of ids) { await pool.execute('DELETE FROM sessions WHERE machine_id = ?', [machineId]); await pool.execute('DELETE FROM machines WHERE machine_id = ?', [machineId]); }
    if (accounts) await accounts.cleanup(pool); await pool.end();
  }
});

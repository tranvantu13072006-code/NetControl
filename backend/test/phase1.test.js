import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { readConfig } from '../src/config.js';
import { createPool, readMachines } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';
import { regressionAccounts } from './helpers/accounts.js';

async function eventually(check, message, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (check()) return;
    await delay(25);
  }
  assert.fail(message);
}

function connect(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Timed out connecting test socket')), 6000);
    const ok = () => finish();
    const error = cause => finish(cause);
    function finish(cause) {
      clearTimeout(timer);
      socket.off('connect', ok);
      socket.off('connect_error', error);
      cause ? reject(cause) : resolve();
    }
    socket.once('connect', ok);
    socket.once('connect_error', error);
    socket.connect();
  });
}

test('Phase 1 — MariaDB thật và Client–Server', { timeout: 60000 }, async t => {
  const config = readConfig();
  const pool = createPool(config);
  let server;
  let poolEnded = false;
  let accounts;
  const sockets = [];
  let port;
  const observed = { state: null, count: 0 };
  let admin;
  const clients = new Map();
  const ids = ['PC-01', 'PC-02', 'PC-03'];
  const machine = id => observed.state?.machines.find(value => value.machineId === id);
  const createSocket = auth => {
    const socket = io(`http://127.0.0.1:${port}`, {
      auth: auth.role === 'admin' ? { ...auth, token: accounts.adminToken } : auth, autoConnect: false, forceNew: true,
      reconnectionDelay: 100, reconnectionDelayMax: 300,
    });
    sockets.push(socket);
    return socket;
  };

  try {
    accounts = await regressionAccounts(pool, 0);
    await t.test('MariaDB: version, database và ba máy được đọc bằng connection pool', async () => {
      const [[info]] = await pool.query('SELECT VERSION() AS version, DATABASE() AS databaseName');
      assert.match(info.version, /MariaDB/i);
      assert.equal(info.databaseName, process.env.NETCONTROL_EXPECTED_TEST_SCHEMA ?? 'netcontrol_db');
      const machines = await readMachines(pool);
      for (const id of ids) assert.ok(machines.some(value => value.machineId === id));
    });

    await t.test('Backend khởi động; health và API máy phản ánh trạng thái ban đầu', async () => {
      server = await createNetControlServer({ pool, config });
      ({ port } = await server.listen(0));
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(health.status, 200);
      assert.equal((await health.json()).database, 'connected');
      const response = await fetch(`http://127.0.0.1:${port}/api/machines`, { headers: { Authorization: `Bearer ${accounts.adminToken}` } });
      assert.equal(response.status, 200);
      assert.ok((await response.json()).machines.every(value => value.status === 'offline' && value.connections === 0));
      admin = createSocket({ role: 'admin' });
      admin.on('machines:state', value => { observed.state = value; observed.count += 1; });
      await connect(admin);
      await eventually(() => observed.state !== null, 'Admin did not receive initial snapshot');
      assert.ok(observed.state.machines.every(value => value.status === 'offline'));
    });

    await t.test('Một Server nhận ba Client độc lập; Admin nhận trạng thái Online realtime', async () => {
      await Promise.all(ids.map(async machineId => {
        const socket = createSocket({ role: 'client', machineId });
        clients.set(machineId, socket);
        await connect(socket);
      }));
      await eventually(() => ids.every(id => machine(id)?.status === 'online'), 'Not all three machines became online');
      for (const id of ids) assert.equal(machine(id).connections, 1);
      const api = await (await fetch(`http://127.0.0.1:${port}/api/machines`, { headers: { Authorization: `Bearer ${accounts.adminToken}` } })).json();
      assert.ok(api.machines.filter(value => ids.includes(value.machineId)).every(value => value.status === 'online'));
    });

    await t.test('Admin mở sau Client và Admin reconnect đều nhận trạng thái hiện tại', async () => {
      const late = createSocket({ role: 'admin' });
      let state;
      late.on('machines:state', value => { state = value; });
      await connect(late);
      await eventually(() => state?.machines.filter(value => ids.includes(value.machineId)).every(value => value.status === 'online'), 'Late Admin snapshot missing');
      assert.equal(state.machines.find(value => value.machineId === 'PC-02').status, 'online');
      late.disconnect();
      state = null;
      await connect(late);
      await eventually(() => Boolean(state), 'Reconnected Admin snapshot missing');
      assert.ok(ids.every(id => state.machines.find(value => value.machineId === id).status === 'online'));
      late.disconnect();
    });

    await t.test('Ngắt PC-02: chỉ PC-02 Offline, PC-01 và PC-03 giữ Online', async () => {
      clients.get('PC-02').disconnect();
      await eventually(() => machine('PC-02')?.status === 'offline', 'PC-02 did not become offline');
      assert.equal(machine('PC-01').status, 'online');
      assert.equal(machine('PC-03').status, 'online');
    });

    await t.test('PC-02 reconnect và transport gián đoạn: đăng ký lại đúng, một sự kiện Online', async () => {
      const before = observed.count;
      await connect(clients.get('PC-02'));
      await eventually(() => machine('PC-02')?.status === 'online', 'PC-02 did not reconnect');
      await delay(80);
      assert.equal(observed.count - before, 1, 'Duplicate state listener/event after reconnect');
      let disconnected = false;
      clients.get('PC-02').once('disconnect', () => { disconnected = true; });
      clients.get('PC-02').io.engine.close();
      await eventually(() => disconnected, 'Transport close not observed');
      await eventually(() => clients.get('PC-02').connected && machine('PC-02')?.status === 'online', 'Automatic reconnect failed');
      assert.equal(machine('PC-02').connections, 1);
      assert.equal(machine('PC-01').status, 'online');
      assert.equal(machine('PC-03').status, 'online');
    });

    await t.test('Hai tab cùng machineId: ngắt socket cũ/mới không ghi đè kết nối còn lại', async () => {
      const duplicate = createSocket({ role: 'client', machineId: 'PC-01' });
      await connect(duplicate);
      await eventually(() => machine('PC-01')?.connections === 2, 'Duplicate connection not counted');
      clients.get('PC-01').disconnect();
      await eventually(() => machine('PC-01')?.connections === 1, 'Old connection not removed');
      assert.equal(machine('PC-01').status, 'online');
      await connect(clients.get('PC-01'));
      await eventually(() => machine('PC-01')?.connections === 2, 'Old tab reconnect not counted');
      duplicate.disconnect();
      await eventually(() => machine('PC-01')?.connections === 1, 'New connection not removed');
      assert.equal(machine('PC-01').status, 'online');
    });

    await t.test('Từ chối machineId/vai trò không hợp lệ, không ảnh hưởng máy khác', async () => {
      const revision = observed.state.revision;
      for (const auth of [{ role: 'client', machineId: 'PC-99' }, { role: 'client' }, { role: 'invalid' }]) {
        const rejected = createSocket(auth);
        await assert.rejects(connect(rejected), error => Boolean(error.data?.code));
        rejected.disconnect();
      }
      assert.equal(observed.state.revision, revision);
      assert.ok(ids.every(id => machine(id)?.status === 'online'));
    });

    await t.test('Dừng và khởi động lại Backend: Client mất kết nối, tự reconnect; Admin khôi phục snapshot', async () => {
      let adminDisconnected = false;
      const disconnected = new Set();
      admin.once('disconnect', () => { adminDisconnected = true; });
      for (const id of ids) clients.get(id).once('disconnect', () => disconnected.add(id));
      await server.close();
      server = null;
      await eventually(() => adminDisconnected && disconnected.size === 3, 'Clients/Admin did not observe Backend stop');
      assert.ok(ids.every(id => !clients.get(id).connected));
      observed.state = null;
      server = await createNetControlServer({ pool, config });
      await server.listen(port);
      await eventually(() => admin.connected && ids.every(id => clients.get(id).connected && machine(id)?.status === 'online'), 'Clients/Admin did not recover after Backend restart');
      assert.ok(ids.every(id => machine(id).connections === 1));
      assert.equal(admin.listeners('machines:state').length, 1);
    });

    await t.test('Health trả 503 khi pool mất khả năng truy vấn, không báo thành công giả', async () => {
      await accounts.cleanup();
      accounts = null;
      await pool.end();
      poolEnded = true;
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).database, 'unavailable');
    });
  } finally {
    for (const socket of sockets) socket.disconnect();
    if (server) await server.close();
    if (!poolEnded) {
      if (accounts) await accounts.cleanup();
      await pool.end();
    }
  }
});

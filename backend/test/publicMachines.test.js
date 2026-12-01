import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { io as socketClient } from 'socket.io-client';
import { createNetControlServer } from '../src/server.js';

test('Public workstation API exposes only registered IDs and live transport presence', async t => {
  const registered = [{ machineId: 'PC-02', displayName: 'Private fixture label' }, { machineId: 'PC-30', displayName: 'Private fixture label 2' }];
  const pool = {
    async execute(sql) {
      if (sql.includes('FROM machines')) return [registered];
      if (sql.startsWith('UPDATE sessions')) return [{ affectedRows: 0 }];
      if (sql.includes('session_extensions')) return [[]];
      if (sql === 'SELECT 1') return [[{}]];
      throw new Error('Unexpected SQL in fixture');
    },
    async query(sql) { return sql.includes('MIN(expires_at)') ? [[{ deadline: null }]] : [[]]; },
  };
  const netcontrol = await createNetControlServer({ pool, config: { host: '127.0.0.1', origins: [] }, paymentConfig: { mode: 'demo' } });
  t.after(() => netcontrol.close());
  const { port } = await netcontrol.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const read = async () => {
    const response = await fetch(`${url}/api/public/machines`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const snapshot = await response.json();
    assert.deepEqual(Object.keys(snapshot).sort(), ['machines', 'observedAt']);
    assert.ok(Number.isFinite(snapshot.observedAt));
    return snapshot.machines;
  };
  const offline = [{ machineId: 'PC-02', status: 'offline' }, { machineId: 'PC-30', status: 'offline' }];
  assert.deepEqual(await read(), offline);
  assert.equal((await fetch(`${url}/api/machines`)).status, 401);
  assert.equal((await fetch(`${url}/api/orders/201`)).status, 401);
  const guest = socketClient(url, { auth: { role: 'client', machineId: 'PC-30' }, reconnection: false });
  const missing = socketClient(url, { auth: { role: 'client', machineId: 'PC-29' }, reconnection: false });
  try {
    const [denied] = await Promise.all([once(missing, 'connect_error'), once(guest, 'connect')]);
    assert.equal(denied[0].data.code, 'UNKNOWN_MACHINE');
    assert.deepEqual(await read(), [offline[0], { machineId: 'PC-30', status: 'online' }]);
    const [connected] = netcontrol.io.sockets.sockets.values();
    const disconnected = once(connected, 'disconnect');
    guest.disconnect();
    await disconnected;
    assert.deepEqual(await read(), offline);
  } finally { guest.close(); missing.close(); }
});

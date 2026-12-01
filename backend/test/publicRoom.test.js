import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { io as socketClient } from 'socket.io-client';
import { createNetControlServer } from '../src/server.js';

test('Public room SSE follows Socket.IO presence and DB verification without private data', async () => {
  const catalog = ['PC-01', 'PC-11', 'PC-21', 'technical'].map(machineId => ({ machineId, displayName: 'Private label' }));
  let rows = [{ machineId: 'PC-01', sessionId: '19', userId: '7', username: 'private-user', priceVnd: 5000, status: 'active', expiresAt: Date.now() + 60_000 }];
  let unavailable = false;
  let dbReads = 0;
  const pool = {
    async execute(sql) {
      if (sql.includes('FROM machines')) return [catalog];
      if (sql.includes('FROM auth_sessions')) return [[{ userId: 7, username:'private-user', role:'customer', expiresAt:Date.now() + 60000 }]];
      if (sql.startsWith('UPDATE sessions')) return [{ affectedRows: 0 }];
      if (sql.includes('session_extensions')) return [[]];
      if (sql === 'SELECT 1') {
        dbReads++;
        if (unavailable) throw new Error('Fixture database unavailable');
        return [[{}]];
      }
      throw new Error('Unexpected SQL');
    },
    async query(sql) { return sql.includes('MIN(expires_at)') ? [[{ deadline: null }]] : [rows]; },
  };
  const server = await createNetControlServer({ pool, config: { host: '127.0.0.1', origins: [] }, paymentConfig: { mode: 'demo' } });
  const { port } = await server.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const controller = new AbortController();
  const guests = [];
  async function connect(machineId, token) {
    const client = socketClient(url, { auth: { role: 'client', machineId, token }, reconnection: false });
    guests.push(client);
    await once(client, 'connect');
    return client;
  }
  try {
    const http = await fetch(`${url}/api/public/room`);
    const initial = await http.json();
    assert.equal(http.status, 200);
    assert.deepEqual(Object.keys(initial).sort(), ['machines', 'observedAt', 'verified']);
    assert.deepEqual(initial.machines, [
      { machineId: 'PC-01', zone: 'A', slot: 'A01', connection: 'offline', occupancy: 'active' },
      { machineId: 'PC-11', zone: 'B', slot: 'B01', connection: 'offline', occupancy: 'idle' },
      { machineId: 'PC-21', zone: 'C', slot: 'C01', connection: 'offline', occupancy: 'idle' },
    ]);
    assert.doesNotMatch(JSON.stringify(initial), /private-user|sessionId|priceVnd|displayName|technical/);
    const stream = await fetch(`${url}/api/public/room/events`, { signal: controller.signal });
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    async function readEvent() {
      while (true) {
        const index = buffer.indexOf('\n\n');
        if (index >= 0) {
          const event = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          if (event.startsWith('event: room\n')) return JSON.parse(event.split('\ndata: ')[1]);
        } else {
          const { value, done } = await reader.read();
          assert.ok(!done, 'Stream ended before snapshot');
          buffer += decoder.decode(value, { stream: true });
        }
      }
    }
    const next = () => {
      const timeout = setTimeout(() => controller.abort(), 4000);
      return readEvent().finally(() => clearTimeout(timeout));
    };
    assert.deepEqual((await next()).machines, initial.machines);
    const a = await connect('PC-01');
    assert.equal((await next()).machines[0].connection, 'browser');
    const b = await connect('PC-11', 'a'.repeat(43));
    const idle = (await next()).machines[1];
    assert.equal(idle.connection, 'online');
    assert.equal(idle.occupancy, 'idle');
    b.disconnect();
    assert.equal((await next()).machines[1].connection, 'offline');
    unavailable = true;
    a.disconnect();
    const stale = await next();
    assert.equal(stale.verified, false);
    assert.ok(stale.machines.every(machine => machine.connection === 'unknown' && machine.occupancy === 'unknown'));
    assert.equal((await fetch(`${url}/api/public/room`)).status, 503);
    unavailable = false;
    const again = await connect('PC-11');
    assert.equal((await next()).machines[1].connection, 'browser');
    assert.ok(dbReads <= 9, 'Verification is shared per publish, not per machine');
    again.disconnect();
  } finally {
    controller.abort();
    for (const guest of guests) guest.close();
    await server.close();
  }
});

test('Public room emits both sides of handoff and waits for Server-confirmed expiry', async () => {
  const { default: express } = await import('express');
  const { registerPublicRoom } = await import('../src/publicRoom.js');
  const app = express();
  const machines = { publicSnapshot: () => [{ machineId: 'PC-01', status: 'online' }, { machineId: 'PC-11', status: 'online' }] };
  let state = { serverNow: 100, sessions: { 'PC-01': { status: 'active', expiresAt: 200 } } };
  const room = registerPublicRoom(app, { machines, sessions: { snapshot: () => state, isHealthy: () => true }, checkDatabase: async () => {} });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const controller = new AbortController();
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/public/room/events`, { signal: controller.signal });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    async function occupancy() {
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        for (;;) {
          const match = buffer.match(/event: room\ndata: ([^\n]+)\n\n/);
          if (match) {
            buffer = buffer.slice(match.index + match[0].length);
            return JSON.parse(match[1]).machines.map(row => row.occupancy);
          }
          const { value, done } = await reader.read();
          assert.equal(done, false);
          buffer += decoder.decode(value, { stream: true });
        }
      } finally { clearTimeout(timeout); }
    }
    assert.deepEqual(await occupancy(), ['active', 'idle']);
    state = { ...state, sessions: { 'PC-11': state.sessions['PC-01'] } };
    room.schedule();
    assert.deepEqual(await occupancy(), ['idle', 'active']);
    state = { ...state, serverNow: 200 };
    room.schedule();
    assert.deepEqual(await occupancy(), ['idle', 'unknown']);
    state = { ...state, sessions: { 'PC-11': { status: 'expired', expiresAt: 200 } } };
    room.schedule();
    assert.deepEqual(await occupancy(), ['idle', 'idle']);
  } finally {
    controller.abort();
    room.close();
    await new Promise(resolve => server.close(resolve));
  }
});

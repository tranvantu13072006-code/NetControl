import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { io } from 'socket.io-client';
import { createUser } from '../src/auth.js';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';

const schema = process.env.NETCONTROL_HANDOFF_QA_SCHEMA;

test('MC-4B handoff outcomes and recovery on isolated MariaDB', { skip: !schema }, async t => {
  assert.match(schema, /^netcontrol_final_test$/);
  const config = readConfig();
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.db.host));
  assert.equal(process.env.PAYMENT_MODE, 'demo');
  const pool = createPool({ db: { ...config.db, database: schema } });
  const [[target]] = await pool.query('SELECT DATABASE() AS name');
  assert.equal(target.name, schema);
  const suffix = randomBytes(5).toString('hex');
  const password = randomBytes(24).toString('base64url');
  const sockets = new Set();
  const dropBefore = new Set(), dropAfter = new Set();
  let server, origin, failureId, afterOutcome;

  const scoped = {
    query: pool.query.bind(pool), execute: pool.execute.bind(pool),
    async getConnection() {
      const connection = await pool.getConnection();
      const execute = connection.execute.bind(connection);
      connection.execute = async (sql, params) => {
        if (sql.startsWith('UPDATE session_handoff_operations SET ')) {
          if (params[3] === failureId) throw new Error('QA controlled outcome write failure');
          if (params[0] === 'committed' && afterOutcome) {
            const fault = afterOutcome;
            afterOutcome = null;
            const result = await execute(sql, params);
            await fault();
            return result;
          }
        }
        return execute(sql, params);
      };
      return connection;
    },
  };
  async function boot(handoffOperations = true) {
    server = await createNetControlServer({ pool: scoped, config: { ...config, host: '127.0.0.1', handoffOperations },
      paymentConfig: { mode: 'demo' } });
    server.io.on('connection', socket => socket.use((packet, next) => {
      const [event, payload] = packet;
      if (event === 'session:transfer' && dropBefore.delete(payload?.operationId)) return;
      if (event === 'session:transfer' && dropAfter.delete(payload?.operationId)) packet[packet.length - 1] = () => {};
      next();
    }));
    const { port } = await server.listen(0, '127.0.0.1');
    assert.notEqual(port, 3000);
    origin = 'http://127.0.0.1:' + port;
  }
  async function request(path, { token, body, status = 200 } = {}) {
    const response = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(5000),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(response.status, status, path);
    return response.json();
  }
  async function account(label, role) {
    const username = 'mc4_' + label + '_' + suffix;
    await createUser(pool, { username, password }, role);
    return request('/api/auth/login', { body: { username, password, context: role } });
  }
  async function connect(role, token, machineId) {
    const socket = io(origin, { auth: { role, token, machineId }, reconnection: false, forceNew: true });
    sockets.add(socket);
    await Promise.race([once(socket, 'connect'), once(socket, 'connect_error').then(([error]) => Promise.reject(error)),
      wait(5000, null, { ref: false }).then(() => Promise.reject(new Error('QA connect deadline')))]);
    return socket;
  }
  const send = (socket, payload, ms = 4500) => socket.timeout(ms).emitWithAck('session:transfer', payload);
  const payload = (session, fromMachineId, toMachineId) => ({ operationId: randomUUID(), sessionId: session.sessionId, fromMachineId, toMachineId });
  const statusOf = (id, token, status) => request('/api/admin/handoff-operations/' + id, { token, status });
  const sessionRow = async id => (await pool.execute('SELECT machine_id AS machineId, expires_at AS expiresAt, price_vnd AS priceVnd, status FROM sessions WHERE session_id=?', [id]))[0][0];
  const transfers = async id => (await pool.execute('SELECT COUNT(*) AS total FROM session_transfers WHERE session_id=?',[id]))[0][0].total;
  async function eventually(read) {
    for (let i = 0; i < 50; i++) {
      if (await read()) return;
      await wait(35);
    }
    throw new Error('QA observation deadline');
  }

  try {
    await boot();
    const admin = await account('first', 'admin'), other = await account('second', 'admin'),
      customer = await account('owner', 'customer'), stranger = await account('stranger', 'customer');
    let a = await connect('admin', admin.token), b = await connect('admin', other.token);
    const source = 'PC-01', dest = 'PC-02', alternate = 'PC-03', wrong = 'PC-04', unavailable = 'PC-05';
    let sourceClient = await connect('client', customer.token, source);
    let destinationClient = await connect('client', customer.token, dest);
    await connect('client', customer.token, alternate);
    await connect('client', stranger.token, wrong);
    const [[pack]] = await pool.query('SELECT CAST(package_id AS CHAR) AS id FROM time_packages WHERE enabled=TRUE ORDER BY package_id LIMIT 1');
    async function start(machine = source, user = customer) {
      const reply = await a.timeout(4500).emitWithAck('session:start', { machineId: machine, userId: user.user.userId, packageId: pack.id });
      assert.equal(reply.ok, true, reply.code);
      return reply.session;
    }
    const end = session => a.timeout(4500).emitWithAck('session:end', { sessionId: session.sessionId });
    let session = await start();

    await t.test('an ACK lost before dispatch leaves no result and replay requires the same explicit operation', async () => {
      const command = payload(session, source, dest);
      dropBefore.add(command.operationId);
      await assert.rejects(() => send(a, command, 300));
      await statusOf(command.operationId, admin.token, 404);
      assert.equal((await sessionRow(session.sessionId)).machineId, source);
      assert.equal(await transfers(session.sessionId), 0);
      const first = await send(a, command);
      assert.equal(first.ok, true);
      assert.deepEqual((await statusOf(command.operationId, admin.token)).operation, first.operation);
      assert.equal(first.operation.result.session.expiresAt, session.expiresAt);
      assert.equal(first.operation.result.session.priceVnd, session.priceVnd);
      assert.equal(first.operation.result.session.sessionId, session.sessionId);
      assert.equal(await transfers(session.sessionId), 1);
      assert.equal((await end(session)).ok, true);
    });

    await t.test('double-click, two Admins and changed payload cannot produce a second move', async () => {
      session = await start();
      const action = payload(session, source, dest), competitor = payload(session, source, alternate);
      const replies = await Promise.all([send(a, action), send(a, action), send(b, competitor)]);
      const committed = replies.filter(reply => reply.ok);
      const final = await sessionRow(session.sessionId);
      assert.equal(await transfers(session.sessionId), 1);
      if (final.machineId === dest) {
        assert.equal(committed.length, 2);
        assert.deepEqual(replies[0].operation, replies[1].operation);
        assert.equal(replies[2].code, 'SOURCE_CHANGED');
      } else {
        assert.equal(final.machineId, alternate);
        assert.equal(committed.length, 1);
        assert.equal(replies[0].code, 'SOURCE_CHANGED');
        assert.deepEqual(replies[0].operation, replies[1].operation);
      }
      assert.equal((await send(a, { ...action, toMachineId: alternate })).code, 'HANDOFF_ID_CONFLICT');
      assert.equal(await transfers(session.sessionId), 1);
      await statusOf(action.operationId, other.token, 404);
      await statusOf(action.operationId, customer.token, 403);
      await statusOf(action.operationId, undefined, 401);
      await statusOf('invalid', admin.token, 400);
      assert.equal((await send(sourceClient, action)).code, 'FORBIDDEN');
      assert.equal((await end(session)).ok, true);
    });

    await t.test('lost post-commit ACK is recovered by the initiating Admin after Backend restart', async () => {
      session = await start();
      const command = payload(session, source, dest);
      dropAfter.add(command.operationId);
      await assert.rejects(() => send(a, command, 400));
      const beforeRestart = (await statusOf(command.operationId, admin.token)).operation;
      assert.equal(beforeRestart.status, 'committed');
      assert.equal(await transfers(session.sessionId), 1);
      sockets.forEach(socket => socket.disconnect());
      await server.close();
      await boot();
      a = await connect('admin', admin.token);
      b = await connect('admin', other.token);
      sourceClient = await connect('client', customer.token, source);
      destinationClient = await connect('client', customer.token, dest);
      await connect('client', customer.token, alternate);
      await connect('client', stranger.token, wrong);
      assert.deepEqual((await statusOf(command.operationId, admin.token)).operation, beforeRestart);
      assert.deepEqual((await send(a, command)).operation, beforeRestart);
      await statusOf(command.operationId, other.token, 404);
      assert.deepEqual(await sessionRow(session.sessionId), { machineId: dest, expiresAt: session.expiresAt, priceVnd: session.priceVnd, status: 'active' });
      assert.equal(await transfers(session.sessionId), 1);
      assert.equal((await end(session)).ok, true);
    });

    await t.test('disabling new handoffs preserves owner-only access to stored outcomes', async () => {
      session = await start();
      const command = payload(session, source, dest);
      const result = await send(a, command);
      assert.equal(result.ok, true);
      sockets.forEach(socket => socket.disconnect());
      await server.close();
      await boot(false);
      a = await connect('admin', admin.token);
      assert.deepEqual((await statusOf(command.operationId, admin.token)).operation, result.operation);
      await statusOf(command.operationId, other.token, 404);
      assert.equal((await send(a, payload(session, dest, source))).code, 'HANDOFF_UNAVAILABLE');
      assert.equal((await sessionRow(session.sessionId)).machineId, dest);
      assert.equal(await transfers(session.sessionId), 1);
      assert.equal((await end(session)).ok, true);
      a.disconnect();
      await server.close();
      await boot();
      a = await connect('admin', admin.token);
      sourceClient = await connect('client', customer.token, source);
      destinationClient = await connect('client', customer.token, dest);
      await connect('client', customer.token, alternate);
      await connect('client', stranger.token, wrong);
    });

    await t.test('ineligible destinations and ended sessions have durable rejection without changing the source', async () => {
      session = await start();
      const occupied = await start(wrong, stranger);
      for (const [machine, code] of [[unavailable, 'DESTINATION_OFFLINE'], [wrong, 'DESTINATION_BUSY'], ['PC-37', 'UNKNOWN_MACHINE']]) {
        const action = payload(session, source, machine);
        const denied = await send(a, action);
        assert.equal(denied.code, code);
        assert.equal((await statusOf(action.operationId, admin.token)).operation.status, 'rejected');
      }
      assert.equal((await end(occupied)).ok, true);
      const foreign = payload(session, source, wrong);
      assert.equal((await send(a, foreign)).code, 'CUSTOMER_NOT_PRESENT');
      assert.equal((await sessionRow(session.sessionId)).machineId, source);
      assert.equal(await transfers(session.sessionId), 0);
      assert.equal((await end(session)).ok, true);
      const ended = payload(session, source, dest);
      assert.equal((await send(a, ended)).code, 'SESSION_INACTIVE');
      assert.equal((await statusOf(ended.operationId, admin.token)).operation.result.code, 'SESSION_INACTIVE');
    });

    await t.test('rollback of transient DB failure and destination disconnect preserves ledger and session', async () => {
      session = await start();
      const action = payload(session, source, dest);
      failureId = action.operationId;
      assert.equal((await send(a, action)).code, 'DATABASE_UNAVAILABLE');
      failureId = undefined;
      await statusOf(action.operationId, admin.token, 404);
      assert.equal(await transfers(session.sessionId), 0);
      const socketId = destinationClient.id;
      afterOutcome = async () => {
        destinationClient.disconnect();
        await eventually(() => !server.io.sockets.sockets.has(socketId));
      };
      const rejected = await send(a, action);
      assert.equal(rejected.code, 'DESTINATION_OFFLINE');
      assert.equal((await statusOf(action.operationId, admin.token)).operation.result.code, 'DESTINATION_OFFLINE');
      assert.deepEqual(await sessionRow(session.sessionId), { machineId: source, expiresAt: session.expiresAt,
        priceVnd: session.priceVnd, status: 'active' });
      assert.equal(await transfers(session.sessionId), 0);
      assert.equal((await end(session)).ok, true);
    });
  } finally {
    sockets.forEach(socket => socket.disconnect());
    await server?.close();
    await pool.end();
  }
});


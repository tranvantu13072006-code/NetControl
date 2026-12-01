import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { io } from 'socket.io-client';
import { createUser } from '../src/auth.js';
import { readConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { createNetControlServer } from '../src/server.js';

const schema = process.env.NETCONTROL_NOTIFICATION_QA_SCHEMA;

test('NOTIFY-1 with isolated MariaDB: commit, replay, ownership, read state and work queues', { skip: !schema, timeout: 50000 }, async t => {
  assert.match(schema, /^netcontrol_final_test$/);
  const config = readConfig();
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.db.host));
  const pool = createPool({ db: { ...config.db, database: schema } });
  t.after(() => pool.end());
  const [[actual]] = await pool.query('SELECT DATABASE() AS name');
  assert.equal(actual.name, schema);
  const prefix = `n1_${randomUUID().slice(0, 8)}`;
  const machineId = `${prefix}-a`, otherMachineId = `${prefix}-b`;
  const password = randomUUID();
  const admin = await createUser(pool, { username: `${prefix}_admin`, password }, 'admin');
  const customer = await createUser(pool, { username: `${prefix}_a`, password }, 'customer');
  const other = await createUser(pool, { username: `${prefix}_b`, password }, 'customer');
  await pool.execute('INSERT INTO machines (machine_id,display_name) VALUES (?,?),(?,?)', [machineId, machineId, otherMachineId, otherMachineId]);
  const [[pack]] = await pool.query('SELECT CAST(package_id AS CHAR) AS id FROM time_packages WHERE enabled=TRUE ORDER BY package_id LIMIT 1');
  const [[product]] = await pool.query('SELECT CAST(product_id AS CHAR) AS id FROM products WHERE enabled=TRUE ORDER BY product_id LIMIT 1');
  let injectRollback = false, server, base;
  const sockets = new Set();
  const instrumented = {
    execute: pool.execute.bind(pool), query: pool.query.bind(pool),
    async getConnection() {
      const connection = await pool.getConnection();
      return {
        beginTransaction: connection.beginTransaction.bind(connection), commit: connection.commit.bind(connection),
        rollback: connection.rollback.bind(connection), release: connection.release.bind(connection),
        execute(sql, values) {
          if (injectRollback && sql.startsWith('INSERT INTO notifications') && values[2] === 'order.created') {
            injectRollback = false;
            throw new Error('QA rollback injection');
          }
          return connection.execute(sql, values);
        },
      };
    },
  };
  async function listen() {
    server = await createNetControlServer({ pool: instrumented, config: { ...config, host: '127.0.0.1' }, paymentConfig: { mode: 'demo', message: 'QA' } });
    base = `http://127.0.0.1:${(await server.listen(0)).port}`;
  }
  t.after(async () => { for (const socket of sockets) socket.disconnect(); await server?.close(); });
  await listen();
  async function request(path, token, body) {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(7000),
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  const login = async (user, role) => (await request('/api/auth/login', null, { username: user.username, password, context: role })).body.token;
  const adminToken = await login(admin, 'admin'), customerToken = await login(customer, 'customer'), otherToken = await login(other, 'customer');
  async function connect(token, role, id) {
    const socket = io(base, { auth: { token, role, machineId: id }, autoConnect: false, forceNew: true, reconnection: false });
    const events = [];
    const reads = [];
    socket.on('notification:new', item => events.push(item));
    socket.on('notification:read', item => reads.push(item));
    sockets.add(socket); socket.connect();
    await once(socket, 'connect', { signal: AbortSignal.timeout(6000) });
    return { socket, events, reads, command: (name, payload) => socket.timeout(6000).emitWithAck(name, payload) };
  }
  const manager = await connect(adminToken, 'admin'), secondTab = await connect(adminToken, 'admin');
  const buyer = await connect(customerToken, 'client', machineId), outsider = await connect(otherToken, 'client', otherMachineId);
  const history = async (token, filter = 'all') => (await request(`/api/notifications?filter=${filter}`, token)).body;
  const counts = async () => (await request('/api/admin/orders/work-queue', adminToken)).body;
  const start = await manager.command('session:start', { machineId, userId: customer.userId, packageId: pack.id });
  assert.equal(start.ok, true);
  const orderInput = { requestId: randomUUID(), items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'bank_transfer' };
  let order, extension;

  await t.test('Rollback sends no alert and successful creation emits once to both Admin tabs', async () => {
    const before = (await counts()).pending;
    injectRollback = true;
    assert.equal((await buyer.command('order:create', orderInput)).ok, false);
    assert.equal((await counts()).pending, before);
    assert.equal(manager.events.filter(row => row.type === 'order.created').length, 0);
    assert.equal((await history(adminToken)).notifications.some(row => row.type === 'order.created' && row.data.machineId === machineId), false);
    order = (await buyer.command('order:create', orderInput)).order;
    assert.ok(order);
    assert.equal((await buyer.command('order:create', orderInput)).order.orderId, order.orderId);
    const key = `order.created:${order.orderId}`;
    assert.equal(manager.events.filter(row => row.eventId === key).length, 1);
    assert.equal(secondTab.events.filter(row => row.eventId === key).length, 1);
    assert.equal(outsider.events.some(row => row.eventId === key), false);
    assert.equal((await counts()).pending, before + 1);
    const readPush = once(secondTab.socket, 'notification:read', { signal: AbortSignal.timeout(6000) });
    const reading = await request('/api/notifications/read', adminToken, { eventIds: [key] });
    assert.deepEqual(reading.body.eventIds, [key]);
    assert.deepEqual((await readPush)[0].eventIds, [key]);
    assert.equal(outsider.reads.length, 0);
    assert.ok((await history(adminToken)).notifications.find(row => row.eventId === key).readAt);
    assert.equal((await counts()).pending, before + 1);
    assert.ok((await history(adminToken, 'action')).notifications.some(row => row.eventId === key));
    assert.deepEqual((await request('/api/notifications/read', otherToken, { eventIds: [key] })).body.eventIds, []);
    assert.equal((await request('/api/notifications')).status, 401);
  });

  await t.test('Disconnected Admin recovers support and transfer report, while work stays pending', async () => {
    manager.socket.disconnect();
    const message = await buyer.command('message:send', { text: 'QA support alert', requestId: randomUUID() });
    assert.ok(message.ok);
    const reported = await buyer.command('order:report-transfer', { orderId: order.orderId });
    assert.equal(reported.order.paymentStatus, 'pending_confirmation');
    const reconnected = await connect(adminToken, 'admin');
    const inbox = await history(adminToken, 'unread');
    assert.ok(inbox.notifications.some(row => row.eventId === `support.request:${message.message.messageId}` && row.preview === 'QA support alert'));
    assert.ok(inbox.notifications.some(row => row.eventId === `order.transfer:${order.orderId}`));
    assert.equal(reconnected.events.some(row => row.type === 'support.request' || row.type === 'order.transfer'), false);
    const transferKey = `order.transfer:${order.orderId}`;
    await request('/api/notifications/read', adminToken, { eventIds: [transferKey] });
    const paymentAfterRead = await request(`/api/orders/${order.orderId}`, adminToken);
    assert.equal(paymentAfterRead.body.order.paymentStatus, 'pending_confirmation');
    assert.ok((await history(adminToken, 'action')).notifications.some(row => row.eventId === transferKey && row.readAt));
    const reply = await secondTab.command('message:send', { customerId: customer.userId, text: 'QA private reply', requestId: randomUUID() });
    const key = `support.reply:${reply.message.messageId}`;
    assert.equal(buyer.events.some(row => row.eventId === key), true);
    assert.equal(outsider.events.some(row => row.eventId === key), false);
    assert.equal((await history(otherToken)).notifications.some(row => row.eventId === key), false);
    assert.deepEqual((await request('/api/notifications/read', otherToken, { eventIds: [key] })).body.eventIds, []);
  });

  await t.test('Selected announcements persist for the originally eligible account only', async () => {
    const sent = await secondTab.command('announcement:send', { scope: 'selected', machineIds: [machineId], text: 'QA selected announcement', requestId: randomUUID() });
    const id = sent.announcement.announcementId;
    assert.equal((await request(`/api/notifications/announcements/${id}`, otherToken)).status, 404);
    assert.equal((await request(`/api/notifications/announcements/${id}`, customerToken)).body.text, 'QA selected announcement');
    assert.equal((await history(customerToken)).notifications.filter(row => row.eventId === `announcement.sent:${id}`).length, 1);
  });

  await t.test('Renewal changes the authoritative deadline only once and survives restart', async () => {
    extension = (await buyer.command('extension:create', { packageId: pack.id, requestId: randomUUID(), paymentMethod: 'cash' })).extension;
    assert.ok(extension);
    const [[before]] = await pool.execute('SELECT expires_at AS at FROM sessions WHERE session_id=?', [start.session.sessionId]);
    assert.equal(before.at, start.session.expiresAt);
    const key = `extension.created:${extension.extensionId}`;
    await request('/api/notifications/read', adminToken, { eventIds: [key] });
    assert.equal((await request(`/api/extensions/${extension.extensionId}`, adminToken)).body.extension.status, 'pending');
    assert.ok((await history(adminToken, 'action')).notifications.some(row => row.eventId === key && row.readAt));
    const pair = await Promise.all([1, 2].map(() => secondTab.command('extension:confirm', { extensionId: extension.extensionId, paymentChecked: true })));
    assert.ok(pair.every(item => item.ok));
    const [[after]] = await pool.execute('SELECT expires_at AS at FROM sessions WHERE session_id=?', [start.session.sessionId]);
    assert.equal(after.at, before.at + extension.durationMinutes * 60000);
    assert.equal(buyer.events.filter(row => row.eventId === `extension.confirmed:${extension.extensionId}`).length, 1);
    for (const socket of sockets) socket.disconnect();
    await server.close();
    await listen();
    assert.ok((await history(customerToken)).notifications.some(row => row.eventId === `extension.confirmed:${extension.extensionId}`));
    assert.ok((await history(adminToken)).notifications.find(row => row.eventId === `order.created:${order.orderId}`).readAt);
  });
});


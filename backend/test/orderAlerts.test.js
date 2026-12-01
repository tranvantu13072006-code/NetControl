import test from 'node:test';
import assert from 'node:assert/strict';
import { registerOrders } from '../src/orders.js';
import { AccessError } from '../src/auth.js';

const draft = { requestId: '11111111-1111-4111-8111-111111111111', paymentMethod: 'bank_transfer', items: [{ productId: '4', quantity: 2 }] };

function fixture({ failCommit = false, payment = { mode: 'demo' }, savedOrder = null, products = [{ productId:'4', name:'Trà', priceVnd:15000 }] } = {}) {
  const identities = { manager: { role: 'admin', userId: '1' }, buyer: { role: 'customer', userId: '2' }, other: { role: 'customer', userId: '3' } };
  const sockets = new Map(), routes = new Map(), timeline = [];
  let connect, persisted = savedOrder, persistedItems = savedOrder ? [{ orderId: savedOrder.orderId, ...draft.items[0] }] : [], persistedEvents = [], inserts = 0;
  const deadline = Date.now() + 60000;
  function database(state) {
    return async (sql, args) => {
      if (sql.includes('COUNT(CASE WHEN')) {
        assert.match(sql, /COUNT\(\*\) AS orders/);
        assert.match(sql, /WHERE \(o.status = 'pending'\) OR /);
        return [[{ pending: state.order ? '1' : '0', transfers: state.order?.paymentStatus === 'pending_confirmation' ? '1' : '0', preparing: '0', orders: state.order ? '1' : '0', renewals: '0' }]];
      }
      if (sql.includes('SELECT user_id FROM users')) return [[{ user_id: 2 }]];
      if (sql.includes('AND request_id =')) return [state.order ? [{ orderId: '21' }] : []];
      if (sql.includes('FROM sessions WHERE')) return [[{ sessionId: '12', machineId: 'PC-01', expiresAt: deadline }]];
      if (sql.includes('FROM products')) return [products.filter(item => args.includes(item.productId))];
      if (sql.startsWith('INSERT INTO orders ')) {
        inserts++;
        state.order = { orderId: '21', customerId: args[0], sessionId: args[1], username: 'fixture_buyer', machineAtOrder: args[2], totalVnd: args[4], createdAt: args[5], status: 'pending', paymentStatus: 'unpaid' };
        return [{ insertId: 21 }];
      }
      if (sql.startsWith('INSERT INTO order_items')) state.items.push({ orderId: args[0], productId: args[1], quantity: args[2] });
      else if (sql.startsWith('UPDATE orders SET payment_method=')) Object.assign(state.order, { paymentMethod: args[0], paymentReference: args[1], paymentMode: args[2], bankBin: args[3], bankName: args[4], accountNumber: args[5], accountName: args[6] });
      else if (sql.includes('FROM order_items')) return [state.items];
      else if (sql.includes('FROM order_payment_events')) return [state.events];
      else if (sql.includes('FROM auth_sessions')) return [[{ expiresAt: deadline }]];
      else if (sql.startsWith('INSERT INTO order_payment_events')) state.events.push({ orderId: args[0], eventType: args[2] });
      else if (sql.includes("SET payment_status='pending_confirmation'")) Object.assign(state.order, { paymentStatus: 'pending_confirmation', transferReportedAt: args[0] });
      else if (sql.includes('FROM orders') && sql.includes('WHERE order_id=')) return [state.order ? [{ ...state.order }] : []];
      else if (sql.includes('FROM orders o')) {
        if (sql.includes('ORDER BY o.order_id DESC')) assert.match(sql, /AND o.status = 'pending'/);
        return [state.order ? [{ ...state.order }] : []];
      } else assert.fail(sql);
      return [{}];
    };
  }
  const pool = {
    execute: (...args) => database({order:persisted, items:persistedItems, events:persistedEvents})(...args),
    async getConnection() {
      const state = structuredClone({order:persisted, items:persistedItems, events:persistedEvents});
      return { execute: database(state), async beginTransaction() {}, release() {},
        async commit() {
          if (failCommit) throw new Error('fixture commit failure');
          ({order:persisted, items:persistedItems, events:persistedEvents} = state);
          timeline.push('commit');
        },
        async rollback() { timeline.push('rollback'); },
      };
    },
  };
  registerOrders({ get: (path, guard, handler) => routes.set(path, { guard, handler }) },
    { on: (_name, callback) => { connect = callback; }, sockets: { sockets } }, pool,
    { middleware: role => role, authenticate: async token => {
      if (!identities[token]) throw new AccessError(401, 'UNAUTHENTICATED', 'Expired fixture');
      return identities[token];
    } }, () => {}, payment);
  function client(token, role = token === 'manager' ? 'admin' : 'client') {
    const handlers = new Map(), received = [];
    const socket = { connected: true, data: { token, role, machineId: 'PC-01', user: identities[token] ?? identities.manager }, on: (event, handler) => handlers.set(event, handler),
      emit(event, payload) { timeline.push(event); received.push({ event, payload }); }, disconnect() { socket.connected = false; } };
    connect(socket);
    sockets.set(socket, socket);
    return { socket, received, send: (event, payload) => new Promise(resolve => handlers.get(event)(payload, resolve)) };
  }
  async function get(path, token, query = {}, params = {}) {
    const { guard, handler } = routes.get(path);
    if (guard && guard !== identities[token].role) throw new AccessError(403, 'FORBIDDEN', 'Fixture middleware');
    let output;
    await handler({ query, params, user: identities[token] }, { json: result => { output = result; } });
    return output;
  }
  return { client, get, timeline, inserts: () => inserts };
}

test('Order alerts publish after commit, only to authenticated Admin sockets and once per transition', async () => {
  const f = fixture();
  const admin = f.client('manager'), customer = f.client('buyer'), other = f.client('other', 'admin');
  const expired = f.client('expired', 'admin');
  const first = await customer.send('order:create', draft);
  assert.equal(first.order.totalVnd, 30000);
  assert.equal(first.order.paymentStatus, 'unpaid');
  assert.equal(first.order.qrUrl, null);
  assert.match(first.order.paymentReference, /^NCORD[0-9A-F]{20}$/);
  assert.equal(f.timeline[0], 'commit');
  const alerts = () => admin.received.filter(row => row.event === 'order:alert').map(row => row.payload);
  assert.deepEqual(alerts(), [{ kind: 'created', orderId: '21', username: 'fixture_buyer', machineId: 'PC-01', totalVnd: 30000,
    itemCount: 2, createdAt: first.order.createdAt, occurredAt: first.order.createdAt, demo: true }]);
  assert.equal((await customer.send('order:create', draft)).order.orderId, first.order.orderId);
  assert.equal(f.inserts(), 1);
  for (let i = 0; i < 2; i++) {
    const reported = await customer.send('order:report-transfer', { orderId: '21' });
    assert.equal(reported.order.status, 'pending');
    assert.equal(reported.order.paymentStatus, 'pending_confirmation');
  }
  assert.deepEqual(alerts().map(row => row.kind), ['created', 'transfer_reported']);
  assert.ok(customer.received.every(row => row.event === 'order:changed'));
  assert.deepEqual(other.received, []);
  assert.deepEqual(expired.received, []);
  assert.equal(expired.socket.connected, false);
});

test('Multi-item LIVE order uses exactly 15000 VND, survives price changes and rejects foreign readers', async () => {
  const payment = { mode:'live', bankBin:'970422', bankName:'Fixture Bank', accountNumber:'TESTACCOUNT', accountName:'TEST RECEIVER' };
  const products = [{productId:'4',name:'Fixture food',priceVnd:10000},{productId:'5',name:'Fixture drink',priceVnd:5000}];
  const basket = {...draft,items:products.map(({productId})=>({productId,quantity:1}))};
  const f = fixture({ payment, products });
  const buyer = f.client('buyer');
  for (const extra of [{paymentMode:'live'}, {accountNumber:'FORGED'}, {paymentReference:'FORGED'}]) {
    assert.equal((await buyer.send('order:create', {...basket,...extra})).code,'INVALID_PAYLOAD');
  }
  const first = (await buyer.send('order:create', basket)).order;
  assert.equal(new URL(first.qrUrl).searchParams.get('amount'),'15000');
  products[0].priceVnd=8000;
  payment.accountNumber='OTHERFIXTURE';
  const retry = (await buyer.send('order:create', basket)).order;
  assert.equal(retry.qrUrl,first.qrUrl);
  assert.equal(f.inserts(),1);
  const secondFixture = fixture({ payment, products });
  const second=(await secondFixture.client('buyer').send('order:create',{...basket,requestId:'22222222-2222-4222-8222-222222222222'})).order;
  assert.notEqual(first.paymentReference,second.paymentReference);
  assert.equal(second.accountNumber,'OTHERFIXTURE');
  assert.equal(new URL(second.qrUrl).searchParams.get('amount'),'13000');
  await assert.rejects(f.get('/api/orders/:orderId','other',{}, {orderId:first.orderId}),{code:'ORDER_NOT_FOUND'});
  assert.equal((await f.get('/api/orders/:orderId','buyer',{}, {orderId:first.orderId})).order.qrUrl,first.qrUrl);
});

test('Failed commit rolls back order and emits neither success event', async () => {
  const f = fixture({ failCommit: true });
  const admin = f.client('manager'), customer = f.client('buyer');
  const result = await customer.send('order:create', draft);
  assert.equal(result.code, 'DATABASE_UNAVAILABLE');
  assert.deepEqual(f.timeline, ['rollback']);
  assert.deepEqual(admin.received, []);
  assert.deepEqual(customer.received, []);
  assert.deepEqual((await f.get('/api/orders', 'manager', {queue:'pending'})).orders, []);
});

test('Reconnected Admin fetches missed orders; queue totals deduplicate overlapping work', async () => {
  const f = fixture();
  const before = f.client('manager'), customer = f.client('buyer');
  before.socket.disconnect();
  await customer.send('order:create', draft);
  await customer.send('order:report-transfer', { orderId: '21' });
  const after = f.client('manager');
  assert.deepEqual(before.received, []);
  assert.deepEqual(after.received, []);
  assert.deepEqual(await f.get('/api/admin/orders/work-queue', 'manager'), { pending: 1, transfers: 1, preparing: 0, orders: 1, renewals: 0 });
  assert.equal((await f.get('/api/orders', 'manager', {queue:'pending'})).orders[0].orderId, '21');
  await assert.rejects(f.get('/api/admin/orders/work-queue', 'buyer'), { code: 'FORBIDDEN' });
  await assert.rejects(f.get('/api/orders', 'buyer', {queue:'pending'}), { code: 'FORBIDDEN' });
  await assert.rejects(f.get('/api/orders', 'manager', {queue:'bad'}), { code: 'INVALID_FILTER' });
});

test('LIVE order creation uses Server pricing; retry preserves the stored QR and older DEMO orders stay DEMO', async () => {
  const payment = { mode: 'live', bankBin: '970422', bankName: 'Fixture Bank', accountNumber: 'TESTACCOUNT', accountName: 'TEST RECEIVER' };
  const f = fixture({ payment });
  const buyer = f.client('buyer');
  assert.equal((await buyer.send('order:create', { ...draft, totalVnd: 1 })).code, 'INVALID_PAYLOAD');
  const first = (await buyer.send('order:create', draft)).order;
  assert.equal(first.paymentStatus, 'unpaid');
  const url = new URL(first.qrUrl);
  assert.equal(url.searchParams.get('amount'), '30000');
  assert.equal(url.searchParams.get('addInfo'), first.paymentReference);
  const repeat = (await buyer.send('order:create', draft)).order;
  assert.equal(repeat.qrUrl, first.qrUrl);
  assert.equal(f.inserts(), 1);

  const old = fixture({ payment, savedOrder: { ...first, paymentMode: 'demo', bankBin: null, bankName: null, accountNumber: null, accountName: null } });
  assert.equal((await old.get('/api/orders', 'manager', {queue:'pending'})).orders[0].qrUrl, null);
  const saved = (await old.client('buyer').send('order:create', draft)).order;
  assert.equal(saved.paymentMode, 'demo');
  assert.equal(saved.qrUrl, null);
  assert.equal(old.inserts(), 0);
});

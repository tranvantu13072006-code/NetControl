import test from 'node:test';
import assert from 'node:assert/strict';
import { registerOrders } from '../src/orders.js';
import { registerExtensions } from '../src/extensions.js';
import { registerFinance } from '../src/finance.js';
import { loadPaymentConfig, orderQrFor, qrFor, storedQrUrl } from '../src/vietqr.js';

const now = Date.now();
const admin = { userId: '1', role: 'admin' };
const customer = { userId: '2', role: 'customer' };

function fixtureHandlers() {
  const callbacks = [];
  const users = new Map(), routes = new Map(), sockets = new Map();
  return {
    app: { get: (path, _guard, handler) => routes.set(path, handler) }, auth: { middleware() {}, authenticate: async token => users.get(token) },
    io: { on: (_, callback) => callbacks.push(callback), sockets: { sockets } },
    async get(path, user, params = {}, query = {}) {
      let result;
      await routes.get(path)({ user, params, query }, { json: value => { result = value; } });
      return result;
    },
    socket(user, connected = true) {
      const actions = new Map(), received = [];
      users.set(user.userId, user);
      const socket = {
        data: { token: user.userId, user, role: user.role === 'admin' ? 'admin' : 'client', machineId: 'PC-01' },
        connected, on: (name, cb) => actions.set(name, cb), disconnect() { this.connected = false; },
        emit(name, payload) { received.push({ name, payload }); },
      };
      sockets.set(socket, socket);
      callbacks.forEach(callback => callback(socket));
      return Object.assign((name, payload) => new Promise(resolve => actions.get(name)(payload, resolve)), { received, socket });
    },
  };
}

function orderPool(row) {
  const events = [];
  let transactions = 0;
  const execute = async (sql, args) => {
    if (sql.includes('FROM auth_sessions')) return [[{ expiresAt: now + 60000 }]];
    if (sql.includes('FROM orders WHERE order_id=')) return [[{ ...row }]];
    if (sql.includes('WHERE o.order_id =')) return [[{ ...row }]];
    if (sql.includes('FROM order_items')) return [[]];
    if (sql.includes('FROM order_payment_events')) return [events];
    if (sql.includes("SET payment_status='pending_confirmation'")) row.paymentStatus = 'pending_confirmation';
    else if (sql.includes("payment_status='paid'")) Object.assign(row, { paymentStatus: 'paid', paidAt: args[1] });
    else if (sql.startsWith('INSERT INTO order_payment_events')) events.push({
      orderId: args[0], eventType: args[2], amountVnd: args[4], eventId: events.length + 1,
    });
    else assert.fail(sql);
    return [{}];
  };
  return {
    events, execute, get transactions() { return transactions; },
    async getConnection() { return { execute, beginTransaction: async () => { transactions++; }, commit: async () => {}, rollback: async () => {}, release() {} }; },
  };
}

test('LIVE order report stays pending, only Admin may confirm, and repeats preserve one event per action', async () => {
  const row = { orderId: '10', customerId: '2', status: 'delivered', totalVnd: 32000,
    paymentMode: 'live', paymentMethod: 'bank_transfer', paymentStatus: 'unpaid',
    bankBin: '970422', accountNumber: 'TESTACCOUNT', accountName: 'TEST RECEIVER', paymentReference: 'NCORD' + 'A'.repeat(20) };
  const pool = orderPool(row);
  const harness = fixtureHandlers();
  registerOrders(harness.app, harness.io, pool, harness.auth, () => {});
  const buyer = harness.socket(customer), manager = harness.socket(admin);
  const report = { orderId: '10' }, confirm = { ...report, paymentMethod: 'bank_transfer', paymentChecked: true };
  assert.equal((await buyer('order:confirm-payment', confirm)).code, 'FORBIDDEN');
  assert.equal((await manager('order:confirm-payment', { ...confirm, paymentChecked: false })).code, 'PAYMENT_UNCHECKED');
  assert.equal(pool.transactions, 0);
  assert.equal((await buyer('order:report-transfer', { ...report, amount: 1 })).code, 'INVALID_PAYLOAD');
  for (let i = 0; i < 2; i++) {
    const pending = (await buyer('order:report-transfer', report)).order;
    assert.equal(pending.paymentStatus, 'pending_confirmation');
    assert.equal(pending.qrUrl, orderQrFor(row));
  }
  const paid = (await manager('order:confirm-payment', confirm)).order;
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(paid.qrUrl, null);
  assert.equal(paid.status, 'delivered');
  assert.equal((await manager('order:confirm-payment', confirm)).order.paidAt, paid.paidAt);
  assert.deepEqual(pool.events.map(event => [event.eventType, event.amountVnd]), [
    ['transfer_reported', 32000], ['payment_confirmed', 32000],
  ]);
});

test('LIVE renewal report is scoped, read-only and available after reconnect without exposing the current recipient config', async () => {
  const row = { extensionId:'22', customerId:'2', sessionId:'33', status:'pending', currentMachineId:'PC-01',
    expiresAt:now+60000, paymentMode:'live', paymentMethod:'bank_transfer', amountVnd:5000,
    transferReference:'NCEXT'+'C'.repeat(20), bankBin:'970422', accountNumber:'TESTACCOUNT', accountName:'TEST RECEIVER' };
  const pool = { async execute(sql) {
    if (sql.includes("status = 'pending' AND expires_at <=")) return [[]];
    assert.match(sql, /FROM session_extensions e/);
    return [[{ ...row }]];
  }, query:async()=>[[{deadline:null}]] };
  const payment = { mode:'live', message:'LIVE fixture', bankBin:row.bankBin, accountName:row.accountName, accountNumber:row.accountNumber };
  const f = fixtureHandlers();
  const service = await registerExtensions(f.app, f.io, pool, f.auth, () => {}, {}, payment);
  try {
    const manager = f.socket(admin), buyer = f.socket(customer), other = f.socket({role:'customer',userId:'3'});
    const original = structuredClone(row);
    assert.deepEqual(await f.get('/api/extensions/config',customer), {payment:{mode:'live',message:'LIVE fixture'}});
    assert.equal(new URL((await f.get('/api/extensions/:extensionId',customer,{extensionId:'22'})).extension.qrUrl).searchParams.get('amount'),'5000');
    await assert.rejects(f.get('/api/extensions/:extensionId',{role:'customer',userId:'3'},{extensionId:'22'}),{code:'EXTENSION_NOT_FOUND'});
    const payload={extensionId:'22'};
    assert.equal((await other('extension:report-transfer',payload)).code,'EXTENSION_NOT_FOUND');
    assert.equal((await manager('extension:report-transfer',payload)).code,'FORBIDDEN');
    assert.equal((await buyer('extension:report-transfer',{...payload,amount:1})).code,'INVALID_PAYLOAD');
    const [first,retry] = await Promise.all([buyer('extension:report-transfer',payload),buyer('extension:report-transfer',payload)]);
    assert.equal(first.extension.status,'pending');
    assert.ok(first.extension.transferReportedAt);
    assert.equal(first.extension.transferReportedAt,retry.extension.transferReportedAt);
    assert.deepEqual(manager.received,[{name:'extension:changed',payload:{extensionId:'22'}}]);
    assert.deepEqual(other.received,[]);
    buyer.socket.disconnect();
    assert.equal((await f.get('/api/extensions/:extensionId',customer,{extensionId:'22'})).extension.transferReportedAt,first.extension.transferReportedAt);
    assert.deepEqual(row,original);
    row.expiresAt = now - 1;
    assert.equal((await f.socket(customer)('extension:report-transfer',payload)).code,'EXTENSION_INELIGIBLE');
  } finally { await service.close(); }
});

test('Order confirmation rejects cancelled orders, invalid stored amounts, broken LIVE snapshots and disconnected Admins', async () => {
  const row = { orderId: '10', customerId: '2', status: 'cancelled', totalVnd: 15000,
    paymentMode: 'demo', paymentMethod: 'bank_transfer', paymentStatus: 'unpaid' };
  const pool = orderPool(row);
  const harness = fixtureHandlers();
  registerOrders(harness.app, harness.io, pool, harness.auth, () => {});
  const manager = harness.socket(admin);
  const confirm = { orderId: '10', paymentMethod: 'bank_transfer', paymentChecked: true };
  assert.equal((await manager('order:confirm-payment', confirm)).code, 'ORDER_CANCELLED');
  Object.assign(row, { status: 'accepted', totalVnd: 0 });
  assert.equal((await manager('order:confirm-payment', confirm)).code, 'INVALID_TOTAL');
  Object.assign(row, { totalVnd: 15000, paymentMode: 'live' });
  assert.equal((await manager('order:confirm-payment', confirm)).code, 'QR_CONFIGURATION');
  const disconnected = harness.socket(admin, false);
  assert.equal((await disconnected('order:confirm-payment', confirm)).code, 'UNAUTHENTICATED');
  assert.equal(row.paymentStatus, 'unpaid');
  assert.equal(pool.events.length, 0);
});

test('DEMO confirmation stays simulated and Finance reports a separate DEMO amount', async () => {
  const row = { orderId:'10', customerId:'2', status:'pending', totalVnd:15000, paymentMode:'demo',
    paymentMethod:'bank_transfer', paymentStatus:'unpaid', paymentReference:'NCORD'+'D'.repeat(20) };
  const f = fixtureHandlers();
  registerOrders(f.app, f.io, orderPool(row), f.auth, () => {});
  registerFinance(f.app, { async execute(sql) {
    assert.match(sql, /payment_status='paid' AND payment_mode='demo' THEN total_vnd/);
    const confirmed = row.paymentStatus === 'paid' ? row.totalVnd : 0;
    return [[{ kind:'food', confirmedVnd:String(confirmed), demoConfirmedVnd:String(row.paymentMode==='demo' ? confirmed : 0) }]];
  } }, f.auth);
  const buyer=f.socket(customer), manager=f.socket(admin);
  assert.equal((await buyer('order:report-transfer',{orderId:'10'})).order.qrUrl,null);
  assert.equal((await f.get('/api/admin/finance',admin)).food.demoConfirmedVnd,0);
  const confirmed = await manager('order:confirm-payment',{orderId:'10',paymentMethod:'bank_transfer',paymentChecked:true});
  assert.equal(confirmed.order.paymentMode,'demo');
  assert.equal(confirmed.order.qrUrl,null);
  assert.deepEqual((await f.get('/api/admin/finance',admin)).food,{confirmedVnd:15000,demoConfirmedVnd:15000});
});

test('LIVE renewal checks Admin and session eligibility, then applies the pending snapshot only once', async () => {
  const session = { sessionId: '20', userId: '2', status: 'ended', expiresAt: now + 60000 };
  const row = { extensionId: '30', sessionId: '20', customerId: '2', status: 'pending', currentMachineId: 'PC-01',
    expiresAt: now + 60000, paymentMode: 'live', paymentMethod: 'bank_transfer', amountVnd: 15000, durationMinutes: 30,
    bankBin: '970422', accountNumber: 'TESTACCOUNT', accountName: 'TEST RECEIVER', transferReference: 'NCEXT' + 'B'.repeat(20) };
  const execute = async (sql, args) => {
    if (sql.includes("status = 'pending' AND expires_at <=")) return [[]];
    if (sql.includes("role = 'admin'") || sql.includes("role = 'customer'")) return [[{}]];
    if (sql.startsWith('SELECT customer_user_id')) return [[{ customerId: '2', sessionId: '20' }]];
    if (sql.includes('FROM sessions s')) return [[{ ...session }]];
    if (sql.includes('FROM session_extensions e')) return [[{ ...row }]];
    if (sql.includes('FROM auth_sessions')) return [[{ expiresAt: now + 60000 }]];
    if (sql.startsWith('UPDATE sessions SET expires_at')) session.expiresAt = args[0];
    else if (sql.includes("SET status = 'confirmed'")) Object.assign(row, {
      status: 'confirmed', confirmedBy: args[1], appliedAt: args[2], originalSessionDeadline: args[3], newSessionDeadline: args[4],
    });
    else assert.fail(sql);
    return [{}];
  };
  const pool = { execute, query: async () => [[{ deadline: null }]] };
  const harness = fixtureHandlers();
  let lock = Promise.resolve();
  const sessions = { applyExtension(operation) {
    const queued = lock.then(() => operation({ execute }));
    lock = queued.catch(() => {});
    return queued;
  } };
  const service = await registerExtensions(harness.app, harness.io, pool, harness.auth, () => {}, sessions, { mode: 'demo' });
  try {
    const manager = harness.socket(admin), buyer = harness.socket(customer);
    const confirm = { extensionId: '30', paymentChecked: true };
    assert.equal((await buyer('extension:confirm', confirm)).code, 'FORBIDDEN');
    assert.equal((await manager('extension:confirm', { ...confirm, paymentChecked: false })).code, 'PAYMENT_UNCHECKED');
    assert.equal((await manager('extension:confirm', confirm)).code, 'EXTENSION_INELIGIBLE');
    session.status = 'active';
    row.amountVnd = 2.5;
    assert.equal((await manager('extension:confirm', confirm)).code, 'INVALID_PACKAGE');
    row.amountVnd = 15000;
    row.accountNumber = undefined;
    assert.equal((await manager('extension:confirm', confirm)).code, 'QR_CONFIGURATION');
    row.accountNumber = 'TESTACCOUNT';
    const deadline = session.expiresAt;
    const [first, duplicate] = await Promise.all([manager('extension:confirm', confirm), manager('extension:confirm', confirm)]);
    const paid = first.extension;
    assert.deepEqual(duplicate.extension, paid);
    assert.equal(paid.status, 'confirmed');
    assert.equal(paid.confirmedBy, admin.userId);
    assert.equal(paid.qrUrl, null);
    assert.equal(paid.newSessionDeadline, deadline + 1800000);
    assert.deepEqual((await manager('extension:confirm', confirm)).extension, paid);
    assert.equal(session.expiresAt, paid.newSessionDeadline);
  } finally { await service.close(); }
});

test('LIVE renewal creation snapshots Server pricing and preserves reference and mode on retry', async () => {
  const demoRequest = '11111111-1111-4111-8111-111111111111';
  const liveRequest = '22222222-2222-4222-8222-222222222222';
  const nextRequest = '33333333-3333-4333-8333-333333333333';
  const rows = new Map([[demoRequest, { requestId:demoRequest, extensionId:'1', customerId:'2', packageId:'4',
    paymentMode:'demo', paymentMethod:'bank_transfer', amountVnd:10000, transferReference:'NCEXT'+'D'.repeat(20),
    status:'pending', currentMachineId:'PC-01', expiresAt:now+60000 }]]);
  let packagePrice = 15000;
  const execute = async (sql, args) => {
    if (sql.includes("status = 'pending' AND expires_at <=")) return [[]];
    if (sql.includes("role = 'customer'")) return [[{}]];
    if (sql.includes('FROM session_extensions WHERE request_id')) return [[rows.get(args[0])]];
    if (sql.includes('FROM session_extensions e')) return [[...rows.values()].filter(row=>row.extensionId===args[1])];
    if (sql.includes('FROM sessions WHERE')) return [[{ sessionId:'12', machineId:'PC-01', expiresAt:now+60000 }]];
    if (sql.includes('FROM time_packages')) return [[{ name:'Fixture package', durationMinutes:30, amountVnd:packagePrice }]];
    if (sql.includes('FROM auth_sessions')) return [[{ expiresAt:now+60000 }]];
    if (sql.startsWith('INSERT INTO session_extensions')) {
      const [requestId,sessionId,customerId,packageId,packageName,durationMinutes,amountVnd,transferReference,paymentMode,bankBin,bankName,accountNumber,accountName,createdAt,expiresAt,paymentMethod] = args;
      const insertId = rows.size + 1;
      rows.set(requestId, { requestId, sessionId, customerId, packageId, packageName, durationMinutes, amountVnd, transferReference, paymentMode, bankBin, bankName,
        accountNumber, accountName, createdAt, expiresAt, paymentMethod, extensionId:String(insertId), status:'pending', currentMachineId:'PC-01' });
      return [{ insertId }];
    }
    assert.fail(sql);
  };
  const pool = { execute, query:async()=>[[{deadline:null}]], async getConnection() {
    return { execute, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {} };
  } };
  const f = fixtureHandlers();
  const payment = { mode:'live', bankBin:'970422', bankName:'Fixture Bank', accountNumber:'TESTACCOUNT', accountName:'TEST RECEIVER' };
  const service = await registerExtensions(f.app, f.io, pool, f.auth, () => {}, {}, payment);
  try {
    const send = f.socket(customer);
    const draft = { packageId:'4', requestId:liveRequest, paymentMethod:'bank_transfer' };
    assert.equal((await send('extension:create', { ...draft, amountVnd:1 })).code, 'INVALID_PAYLOAD');
    const first = (await send('extension:create', draft)).extension;
    assert.equal(first.status, 'pending');
    const url = new URL(first.qrUrl);
    assert.equal(url.searchParams.get('amount'), '15000');
    assert.equal(url.searchParams.get('addInfo'), first.transferReference);
    packagePrice = 20000;
    payment.accountNumber = 'OTHERFIXTURE';
    const retry = (await send('extension:create', draft)).extension;
    assert.deepEqual(retry, first);
    const old = (await send('extension:create', { ...draft, requestId:demoRequest })).extension;
    assert.equal(old.paymentMode, 'demo');
    assert.equal(old.qrUrl, null);
    const next = (await send('extension:create', { ...draft, requestId:nextRequest })).extension;
    assert.notEqual(first.transferReference, next.transferReference);
    assert.equal(next.accountNumber,'OTHERFIXTURE');
    assert.equal(new URL(next.qrUrl).searchParams.get('amount'), '20000');
    assert.equal(rows.size, 3);
  } finally { await service.close(); }
});

test('VietQR encodes each stored reference, rejects invalid amounts and isolates unreadable LIVE snapshots', async () => {
  const recipient = { paymentMode: 'live', bankBin: '970416', accountNumber: 'TESTACCOUNT', accountName: 'TEST RECEIVER' };
  const order = { ...recipient, totalVnd: 32000, paymentReference: 'NCORD' + 'A'.repeat(20) };
  const extension = { ...recipient, amountVnd: 15000, transferReference: 'NCEXT' + 'B'.repeat(20) };
  for (const [build, row, amount, reference] of [
    [orderQrFor, order, '32000', order.paymentReference],
    [qrFor, extension, '15000', extension.transferReference],
  ]) {
    const url = new URL(build(row));
    assert.equal(url.origin, 'https://img.vietqr.io');
    assert.equal(url.pathname, '/image/970416-TESTACCOUNT-compact2.svg');
    assert.equal(url.searchParams.get('amount'), amount);
    assert.equal(url.searchParams.get('addInfo'), reference);
    assert.equal(url.searchParams.get('accountName'), 'TEST RECEIVER');
    assert.equal(build({ ...row, paymentMode: 'demo' }), null);
    for (const invalidAmount of [-1, 0, 2.5, 2000000001]) {
      const invalid = { ...row, amountVnd: invalidAmount, totalVnd: invalidAmount };
      assert.equal(storedQrUrl(build, invalid), null);
      assert.throws(() => build(invalid), /INVALID_QR_SNAPSHOT/);
    }
    for (const accountNumber of [undefined, null, 123, '', 'AA/BB', 'A'.repeat(20)]) {
      assert.equal(storedQrUrl(build, { ...row, accountNumber }), null);
    }
  }
  assert.equal((await loadPaymentConfig({}, () => assert.fail('DEMO must not call the bank catalog'))).mode, 'demo');
  assert.equal((await loadPaymentConfig({
    PAYMENT_MODE: 'live', VIETQR_BANK_BIN: recipient.bankBin,
    VIETQR_ACCOUNT_NUMBER: recipient.accountNumber, VIETQR_ACCOUNT_NAME: recipient.accountName,
  }, async () => { throw new Error('offline'); })).mode, 'error');
});

test('LIVE configuration rejects incomplete, unsupported or malformed data and times out the real fetch path', async t => {
  const env = { PAYMENT_MODE: 'live', VIETQR_BANK_BIN: '970422', VIETQR_ACCOUNT_NUMBER: 'TESTACCOUNT', VIETQR_ACCOUNT_NAME: 'TEST RECEIVER' };
  const supported = { code: '00', data: [{ bin: '970422', name: 'Fixture Bank', transferSupported: 1 }] };
  for (const [key, value] of [['PAYMENT_MODE', 'production'], ['VIETQR_BANK_BIN', 'MB'], ['VIETQR_ACCOUNT_NUMBER', '1/2'], ['VIETQR_ACCOUNT_NAME', '']]) {
    const result = await loadPaymentConfig({ ...env, [key]: value }, () => assert.fail('Invalid settings should not reach the catalog'));
    assert.deepEqual(Object.keys(result), ['mode', 'message']);
    assert.equal(result.mode, 'error');
  }
  assert.equal((await loadPaymentConfig(env, async () => supported)).bankName, 'Fixture Bank');
  for (const invalid of [{ code: '00', data: [{ ...supported.data[0], transferSupported: 0 }] }, { code: '00', data: {} }, { code: '00', data: [{ ...supported.data[0], name: '' }] }]) {
    assert.equal((await loadPaymentConfig(env, async () => invalid)).mode, 'error');
  }
  let signal;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.vietqr.io/v2/banks');
    signal = options.signal;
    return new Promise((resolve, reject) => {
      const keepAlive = setTimeout(() => reject(new Error('fixture safety timeout')), 5000);
      signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(signal.reason); }, { once: true });
    });
  });
  const timedOut = await loadPaymentConfig(env);
  assert.equal(signal.reason?.name, 'TimeoutError');
  assert.equal(timedOut.mode, 'error');
  assert.doesNotMatch(timedOut.message, /TESTACCOUNT|TEST RECEIVER/);
});

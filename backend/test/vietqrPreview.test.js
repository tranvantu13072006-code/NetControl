import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { AccessError, createAuth, tokenHash } from '../src/auth.js';
import { registerVietQrPreview } from '../src/vietqrPreview.js';
import { isLoopbackRequest } from '../src/loopback.js';

const env = { PAYMENT_MODE: 'demo', VIETQR_BANK_BIN: '970422', VIETQR_ACCOUNT_NUMBER: 'TESTACCOUNT', VIETQR_ACCOUNT_NAME: 'TEST RECEIVER' };
const admin = 'a'.repeat(43), customer = 'b'.repeat(43);
const orderRef = `NCORD${'A'.repeat(20)}`, multiRef = `NCORD${'B'.repeat(20)}`, extensionRef = `NCEXT${'C'.repeat(20)}`;

async function fixture(t, { settings = env, listeningAddress, enabled = true } = {}) {
  const orders = new Map([
    ['10', { amountVnd: 15000, reference: orderRef, paymentStatus: 'unpaid', paymentMode: 'demo' }],
    ['11', { amountVnd: 2 * 9200 + 1 * 17001, reference: multiRef, paymentStatus: 'pending_confirmation' }],
    ['12', { amountVnd: 1.5, reference: orderRef }],
    ['13', { amountVnd: 15000, reference: extensionRef }],
  ]);
  const extensions = new Map([['10', { amountVnd: 30001, reference: extensionRef, status: 'pending', sessionDeadline: 1600000000000 }]]);
  let recordReads = 0;
  const pool = { async execute(sql, args) {
    assert.match(sql.trim(), /^SELECT /i);
    if (sql.includes('FROM auth_sessions')) {
      const role = args[0] === tokenHash(admin) ? 'admin' : args[0] === tokenHash(customer) ? 'customer' : null;
      return [role ? [{ userId: 1, username: 'fixture', role, expiresAt: Date.now() + 60_000 }] : []];
    }
    assert.match(sql, /WHERE \w+_id = \? AND payment_method = 'bank_transfer'/);
    recordReads++;
    const row = (sql.includes('FROM orders') ? orders : extensions).get(args[0]);
    return [row ? [row] : []];
  } };
  const app = express();
  const auth = await createAuth(pool);
  let server;
  if (enabled) registerVietQrPreview(app, { pool, auth, env: settings, listeningAddress: listeningAddress || (() => server.address().address) });
  app.use((error, _request, response, _next) => response.status(error instanceof AccessError ? error.status : 500).json({ code: error.code }));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  function request(record, token = admin, headers = {}) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/admin/vietqr-preview/${record}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
  }
  return { request, orders, extensions, reads: () => recordReads };
}

test('Admin previews stored integer VND and distinct order/renewal references without writes', async t => {
  const f = await fixture(t);
  const before = structuredClone([f.orders, f.extensions]);
  for (const [path, kind, amountVnd, reference] of [
    ['order/10', 'order', 15000, orderRef], ['order/11', 'order', 35401, multiRef], ['extension/10', 'extension', 30001, extensionRef],
  ]) {
    const response = await f.request(path, admin, { Origin: 'http://127.0.0.1:5173' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { qrUrl, ...metadata } = await response.json();
    const url = new URL(qrUrl);
    assert.deepEqual(metadata, { kind, id: path.split('/')[1], amountVnd, reference, bankName: 'MB Bank', accountName: 'TEST RECEIVER' });
    assert.equal(url.origin, 'https://img.vietqr.io');
    assert.equal(url.pathname, '/image/970422-TESTACCOUNT-compact2.svg');
    assert.deepEqual(Object.fromEntries(url.searchParams), { amount: String(amountVnd), addInfo: reference, accountName: 'TEST RECEIVER' });
    assert.equal((await (await f.request(path)).json()).qrUrl, qrUrl);
  }
  assert.equal(new Set([orderRef, multiRef, extensionRef]).size, 3);
  assert.deepEqual([f.orders, f.extensions], before);
  assert.equal(env.PAYMENT_MODE, 'demo');
});

test('Preview requires Admin, loopback and a valid stored bank-transfer record', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('order/10', null)).status, 401);
  assert.equal((await f.request('order/10', customer)).status, 403);
  assert.equal((await f.request('order/10', admin, { Origin: 'http://192.168.1.9:5173' })).status, 404);
  assert.equal((await f.request('order/10', admin, { 'X-Forwarded-For': '192.168.1.9' })).status, 404);
  assert.equal((await f.request('order/10?amount=1')).status, 400);
  assert.equal((await f.request('invalid/10')).status, 400);
  assert.equal((await f.request('order/01')).status, 400);
  assert.equal(f.reads(), 0);
  assert.equal((await f.request('order/999')).status, 404);
  assert.equal((await f.request('order/12')).status, 422);
  assert.equal((await f.request('order/13')).status, 422);
});

test('Preview rejects a wildcard listener and missing or non-MB configuration', async t => {
  const wildcard = await fixture(t, { listeningAddress: () => '0.0.0.0' });
  assert.equal((await wildcard.request('order/10')).status, 404);
  const disabled = await fixture(t, { enabled: false });
  assert.equal((await disabled.request('order/10')).status, 404);
  for (const settings of [{ ...env, VIETQR_ACCOUNT_NAME: '' }, { ...env, VIETQR_BANK_BIN: '970416' }]) {
    const f = await fixture(t, { settings });
    assert.equal((await f.request('order/10')).status, 503);
    assert.equal(f.reads(), 0);
  }
  const socket = { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' };
  assert.equal(isLoopbackRequest({ socket, headers: { host: 'localhost:5173' } }), true);
  assert.equal(isLoopbackRequest({ socket, headers: { host: '192.168.1.9:5173' } }), false);
  assert.equal(isLoopbackRequest({ socket: { ...socket, remoteAddress: '192.168.1.9' }, headers: { host: 'localhost:5173' } }), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionManager, SessionError } from '../src/db/sessions.js';

const args = { machineId: 'PC-01', userId: '7', packageId: '1' };
const catalog = ['PC-01', 'PC-21'].map(machineId => ({ machineId }));

function fixture(initial = []) {
  const rows = [...initial], calls = [];
  let pending;
  const connection = {
    beginTransaction: async () => { calls.push('begin'); },
    execute: async (sql, values) => {
      if (sql.startsWith('SELECT user_id')) return [[{ user_id: 7 }]];
      if (sql.includes('FROM time_packages')) return [[{ name: '30 phút', durationMinutes: 30, priceVnd: 5000 }]];
      if (sql.startsWith('INSERT')) {
        const [machineId, startedAt, expiresAt, userId, packageId, packageName, priceVnd] = values;
        pending = { sessionId: '42', machineId, startedAt, expiresAt, userId, packageId, packageName, priceVnd, status: 'active' };
        calls.push('insert');
        return [{ insertId: 42 }];
      }
      return [[]];
    },
    commit: async () => { calls.push('commit'); rows.push(pending); },
    rollback: async () => { calls.push('rollback'); pending = undefined; },
    release: () => {},
  };
  return { calls, pool: { execute: async () => [{ affectedRows: 0 }], query: async () => [rows], getConnection: async () => connection } };
}

test('Offline or wrong-account machine never opens a session transaction', async t => {
  const { pool, calls } = fixture(), sessions = await createSessionManager(pool, catalog);
  t.after(() => sessions.close());
  for (const code of ['MACHINE_OFFLINE', 'CUSTOMER_NOT_PRESENT']) {
    await assert.rejects(sessions.start(args, { assertPresent: async () => { throw new SessionError(code, code); } }), { code });
  }
  assert.deepEqual(calls, []);
  assert.equal(sessions.snapshot('PC-01').sessions['PC-01'], null);
});

test('Presence lost during INSERT rolls back; the next verified start keeps the server deadline and price', async t => {
  const { pool, calls } = fixture(), sessions = await createSessionManager(pool, catalog);
  t.after(() => sessions.close());
  let checks = 0;
  const gone = () => { if (++checks === 2) throw new SessionError('CUSTOMER_NOT_PRESENT', 'disconnected'); };
  await assert.rejects(sessions.start(args, { assertPresent: async () => gone }), { code: 'CUSTOMER_NOT_PRESENT' });
  assert.deepEqual(calls, ['begin', 'insert', 'rollback']);
  assert.equal(sessions.snapshot('PC-01').sessions['PC-01'], null);
  const session = await sessions.start(args, { assertPresent: async () => () => {} });
  assert.equal(session.expiresAt - session.startedAt, 30 * 60_000);
  assert.equal(session.priceVnd, 5000);
  assert.deepEqual(calls.slice(3), ['begin', 'insert', 'commit']);
});

test('Recovered transfer is only visible to the matching account, at the source and before expiry', async t => {
  const expiresAt = Date.now() + 60_000;
  const { pool } = fixture([{ ...args, sessionId: '40', machineId: 'PC-21', previousMachineId: 'PC-01', transferId: '53', expiresAt, status: 'active' }]);
  const sessions = await createSessionManager(pool, catalog);
  t.after(() => sessions.close());
  assert.deepEqual(sessions.handoffFor('PC-01', '7', expiresAt - 1), { toMachineId: 'PC-21', eventId: 'session.transfer:40:53' });
  assert.equal(sessions.handoffFor('PC-01', '8', expiresAt - 1), null);
  assert.equal(sessions.handoffFor('PC-21', '7', expiresAt - 1), null);
  assert.equal(sessions.handoffFor('PC-01', '7', expiresAt), null);
  assert.equal(sessions.snapshot('PC-21').sessions['PC-21'].previousMachineId, undefined);
  assert.equal(sessions.snapshot('PC-21').sessions['PC-21'].transferId, undefined);
});

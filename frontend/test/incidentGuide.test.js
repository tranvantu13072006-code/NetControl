import assert from 'node:assert/strict';
import test from 'node:test';
import { incidentGuide } from '../src/mission-control/incidentGuide.js';

const row = { machineId: 'PC-01', registered: true, state: { presence: 'online', usageLabel: 'Đang sử dụng' },
  session: { status: 'active' }, observedAt: 100 };
const model = { verified: true, sessionVerifiedAt: 200 };
const states = (value, detail) => ({ available: true, state: { presence: value }, detail });
const keys = guide => guide.cases.map(item => item.id);

test('active confirmed session and independent Agent loss take precedence', () => {
  const data = incidentGuide(row, model, states('offline', {
    machineId: row.machineId, presence: 'offline', device: { freshness: 'stale', lastSeenAt: 110 },
  }));
  assert.deepEqual(keys(data), ['activeLoss', 'clientOnly', 'stale']);
  assert.equal(data.cases[0].severity, 'critical');
  assert.equal(data.clientAt, 100);
  assert.equal(data.agentAt, 110);
  assert.equal(data.sessionAt, 200);
});

test('unverified and expired snapshots do not confirm an active session', () => {
  assert.deepEqual(keys(incidentGuide(row, { verified: false }, states('offline'))), ['unverified', 'agentLoss']);
  const expired = incidentGuide({ ...row, awaitingExpiry: true }, model, states('offline'));
  assert.deepEqual(keys(expired), ['unverified', 'clientOnly']);
  assert.equal(expired.session, 'Chờ Server xác nhận hết hạn');
});

test('An idle position without a Client does not create an incident; lost Customer during a session does', () => {
  const idle = { ...row, session: null, state: { presence: 'offline', usageLabel: 'Rảnh' } };
  assert.deepEqual(keys(incidentGuide(idle, model, states('online'))), ['agentOnly']);
  assert.equal(incidentGuide(idle, model), null);
  assert.deepEqual(keys(incidentGuide({ ...row, state:idle.state }, model)), ['activeLoss']);
  assert.deepEqual(keys(incidentGuide({ ...row, state:{...row.state,presence:'browser'} }, model)), ['activeLoss']);
  assert.deepEqual(keys(incidentGuide({ ...row, session: null }, model, states('offline'))), ['clientOnly']);
});

test('RTT and recovery require current, matching Agent evidence', () => {
  const detail = { machineId: row.machineId, presence: 'online', observedAt: 10_000,
    incidents: [{ category: 'high_rtt', resolvedAt: null }], events: [{ type: 'recovered', at: 9500 }],
    device: { freshness: 'fresh', lastSeenAt: 9700 } };
  assert.deepEqual(keys(incidentGuide(row, model, states('online', detail))), ['rtt', 'recovered']);
  assert.equal(incidentGuide(row, model, states('online', { ...detail, machineId: 'PC-02' })), null);
  assert.equal(incidentGuide(row, model, states('online', { ...detail, presence: 'offline' })), null);
  assert.equal(incidentGuide(row, model, states('online', { ...detail, events: [],
    incidents: [{ category: 'high_rtt', resolvedAt: 9700 }] })), null);
});

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { agentDefaults, incidentEvidence, presenceOf, qualitySummary, validateAgentReport } from '../src/agentData.js';
import { deviceIdentity, encodePublicKey, signedAgentBody, validAgentProof } from '../../shared/agentProtocol.js';
import { agentEndpoint, cpuLoadPercent, runAgent } from '../../agent/runtime.mjs';

const now = 1_800_000_000_000;
const quality = (rtt = []) => ({ rtt, lastAckAt: null, lastError: null, reconnects: 0, timeouts: 0 });
const report = (values = {}) => ({ deviceId: 'test', generation: 'current', seq: 1, inventory: null, telemetry: null,
  quality: quality(), ...values });
const telemetry = { sampledAt: now, cpuPct: 42, freeBytes: 500, uptimeSec: 1000,
  agentSec: 27, diskBytes: 1000, diskFreeBytes: 100, errors: [] };

test('Windows CPU load keeps tenths of a percent across the full range', () => {
  assert.equal(cpuLoadPercent(10_000, 7_734), 22.7);
  assert.equal(cpuLoadPercent(10_000, 0), 100);
  assert.equal(cpuLoadPercent(10_000, 10_000), 0);
  assert.equal(cpuLoadPercent(10_000, 10_001), 0);
  assert.equal(cpuLoadPercent(0, 0), null);
});

test('Ed25519 proofs bind the complete data, device key and operation', () => {
  const keys = generateKeyPairSync('ed25519'), other = generateKeyPairSync('ed25519');
  const publicKey = encodePublicKey(keys.publicKey), otherKey = encodePublicKey(other.publicKey);
  assert.notEqual(deviceIdentity(publicKey), deviceIdentity(otherKey));
  const body = { deviceId: deviceIdentity(publicKey), generation: 'lease', seq: 1 };
  const { signature } = signedAgentBody(keys.privateKey, 'leave', body);
  assert.equal(validAgentProof(publicKey, 'leave', body, signature), true);
  assert.equal(validAgentProof(publicKey, 'report', body, signature), false);
  assert.equal(validAgentProof(publicKey, 'leave', { ...body, seq: 2 }, signature), false);
  assert.equal(validAgentProof(otherKey, 'leave', body, signature), false);
  assert.equal(validAgentProof('bad', 'leave', body, signature), false);
});

test('Agent presence depends on server observed time, current lease and revocation', () => {
  const device = { generation: 'current', lastSeenAt: now, revokedAt: null };
  const state = (row, age = 0, lease = 'current') => presenceOf(row, now + age, lease, agentDefaults);
  assert.equal(state(null), 'unenrolled');
  assert.equal(state({ ...device, lastSeenAt: null }), 'never_seen');
  assert.equal(state(device), 'online');
  assert.equal(state(device, 0, 'older'), 'unverified');
  assert.equal(state({ ...device, generation: null }, 0, null), 'unverified');
  assert.equal(state(device, 25_999), 'online');
  assert.equal(state(device, 26_000), 'stale');
  assert.equal(state(device, 45_000), 'offline');
  assert.equal(state({ ...device, gracefulStop: true }), 'offline');
  assert.equal(state({ ...device, revokedAt: now }), 'revoked');
});

test('Report validation retains bounded quality and distinguishes old samples from fresh receipt', () => {
  const history = [{ at: now - 120_001, ms: 800 }, { at: now, ms: 12 }, { at: now + 5001, ms: 0 }];
  const result = validateAgentReport(report({ telemetry, quality: quality(history) }), now);
  assert.deepEqual(result.quality.rtt, [history[1]]);
  assert.equal(result.telemetryCurrent, true);
  assert.equal(validateAgentReport(report({ telemetry: { ...telemetry, sampledAt: now - 120_001 } }), now).telemetryCurrent, false);
  assert.throws(() => validateAgentReport(report({ telemetry: { ...telemetry, diskFreeBytes: 2000 } }), now), { code: 'AGENT_DATA_INVALID' });
  assert.throws(() => validateAgentReport(report({ telemetry: { ...telemetry, extra: 'unsupported' } }), now), { code: 'AGENT_DATA_INVALID' });
});

test('Loss requires server-verified live sessions and RTT requires a recent median', () => {
  const basis = { presence: 'offline', browser: true, sessionVerified: true, session: { status: 'active', expiresAt: now + 1 } };
  const evidence = record => incidentEvidence(record, now, agentDefaults);
  assert.deepEqual(evidence(basis), { contact_loss: 'offline', active_session_loss: 'server_session_active', presence_difference: 'browser_only' });
  assert.equal(evidence({ ...basis, sessionVerified: false }).active_session_loss, undefined);
  assert.equal(evidence({ ...basis, presence: 'stale' }).active_session_loss, undefined);
  assert.equal(evidence({ ...basis, session: { ...basis.session, expiresAt: now } }).active_session_loss, undefined);
  const rtt = qualitySummary(quality([20, 230, 290].map(ms => ({ at: now, ms }))), now);
  assert.equal(rtt.p50Ms, 230);
  assert.equal(rtt.p95Ms, 290);
  assert.deepEqual(evidence({ presence: 'online', browser: false, quality: rtt }), { presence_difference: 'agent_only', high_rtt: 'window_median' });
  assert.deepEqual(evidence({ presence: 'online', browser: true, quality: { ...rtt, sampleCount: 2 } }), {});
});

test('Agent TLS settings and clean stop use independent signed operations', async () => {
  assert.equal(agentEndpoint('https://workstations.example'), 'https://workstations.example');
  assert.throws(() => agentEndpoint('http://192.168.1.10', true), { message: 'AGENT_TLS_REQUIRED' });
  assert.throws(() => agentEndpoint('http://127.0.0.1'), { message: 'AGENT_TLS_REQUIRED' });
  assert.equal(agentEndpoint('http://127.0.0.1:5244', true), 'http://127.0.0.1:5244');
  const keys = generateKeyPairSync('ed25519'), publicKey = encodePublicKey(keys.publicKey);
  const stop = new AbortController();
  const calls = [];
  let attemptedLeave;
  await runAgent({ keys, inventory: null, sample: async () => telemetry, signal: stop.signal,
    client: async (action, value) => {
      calls.push(action);
      if (action === 'challenge') return { challenge: 'test' };
      assert.equal(validAgentProof(publicKey, action, value.body, value.signature), true);
      if (action === 'connect') return { generation: 'test', heartbeatMs: 1000, sampleMs: 2000 };
      if (action === 'report') {
        stop.abort();
        return { seq: 1, observedAt: now };
      }
      assert.equal(action, 'leave');
      assert.equal(value.body.seq, 2);
      if (!attemptedLeave) {
        attemptedLeave = value;
        throw Object.assign(new Error('temporary failure'), { status: 503 });
      }
      assert.deepEqual(value, attemptedLeave);
    },
  });
  assert.deepEqual(calls, ['challenge', 'connect', 'report', 'leave', 'leave']);
});
test('a configured workstation mismatch stops before sending telemetry or a signed leave', async () => {
  const keys = generateKeyPairSync('ed25519');
  const calls = [], states = [];
  await runAgent({
    keys, machineId: 'PC-01', signal: new AbortController().signal,
    client: async action => {
      calls.push(action);
      return action === 'challenge' ? { challenge: 'test' } : { machineId: 'PC-02' };
    },
    onStatus: state => states.push(state),
  });
  assert.deepEqual(calls, ['challenge', 'connect']);
  assert.deepEqual(states, ['AGENT_MACHINE_MISMATCH']);
});

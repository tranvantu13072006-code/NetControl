import { setTimeout as wait } from 'node:timers/promises';
import { deviceIdentity, encodePublicKey, signedAgentBody } from '../shared/agentProtocol.js';

export function cpuLoadPercent(elapsedMs, idleMs) {
  if (elapsedMs <= 0) return null;
  const busyFraction = Math.max(0, Math.min(1, 1 - idleMs / elapsedMs));
  return Math.round(busyFraction * 1000) / 10;
}

export function agentEndpoint(value, allowLoopbackHttp = false) {
  const url = new URL(value);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && allowLoopbackHttp)) ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('AGENT_TLS_REQUIRED');
  return url.origin;
}

const safeCodes = new Set(['AGENT_PAIRING_REJECTED', 'AGENT_CREDENTIAL_BOUND', 'AGENT_LEASE_ACTIVE', 'AGENT_REVOKED',
  'AGENT_PROOF_INVALID', 'AGENT_GENERATION_STALE', 'AGENT_TLS_REQUIRED', 'AGENT_MONITORING_UNAVAILABLE',
  'AGENT_RATE_LIMIT', 'AGENT_DATA_INVALID', 'AGENT_MACHINE_UNKNOWN', 'AGENT_QA_ONLY']);
export function agentClient(origin) {
  return async (action, body, signal) => {
    const timeout = AbortSignal.timeout(4000);
    const response = await fetch(`${origin}/api/agent/v1/${action}`, {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(safeCodes.has(data.code) ? data.code : 'AGENT_REJECTED');
      error.status = response.status;
      throw error;
    }
    return data;
  };
}

export async function pairAgent(client, keys, machineId, code) {
  const publicKey = encodePublicKey(keys.publicKey);
  const result = await client('enroll', signedAgentBody(keys.privateKey, 'enroll', { machineId, code, publicKey }));
  if (result.deviceId !== deviceIdentity(publicKey) || result.machineId !== machineId) throw new Error('AGENT_ENROLLMENT_MISMATCH');
  return result;
}

export async function runAgent({ client, keys, machineId, inventory, sample, signal, onStatus = () => {} }) {
  const deviceId = deviceIdentity(encodePublicKey(keys.publicKey));
  const quality = { rtt: [], timeouts: 0, reconnects: 0, lastAckAt: null, lastError: null };
  let generation, seq = 0, sampledAt, reconnect = false, failures = 0, heartbeatMs, sampleMs;
  try {
    while (!signal.aborted) {
      try {
        if (!generation) {
          const { challenge } = await client('challenge', { deviceId }, signal);
          const response = await client('connect', signedAgentBody(keys.privateKey, 'connect', { deviceId, challenge }), signal);
          if (machineId && response.machineId !== undefined && response.machineId !== machineId) throw new Error('AGENT_MACHINE_MISMATCH');
          ({ generation, heartbeatMs, sampleMs } = response);
          if (typeof generation !== 'string' || !Number.isInteger(heartbeatMs) || heartbeatMs < 100 || heartbeatMs > 60_000 ||
              !Number.isInteger(sampleMs) || sampleMs < heartbeatMs || sampleMs > 120_000) throw new Error('AGENT_BAD_POLICY');
          seq = 0;
          sampledAt = null;
          quality.rtt = [];
          quality.reconnects += Number(reconnect);
          reconnect = true;
        }
        const started = performance.now();
        const telemetry = sampledAt === null || started - sampledAt >= sampleMs - 25 ? await sample() : null;
        const first = seq === 0;
        const body = { deviceId, generation, seq: ++seq, inventory: first ? inventory : null, telemetry, quality };
        const sent = performance.now();
        const acknowledgement = await client('report', signedAgentBody(keys.privateKey, 'report', body), signal);
        if (acknowledgement.seq !== seq || !Number.isSafeInteger(acknowledgement.observedAt)) throw new Error('AGENT_INVALID_ACK');
        const rtt = Math.round((performance.now() - sent) * 10) / 10;
        quality.lastAckAt = Date.now();
        quality.rtt = [...quality.rtt.filter(row => quality.lastAckAt - row.at <= 120_000), { at: quality.lastAckAt, ms: rtt }].slice(-12);
        quality.lastError = null;
        if (telemetry) sampledAt = started;
        if (!failures && first) onStatus('online');
        if (failures) onStatus('recovered');
        failures = 0;
        await wait(Math.max(1, heartbeatMs - (performance.now() - started)), undefined, { signal });
      } catch (error) {
        if (signal.aborted) break;
        if (['AGENT_REVOKED', 'AGENT_PROOF_INVALID', 'AGENT_TLS_REQUIRED', 'AGENT_BAD_POLICY', 'AGENT_MACHINE_MISMATCH'].includes(error.message)) {
          onStatus(error.message);
          return;
        }
        const timeout = error.name === 'TimeoutError';
        if (timeout) quality.timeouts++;
        quality.lastError = timeout ? 'timeout' : safeCodes.has(error.message) ? 'rejected' : 'transport';
        generation = null;
        if (!failures) onStatus('retrying');
        const backoff = Math.min(30_000, 1500 * 2 ** Math.min(failures++, 5));
        await wait(backoff * (.75 + Math.random() * .25), undefined, { signal }).catch(error => {
          if (!signal.aborted) throw error;
        });
      }
    }
  } finally {
    if (generation) {
      const leave = signedAgentBody(keys.privateKey, 'leave', { deviceId, generation, seq: ++seq });
      try {
        await client('leave', leave);
      } catch (error) {
        if (error.status >= 500 || error.name === 'TypeError' || error.name === 'TimeoutError') {
          await wait(75 + Math.random() * 225);
          await client('leave', leave).catch(() => {});
        }
      }
    }
  }
}

import { AccessError } from './auth.js';

export const agentDefaults = Object.freeze({
  heartbeatMs: 10_000, staleMs: 26_000, offlineMs: 45_000, sampleMs: 20_000,
  sweepMs: 2500, pairingMs: 300_000, highRttMs: 200, retentionMs: 90 * 86_400_000,
});

export function agentPolicy(overrides = {}) {
  const policy = { ...agentDefaults, ...overrides };
  for (const key of Object.keys(agentDefaults)) {
    if (!Number.isSafeInteger(policy[key]) || policy[key] < 100) throw new Error('INVALID_AGENT_POLICY');
  }
  if (policy.staleMs < policy.heartbeatMs * 2 || policy.offlineMs <= policy.staleMs ||
      policy.heartbeatMs > 60_000 || policy.sampleMs < policy.heartbeatMs || policy.sampleMs > 120_000) {
    throw new Error('INVALID_AGENT_POLICY');
  }
  return policy;
}

const number = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const integer = (value, min, max) => Number.isSafeInteger(value) && number(value, min, max);
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 120 && !/[\u0000-\u001f\u007f]/.test(value);
const optional = (value, check) => value === null || check(value);
const shape = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const invalid = () => new AccessError(400, 'AGENT_DATA_INVALID', 'Dữ liệu Agent không hợp lệ.');
const capabilities = new Set(['cpu', 'memory', 'uptime', 'disk']);

export function validateAgentReport(body, now) {
  const { inventory, telemetry, quality } = body;
  if (!shape(body, ['deviceId', 'generation', 'seq', 'inventory', 'telemetry', 'quality'])) throw invalid();
  if (inventory !== null && (!shape(inventory, ['version', 'platform', 'os', 'cpu', 'logical', 'ramBytes', 'capabilities']) ||
      !label(inventory.version) || !['win32', 'simulation'].includes(inventory.platform) || !label(inventory.os) ||
      !optional(inventory.cpu, label) || !optional(inventory.logical, value => integer(value, 1, 4096)) ||
      !optional(inventory.ramBytes, value => integer(value, 1, 2 ** 50)) || !Array.isArray(inventory.capabilities) ||
      inventory.capabilities.length > capabilities.size || new Set(inventory.capabilities).size !== inventory.capabilities.length ||
      !inventory.capabilities.every(value => capabilities.has(value)))) throw invalid();
  if (telemetry !== null && (!shape(telemetry, ['sampledAt', 'cpuPct', 'freeBytes', 'uptimeSec', 'agentSec', 'diskBytes', 'diskFreeBytes', 'errors']) ||
      !integer(telemetry.sampledAt, 1, Number.MAX_SAFE_INTEGER) ||
      !optional(telemetry.cpuPct, value => number(value, 0, 100)) ||
      !['freeBytes', 'diskBytes', 'diskFreeBytes'].every(key => optional(telemetry[key], value => integer(value, 0, 2 ** 50))) ||
      (telemetry.diskFreeBytes !== null && (!telemetry.diskBytes || telemetry.diskFreeBytes > telemetry.diskBytes)) ||
      !['uptimeSec', 'agentSec'].every(key => optional(telemetry[key], value => integer(value, 0, 2 ** 40))) ||
      !Array.isArray(telemetry.errors) || telemetry.errors.length > capabilities.size ||
      !telemetry.errors.every(value => capabilities.has(value)))) throw invalid();
  if (!shape(quality, ['rtt', 'timeouts', 'reconnects', 'lastAckAt', 'lastError']) ||
      !Array.isArray(quality.rtt) || quality.rtt.length > 12 ||
      !quality.rtt.every(value => shape(value, ['at', 'ms']) && integer(value.at, 1, Number.MAX_SAFE_INTEGER) && number(value.ms, 0, 15_000)) ||
      !integer(quality.timeouts, 0, 2 ** 31 - 1) || !integer(quality.reconnects, 0, 2 ** 31 - 1) ||
      !optional(quality.lastAckAt, value => integer(value, 1, Number.MAX_SAFE_INTEGER)) ||
      ![null, 'timeout', 'transport', 'rejected'].includes(quality.lastError)) throw invalid();

  const recent = quality.rtt.filter(value => value.at >= now - 120_000 && value.at <= now + 5000);
  return { inventory, telemetry, quality: { ...quality, rtt: recent },
    telemetryCurrent: telemetry !== null && Math.abs(telemetry.sampledAt - now) <= 120_000 };
}

export function presenceOf(device, now, lease, policy) {
  if (!device) return 'unenrolled';
  if (device.revokedAt != null) return 'revoked';
  if (device.lastSeenAt == null) return 'never_seen';
  const age = Math.max(0, now - device.lastSeenAt);
  if (device.gracefulStop || age >= policy.offlineMs) return 'offline';
  if (age >= policy.staleMs) return 'stale';
  return lease && lease === device.generation ? 'online' : 'unverified';
}

export function qualitySummary(quality, now) {
  if (!quality) return null;
  const values = quality.rtt.filter(sample => sample.at >= now - 120_000 && sample.at <= now + 5000)
    .map(sample => sample.ms).sort((a, b) => a - b);
  const percentile = ratio => values.length ? values[Math.ceil(values.length * ratio) - 1] : null;
  const { timeouts, reconnects, lastAckAt, lastError } = quality;
  return { timeouts, reconnects, lastAckAt, lastError, sampleCount: values.length, p50Ms: percentile(.5), p95Ms: percentile(.95) };
}

export function incidentEvidence({ presence, session, sessionVerified, browser, quality }, now, policy) {
  const entries = {};
  if (['offline', 'stale'].includes(presence)) {
    entries.contact_loss = presence;
    if (presence === 'offline' && sessionVerified && session?.status === 'active' && session.expiresAt > now) {
      entries.active_session_loss = 'server_session_active';
    }
  }
  if (presence === 'online' && !browser) entries.presence_difference = 'agent_only';
  if (presence === 'offline' && browser) entries.presence_difference = 'browser_only';
  if (presence === 'online' && quality?.sampleCount >= 3 && quality.p50Ms >= policy.highRttMs) {
    entries.high_rtt = 'window_median';
  }
  return entries;
}

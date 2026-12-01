export const noAgentDevices = new Map();
export const agentStates = {
  online: { label: 'Agent đã xác minh', symbol: '◆', color: '#81dec1' },
  stale: { label: 'Agent chậm phản hồi', symbol: '◷', color: '#f0c479' },
  offline: { label: 'Agent mất liên lạc', symbol: '◇', color: '#f0a59a' },
  revoked: { label: 'Đã thu hồi Agent', symbol: '×', color: '#d594ab' },
  unverified: { label: 'Agent chưa xác minh', symbol: '?', color: '#b6c2cb' },
  never_seen: { label: 'Chưa nhận heartbeat', symbol: '○', color: '#b6c2cb' },
  unenrolled: { label: 'Chưa ghép nối Agent', symbol: '○', color: '#aab8ae' },
  unavailable: { label: 'Giám sát Agent chưa khả dụng', symbol: '—', color: '#aab8ae' },
};

export const agentDisplay = state => state?.activeLoss
  ? { label: 'Agent mất liên lạc · Còn phiên', symbol: '!', color: '#ff9e93' }
  : agentStates[state?.presence] ?? agentStates.unenrolled;

export const hasLiveAgentTelemetry = (device, presence) =>
  presence === 'online' && device?.freshness === 'fresh' && Boolean(device.telemetry);

export function agentRamPercent(inventory, telemetry) {
  if (!Number.isFinite(inventory?.ramBytes) || inventory.ramBytes <= 0 ||
      !Number.isFinite(telemetry?.freeBytes) || telemetry.freeBytes < 0 || telemetry.freeBytes > inventory.ramBytes) return null;
  return Math.round((1 - telemetry.freeBytes / inventory.ramBytes) * 1000) / 10;
}

export function collectAgentSamples(samples, device, presence) {
  const at = device?.telemetryAt;
  const cpu = device?.telemetry?.cpuPct;
  if (!hasLiveAgentTelemetry(device,presence) || !Number.isFinite(at) ||
      !Number.isFinite(cpu) || cpu < 0 || cpu > 100) return samples;
  const previous = samples.at(-1);
  const generation = device.generation;
  const comparable = previous && previous.generation === generation;
  if (comparable && previous.at >= at) return samples;
  return [...(comparable ? samples.filter(row => at - row.at <= 60_000) : []), { at, cpu, generation }].slice(-20);
}

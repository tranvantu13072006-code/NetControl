import { operationalConnection, roomLabels, sessionOwnerConnection } from '../../../shared/roomStatus.js';
import { sessionUrgency } from './sessionPresentation.js';

export const sessionSignals = {
  active: { icon: '◉', label: 'Đang sử dụng' },
  soon: { icon: '◷', label: 'Sắp hết giờ' },
  idle: { icon: '○', label: 'Không có phiên' },
  unknown: { icon: '?', label: 'Chưa xác minh' },
};

export const clientConnectionLabels = {
  online: 'Client có Customer',
  browser: 'Trình duyệt khách',
  offline: 'Client chưa kết nối',
  unknown: 'Client chưa xác minh',
};

export const workstationLabels = {
  ...roomLabels,
  available: 'Sẵn sàng cấp phiên',
  offline: clientConnectionLabels.offline,
};

export const ownerConnectionLabels = { connected:'Chủ phiên đã kết nối', disconnected:'Chủ phiên chưa kết nối', unknown:'Chưa xác minh kết nối chủ phiên' };

export function sessionTone(usage, urgency) {
  if (usage === 'active') return urgency ? 'soon' : 'active';
  return ['idle', 'expired', 'ended'].includes(usage) ? 'idle' : 'unknown';
}

export const previousSessionLabels = {
  expired: 'Phiên trước đã hết hạn',
  ended: 'Phiên trước đã kết thúc',
};

export function orderDecisions(counts) {
  if (!Number.isInteger(counts?.pending) || !Number.isInteger(counts?.transfers)) return null;
  return counts.pending + counts.transfers;
}

const recoveryWindowMs = 60 * 60_000;

export function recentOperations(rows, now) {
  const sorted = rows.filter(row => Number.isFinite(row.at) && row.at >= 0 && row.at <= now + 5000)
    .sort((a, b) => b.at - a.at);
  const groups = [];
  for (const row of sorted) {
    const latest = groups.at(-1);
    if (row.type === 'agent.recovered' && row.target?.id &&
        latest?.type === row.type && latest.target?.id === row.target.id &&
        latest.at - row.at <= recoveryWindowMs) {
      latest.repetitions++;
    } else {
      groups.push({ ...row, repetitions: 1 });
    }
  }
  return groups.slice(0, 5);
}

export function operationsSummary({ machines, sessions, reliable, sessionReliable, clock, now, monitoring, counts }) {
  const verified = reliable && sessionReliable;
  const rows = machines.map(machine => {
    const session = verified ? sessions?.[machine.machineId] : null;
    const client = operationalConnection(machine, reliable);
    const agent = monitoring?.available ? monitoring.devices.get(machine.machineId) : null;
    const active = session?.status === 'active';
    const urgency = sessionUrgency(session, clock, now, verified);
    const status = sessionTone(verified ? session?.status ?? 'idle' : 'unknown', urgency);
    const agentIncident = Boolean(!agent?.simulated && (agent?.activeLoss || ['offline', 'stale'].includes(agent?.presence)));
    const owner = sessionOwnerConnection(machine, session, verified);
    const clientIncident = active && (owner === 'disconnected' || ['offline', 'browser'].includes(client));
    return { ...machine, status, active, client, agent, agentIncident, clientIncident,
      previousSession: previousSessionLabels[session?.status],
      attention: Boolean(urgency || clientIncident || agentIncident || machine.operation) };
  });
  const active = verified ? rows.filter(row => row.active).length : null;
  const needsAttention = rows.filter(row => row.attention);
  const decisions = orderDecisions(counts);
  return {
    rows,
    total: reliable ? rows.length : null,
    active,
    idle: active === null ? null : rows.length - active,
    agents: monitoring?.available ? rows.filter(row => row.agent?.presence === 'online' && !row.agent.simulated).length : null,
    attention: verified && decisions !== null && Number.isInteger(counts?.renewals)
      ? decisions + counts.renewals + needsAttention.length : null,
    needsAttention,
  };
}

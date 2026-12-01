import { plannedMachine } from '../../../shared/roomPlan.js';

export function handoffCandidates({ machineId, session, machines, sessions, verified }) {
  if (!verified || session?.status !== 'active' || !session.userId || !sessions) return [];
  const sourceZone = plannedMachine(machineId)?.zone;
  return machines.filter(target => target.machineId !== machineId && target.status === 'online'
    && !target.operation
    && Object.hasOwn(sessions, target.machineId) && sessions[target.machineId]?.status !== 'active'
    && target.customers?.some(customer => customer.userId === session.userId))
    .map(target => ({ ...target, zone: plannedMachine(target.machineId)?.zone ?? null }))
    .sort((a, b) => Number(b.zone != null && b.zone === sourceZone) - Number(a.zone != null && a.zone === sourceZone)
      || a.machineId.localeCompare(b.machineId, 'vi', { numeric: true }));
}

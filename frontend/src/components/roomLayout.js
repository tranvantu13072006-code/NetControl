import { plannedMachine, seatsPerZone, standardMachineIds } from '../../../shared/roomPlan.js';

export { seatsPerZone, standardMachineIds };
export const zones = [
  { id: 'A', zoneTier: 'high', name: 'High Performance', label: 'Hiệu năng cao', icon: 'zap', use: 'Gaming và tác vụ hiệu năng cao' },
  { id: 'B', zoneTier: 'standard', name: 'Standard', label: 'Tiêu chuẩn', icon: 'machines', use: 'Học tập, làm việc và giải trí' },
  { id: 'C', zoneTier: 'basic', name: 'Basic', label: 'Phổ thông', icon: 'layers', use: 'Tác vụ thông thường' },
];
export const seatCount = zones.length * seatsPerZone;

export function slotAt(index) {
  const zone = index >= 0 ? zones[Math.floor(index / seatsPerZone)] : null;
  return zone ? `${zone.id}${String(index % seatsPerZone + 1).padStart(2, '0')}` : null;
}

export function classifyMachine(machineId) {
  const placement = plannedMachine(machineId);
  return { zone: placement ? zones[Math.floor(placement.index / seatsPerZone)] : null, slotId: placement?.slot ?? null, machineTier: null };
}

export function groupMachines(machines) {
  const groups = { A: [], B: [], C: [], unassigned: [] };
  for (const machine of machines) groups[classifyMachine(machine.machineId).zone?.id ?? 'unassigned'].push(machine);
  return groups;
}

export function placeMachines(machines) {
  const byId = new Map(machines.map(machine => [machine.machineId, machine]));
  return standardMachineIds.map(id => byId.get(id) ?? null);
}

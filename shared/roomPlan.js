export const seatsPerZone = 10;
export const zoneIds = ['A', 'B', 'C'];
export const standardMachineIds = Object.freeze(zoneIds.flatMap((_, zoneIndex) =>
  Array.from({ length: seatsPerZone }, (_, index) => `PC-${String(zoneIndex * seatsPerZone + index + 1).padStart(2, '0')}`)));

const placements = new Map(standardMachineIds.map((machineId, index) => {
  const zone = zoneIds[Math.floor(index / seatsPerZone)];
  return [machineId, Object.freeze({ index, zone, slot: `${zone}${String(index % seatsPerZone + 1).padStart(2, '0')}` })];
}));

export function plannedMachine(machineId) {
  return placements.get(machineId) ?? null;
}

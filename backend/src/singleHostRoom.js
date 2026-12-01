import { plannedMachine, standardMachineIds } from '../../shared/roomPlan.js';

const zones = {
  A: { configuration: '8 lõi · RAM 16 GiB · GPU rời', priceVnd: 8000 },
  B: { configuration: '6 lõi · RAM 16 GiB · đồ họa tầm trung', priceVnd: 6500 },
  C: { configuration: '4 lõi · RAM 8 GiB · đồ họa tích hợp', priceVnd: 5000 },
};
const packageName = zone => 'QA Cụm ' + zone + ' · 30 phút';

export async function seedSingleHostRoom(pool) {
  await pool.execute('INSERT IGNORE INTO machines (machine_id, display_name) VALUES ' +
    standardMachineIds.map(() => '(?, ?)').join(', '),
  standardMachineIds.flatMap(id => [id, 'Máy trạm ' + id.slice(3)]));
  await pool.execute('INSERT IGNORE INTO time_packages (name, duration_minutes, price_vnd) VALUES (?, 30, ?), (?, 30, ?), (?, 30, ?)',
    Object.entries(zones).flatMap(([zone, profile]) => [packageName(zone), profile.priceVnd]));
}

export async function withSingleHostProfiles(pool, catalog) {
  const [packages] = await pool.execute(`SELECT CAST(package_id AS CHAR) AS packageId, name,
    duration_minutes AS durationMinutes, price_vnd AS priceVnd FROM time_packages
    WHERE enabled = TRUE AND name IN (?, ?, ?)`, Object.keys(zones).map(packageName));
  const byName = new Map(packages.map(row => [row.name, row]));
  return catalog.map(row => {
    const place = plannedMachine(row.machineId);
    if (!place) return row;
    return { ...row, workstation: { kind: 'logical', zone: place.zone,
      configuration: zones[place.zone].configuration, suggestedPackage: byName.get(packageName(place.zone)) ?? null } };
  });
}

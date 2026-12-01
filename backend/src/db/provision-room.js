import { standardMachineIds } from '../../../shared/roomPlan.js';

export function roomInventory(rows) {
  const ids = new Set(rows.map(row => row.machineId));
  return {
    standard: standardMachineIds.filter(id => ids.has(id)),
    missing: standardMachineIds.filter(id => !ids.has(id)),
    outside: rows.filter(row => !standardMachineIds.includes(row.machineId)).map(row => row.machineId),
    total: rows.length,
  };
}

async function machineRows(db, lock = false) {
  const [rows] = await db.query(`SELECT machine_id AS machineId, display_name AS displayName, created_at AS createdAt FROM machines ORDER BY machine_id${lock ? ' FOR UPDATE' : ''}`);
  return rows;
}

export async function provisionMissingMachines(db) {
  await db.beginTransaction();
  try {
    const before = await machineRows(db, true);
    const added = roomInventory(before).missing;
    for (const id of added) {
      await db.execute('INSERT INTO machines (machine_id, display_name) VALUES (?, ?)', [id, `Máy trạm ${id.slice(3)}`]);
    }
    const rows = await machineRows(db);
    const after = roomInventory(rows);
    const byId = new Map(rows.map(row => [row.machineId, row]));
    if (after.missing.length || rows.length !== before.length + added.length || before.some(row =>
      JSON.stringify(row) !== JSON.stringify(byId.get(row.machineId)))) throw new Error('PROVISION_VALIDATION_FAILED');
    await db.commit();
    return { added, after };
  } catch (error) {
    await db.rollback();
    throw error;
  }
}



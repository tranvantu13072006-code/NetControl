import mysql from 'mysql2/promise';

export function createPool(config) {
  return mysql.createPool(config.db);
}

export async function readMachines(pool) {
  const [rows] = await pool.execute(
    'SELECT machine_id AS machineId, display_name AS displayName FROM machines ORDER BY machine_id',
  );
  return rows;
}

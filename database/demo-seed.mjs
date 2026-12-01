import { createUser } from '../backend/src/auth.js';
import { readPublicCatalog } from '../backend/src/publicCatalog.js';
import { standardMachineIds } from '../shared/roomPlan.js';

// Canonical SQL supplies packages, menu and FAQ. This adds only fictional
// accounts and missing planned machines, without pilot-only tariffs.
export async function seedSubmission(pool, accounts) {
  await pool.execute('INSERT IGNORE INTO machines (machine_id, display_name) VALUES ' +
    standardMachineIds.map(() => '(?, ?)').join(', '), standardMachineIds.flatMap(id => [id, 'Máy trạm ' + id.slice(3)]));
  for (const [role, account] of Object.entries(accounts)) {
    await createUser(pool, account, role === 'admin' ? 'admin' : 'customer');
  }
  const catalog = await readPublicCatalog(pool);
  const prices = [...catalog.packages.map(p => p.priceVnd), ...catalog.products.map(p => p.priceVnd)];
  if (prices.join(',') !== '5000,10000,20000,10000') throw new Error('SUBMISSION_CATALOG_MISMATCH');
}

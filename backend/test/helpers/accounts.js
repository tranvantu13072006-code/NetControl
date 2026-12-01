import { randomBytes } from 'node:crypto';
import { createUser, createAuth } from '../../src/auth.js';

export async function regressionAccounts(pool, customerCount = 3) {
  const prefix = `qa_${randomBytes(5).toString('hex')}`;
  const password = randomBytes(24).toString('base64url');
  const admin = await createUser(pool, { username: `${prefix}_admin`, password }, 'admin');
  const customers = [];
  for (let i = 0; i < customerCount; i++) customers.push(await createUser(pool, { username: `${prefix}_${i}`, password }, 'customer'));
  const auth = await createAuth(pool);
  const adminToken = (await auth.login({ username: admin.username, password })).token;
  const customerTokens = [];
  for (const customer of customers) customerTokens.push((await auth.login({ username: customer.username, password })).token);
  const packages = {};
  if (customerCount) for (const minutes of [30, 60]) {
    const [result] = await pool.execute('INSERT INTO time_packages (name, duration_minutes, price_vnd) VALUES (?, ?, ?)', [`${prefix}_${minutes}`, minutes, minutes * 100]);
    packages[minutes] = String(result.insertId);
  }
  return { adminToken, customerTokens, customers, packages,
    async cleanup(targetPool = pool) {
      for (const user of [admin, ...customers]) {
        await targetPool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [user.userId]);
        await targetPool.execute('DELETE FROM users WHERE user_id = ?', [user.userId]);
      }
      for (const id of Object.values(packages)) await targetPool.execute('DELETE FROM time_packages WHERE package_id = ?', [id]);
    },
  };
}

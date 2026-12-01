import { sessionColumns } from './db/sessions.js';
import { AccessError } from './auth.js';

export function registerAccounts(app, pool, auth) {
  app.get('/api/packages', auth.middleware(), async (_request, response) => {
    const [packages] = await pool.query('SELECT CAST(package_id AS CHAR) AS packageId, name, duration_minutes AS durationMinutes, price_vnd AS priceVnd FROM time_packages WHERE enabled = TRUE ORDER BY duration_minutes, package_id');
    response.json({ packages });
  });
  app.get('/api/admin/customers', auth.middleware('admin'), async (_request, response) => {
    const [customers] = await pool.query("SELECT CAST(user_id AS CHAR) AS userId, username FROM users WHERE role = 'customer' AND enabled = TRUE ORDER BY username");
    response.json({ customers });
  });
  const history = admin => async (request, response) => {
    const before = request.query.before;
    if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,19}$/.test(before))) throw new AccessError(400, 'INVALID_CURSOR', 'Mốc lịch sử không hợp lệ.');
    const conditions = [];
    const args = [];
    if (!admin) { conditions.push('s.user_id = ?'); args.push(request.user.userId); }
    if (before) { conditions.push('s.session_id < ?'); args.push(before); }
    const [sessions] = await pool.execute(`SELECT ${sessionColumns} FROM sessions s LEFT JOIN users u ON u.user_id = s.user_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY s.session_id DESC LIMIT 50`, args);
    response.json({ sessions, nextBefore: sessions.length === 50 ? sessions.at(-1).sessionId : null });
  };
  app.get('/api/admin/history', auth.middleware('admin'), history(true));
  app.get('/api/history', auth.middleware(), history(false));
  app.get('/api/admin/transfers', auth.middleware('admin'), async (request, response) => {
    const before = request.query.before;
    if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,19}$/.test(before))) throw new AccessError(400, 'INVALID_CURSOR', 'Mốc chuyển máy không hợp lệ.');
    const [transfers] = await pool.execute(`SELECT CAST(t.transfer_id AS CHAR) AS transferId, CAST(t.session_id AS CHAR) AS sessionId,
      t.from_machine_id AS fromMachineId, t.to_machine_id AS toMachineId, t.transferred_at AS transferredAt, u.username AS adminUsername
      FROM session_transfers t JOIN users u ON u.user_id = t.admin_user_id
      ${before ? 'WHERE t.transfer_id < ?' : ''} ORDER BY t.transfer_id DESC LIMIT 50`, before ? [before] : []);
    response.json({ transfers, nextTransferBefore: transfers.length === 50 ? transfers.at(-1).transferId : null });
  });
}

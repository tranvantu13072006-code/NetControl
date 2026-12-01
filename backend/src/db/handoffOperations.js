import { AccessError } from '../auth.js';

const table = 'session_handoff_operations';
const columns = 'operation_id AS operationId, CAST(admin_user_id AS CHAR) AS adminUserId, CAST(session_id AS CHAR) AS sessionId, '
  + 'from_machine_id AS fromMachineId, to_machine_id AS toMachineId, requested_at AS requestedAt, completed_at AS completedAt, status, outcome';
export const isHandoffId = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);

function view(row) {
  const { adminUserId, outcome, ...operation } = row;
  return { ...operation, result: typeof outcome === 'string' ? JSON.parse(outcome) : outcome };
}

export async function handoffTableReady(pool) {
  try {
    const [[row]] = await pool.execute('SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [table]);
    return Number(row.total) === 1;
  } catch { return false; }
}

export async function lockHandoff(connection, request) {
  const { operationId, adminUserId, sessionId, fromMachineId, toMachineId } = request;
  await connection.execute('INSERT INTO ' + table +
    ' (operation_id, admin_user_id, session_id, from_machine_id, to_machine_id, requested_at)' +
    ' VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE operation_id=operation_id',
  [operationId, adminUserId, sessionId, fromMachineId, toMachineId, Date.now()]);
  const [[row]] = await connection.execute(
    'SELECT ' + columns + ' FROM ' + table + ' WHERE operation_id=? FOR UPDATE', [operationId]);
  if (row.adminUserId !== adminUserId || row.sessionId !== sessionId || row.fromMachineId !== fromMachineId ||
      row.toMachineId !== toMachineId) {
    return null;
  }
  return view(row);
}

export async function finishHandoff(connection, operation, status, result) {
  const completedAt = Date.now();
  await connection.execute('UPDATE ' + table + ' SET status=?, completed_at=?, outcome=? WHERE operation_id=? AND status=?',
    [status, completedAt, JSON.stringify(result), operation.operationId, 'pending']);
  return { ...operation, status, completedAt, result };
}

export function registerHandoffLookup(app, pool, auth, available) {
  app.get('/api/admin/handoff-operations/:operationId', auth.middleware('admin'), async (request, response) => {
    if (!available) throw new AccessError(503, 'HANDOFF_UNAVAILABLE', 'Server chưa có kho kết quả chuyển phiên.');
    const { operationId } = request.params;
    if (!isHandoffId(operationId)) throw new AccessError(400, 'INVALID_OPERATION_ID', 'Mã thao tác không hợp lệ.');
    const [[row]] = await pool.execute('SELECT ' + columns + ' FROM ' + table +
      ' WHERE operation_id=? AND admin_user_id=? AND status IN (?, ?)', [operationId, request.user.userId, 'committed', 'rejected']);
    if (!row) throw new AccessError(404, 'HANDOFF_NOT_FOUND', 'Server chưa ghi nhận kết quả cho mã thao tác này.');
    response.json({ operation: view(row) });
  });
}

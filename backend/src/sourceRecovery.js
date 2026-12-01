import { SessionError } from './db/sessions.js';

export function logicalSourceGuard(machines, auth) {
  return async (db, session, adminUserId, confirmed, operationId) => {
    try {
      await machines.assertDestination(session.machineId, session.userId, { authenticate: token => auth.authenticate(token, db) });
      return;
    } catch (error) {
      if (!(error instanceof SessionError) || !['DESTINATION_OFFLINE','CUSTOMER_NOT_PRESENT'].includes(error.code)) throw error;
    }
    if (machines.workstationFor(session.machineId)?.kind !== 'logical') {
      throw new SessionError('SOURCE_RECOVERY_UNSUPPORTED','Máy nguồn chưa đủ điều kiện khôi phục ngoại tuyến.');
    }
    const [[device]] = await db.execute('SELECT machine_id FROM agent_devices WHERE machine_id=? FOR UPDATE',[session.machineId]);
    if (device) throw new SessionError('SOURCE_PHYSICAL_OFFLINE','Cần kiểm tra trực tiếp máy nguồn. Agent chưa bảo đảm khóa máy ngoại tuyến.');
    const [[hold]] = await db.execute('SELECT incident_id FROM machine_support_incidents WHERE open_machine_id=? AND session_id=? FOR UPDATE',
      [session.machineId,session.sessionId]);
    if (!hold) throw new SessionError('SOURCE_RECOVERY_HOLD_REQUIRED','Cần sự cố đang mở gắn đúng phiên trên máy nguồn.');
    if (!confirmed) throw new SessionError('SOURCE_RECOVERY_CONFIRM_REQUIRED','Xác nhận khôi phục phiên logic từ máy nguồn mất kết nối.');
    await db.execute(`INSERT INTO support_events (actor_id,customer_user_id,action,route,subject,created_at,elapsed_ms)
      VALUES (?,?, 'RECOVER_OFFLINE','TRANSFER',?,?,0)`,[adminUserId,session.userId,operationId ?? session.sessionId,Date.now()]);
  };
}

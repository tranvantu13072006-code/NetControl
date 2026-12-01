import { AccessError } from '../auth.js';
import { notification } from '../notifications.js';
import { randomUUID } from 'node:crypto';
import { finishHandoff, isHandoffId, lockHandoff } from './handoffOperations.js';

export const sessionColumns = `CAST(s.session_id AS CHAR) AS sessionId, s.machine_id AS machineId,
  s.started_at AS startedAt, s.expires_at AS expiresAt, s.status, s.ended_at AS endedAt,
  CAST(s.user_id AS CHAR) AS userId, u.username, CAST(s.package_id AS CHAR) AS packageId,
  s.package_name AS packageName, s.price_vnd AS priceVnd, (s.user_id IS NULL) AS legacy`;
const columns = sessionColumns;
const validId = value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value);

export class SessionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export async function createSessionManager(pool, catalog, { handoffAvailable = false, handoffUnavailable = false, assertRental } = {}) {
  const machineIds = new Set(catalog.map(machine => machine.machineId));
  let latest = {};
  let lastMoves = new Map();
  let revision = 0;
  let timer;
  let stopped = false;
  let queue = Promise.resolve();
  let publish = () => {};
  let healthy = true;

  function snapshot(machineId) {
    return { revision, serverNow: Date.now(), sessions: machineId ? { [machineId]: latest[machineId] ?? null } : { ...latest } };
  }

  async function refresh() {
    // A transferred session can have a lower ID than the destination's old history.
    const [rows] = await pool.query(`SELECT ${columns}, move.from_machine_id AS previousMachineId,
      CAST(move.transfer_id AS CHAR) AS transferId FROM sessions s LEFT JOIN users u ON u.user_id = s.user_id
      LEFT JOIN session_transfers move ON s.status = 'active' AND move.transfer_id = (
        SELECT MAX(transfer_id) FROM session_transfers WHERE session_id = s.session_id)
      JOIN (SELECT ranked.session_id FROM (
        SELECT s.session_id, ROW_NUMBER() OVER (PARTITION BY s.machine_id ORDER BY
          (s.status = 'active') DESC,
          GREATEST(s.started_at, COALESCE(s.ended_at, 0), COALESCE(t.assigned_at, 0)) DESC,
          s.session_id DESC) AS position
        FROM sessions s LEFT JOIN (
          SELECT session_id, MAX(transferred_at) AS assigned_at FROM session_transfers GROUP BY session_id
        ) t ON t.session_id = s.session_id
      ) ranked WHERE ranked.position = 1) current_session ON s.session_id = current_session.session_id`);
    latest = Object.fromEntries(catalog.map(machine => [machine.machineId, null]));
    lastMoves = new Map();
    for (const { previousMachineId, transferId, ...row } of rows) if (machineIds.has(row.machineId)) {
      latest[row.machineId] = row;
      if (previousMachineId && row.userId && previousMachineId !== row.machineId) {
        lastMoves.set(row.userId, { previousMachineId, transferId, session: row });
      }
    }
    revision += 1;
    healthy = true;
    schedule();
  }

  function serialize(operation) {
    const next = queue.then(operation);
    queue = next.catch(error => {
      if (!(error instanceof SessionError)) {
        // Expected domain/auth rejection does not mean that the cache or DB is unavailable.
        if (!(error instanceof AccessError)) { healthy = false; publish(); }
        console.error('Không đồng bộ được phiên với database; sẽ thử lại sau 5 giây.');
        retryRecovery();
      }
    });
    return next;
  }

  function retryRecovery() {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(() => {
      // Also recovers a committed write whose subsequent snapshot read failed.
      serialize(async () => { await expireDue(); publish(); }).catch(() => {});
    }, 5000).unref();
  }

  async function expireDue() {
    const [result] = await pool.execute(
      "UPDATE sessions SET status = 'expired', ended_at = expires_at WHERE status = 'active' AND expires_at <= ?",
      [Date.now()],
    );
    await refresh();
    if (result.affectedRows) publish();
  }

  function schedule() {
    clearTimeout(timer);
    if (stopped) return;
    const deadlines = Object.values(latest).filter(session => session?.status === 'active').map(session => session.expiresAt);
    if (!deadlines.length) return;
    timer = setTimeout(() => {
      serialize(expireDue).catch(() => {});
    }, Math.min(2 ** 31 - 1, Math.max(1, Math.min(...deadlines) - Date.now()))).unref();
  }

  async function transaction(operation) {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const value = await operation(connection);
      await connection.commit();
      return value;
    } catch (error) {
      await connection.rollback().catch(() => {});
      if (error.code === 'ER_DUP_ENTRY') throw new SessionError('SESSION_ACTIVE', 'Máy đã có phiên đang sử dụng.');
      throw error;
    } finally { connection.release(); }
  }

  await expireDue(); // Recover persisted deadlines, including expiry while Backend was stopped.

  return {
    snapshot,
    isHealthy: () => healthy,
    onChange(callback) { publish = callback; },
    handoffFor(machineId, userId, now) {
      const move = userId && lastMoves.get(userId);
      if (!healthy || !move || move.previousMachineId !== machineId || move.session.status !== 'active' || move.session.expiresAt <= now) return null;
      const { sessionId, machineId: toMachineId } = move.session;
      const eventId = notification('session.transfer', sessionId, userId, {}, { key: move.transferId }).eventId;
      return { toMachineId, eventId };
    },
    start({ machineId, userId, packageId } = {}, { assertPresent } = {}) {
      if (stopped) return Promise.reject(new SessionError('SERVER_STOPPING', 'Server đang dừng; hãy kết nối lại.'));
      if (!machineIds.has(machineId)) return Promise.reject(new SessionError('UNKNOWN_MACHINE', 'Máy chưa được đăng ký.'));
      if (!validId(packageId)) return Promise.reject(new SessionError('INVALID_PACKAGE', 'Gói thời gian không hợp lệ.'));
      if (!validId(userId)) return Promise.reject(new SessionError('INVALID_CUSTOMER', 'Hãy chọn tài khoản Customer.'));
      return serialize(async () => {
        if (!healthy || typeof assertPresent !== 'function') throw new SessionError('DATABASE_UNAVAILABLE', 'Chưa xác minh được máy và phiên. Hãy đồng bộ lại trước khi cấp giờ.');
        const stillPresent = await assertPresent(machineId, userId);
        const sessionId = await transaction(async connection => {
          // Locks also serialize writers using independent connections/processes.
          const [[customer]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE FOR UPDATE", [userId]);
          if (!customer) throw new SessionError('INVALID_CUSTOMER', 'Không tìm thấy Customer đang hoạt động.');
          await connection.execute('SELECT machine_id FROM machines WHERE machine_id = ? FOR UPDATE', [machineId]);
          await assertRental?.(connection,machineId);
          const [[pack]] = await connection.execute('SELECT name, duration_minutes AS durationMinutes, price_vnd AS priceVnd FROM time_packages WHERE package_id = ? AND enabled = TRUE LOCK IN SHARE MODE', [packageId]);
          if (!pack) throw new SessionError('INVALID_PACKAGE', 'Gói không tồn tại hoặc đã ngừng áp dụng.');
          const now = Date.now();
          await connection.execute("UPDATE sessions SET status = 'expired', ended_at = expires_at WHERE (machine_id = ? OR user_id = ?) AND status = 'active' AND expires_at <= ?", [machineId, userId, now]);
          const [[occupied]] = await connection.execute("SELECT machine_id AS machineId FROM sessions WHERE status = 'active' AND (machine_id = ? OR user_id = ?) LIMIT 1", [machineId, userId]);
          if (occupied) throw new SessionError(occupied.machineId === machineId ? 'SESSION_ACTIVE' : 'USER_ACTIVE', occupied.machineId === machineId ? 'Máy đã có phiên đang sử dụng.' : 'Customer đã có phiên hoạt động trên máy khác.');
          stillPresent();
          const [result] = await connection.execute(
            "INSERT INTO sessions (machine_id, started_at, expires_at, status, user_id, package_id, package_name, price_vnd) VALUES (?, ?, ?, 'active', ?, ?, ?, ?)",
            [machineId, now, now + pack.durationMinutes * 60000, userId, packageId, pack.name, pack.priceVnd],
          );
          stillPresent();
          return String(result.insertId);
        });
        await refresh();
        publish();
        return Object.values(latest).find(session => session?.sessionId === sessionId);
      });
    },
    end({ sessionId } = {}) {
      if (stopped) return Promise.reject(new SessionError('SERVER_STOPPING', 'Server đang dừng; hãy kết nối lại.'));
      if (typeof sessionId !== 'string' || !/^[1-9]\d{0,19}$/.test(sessionId)) {
        return Promise.reject(new SessionError('INVALID_SESSION', 'Session ID không hợp lệ.'));
      }
      return serialize(async () => {
        const session = await transaction(async connection => {
          const [[found]] = await connection.execute(`SELECT ${columns} FROM sessions s LEFT JOIN users u ON u.user_id = s.user_id WHERE session_id = ? FOR UPDATE`, [sessionId]);
          if (!found || !machineIds.has(found.machineId)) throw new SessionError('UNKNOWN_SESSION', 'Không tìm thấy phiên.');
          if (found.status === 'active') {
            const now = Date.now();
            found.status = found.expiresAt <= now ? 'expired' : 'ended';
            found.endedAt = Math.min(now, found.expiresAt);
            await connection.execute('UPDATE sessions SET status = ?, ended_at = ? WHERE session_id = ?', [found.status, found.endedAt, sessionId]);
          }
          return found;
        });
        await refresh();
        publish();
        return session;
      });
    },
    transfer({ sessionId, fromMachineId, toMachineId, operationId, recoverOffline } = {}, { adminUserId, assertDestination, assertSource, notifications, lockSupport, finishSupport } = {}) {
      if (stopped) return Promise.reject(new SessionError('SERVER_STOPPING', 'Server đang dừng; hãy kết nối lại.'));
      if (typeof sessionId !== 'string' || !/^[1-9]\d{0,19}$/.test(sessionId) || BigInt(sessionId) > 18446744073709551615n) {
        return Promise.reject(new SessionError('INVALID_SESSION', 'Session ID không hợp lệ.'));
      }
      if (operationId !== undefined && !isHandoffId(operationId)) return Promise.reject(new SessionError('INVALID_OPERATION_ID', 'Mã thao tác không hợp lệ.'));
      if (handoffUnavailable || (operationId && !handoffAvailable)) {
        return Promise.reject(new SessionError('HANDOFF_UNAVAILABLE', 'Server chưa hỗ trợ tra cứu chuyển phiên.'));
      }
      if (!validId(adminUserId) || typeof assertDestination !== 'function') return Promise.reject(new SessionError('FORBIDDEN', 'Chỉ Admin được chuyển phiên.'));
      if (![fromMachineId, toMachineId].every(id => typeof id === 'string' && id.length > 0 && id.length <= 32)) {
        return Promise.reject(new SessionError('UNKNOWN_MACHINE', 'Máy nguồn hoặc máy đích chưa được đăng ký.'));
      }
      const id = handoffAvailable ? operationId ?? randomUUID() : null;
      function validateMachines() {
        if (!machineIds.has(fromMachineId) || !machineIds.has(toMachineId)) throw new SessionError('UNKNOWN_MACHINE', 'Máy nguồn hoặc máy đích chưa được đăng ký.');
        if (fromMachineId === toMachineId) throw new SessionError('SAME_MACHINE', 'Hãy chọn máy khác máy nguồn.');
      }
      if (!id) {
        try { validateMachines(); } catch (error) { return Promise.reject(error); }
      }
      return serialize(async () => {
        const { moved, notice, operation } = await transaction(async connection => {
          const [[admin]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'admin' AND enabled = TRUE LOCK IN SHARE MODE", [adminUserId]);
          if (!admin) throw new SessionError('FORBIDDEN', 'Admin không còn quyền chuyển phiên.');
          const claim = id ? await lockHandoff(connection, { operationId: id, adminUserId, sessionId, fromMachineId, toMachineId }) : null;
          if (id && !claim) throw new SessionError('HANDOFF_ID_CONFLICT', 'Mã thao tác đã được sử dụng cho yêu cầu khác.');
          if (claim && claim.status !== 'pending') return { operation: claim };
          if (claim) await connection.query('SAVEPOINT handoff_business');
          try {
            validateMachines();
            const [[hint]] = await connection.execute('SELECT user_id FROM sessions WHERE session_id = ?', [sessionId]);
            if (!hint) throw new SessionError('UNKNOWN_SESSION', 'Không tìm thấy phiên nguồn.');
            if (!hint.user_id) throw new SessionError('LEGACY_SESSION', 'Phiên legacy chưa gắn Customer, không thể chuyển máy.');
            // Match start's lock order: Customer, machine rows, then session.
            const [[customer]] = await connection.execute("SELECT user_id FROM users WHERE user_id = ? AND role = 'customer' AND enabled = TRUE FOR UPDATE", [hint.user_id]);
            if (!customer) throw new SessionError('INVALID_CUSTOMER', 'Customer không còn hoạt động.');
            const [lockedMachines] = await connection.execute('SELECT machine_id FROM machines WHERE machine_id IN (?, ?) ORDER BY machine_id FOR UPDATE', [fromMachineId, toMachineId].sort());
            if (lockedMachines.length !== 2) throw new SessionError('UNKNOWN_MACHINE', 'Không tìm thấy máy nguồn hoặc máy đích.');
            await lockSupport?.(connection);
            await assertRental?.(connection,toMachineId);
            const [[found]] = await connection.execute(`SELECT ${columns} FROM sessions s LEFT JOIN users u ON u.user_id = s.user_id WHERE s.session_id = ? FOR UPDATE`, [sessionId]);
            if (!found) throw new SessionError('UNKNOWN_SESSION', 'Không tìm thấy phiên nguồn.');
            if (found.machineId !== fromMachineId) throw new SessionError('SOURCE_CHANGED', 'Phiên đã đổi máy. Hãy kiểm tra trạng thái mới nhất.');
            if (found.status !== 'active' || found.expiresAt <= Date.now()) throw new SessionError('SESSION_INACTIVE', 'Phiên đã kết thúc hoặc hết thời gian.');
            const [occupied] = await connection.execute("SELECT session_id FROM sessions WHERE machine_id = ? AND status = 'active' FOR UPDATE", [toMachineId]);
            if (occupied.length) throw new SessionError('DESTINATION_BUSY', 'Máy đích đang có phiên sử dụng.');
            const stillPresent = await assertDestination(toMachineId, found.userId, connection);
            await assertSource?.(connection, found, adminUserId, recoverOffline === true, id);
            const transferredAt = Date.now();
            await connection.execute('UPDATE sessions SET machine_id = ? WHERE session_id = ?', [toMachineId, sessionId]);
            const [log] = await connection.execute('INSERT INTO session_transfers (session_id, from_machine_id, to_machine_id, transferred_at, admin_user_id) VALUES (?, ?, ?, ?, ?)', [sessionId, fromMachineId, toMachineId, transferredAt, adminUserId]);
            const notice = await notifications?.record(connection, notification('session.transfer', sessionId, found.userId,
              { machineId: toMachineId, fromMachineId }, { at: transferredAt, key: String(log?.insertId ?? transferredAt) }));
            const moved = { ...found, machineId: toMachineId };
            const operation = claim && await finishHandoff(connection, claim, 'committed', {
              transferId: String(log.insertId), session: { sessionId, machineId: toMachineId, status: found.status, expiresAt: found.expiresAt, priceVnd: found.priceVnd },
            });
            // Any final presence or expiry failure must revert both the session and its outcome.
            stillPresent();
            if (found.expiresAt <= Date.now()) throw new SessionError('SESSION_INACTIVE', 'Phiên đã hết thời gian trong lúc chuyển.');
            if (finishSupport) await finishSupport(connection,operation);
            return { moved, notice, operation };
          } catch (error) {
            if (!claim || !(error instanceof SessionError)) throw error;
            await connection.query('ROLLBACK TO SAVEPOINT handoff_business');
            const operation = await finishHandoff(connection, claim, 'rejected', { code: error.code, message: error.message });
            if (finishSupport) await finishSupport(connection,operation);
            return { operation };
          }
        });
        if (!moved) return { session: operation.result.session ?? null, operation };
        // Commit succeeded: revoke the source cache even if the subsequent DB read fails.
        latest[fromMachineId] = null;
        latest[toMachineId] = moved;
        revision += 1;
        void notifications?.publish(notice);
        // serialize() publishes the cache as unverified if refresh fails.
        await refresh();
        publish();
        return { session: moved, operation };
      });
    },
    applyExtension(operation) {
      if (stopped) return Promise.reject(new SessionError('SERVER_STOPPING', 'Server đang dừng; hãy kết nối lại.'));
      return serialize(async () => {
        const result = await transaction(operation);
        // Keep the committed deadline even if the subsequent snapshot read fails.
        // A retry of an old confirmation must never resurrect an ended session.
        if (result.applied) { latest[result.session.machineId] = result.session; revision += 1; schedule(); }
        try { await refresh(); } catch (error) { publish(); throw error; }
        publish();
        return result;
      });
    },
    async close() {
      stopped = true;
      clearTimeout(timer);
      await queue;
    },
  };
}

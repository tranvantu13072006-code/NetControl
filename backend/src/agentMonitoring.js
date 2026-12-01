import { randomBytes, randomUUID } from 'node:crypto';
import { deviceIdentity, fingerprint, isChallenge, isDeviceId, validAgentProof } from '../../shared/agentProtocol.js';
import { AccessError } from './auth.js';
import { isLoopbackBind, isLoopbackRequest } from './loopback.js';
import { notification } from './notifications.js';
import { agentPolicy, incidentEvidence, presenceOf, qualitySummary, validateAgentReport } from './agentData.js';

const adminPath = '/api/admin/agent-devices';
const agentPath = '/api/agent/v1';
const randomSecret = () => randomBytes(32).toString('base64url');
const fail = (status, code) => { throw new AccessError(status, code, 'Không thể thực hiện yêu cầu giám sát Agent.'); };
const isDuplicate = error => error.code === 'ER_DUP_ENTRY';
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
const columns = `machine_id AS machineId, device_id AS deviceId, public_key AS publicKey,
  enrolled_at AS enrolledAt, credential_version AS credentialVersion, revoked_at AS revokedAt,
  last_seen_at AS lastSeenAt, generation, sequence_no AS seq, graceful_stop AS gracefulStop,
  inventory, telemetry, telemetry_at AS telemetryAt, telemetry_generation AS telemetryGeneration, quality`;
const incidentFields = 'incident_id AS id, machine_id AS machineId, category, evidence, opened_at AS openedAt, updated_at AS updatedAt, resolved_at AS resolvedAt';
const incidentSeverity = item => item.category === 'active_session_loss' ? 'critical' :
  item.category === 'high_rtt' || item.category === 'contact_loss' && item.evidence === 'offline' ? 'warning' : 'info';

async function transaction(pool, work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

async function audit(db, machineId, deviceId, type, actorId, now) {
  await db.execute('INSERT INTO agent_audit (machine_id,device_id,event_type,actor_id,observed_at) VALUES (?,?,?,?,?)',
    [machineId, deviceId, type, actorId, now]);
}

export async function registerAgentMonitoring(app, { pool, io, auth, catalog, machines, sessions, notifications,
  host, enabled = false, loopback = false, localManagement = false, overrides, now = Date.now }) {
  const policy = agentPolicy(enabled ? overrides : undefined);
  const knownMachines = new Set(catalog.map(row => row.machineId));
  let schemaReady = false;
  if (enabled) {
    try {
      const [[row]] = await pool.execute(`SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('agent_pairings','agent_devices','agent_audit','agent_incidents')`);
      schemaReady = Number(row.total) === 4;
    } catch { /* Leave existing business routes usable when monitoring storage is unavailable. */ }
  }
  const challenges = new Map(), leases = new Map(), requests = new Map(), rejected = new Map(), opening = new Set();
  let available = false, rows = [], pending = [], active = [], snapshotSignature, sweep, dirty = false, closed = false, pruneAt = 0;
  const admin = auth.middleware('admin');
  const ensureSchema = () => { if (!schemaReady) fail(503, 'AGENT_MONITORING_UNAVAILABLE'); };
  const ensureMachine = id => { if (!knownMachines.has(id)) fail(404, 'AGENT_MACHINE_UNKNOWN'); };

  function rate(req, budget, group) {
    const at = now();
    for (const [key, entry] of requests) if (entry.until <= at) requests.delete(key);
    const key = `${group}:${req.socket.remoteAddress}`;
    if (!requests.has(key) && requests.size >= 512) fail(429, 'AGENT_RATE_LIMIT');
    const entry = requests.get(key) ?? { count: 0, until: at + 10_000 };
    requests.set(key, entry);
    if (++entry.count > budget) fail(429, 'AGENT_RATE_LIMIT');
  }

  function secure(req, _res, next) {
    if (req.socket.encrypted ||
        (loopback && isLoopbackBind(host) && isLoopbackRequest(req) && req.headers['x-forwarded-proto'] === undefined)) return next();
    fail(403, 'AGENT_TLS_REQUIRED');
  }

  const readDevice = async (db, deviceId, lock = false) => (await db.execute(
    `SELECT ${columns} FROM agent_devices WHERE device_id=?${lock ? ' FOR UPDATE' : ''}`, [deviceId],
  ))[0][0];
  const lockMachine = (db, id) => db.execute('SELECT machine_id FROM machines WHERE machine_id=? FOR UPDATE', [id]);
  const state = (row, at) => {
    const lease = leases.get(row.deviceId);
    return presenceOf(row, at, lease?.reported ? lease.generation : null, policy);
  };
  const parseRow = row => ({ ...row, inventory: decode(row.inventory), telemetry: decode(row.telemetry), quality: decode(row.quality) });

  function brief(at) {
    const losses = new Set(active.filter(event => event.category === 'active_session_loss').map(event => event.machineId));
    return rows.map(row => ({ machineId: row.machineId, presence: state(row, at), activeLoss: losses.has(row.machineId),
      simulated: row.inventory?.platform === 'simulation' }));
  }

  function notifyChange() {
    const shape = JSON.stringify([available, available ? brief(now()) : [], available ? pending : [], available ? active : []]);
    if (shape === snapshotSignature) return;
    snapshotSignature = shape;
    // A hint carries no private device data. Each follow-up read authenticates Admin again.
    io.to('admins').emit('agent:state');
  }

  async function reconcile() {
    const at = now();
    for (const [id, lease] of leases) if (at - lease.at >= policy.staleMs) leases.delete(id);
    const [[devices], [pairs], [incidents]] = await Promise.all([
      pool.query(`SELECT ${columns} FROM agent_devices ORDER BY machine_id`),
      pool.execute('SELECT machine_id AS machineId, expires_at AS expiresAt FROM agent_pairings WHERE expires_at>? ORDER BY machine_id', [at]),
      pool.query(`SELECT ${incidentFields} FROM agent_incidents WHERE active_key=1 ORDER BY opened_at`),
    ]);
    const browser = new Map(machines.publicSnapshot().map(row => [row.machineId, row.status === 'online']));
    const business = sessions.snapshot().sessions;
    const verified = sessions.isHealthy() !== false;
    const existing = new Map(incidents.map(item => [JSON.stringify([item.machineId, item.category]), item]));
    const deviceRows = devices.map(parseRow);
    let changed = false;
    for (const row of deviceRows) {
      const presence = state(row, at);
      const expected = incidentEvidence({ presence, session: business[row.machineId], sessionVerified: verified,
        browser: browser.get(row.machineId), quality: qualitySummary(row.quality, at) }, at, policy);
      for (const [category, evidence] of Object.entries(expected)) {
        const key = JSON.stringify([row.machineId, category]);
        const open = existing.get(key);
        existing.delete(key);
        if (open?.evidence === evidence) continue;
        changed = true;
        if (open) {
          await pool.execute('UPDATE agent_incidents SET evidence=?, updated_at=? WHERE incident_id=?', [evidence, at, open.id]);
          continue;
        }
        const id = randomUUID();
        const notice = await transaction(pool, async db => {
          await db.execute('INSERT INTO agent_incidents (incident_id,machine_id,category,evidence,opened_at,updated_at) VALUES (?,?,?,?,?,?)',
            [id, row.machineId, category, evidence, at, at]);
          if (category === 'active_session_loss') return notifications.record(db, notification('agent.contact_lost', id, 0, { machineId: row.machineId }, { at }));
        });
        if (notice) await notifications.publish(notice).catch(() => {});
      }
    }
    for (const open of existing.values()) {
      const row = deviceRows.find(device => device.machineId === open.machineId);
      const presence = row && state(row, at);
      // A restart or unhealthy session snapshot is not itself evidence of recovery.
      if (presence === 'unverified' || (open.category === 'active_session_loss' && !verified && presence === 'offline')) continue;
      if (open.category === 'contact_loss' && presence === 'online' &&
          (row.telemetryAt == null || row.generation !== row.telemetryGeneration || at - row.telemetryAt > policy.sampleMs * 2 + policy.heartbeatMs)) continue;
      changed = true;
      const notice = await transaction(pool, async db => {
        await db.execute('UPDATE agent_incidents SET active_key=NULL, resolved_at=?, updated_at=? WHERE incident_id=?', [at, at, open.id]);
        if (open.category === 'contact_loss' && presence === 'online') {
          await audit(db, row.machineId, row.deviceId, 'recovered', null, at);
          return notifications.record(db, notification('agent.recovered', open.id, 0, { machineId: row.machineId }, { at }));
        }
      });
      if (notice) await notifications.publish(notice).catch(() => {});
    }
    if (at >= pruneAt) {
      await pool.execute('DELETE FROM agent_pairings WHERE expires_at<=? LIMIT 500', [at]);
      await pool.execute("DELETE FROM agent_audit WHERE observed_at<? AND event_type<>'revoked' LIMIT 500", [at - policy.retentionMs]);
      await pool.execute('DELETE FROM agent_incidents WHERE resolved_at<? LIMIT 500', [at - policy.retentionMs]);
      pruneAt = at + 300_000;
    }
    rows = deviceRows;
    pending = pairs;
    active = changed ? (await pool.query(`SELECT ${incidentFields} FROM agent_incidents WHERE active_key=1 ORDER BY opened_at`))[0] : incidents;
    available = true;
  }

  function refresh() {
    if (!schemaReady || closed) return;
    if (sweep) { dirty = true; return; }
    sweep = reconcile().catch(() => { available = false; }).finally(() => {
      sweep = null;
      if (!closed) notifyChange();
      if (dirty) { dirty = false; refresh(); }
    });
  }
  const timer = schemaReady ? setInterval(refresh, policy.sweepMs).unref() : null;
  refresh();

  app.get(adminPath, admin, (_req, res) => res.json({
    available, observedAt: now(), devices: available ? brief(now()) : [],
  }));
  app.get(`${adminPath}/:id`, admin, async (req, res) => {
    ensureSchema();
    const id = req.params.id;
    ensureMachine(id);
    const [[devices], [pairs], [events], [incidents]] = await Promise.all([
      pool.execute(`SELECT ${columns} FROM agent_devices WHERE machine_id=?`, [id]),
      pool.execute('SELECT expires_at AS expiresAt FROM agent_pairings WHERE machine_id=? AND expires_at>?', [id, now()]),
      pool.execute(`SELECT event_type AS type, LEFT(device_id,12) AS fingerprint, CAST(actor_id AS CHAR) AS actorId,
        observed_at AS at FROM agent_audit WHERE machine_id=? ORDER BY audit_id DESC LIMIT 20`, [id]),
      pool.execute(`SELECT ${incidentFields} FROM agent_incidents WHERE machine_id=?
        ORDER BY active_key DESC, updated_at DESC LIMIT 20`, [id]),
    ]);
    const row = devices[0] && parseRow(devices[0]);
    const at = now();
    const presence = row ? state(row, at) : 'unenrolled';
    const freshness = row?.telemetryAt == null ? 'missing' : presence === 'online' && row.telemetryGeneration === row.generation &&
      at - row.telemetryAt <= policy.sampleMs * 2 + policy.heartbeatMs ? 'fresh' : 'stale';
    res.json({ machineId: id, presence, pending: pairs[0] ?? null, events,
      ...(localManagement && !req.socket.encrypted ? { management: 'launcher' } : {}),
      incidents: incidents.map(item => ({ ...item, severity: incidentSeverity(item) })), observedAt: at,
      device: row ? { fingerprint: row.deviceId.slice(0, 12), enrolledAt: row.enrolledAt, credentialVersion: row.credentialVersion,
        revokedAt: row.revokedAt, lastSeenAt: row.lastSeenAt, stop: !!row.gracefulStop, generation: row.generation?.slice(0, 8) ?? null,
        inventory: row.inventory, telemetry: row.telemetry, telemetryAt: row.telemetryAt, freshness,
        quality: qualitySummary(row.quality, at), simulated: row.inventory?.platform === 'simulation' } : null });
  });
  app.post(`${adminPath}/:id/pairing`, admin, secure, async (req, res) => {
    ensureSchema();
    rate(req, 18, 'admin');
    const id = req.params.id;
    ensureMachine(id);
    const code = randomSecret(), at = now(), expiresAt = at + policy.pairingMs;
    await transaction(pool, async db => {
      await lockMachine(db, id);
      const [[existing]] = await db.execute('SELECT revoked_at AS revokedAt FROM agent_devices WHERE machine_id=? FOR UPDATE', [id]);
      if (existing && existing.revokedAt == null) fail(409, 'AGENT_ALREADY_ENROLLED');
      await db.execute(`INSERT INTO agent_pairings (machine_id,digest,expires_at,issued_by) VALUES (?,?,?,?)
        ON DUPLICATE KEY UPDATE digest=VALUES(digest), expires_at=VALUES(expires_at), issued_by=VALUES(issued_by)`,
      [id, fingerprint(code), expiresAt, req.user.userId]);
      await audit(db, id, null, 'pairing_issued', req.user.userId, at);
    });
    refresh();
    res.status(201).json({ code, expiresAt });
  });
  app.post(`${adminPath}/:id/revoke`, admin, secure, async (req, res) => {
    ensureSchema();
    rate(req, 18, 'admin');
    const id = req.params.id;
    ensureMachine(id);
    const at = now();
    const deviceId = await transaction(pool, async db => {
      await lockMachine(db, id);
      const [[row]] = await db.execute('SELECT device_id AS deviceId, revoked_at AS revokedAt FROM agent_devices WHERE machine_id=? FOR UPDATE', [id]);
      if (!row) fail(404, 'AGENT_NOT_ENROLLED');
      if (row.revokedAt != null) return row.deviceId;
      await db.execute('UPDATE agent_devices SET revoked_at=?, generation=NULL WHERE machine_id=?', [at, id]);
      await db.execute('DELETE FROM agent_pairings WHERE machine_id=?', [id]);
      await audit(db, id, row.deviceId, 'revoked', req.user.userId, at);
      return row.deviceId;
    });
    leases.delete(deviceId);
    refresh();
    res.json({ revoked: true });
  });

  app.use(agentPath, secure, (req, _res, next) => {
    ensureSchema();
    rate(req, req.path === '/report' ? 400 : 160, req.path === '/report' ? 'reports' : 'auth');
    next();
  });
  app.post(`${agentPath}/enroll`, async (req, res) => {
    const { body, signature } = req.body ?? {};
    const { machineId, code, publicKey } = body ?? {};
    ensureMachine(machineId);
    const at = now();
    const proof = isChallenge(code) && validAgentProof(publicKey, 'enroll', body, signature);
    const deviceId = proof ? deviceIdentity(publicKey) : null;
    try {
      const accepted = await transaction(pool, async db => {
        await lockMachine(db, machineId);
        const [[pair]] = await db.execute('SELECT digest,expires_at AS expiresAt,issued_by AS issuedBy FROM agent_pairings WHERE machine_id=? FOR UPDATE', [machineId]);
        const [[bound]] = await db.execute('SELECT device_id AS deviceId, revoked_at AS revokedAt FROM agent_devices WHERE machine_id=? FOR UPDATE', [machineId]);
        if (!proof || !pair || pair.expiresAt <= now() || pair.digest !== fingerprint(code) || (bound && bound.revokedAt == null)) {
          if (at - (rejected.get(machineId) ?? -Infinity) >= 60_000) {
            await audit(db, machineId, null, 'enrollment_rejected', null, at);
            rejected.set(machineId, at);
          }
          return false;
        }
        const [[revoked]] = await db.execute("SELECT 1 FROM agent_audit WHERE device_id=? AND event_type='revoked' LIMIT 1", [deviceId]);
        if (revoked || bound?.deviceId === deviceId) return false;
        if (bound) {
          await db.execute(`UPDATE agent_devices SET device_id=?,public_key=?,enrolled_at=?,credential_version=credential_version+1,
            revoked_at=NULL,last_seen_at=NULL,generation=NULL,sequence_no=0,graceful_stop=FALSE,inventory=NULL,
            telemetry=NULL,telemetry_at=NULL,telemetry_generation=NULL,quality=NULL WHERE machine_id=?`, [deviceId, publicKey, at, machineId]);
        } else {
          await db.execute('INSERT INTO agent_devices (machine_id,device_id,public_key,enrolled_at) VALUES (?,?,?,?)',
            [machineId, deviceId, publicKey, at]);
        }
        await db.execute('DELETE FROM agent_pairings WHERE machine_id=?', [machineId]);
        await audit(db, machineId, deviceId, bound ? 'replaced' : 'enrolled', pair.issuedBy, at);
        return true;
      });
      if (!accepted) fail(403, 'AGENT_PAIRING_REJECTED');
    } catch (error) {
      if (isDuplicate(error)) fail(409, 'AGENT_CREDENTIAL_BOUND');
      throw error;
    }
    refresh();
    res.status(201).json({ deviceId, machineId });
  });
  app.post(`${agentPath}/challenge`, (req, res) => {
    const { deviceId } = req.body ?? {};
    if (!isDeviceId(deviceId)) fail(400, 'AGENT_ID_INVALID');
    const at = now();
    for (const [key, value] of challenges) if (value.until <= at) challenges.delete(key);
    if (challenges.size >= 512) fail(429, 'AGENT_RATE_LIMIT');
    const challenge = randomSecret();
    // Independent nonces prevent an unauthenticated request from replacing another challenge.
    challenges.set(challenge, { deviceId, until: at + 15_000 });
    res.json({ challenge });
  });
  app.post(`${agentPath}/connect`, async (req, res) => {
    const { body, signature } = req.body ?? {};
    const { deviceId, challenge } = body ?? {};
    const issued = challenges.get(challenge);
    if (!isDeviceId(deviceId) || issued?.deviceId !== deviceId || issued.until <= now()) fail(401, 'AGENT_CHALLENGE_INVALID');
    challenges.delete(challenge);
    if (opening.has(deviceId)) fail(409, 'AGENT_LEASE_ACTIVE');
    opening.add(deviceId);
    try {
      const generation = randomUUID(), at = now();
      const machineId = await transaction(pool, async db => {
        const row = await readDevice(db, deviceId, true);
        if (!row || !validAgentProof(row.publicKey, 'connect', body, signature)) fail(401, 'AGENT_PROOF_INVALID');
        if (row.revokedAt != null) fail(403, 'AGENT_REVOKED');
        const existing = leases.get(deviceId);
        if (existing && at - existing.at < policy.staleMs) fail(409, 'AGENT_LEASE_ACTIVE');
        await db.execute('UPDATE agent_devices SET generation=?, sequence_no=0 WHERE device_id=?', [generation, deviceId]);
        await audit(db, row.machineId, deviceId, 'authenticated', null, at);
        return row.machineId;
      });
      leases.set(deviceId, { generation, at, reported: false });
      res.json({ generation, machineId, heartbeatMs: policy.heartbeatMs, sampleMs: policy.sampleMs });
    } finally {
      opening.delete(deviceId);
    }
  });

  async function ingest(req, res, action) {
    const { body, signature } = req.body ?? {};
    const { deviceId, generation, seq } = body ?? {};
    if (!isDeviceId(deviceId) || typeof generation !== 'string' || !Number.isSafeInteger(seq) || seq < 1) fail(400, 'AGENT_DATA_INVALID');
    const at = now();
    const lease = leases.get(deviceId);
    if (!lease || lease.generation !== generation || at - lease.at >= policy.staleMs) fail(409, 'AGENT_GENERATION_STALE');
    await transaction(pool, async db => {
      const row = await readDevice(db, deviceId, true);
      if (!row || row.revokedAt != null) fail(403, 'AGENT_REVOKED');
      if (row.generation !== generation || seq <= Number(row.seq)) fail(409, 'AGENT_GENERATION_STALE');
      if (!validAgentProof(row.publicKey, action, body, signature)) fail(401, 'AGENT_PROOF_INVALID');
      if (action === 'leave') {
        await db.execute('UPDATE agent_devices SET sequence_no=?, generation=NULL, graceful_stop=TRUE WHERE device_id=?', [seq, deviceId]);
        await audit(db, row.machineId, deviceId, 'stopped', null, at);
        return;
      }
      if (Number(row.seq) && at - row.lastSeenAt < policy.heartbeatMs * .45) fail(429, 'AGENT_RATE_LIMIT');
      const data = validateAgentReport(body, at);
      if (data.inventory?.platform === 'simulation' && !(loopback && isLoopbackRequest(req))) fail(403, 'AGENT_QA_ONLY');
      const sample = data.telemetryCurrent && (row.telemetryGeneration !== generation || at - row.telemetryAt >= policy.sampleMs * .75);
      await db.execute(`UPDATE agent_devices SET sequence_no=?,last_seen_at=?,graceful_stop=FALSE,
        inventory=COALESCE(?,inventory),telemetry=COALESCE(?,telemetry),telemetry_at=COALESCE(?,telemetry_at),
        telemetry_generation=COALESCE(?,telemetry_generation),quality=? WHERE device_id=?`,
      [seq, at, data.inventory ? JSON.stringify(data.inventory) : null, sample ? JSON.stringify(data.telemetry) : null,
        sample ? at : null, sample ? generation : null, JSON.stringify(data.quality), deviceId]);
    });
    if (leases.get(deviceId) === lease) {
      if (action === 'leave') leases.delete(deviceId);
      else {
        lease.at = Math.max(lease.at, at);
        lease.reported = true;
      }
    }
    // Batching is handled by the periodic sweep. No per-sample React broadcasts.
    res.json({ observedAt: at, seq });
  }
  app.post(`${agentPath}/report`, (req, res) => ingest(req, res, 'report'));
  app.post(`${agentPath}/leave`, (req, res) => ingest(req, res, 'leave'));

  return { async close() {
    closed = true;
    clearInterval(timer);
    await sweep;
  } };
}

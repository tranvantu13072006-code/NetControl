import { X509Certificate } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPool } from '../src/db/pool.js';
import { createUser } from '../src/auth.js';
import { createNetControlServer } from '../src/server.js';
import { seedSingleHostRoom } from '../src/singleHostRoom.js';
import { supportTablesReady } from '../src/support.js';
import { officialTarget, officialDatabaseUser } from './official-database.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const schemaName = /^(?:netcontrol_pilot_[a-z0-9_]{1,40}|netcontrol_final_(?:demo|test))$/;
const qaTables = ['notifications', 'notification_reads', 'agent_pairings', 'agent_devices', 'agent_audit',
  'agent_incidents', 'session_handoff_operations'];
export const pilotMachines = ['PC-01', 'PC-02'];
export const pilotUsers = { admin: 'pilot_admin', customer: 'pilot_customer' };
const fail = code => { throw new Error(code); };
const portValid = (value, min = 1) => Number.isInteger(value) && value >= min && value <= 65535;
const privateIp = value => isIPv4(value) && /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(value);

export async function loadPilot(configPath, { allowLan = false, allowLocalRoot = false, env = process.env } = {}) {
  const file = resolve(configPath);
  const raw = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const { database: db, host, port } = raw ?? {};
  if (typeof db?.schema !== 'string' || !schemaName.test(db.schema) || typeof db.user !== 'string' || !db.user.trim() ||
      !portValid(db.port ?? 3306) || typeof env.NETCONTROL_PILOT_DB_PASSWORD !== 'string') fail('PILOT_DB_CONFIG_INVALID');
  const local = host === '127.0.0.1';
  if ((!local && !(allowLan && privateIp(host))) || !portValid(port, 1024) || port === 3000) fail('PILOT_BIND_INVALID');
  if (db.user.toLowerCase() === 'root' && !(local && allowLocalRoot)) fail('PILOT_DB_ACCOUNT_INVALID');
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') fail('PILOT_TLS_VALIDATION_DISABLED');
  if (['agentMonitoring', 'handoffOperations'].some(key => raw[key] !== undefined && typeof raw[key] !== 'boolean')) fail('PILOT_FEATURE_INVALID');
  let url;
  try { url = new URL(raw.origin); } catch { fail('PILOT_ORIGIN_INVALID'); }
  if (url.protocol !== 'https:' || Number(url.port) !== port || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || (local && !['127.0.0.1', 'localhost'].includes(url.hostname))) fail('PILOT_ORIGIN_INVALID');
  if (!['certFile', 'keyFile', 'frontendDir'].every(key => typeof raw[key] === 'string' && raw[key].trim())) fail('PILOT_FILES_REQUIRED');
  const cert = await readFile(resolve(dirname(file), raw.certFile));
  const key = await readFile(resolve(dirname(file), raw.keyFile));
  const x509 = new X509Certificate(cert);
  const time = Date.now();
  if (time < Date.parse(x509.validFrom) || time > Date.parse(x509.validTo) ||
      !(isIPv4(url.hostname) ? x509.checkIP(url.hostname) : x509.checkHost(url.hostname, { subject: 'never' }))) fail('PILOT_CERTIFICATE_INVALID');
  const frontendDir = resolve(dirname(file), raw.frontendDir);
  const index = await readFile(resolve(frontendDir, 'index.html'), 'utf8');
  if (!/<script\b[^>]*\bsrc="\/assets\//.test(index)) fail('PILOT_FRONTEND_INVALID');
  return {
    origin: url.origin, frontendDir,
    database: { host: '127.0.0.1', port: db.port ?? 3306, user: db.user, database: db.schema,
      password: env.NETCONTROL_PILOT_DB_PASSWORD, charset: 'utf8mb4', connectionLimit: 5, queueLimit: 20,
      connectTimeout: 5000, multipleStatements: false },
    config: { host, port, origins: [url.origin], tls: { cert, key, minVersion: 'TLSv1.2' }, agentLoopback: false,
      agentMonitoring: raw.agentMonitoring ?? true, handoffOperations: raw.handoffOperations ?? true },
  };
}

function openPilotPool(options, official = false) {
  if (options.host !== '127.0.0.1' || (official
    ? options.database !== officialTarget.database || options.port !== officialTarget.port || options.user !== officialDatabaseUser
    : typeof options.database !== 'string' || !schemaName.test(options.database))) fail('PILOT_DB_TARGET_INVALID');
  const pool = createPool({ db: options });
  async function getConnection() {
    const db = await pool.getConnection();
    try {
      const [[selected]] = await db.query('SELECT DATABASE() AS target');
      if (selected.target !== options.database) fail('PILOT_DB_TARGET_INVALID');
    } catch (error) { db.release(); throw error; }
    const guard = method => (sql, args) => {
      if (typeof sql !== 'string' || /\bnetcontrol_db\b|^\s*(?:USE|TRUNCATE|DROP|(?:CREATE|ALTER)\s+(?:DATABASE|SCHEMA))\b/i.test(sql)) {
        fail('PILOT_SQL_TARGET_INVALID');
      }
      return db[method](sql, args);
    };
    return { query: guard('query'), execute: guard('execute'), beginTransaction: () => db.beginTransaction(),
      commit: () => db.commit(), rollback: () => db.rollback(), release: () => db.release() };
  }
  const invoke = method => async (sql, args) => {
    const db = await getConnection();
    try { return await db[method](sql, args); } finally { db.release(); }
  };
  return { query: invoke('query'), execute: invoke('execute'), getConnection, end: () => pool.end() };
}

export async function initializePilot(settings, { adminPassword, customerPassword, seed }) {
  if (![adminPassword, customerPassword].every(value => typeof value === 'string' && value.length >= 16 && value.length <= 128) ||
      adminPassword === customerPassword) fail('PILOT_SEED_PASSWORDS_INVALID');
  const pool = openPilotPool(settings.database);
  try {
    const [[count]] = await pool.query('SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
    if (Number(count.total) !== 0) fail('PILOT_SCHEMA_NOT_EMPTY');
    const migrations = (await readdir(resolve(root, 'database/migrations')))
      .filter(file => /^\d{3}_[a-z0-9_]+\.sql$/.test(file)).sort();
    if (!migrations.some(file => file.startsWith('014_')) ||
        migrations.some((file, i) => Number(file.slice(0, 3)) !== i + 2)) fail('PILOT_MIGRATION_SEQUENCE_INVALID');
    for (const name of ['database/schema.sql', ...migrations.map(file => 'database/migrations/' + file)]) {
      const text = (await readFile(resolve(root, name), 'utf8')).replace(/^\s*--[^\n]*$/gm, '')
        .replace(/\bnetcontrol_db\b/g, settings.database.database);
      for (const sql of text.split(';').map(item => item.trim()).filter(Boolean)) {
        if (/^(CREATE DATABASE|USE )/i.test(sql)) continue;
        await pool.query(sql);
      }
    }
    if (seed) { await seed(pool); return; }
    if (settings.config?.singleHostRoom === true) await seedSingleHostRoom(pool);
    await createUser(pool, { username: pilotUsers.admin, password: adminPassword }, 'admin');
    await createUser(pool, { username: pilotUsers.customer, password: customerPassword });
  } finally { await pool.end(); }
}

export async function startPilot(settings) {
  const pool = openPilotPool(settings.database, settings.official === true);
  let server;
  try {
    const [[row]] = await pool.execute('SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (' +
      qaTables.map(() => '?').join(',') + ')', qaTables);
    if (Number(row.total) !== qaTables.length) fail('PILOT_MIGRATIONS_REQUIRED');
    if (settings.official && !await supportTablesReady(pool)) fail('PILOT_MIGRATIONS_REQUIRED');
    server = await createNetControlServer({ pool, config: settings.config, frontendDir: settings.frontendDir,
      topologyFile: null, paymentConfig: { mode: 'demo', message: 'QA · DEMO · Không chuyển tiền thật.' } });
    await server.listen();
    return { server, close: async () => { try { await server.close(); } finally { await pool.end(); } } };
  } catch (error) {
    try { await server?.close(); } finally { await pool.end(); }
    throw error;
  }
}

async function main() {
  const [action, configPath, ...flags] = process.argv.slice(2);
  if (!['init', 'serve'].includes(action) || !configPath ||
      flags.some(flag => !['--allow-lan', '--allow-local-root'].includes(flag))) fail('PILOT_USAGE');
  const settings = await loadPilot(configPath, { allowLan: flags.includes('--allow-lan'), allowLocalRoot: flags.includes('--allow-local-root') });
  const target = { database: settings.database.database, origin: settings.origin, mode: 'demo' };
  if (action === 'init') {
    await initializePilot(settings, { adminPassword: process.env.NETCONTROL_PILOT_ADMIN_PASSWORD, customerPassword: process.env.NETCONTROL_PILOT_CUSTOMER_PASSWORD });
    console.log(JSON.stringify({ ...target, initialized: true, machines: pilotMachines, users: pilotUsers }));
    return;
  }
  const runtime = await startPilot(settings);
  console.log(JSON.stringify({ ...target, listening: true, agentMonitoring: settings.config.agentMonitoring, handoffOperations: settings.config.handoffOperations }));
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    try { await runtime.close(); } catch { process.exitCode = 1; }
  };
  for (const signal of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGBREAK'] : [])]) process.once(signal, close);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    const code = error?.code ?? error?.message;
    console.error(typeof code === 'string' && /^(?:PILOT_|ER_|EADDRINUSE$|ECONNREFUSED$)[A-Z_]*$/.test(code) ? code : 'PILOT_START_FAILED');
    process.exitCode = 1;
  });
}


import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, createPrivateKey, X509Certificate } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import mysql from 'mysql2/promise';
import { initializePilot, pilotUsers } from './lan-pilot.mjs';
import { demoStep } from './local-demo-diagnostics.mjs';

export const host = '127.0.0.1';
export const integrated = Object.freeze({ schema: 'netcontrol_pilot_p0', dbPort: 3338, port: 5173, agentPort: 5271 });
export const presentationQa = Object.freeze({ schema: 'netcontrol_pilot_p1', dbPort: 3340, port: 5280, agentPort: 5281 });
const format = 'netcontrol-single-host-v1';
const windowsPowershell = join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const pass = () => randomBytes(24).toString('base64url');

export async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

export function ownedChild(executable, args, options = {}) {
  const process = spawn(executable, args, { windowsHide: true, stdio: 'ignore', ...options });
  let spawnError;
  process.once('error', error => { spawnError = error; });
  const exited = new Promise(done => {
    process.once('close', (code, signal) => done({ code, signal, error: spawnError }));
  });
  return { process, exited };
}

export function childFailure(code, result) {
  const error = new Error(code, { cause: result?.error });
  error.childExitCode = result?.code;
  return error;
}

async function requireTool(path, failure) {
  if (!isAbsolute(path) || !await exists(path) || !(await lstat(path)).isFile()) throw new Error(failure);
}

async function run(executable, args, options, failure) {
  const child = ownedChild(executable, args, options);
  const result = await Promise.race([child.exited, wait(45_000, null, { ref: false })]);
  if (result?.code === 0) return;
  if (!result) { child.process.kill(); await child.exited; }
  throw childFailure(failure, result);
}

export async function protectNewFolder(folder) {
  await run(windowsPowershell, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $directory = [IO.DirectoryInfo]::new($env:NETCONTROL_QA_PRIVATE_DIR)
    $acl = $directory.GetAccessControl()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($rule in @($acl.Access)) { $acl.RemoveAccessRuleAll($rule) }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $access = [Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($access)
    $directory.SetAccessControl($acl)
  `], { env: { ...process.env, NETCONTROL_QA_PRIVATE_DIR: folder } }, 'DEMO_PRIVATE_ACL_FAILED');
}

async function verifiedDirectory(path) {
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error('DEMO_LAB_PATH_UNSAFE');
}

export async function assertFreePort(port) {
  const probe = createServer();
  await new Promise((done, reject) => probe.once('error', reject).listen(port, host, done));
  await new Promise((done, reject) => probe.close(error => error ? reject(error) : done()));
}

export async function lockDemo(port) {
  const lock = createServer(socket => socket.destroy());
  const name = String.raw`\\.\pipe\netcontrol-local-demo-${port}`;
  try {
    await new Promise((done, reject) => lock.once('error', reject).listen(name, done));
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error('DEMO_ALREADY_RUNNING');
    throw error;
  }
  return () => new Promise((done, reject) => lock.close(error => error ? reject(error) : done()));
}

export async function connectVerified(lab, account, selected) {
  const db = await mysql.createConnection({ host, port: lab.dbPort, user: account.user, password: account.password,
    database: selected ?? undefined, multipleStatements: false, connectTimeout: 1500 });
  try {
    const [[row]] = await db.query('SELECT DATABASE() AS name, @@port AS port, @@datadir AS dir');
    if (row.name !== selected || Number(row.port) !== lab.dbPort || resolve(row.dir).toLowerCase() !== lab.data.toLowerCase()) {
      throw new Error('DEMO_QA_DATABASE_MISMATCH');
    }
    return db;
  } catch (error) { await db.end(); throw error; }
}

export const databaseOptions = lab => ({ host, port: lab.dbPort, database: lab.schema, ...lab.database.app,
  charset: 'utf8mb4', multipleStatements: false, connectionLimit: 5 });

async function prepareDatabase(lab, executable, bootstrap) {
  if (!(lab.submission === true && /^netcontrol_final_(demo|test)$/.test(lab.schema) &&
        Number.isInteger(lab.dbPort) && lab.dbPort >= 1024 && lab.dbPort !== 3306) &&
      ![integrated, presentationQa].some(profile => lab.schema === profile.schema && lab.dbPort === profile.dbPort)) {
    throw new Error('DEMO_QA_DATABASE_MISMATCH');
  }
  if (!await exists(lab.data)) {
    const installer = ['mysql_install_db.exe', 'mariadb-install-db.exe'].map(name => join(dirname(executable), name)).find(existsSync) ?? join(dirname(executable), 'mysql_install_db.exe');
    await requireTool(installer, 'DEMO_MARIADB_INSTALLER_REQUIRED');
    await run(installer, ['--datadir=' + lab.data, '--port=' + lab.dbPort, '--silent'],
      { cwd: lab.lab }, 'DEMO_MARIADB_INIT_FAILED');
  }
  await verifiedDirectory(lab.data);
  await verifiedDirectory(join(lab.data, 'mysql'));
  const { app, maintenance } = lab.database;
  await writeFile(bootstrap, [
    `ALTER USER 'root'@'localhost' IDENTIFIED BY '${pass()}';`,
    `CREATE DATABASE ${lab.schema} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    `CREATE USER IF NOT EXISTS '${app.user}'@'127.0.0.1' IDENTIFIED BY '${app.password}';`,
    `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON \`${lab.schema}\`.* TO '${app.user}'@'127.0.0.1';`,
    `CREATE USER IF NOT EXISTS '${maintenance.user}'@'127.0.0.1' IDENTIFIED BY '${maintenance.password}';`,
    `GRANT SHUTDOWN ON *.* TO '${maintenance.user}'@'127.0.0.1';`,
  ].join('\n') + '\n', { flag: 'wx', mode: 0o600 });
}

export async function startDatabase(lab, signal) {
  const exe = process.env.NETCONTROL_DEMO_MARIADB || join(process.env.SystemDrive ?? 'C:', '/xampp/mysql/bin/mysqld.exe');
  await requireTool(exe, 'DEMO_MARIADB_BINARY_REQUIRED');
  const readyMarker = join(lab.lab, 'schema-ready');
  const initialized = lab.managed && await exists(readyMarker);
  if (lab.managed && !initialized && await exists(lab.data)) throw new Error('DEMO_QA_DATABASE_UNVERIFIED');
  if (initialized && (!(await lstat(readyMarker)).isFile() || (await readFile(readyMarker, 'utf8')).trim() !== lab.schema)) {
    throw new Error('DEMO_QA_DATABASE_MISMATCH');
  }
  const bootstrap = lab.managed && !initialized ? join(lab.lab, 'bootstrap-' + randomUUID() + '.sql') : null;
  if (bootstrap) await prepareDatabase(lab, exe, bootstrap);
  await verifiedDirectory(lab.data);
  const child = ownedChild(exe, ['--no-defaults', '--console', '--basedir=' + resolve(exe, '../..'),
    '--datadir=' + lab.data, '--bind-address=' + host, '--port=' + lab.dbPort, '--skip-name-resolve',
    '--innodb-buffer-pool-size=128M', '--max-connections=30', ...(bootstrap ? ['--init-file=' + bootstrap] : [])],
  { cwd: lab.data, stdio: ['ignore', 'pipe', 'pipe'] });
  let startupCode;
  for (const stream of [child.process.stdout, child.process.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      if (/can't lock aria|unable to lock.*ibdata/i.test(line)) startupCode = 'DEMO_MARIADB_STORAGE_LOCKED';
      else if (/bind on tcp\/ip port|another server running on port/i.test(line)) startupCode = 'DEMO_MARIADB_BIND_FAILED';
      else if (/permission denied|access is denied/i.test(line)) startupCode ??= 'DEMO_MARIADB_STORAGE_DENIED';
    });
  }
  const failure = result => childFailure(startupCode || 'DEMO_MARIADB_EXITED', result);
  let verified = false;
  async function close() {
    try {
      if (verified && child.process.exitCode === null && child.process.signalCode === null) {
        const db = await connectVerified(lab, lab.database.maintenance, null);
        try { await db.query('SHUTDOWN'); } finally { await db.end().catch(() => {}); }
      }
    } finally {
      if (!await Promise.race([child.exited.then(() => true), wait(verified ? 8000 : 0, false, { ref: false })])) {
        child.process.kill();
        await child.exited;
        if (verified) throw new Error('DEMO_MARIADB_STOP_TIMEOUT');
      }
    }
  }
  try {
    for (let i = 0; i < 75; i++) {
      signal.throwIfAborted();
      const ended = await Promise.race([child.exited, wait(200, null)]);
      if (ended) throw failure(ended);
      try {
        const db = await connectVerified(lab, lab.database.app, lab.schema);
        verified = true;
        await db.end();
        break;
      } catch (error) { if (error.code !== 'ECONNREFUSED') throw error; }
    }
    if (!verified) throw new Error('DEMO_MARIADB_TIMEOUT');
    if (bootstrap) {
      await initializePilot({ database: databaseOptions(lab), config: { singleHostRoom: true } },
        { adminPassword: lab.accounts.admin.password, customerPassword: lab.accounts.customer.password, seed: lab.seed });
      await unlink(bootstrap);
      await writeFile(readyMarker, lab.schema + '\n', { flag: 'wx' });
    }
    return { ...child, close, failure };
  } catch (error) {
    try { await demoStep('Dừng MariaDB QA sau lỗi khởi chạy', close); }
    catch (stopError) { throw new AggregateError([error, stopError]); }
    throw error;
  } finally { if (bootstrap && await exists(bootstrap)) await unlink(bootstrap); }
}

export async function localTls(lab) {
  const folder = join(lab.lab, 'tls');
  if (!await exists(folder)) {
    const exe = process.env.NETCONTROL_DEMO_OPENSSL || join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/usr/bin/openssl.exe');
    await requireTool(exe, 'DEMO_OPENSSL_REQUIRED');
    const staging = join(lab.lab, 'tls-' + randomUUID());
    await mkdir(staging);
    const openssl = args => run(exe, args, { cwd: staging }, 'DEMO_TLS_GENERATION_FAILED');
    try {
      await openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1095', '-subj',
        '/CN=NetControl Single-Host QA CA', '-keyout', 'ca.key', '-out', 'ca.pem',
        '-addext', 'basicConstraints=critical,CA:true,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
      await openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=NetControl Single-Host Agent',
        '-keyout', 'server.key', '-out', 'server.csr']);
      await writeFile(join(staging, 'server.ext'), 'subjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:false\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\n');
      await openssl(['x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
        '-days', '730', '-sha256', '-extfile', 'server.ext', '-out', 'server.pem']);
    } finally { if (await exists(join(staging, 'ca.key'))) await unlink(join(staging, 'ca.key')); }
    await rename(staging, folder);
  }
  await verifiedDirectory(folder);
  const caFile = join(folder, 'ca.pem');
  const [ca, cert, key] = await Promise.all([caFile, join(folder, 'server.pem'), join(folder, 'server.key')].map(path => readFile(path)));
  const root = new X509Certificate(ca);
  const leaf = new X509Certificate(cert);
  const current = certificate => Date.parse(certificate.validFrom) <= Date.now() && Date.now() <= Date.parse(certificate.validTo);
  if (!root.ca || leaf.ca || !current(root) || !current(leaf) || !leaf.checkIP(host) ||
      !leaf.checkIssued(root) || !leaf.verify(root.publicKey) || !leaf.checkPrivateKey(createPrivateKey(key))) {
    throw new Error('DEMO_TLS_INVALID');
  }
  return { ca, caFile, options: { cert, key } };
}




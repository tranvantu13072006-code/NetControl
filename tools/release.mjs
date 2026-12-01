import { createHash, randomBytes } from 'node:crypto';
import { createConnection, createServer } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const local = join(root, '.local');
const host = '127.0.0.1';
const pipe = '\\\\.\\pipe\\netcontrol-submission-' + createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 24);
const [action = 'check', argument] = process.argv.slice(2);
const controller = new AbortController();
const { signal } = controller;
const privateFile = name => join(local, name);
const fail = code => { throw Error(code); };
const config = {};
try { Object.assign(config, parseEnv(await readFile(join(root, '.env'), 'utf8'))); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const setting = name => process.env[name] ?? config[name];
const password = () => randomBytes(24).toString('base64url');
const origin = port => 'http://' + host + ':' + port;

function binary(env, names, fallback) {
  const configured = setting(env);
  const candidates = configured ? [resolve(root, configured)] : [
    ...String(process.env.Path ?? process.env.PATH ?? '').split(';').filter(Boolean)
      .flatMap(folder => names.map(name => join(folder.replaceAll('"', ''), name))),
    ...(fallback ? [fallback] : []),
  ];
  const exe = candidates.find(file => existsSync(file));
  if (!exe) fail(env + '_REQUIRED');
  return exe;
}

function port(name, fallback) {
  const value = Number(setting(name) || fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535 || [3000, 3306].includes(value)) fail(name + '_INVALID');
  return value;
}

async function requireDirectory(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) fail('SUBMISSION_DIRECTORY_UNSAFE');
}

function preflight() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (process.platform !== 'win32' || major < 24 || (major === 24 && minor < 5)) fail('WINDOWS_NODE_24_5_OR_NEWER_REQUIRED');
  const mariadb = binary('NETCONTROL_MARIADB_BIN', ['mariadbd.exe', 'mysqld.exe'],
    join(process.env.SystemDrive ?? 'C:', '/xampp/mysql/bin/mysqld.exe'));
  const info = spawnSync(mariadb, ['--no-defaults', '--version'], { encoding: 'utf8', windowsHide: true });
  const version = /\b(\d+)\.(\d+)\.(\d+)-MariaDB\b/i.exec(info.stdout ?? '');
  if (info.status !== 0 || !version || +version[1] < 10 || (+version[1] === 10 && +version[2] < 4)) fail('MARIADB_10_4_OR_NEWER_REQUIRED');
  if (!['mysql_install_db.exe', 'mariadb-install-db.exe'].some(name => existsSync(join(dirname(mariadb), name)))) fail('MARIADB_INITIALIZER_REQUIRED');
  process.env.NETCONTROL_DEMO_MARIADB = mariadb;
  if (setting('NETCONTROL_RELEASE_AGENT') === '1') {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') fail('TLS_VERIFICATION_REQUIRED');
    process.env.NETCONTROL_DEMO_OPENSSL = binary('NETCONTROL_OPENSSL_BIN', ['openssl.exe'],
      join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/usr/bin/openssl.exe'));
  }
  return { node: process.versions.node, mariadb: version.slice(1).join('.') };
}

function control(command) {
  return new Promise((done, reject) => {
    let result = '';
    const socket = createConnection(pipe, () => socket.write(command + '\n'));
    socket.setEncoding('utf8');
    socket.setTimeout(2000, () => socket.destroy(Error('RELEASE_CONTROL_TIMEOUT')));
    socket.on('data', data => { result += data; });
    socket.once('end', () => done(result.trim()));
    socket.once('error', reject);
  });
}

async function ownLauncher(run) {
  const server = createServer(socket => {
    socket.setTimeout(2000, () => socket.destroy());
    socket.once('data', data => {
      if (data.toString().trim() !== 'stop') return socket.end(action);
      if (action !== 'start') return socket.end('busy');
      socket.end('stopping');
      controller.abort();
    });
    socket.on('error', () => {});
  });
  await new Promise((done, reject) => server.once('error', reject).listen(pipe, done));
  const stop = () => controller.abort();
  for (const name of ['SIGINT','SIGTERM','SIGBREAK']) process.once(name, stop);
  try { await run(); }
  finally { await new Promise(done => server.close(done)); }
}

async function bindProfile(services, schemaKind, dbPort) {
  await mkdir(local, { recursive:true });
  await requireDirectory(local);
  const lab = privateFile(schemaKind);
  const path = join(lab, 'generated-credentials.json');
  if (!existsSync(lab)) {
    await mkdir(lab);
    await services.protectNewFolder(lab);
    const account = username => ({ username, password:password() });
    const config = { version:1, database:{
      app:{user:'release_app',password:password()}, maintenance:{user:'release_stop',password:password()},
    }, accounts:{admin:account('demo_admin'),customer:account('demo_customer'),guest:account('demo_guest')} };
    await writeFile(path, JSON.stringify(config,null,2), { flag:'wx', mode:0o600 });
  }
  await requireDirectory(lab);
  if (!(await lstat(path)).isFile() || (await lstat(path)).isSymbolicLink()) fail('SUBMISSION_CREDENTIALS_INVALID');
  const { version, database, accounts } = JSON.parse(await readFile(path,'utf8'));
  if (version !== 1 || database?.app?.user !== 'release_app' || database?.maintenance?.user !== 'release_stop' ||
      accounts?.admin?.username !== 'demo_admin' || accounts?.customer?.username !== 'demo_customer' || accounts?.guest?.username !== 'demo_guest' ||
      ![database.app, database.maintenance, accounts.admin, accounts.customer, accounts.guest]
        .every(a => /^[A-Za-z0-9_-]{32}$/.test(a.password))) fail('SUBMISSION_CREDENTIALS_INVALID');
  const { seedSubmission } = await import('../database/demo-seed.mjs');
  return { lab, schema:'netcontrol_final_'+schemaKind, data:join(lab,'dbdata'), submission:true, managed:true, dbPort,
    database, accounts, seed: pool => seedSubmission(pool, accounts) };
}

function runNode(args, env = {}) {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, args, { cwd:root, stdio:'inherit', windowsHide:true,
      env:{...process.env,...env} });
    child.once('error', reject);
    child.once('close', code => code === 0 ? done() : reject(Error('RELEASE_STEP_FAILED')));
  });
}

async function verifySchema(services, lab) {
  const db = await services.connectVerified(lab, lab.database.app, lab.schema);
  try {
    const [tables] = await db.query('SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
    const keys = new Set(tables.map(row=>row.name));
    const required = ['machines','users','auth_sessions','sessions','time_packages','session_transfers','messages',
      'direct_messages','announcements','products','orders','order_items','session_extensions','order_payment_events',
      'notifications','notification_reads','agent_pairings','agent_devices','agent_audit','agent_incidents',
      'session_handoff_operations','support_cases','support_events','support_faq','support_transfers','machine_support_incidents'];
    if (required.some(table=>!keys.has(table)) || tables.some(row=>row.engine!=='InnoDB')) fail('SUBMISSION_SCHEMA_INCOMPLETE');
    const [[row]] = await db.query('SELECT (SELECT COUNT(*) FROM machines) AS machines,(SELECT COUNT(*) FROM time_packages) AS packages,(SELECT COUNT(*) FROM products) AS products');
    return { schema:lab.schema, tables:tables.length, machines:Number(row.machines), packages:Number(row.packages), products:Number(row.products) };
  } finally { await db.end(); }
}

async function main() {
  if (action === 'stop') {
    const result = await control('stop').catch(error => { if (error.code === 'ENOENT') return 'closed'; throw error; });
    if (result === 'busy') fail('SUBMISSION_SETUP_OR_TEST_RUNNING');
    for (let i=0; i<120 && result !== 'closed'; i++) {
      try { await control('status'); }
      catch (error) { if (['ENOENT','ECONNREFUSED'].includes(error.code)) { console.log('Release đã dừng.'); return; } throw error; }
      await wait(250);
    }
    if (result === 'closed') { console.log('Release chưa chạy.'); return; }
    fail('SUBMISSION_STOP_TIMEOUT');
  }
  const web = port('NETCONTROL_RELEASE_PORT',5174);
  if (action === 'check' && argument === 'accounts') {
    const accounts = JSON.parse(await readFile(privateFile('demo/generated-credentials.json'),'utf8')).accounts;
    for (const account of Object.values(accounts)) console.log(account.username + '  ' + account.password);
    return;
  }
  if (action === 'check') {
    if (await control('status').catch(()=>null) !== 'start') fail('SUBMISSION_NOT_RUNNING');
    const response = await fetch(origin(web)+'/api/health',{signal:AbortSignal.timeout(3500)});
    const payload = await response.json();
    if (!response.ok || payload.databaseTarget?.database !== 'netcontrol_final_demo' || payload.database!=='connected') fail('SUBMISSION_HEALTH_FAILED');
    console.log(JSON.stringify(payload,null,2));
    return;
  }
  if (!['preflight','setup','start','test','scenario'].includes(action)) fail('SUBMISSION_USAGE');
  const versions = preflight();
  if (action === 'preflight') {
    if (await control('status').catch(()=>null)) fail('SUBMISSION_ALREADY_RUNNING');
    console.log(JSON.stringify(versions));
    return;
  }

  const services = await import('../backend/tools/local-demo-services.mjs');
  const { startPilot } = await import('../backend/tools/lan-pilot.mjs');
  const test = action === 'test';
  const dbPort = test ? port('NETCONTROL_RELEASE_TEST_DB_PORT',3375) : port('NETCONTROL_RELEASE_DB_PORT',3374);
  const useAgent = action === 'start' && setting('NETCONTROL_RELEASE_AGENT') === '1';
  const agentPort = useAgent ? port('NETCONTROL_RELEASE_AGENT_PORT',5274) : null;
  if (new Set([web, dbPort, ...(agentPort ? [agentPort] : [])]).size !== (agentPort ? 3 : 2)) fail('SUBMISSION_PORTS_OVERLAP');
  const dist = join(root,'frontend','dist');
  if (action === 'start' && !existsSync(join(dist,'index.html'))) fail('RUN_SETUP_FIRST');
  await ownLauncher(async () => {
    let releasePortLock, database, runtime, agent;
    try {
      releasePortLock = await services.lockDemo(dbPort);
      for (const value of [dbPort, ...(action==='start'?[web]:[]), ...(agentPort?[agentPort]:[])]) {
        try { await services.assertFreePort(value); }
        catch (error) { throw Error('PORT_IN_USE_' + value, {cause:error}); }
      }
      const lab = await bindProfile(services, test?'test':'demo',dbPort);
      if (['start','scenario'].includes(action) && !existsSync(join(lab.lab,'schema-ready'))) fail('RUN_SETUP_FIRST');
      const schema = lab.schema;
      database = await services.startDatabase(lab,signal);
      console.log(JSON.stringify(await verifySchema(services,lab)));
      if (action === 'scenario') {
        const { addScenario } = await import('../database/optional-scenario.mjs');
        const db = await services.connectVerified(lab,lab.database.app,schema);
        try { console.log(await addScenario(db)); } finally { await db.end(); }
      } else if (action === 'setup') {
        await runNode(['node_modules/vite/bin/vite.js','build',join(root,'frontend')],{VITE_SERVER_URL:''});
        await runNode(['backend/tools/assistant-kb-check.mjs']);
        console.log('SETUP_READY. Dùng CHECK.bat accounts để xem tài khoản DEMO.');
      } else if (test) {
        const env = { DB_HOST:host, DB_PORT:String(dbPort), DB_NAME:schema, DB_USER:lab.database.app.user,
          DB_PASSWORD:lab.database.app.password, HOST:host, PAYMENT_MODE:'demo', NODE_ENV:'test', NETCONTROL_RELEASE_TEST:'1',
          NETCONTROL_EXPECTED_TEST_SCHEMA:schema, NETCONTROL_HANDOFF_QA_SCHEMA:schema, NETCONTROL_NOTIFICATION_QA_SCHEMA:schema,
          NETCONTROL_TEST_PROVISION:'0', NETCONTROL_ASSISTANT_PROVIDER:'local' };
        await runNode(['--test','--test-concurrency=1','backend/test/*.test.js'],env);
        await runNode(['--test','frontend/test/*.test.js'],env);
      } else {
        const tls = useAgent ? await services.localTls(lab) : null;
        const allowGroq = setting('NETCONTROL_RELEASE_GROQ')==='1';
        runtime = await startPilot({ frontendDir:dist, database:services.databaseOptions(lab), config:{
          host,port:web,origins:[origin(web)],singleHostRoom:true,smartSupport:true,handoffOperations:true,
          assistantEnabled:true, ...(allowGroq ? {} : { assistantSyntheticQa:false }),
          databaseTarget:{ host,port:dbPort,database:schema },agentMonitoring:useAgent,
          releaseFeatures:{ payment:'demo', handoff:true, agentMonitoring:useAgent, assistant:allowGroq?'groq-opt-in':'local' },
          ...(tls ? { localAgentTls:{port:agentPort,options:tls.options} } : {}) } });
        if (tls) {
          const { createManagedAgent } = await import('../backend/tools/local-demo-agent.mjs');
          agent = createManagedAgent(root,{...lab,agentPort},tls);
          await agent.start(signal);
        }
        const health = await fetch(origin(web)+'/api/health',{signal:AbortSignal.timeout(4000)}).then(r=>r.json());
        if (health.database!=='connected'||health.smartSupport?.enabled!==true) fail('SUBMISSION_HEALTH_FAILED');
        console.log('READY · Payment DEMO · Handoff và Smart Support đã bật · VTuu '+(allowGroq?'Groq tùy cấu hình':'local'));
        console.log(origin(web)+'/admin\n'+origin(web)+'/client/PC-01\n'+origin(web)+'/admin/mission-control');
        if (!signal.aborted) await Promise.race([
          new Promise(done=>signal.addEventListener('abort',done,{once:true})),
          database.exited.then(()=>{ throw Error('SUBMISSION_MARIADB_EXITED'); }),
        ]);
      }
    } finally {
      try { await agent?.stop(); }
      finally { try { await runtime?.close(); }
      finally { try { await database?.close(); } finally { await releasePortLock?.(); } } }
    }
  });
}

main().catch(error => {
  const code = error?.code ?? error?.message;
  const known = typeof code==='string' && /^[A-Z][A-Z0-9_]{1,120}$/.test(code) ? code : 'RELEASE_FAILED';
  console.error('NetControl: '+known+'. Xem INSTALL.md.');
  process.exitCode=1;
});



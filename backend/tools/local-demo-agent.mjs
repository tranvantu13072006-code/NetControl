import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { windowsIdentity } from '../../agent/windowsStorage.mjs';
import { deviceIdentity, encodePublicKey } from '../../shared/agentProtocol.js';
import { childFailure, connectVerified, exists, host, ownedChild } from './local-demo-services.mjs';
import { demoStep } from './local-demo-diagnostics.mjs';

const machineId = 'PC-01';
const detailsPath = '/api/admin/agent-devices/' + machineId;

function api(origin, ca, path, { token, body } = {}) {
  return new Promise((done, reject) => {
    const req = request(origin + path, { ca, method: body ? 'POST' : 'GET',
      signal: AbortSignal.timeout(5000),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) } }, response => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        const code = path.endsWith('/login') && [401, 403].includes(response.statusCode)
          ? 'DEMO_AGENT_AUTH_FAILED' : 'DEMO_AGENT_API_FAILED';
        reject(Object.assign(new Error(code), { status: response.statusCode }));
        return;
      }
      let content = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { content += chunk; });
      response.once('error', reject);
      response.once('end', () => { try { done(JSON.parse(content)); } catch (error) { reject(error); } });
    });
    req.once('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function watchAgent(owned, fallback) {
  let reportedCode;
  for (const stream of [owned.process.stdout, owned.process.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      const [ , code ] = /^(?:Agent: )?(AGENT_[A-Z0-9_]+)$/.exec(line) ?? [];
      if (code) reportedCode = code;
    });
  }
  return result => childFailure(reportedCode ?? fallback, result);
}

export function createManagedAgent(repo, lab, tls, openDatabase = () => connectVerified(lab, lab.database.app, lab.schema)) {
  const script = join(repo, 'agent', 'windows.mjs');
  const directory = join(lab.lab, 'agent');
  const file = join(directory, 'agent.json');
  const origin = 'https://' + host + ':' + lab.agentPort;
  let child;

  async function prepare(token) {
    const settings = { machineId, server: origin, caFile: '../tls/ca.pem', identityDirectory: '.' };
    await mkdir(directory, { recursive: true });
    if (await realpath(directory) !== directory) throw new Error('DEMO_AGENT_PATH_UNSAFE');
    if (!await exists(file)) await writeFile(file, JSON.stringify(settings, null, 2), { flag: 'wx' });
    if (!(await lstat(file)).isFile()) throw new Error('DEMO_AGENT_PATH_UNSAFE');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (Object.keys(saved).length !== Object.keys(settings).length ||
        Object.entries(settings).some(([key, value]) => saved[key] !== value)) throw new Error('DEMO_AGENT_SETTINGS_MISMATCH');

    const db = await openDatabase();
    let enrolled;
    try {
      [[enrolled]] = await db.execute('SELECT device_id AS id, revoked_at AS revokedAt FROM agent_devices WHERE machine_id=?', [machineId]);
    } finally { await db.end(); }
    if (enrolled?.revokedAt != null) throw new Error('DEMO_AGENT_REVOKED');
    if (enrolled) {
      const { publicKey } = await windowsIdentity(directory);
      if (deviceIdentity(encodePublicKey(publicKey)) !== enrolled.id) throw new Error('DEMO_AGENT_IDENTITY_MISMATCH');
      return;
    }
    const { code } = await api(origin, tls.ca, detailsPath + '/pairing', { token, body: {} });
    const pairing = ownedChild(process.execPath, [script, 'pair', file], { stdio: ['pipe', 'pipe', 'pipe'] });
    const failure = watchAgent(pairing, 'DEMO_AGENT_PAIRING_FAILED');
    pairing.process.stdin.on('error', () => {});
    pairing.process.stdin.end(code + '\n');
    const result = await Promise.race([pairing.exited, wait(16_000, null, { ref: false })]);
    if (!result) { pairing.process.kill(); await pairing.exited; }
    if (result?.code !== 0) throw failure(result);
    console.log('Agent PC-01 đã ghép nối.');
  }

  async function stop() {
    const owned = child;
    if (!owned) return;
    if (owned.process.connected) owned.process.send('stop-agent', () => {});
    if (!await Promise.race([owned.exited.then(() => true), wait(6500, false, { ref: false })])) {
      owned.process.kill();
      await owned.exited;
      throw new Error('DEMO_AGENT_STOP_TIMEOUT');
    }
  }

  return {
    get pid() { return child?.process.pid; },
    stop,
    async start(signal) {
      if (child) return;
      const { username, password } = lab.accounts.admin;
      const { token } = await api(origin, tls.ca, '/api/auth/login', { body: { username, password, context: 'admin' } });
      try {
        const before = await api(origin, tls.ca, detailsPath, { token });
        if (before.presence === 'online') throw new Error('DEMO_AGENT_ALREADY_RUNNING');
        await prepare(token);
        signal.throwIfAborted();
        const owned = ownedChild(process.execPath, [script, 'run', file], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
        const failure = watchAgent(owned, 'DEMO_AGENT_EXITED');
        child = owned;
        console.log('Agent PC-01 PID ' + owned.process.pid);
        void owned.exited.then(({ code }) => {
          if (child === owned) child = undefined;
          if (code !== 0) console.log('Agent PC-01 đã thoát.');
        });
        for (let i = 0; i < 35; i++) {
          signal.throwIfAborted();
          if (child !== owned) throw failure(await owned.exited);
          const detail = await api(origin, tls.ca, detailsPath, { token });
          if (detail.presence === 'online' && detail.device?.freshness === 'fresh') {
            console.log('Agent PC-01 online · telemetry Windows đã xác minh.');
            return;
          }
          await wait(450, undefined, { signal });
        }
        throw new Error('DEMO_AGENT_ONLINE_TIMEOUT');
      } catch (error) {
        try { await demoStep('Dừng Windows Agent sau lỗi khởi chạy', stop); }
        catch (stopError) { throw new AggregateError([error, stopError]); }
        throw error;
      } finally { await api(origin, tls.ca, '/api/auth/logout', { token, body: {} }).catch(() => {}); }
    },
  };
}

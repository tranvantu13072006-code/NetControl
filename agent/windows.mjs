import os from 'node:os';
import { X509Certificate } from 'node:crypto';
import * as tls from 'node:tls';
import { readFile, statfs } from 'node:fs/promises';
import { dirname, resolve, win32 } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { agentClient, agentEndpoint, cpuLoadPercent, pairAgent, runAgent } from './runtime.mjs';
import { windowsIdentity } from './windowsStorage.mjs';
import { isChallenge } from '../shared/agentProtocol.js';

const version = '1.0.0';
const getTicks = cpus => cpus.reduce((out, { times }) => ({
  total: out.total + Object.values(times).reduce((a, b) => a + b, 0), idle: out.idle + times.idle,
}), { idle: 0, total: 0 });
const clean = value => value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);

function windowsTelemetry(systemDrive) {
  const cpus = os.cpus();
  const inventory = { version, platform: 'win32', os: clean(`${os.type()} ${os.release()} · ${os.version()}`),
    cpu: cpus[0] ? clean(cpus[0].model) || null : null, logical: cpus.length || null, ramBytes: os.totalmem() || null,
    capabilities: ['cpu', 'memory', 'uptime', 'disk'] };
  let previous = getTicks(cpus);
  async function sample() {
    let diskBytes = null, diskFreeBytes = null;
    const errors = [];
    try {
      const disk = await statfs(systemDrive);
      diskBytes = disk.bsize * disk.blocks;
      diskFreeBytes = disk.bsize * disk.bavail;
    } catch { errors.push('disk'); }
    const current = getTicks(os.cpus());
    const cpuPct = cpuLoadPercent(current.total - previous.total, current.idle - previous.idle);
    previous = current;
    if (cpuPct === null) errors.push('cpu');
    return { sampledAt: Date.now(), cpuPct, freeBytes: os.freemem(), uptimeSec: Math.floor(os.uptime()),
      agentSec: Math.floor(process.uptime()), diskBytes, diskFreeBytes, errors };
  }
  return { inventory, sample };
}

async function readCode() {
  if (!process.stdin.isTTY) {
    let value = '';
    for await (const chunk of process.stdin) {
      value += chunk.toString('utf8');
      if (value.length > 256) throw new Error('AGENT_CODE_INVALID');
      if (value.includes('\n')) break;
    }
    return value.trim();
  }
  process.stdout.write('Mã ghép nối (ẩn): ');
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let code = '';
    const onKey = (text, key) => {
      if (key.name === 'return' || key.name === 'enter' || (key.ctrl && key.name === 'c')) {
        process.stdin.off('keypress', onKey);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write('\n');
        if (key.ctrl) reject(new Error('AGENT_CANCELLED'));
        else resolve(code);
      } else if (key.name === 'backspace') code = code.slice(0, -1);
      else if (text && /^[A-Za-z0-9_-]+$/.test(text) && code.length + text.length <= 43) code += text;
    };
    process.stdin.on('keypress', onKey);
  });
}

async function trustApprovedCa(caPath, origin) {
  if (!origin.startsWith('https:')) throw new Error('AGENT_CA_REQUIRES_HTTPS');
  if (!tls.getCACertificates || !tls.setDefaultCACertificates) throw new Error('AGENT_CA_NODE_UNSUPPORTED');
  try {
    const pem = await readFile(caPath, 'utf8');
    const pattern = /-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g;
    const certificates = pem.match(pattern);
    if (pem.length > 128_000 || !certificates?.length || pem.replace(pattern, '').trim() ||
        certificates.some(certificate => !new X509Certificate(certificate).ca)) throw new Error();
    tls.setDefaultCACertificates([...tls.getCACertificates('default'), ...certificates]);
  } catch { throw new Error('AGENT_CA_INVALID'); }
}

async function main() {
  const [mode, configFile] = process.argv.slice(2);
  if (!['pair', 'run', 'check'].includes(mode) || !configFile) throw new Error('AGENT_USAGE');
  if (process.platform !== 'win32') throw new Error('AGENT_WINDOWS_REQUIRED');
  const config = JSON.parse((await readFile(configFile, 'utf8')).replace(/^\uFEFF/, ''));
  if (!config || typeof config.machineId !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(config.machineId) ||
      (config.identityDirectory !== undefined && typeof config.identityDirectory !== 'string') ||
      (config.caFile !== undefined && (typeof config.caFile !== 'string' || !config.caFile.trim()))) throw new Error('AGENT_CONFIG_INVALID');
  const origin = agentEndpoint(config.server, config.allowLoopbackHttp === true);
  if (config.caFile !== undefined) await trustApprovedCa(resolve(dirname(configFile), config.caFile), origin);
  const directory = config.identityDirectory ? resolve(dirname(configFile), config.identityDirectory)
    : resolve(process.env.LOCALAPPDATA, 'NetControlAgent');
  const client = agentClient(origin);
  if (mode === 'pair') {
    const code = await readCode();
    if (!isChallenge(code)) throw new Error('AGENT_CODE_INVALID');
    const keys = await windowsIdentity(directory, { create: true });
    await pairAgent(client, keys, config.machineId, code);
    console.log('Ghép nối Agent thành công.');
    return;
  }
  const keys = await windowsIdentity(directory);
  if (mode === 'check') {
    console.log('AGENT_LOCAL_IDENTITY_OK');
    return;
  }
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.on('SIGINT', shutdown);
  process.on('SIGBREAK', shutdown);
  process.on('SIGTERM', shutdown);
  const managed = typeof process.send === 'function';
  const onMessage = message => { if (message === 'stop-agent') shutdown(); };
  if (managed) {
    process.on('message', onMessage);
    process.once('disconnect', shutdown);
    if (!process.connected) shutdown();
  }
  try {
    const drive = /^[A-Za-z]:$/.test(process.env.SystemDrive) ? `${process.env.SystemDrive}\\` : win32.parse(os.homedir()).root;
    await runAgent({ client, keys, machineId: config.machineId, signal: stop.signal, ...windowsTelemetry(drive),
      onStatus: status => {
        console.log(`Agent: ${status}`);
        if (status.startsWith('AGENT_')) process.exitCode = 1;
      } });
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGBREAK', shutdown);
    process.off('SIGTERM', shutdown);
    if (managed) {
      process.off('message', onMessage);
      process.off('disconnect', shutdown);
      if (process.connected) process.disconnect();
    }
  }
}

main().catch(error => {
  const message = /^[A-Z_]{8,55}$/.test(error.message) && error.message.startsWith('AGENT_')
    ? error.message : 'AGENT_START_OR_PAIR_FAILED';
  console.error(message);
  process.exitCode = 1;
});

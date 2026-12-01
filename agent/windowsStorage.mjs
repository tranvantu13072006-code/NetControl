import { spawn } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function dpapi(operation, input) {
  const executable = join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `$ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result=[Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($result))`;
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let result = '';
    const timer = setTimeout(() => child.kill(), 12_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { result += chunk; });
    child.stdin.on('error', () => {});
    child.once('error', () => reject(new Error('AGENT_DPAPI_FAILED')));
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0 && /^[A-Za-z0-9+/]+=*$/.test(result) && result.length < 4096) resolve(result);
      else reject(new Error('AGENT_DPAPI_FAILED'));
    });
    child.stdin.end(input);
  });
}

export async function windowsIdentity(directory, { create = false } = {}) {
  if (process.platform !== 'win32') throw new Error('AGENT_WINDOWS_REQUIRED');
  const file = join(directory, 'identity.dpapi');
  let encrypted;
  try { encrypted = (await readFile(file, 'utf8')).trim(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (!create) throw new Error('AGENT_IDENTITY_MISSING');
  }
  if (encrypted !== undefined) {
    const plaintext = Buffer.from(await dpapi('Unprotect', encrypted), 'base64');
    try {
      const privateKey = createPrivateKey({ key: plaintext, format: 'der', type: 'pkcs8' });
      if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('AGENT_IDENTITY_INVALID');
      return { privateKey, publicKey: createPublicKey(privateKey) };
    } finally { plaintext.fill(0); }
  }
  const keys = generateKeyPairSync('ed25519');
  const plaintext = keys.privateKey.export({ type: 'pkcs8', format: 'der' });
  try {
    const cipherText = await dpapi('Protect', plaintext.toString('base64'));
    await mkdir(directory, { recursive: true });
    await writeFile(file, cipherText, { flag: 'wx', mode: 0o600 });
    return keys;
  } finally { plaintext.fill(0); }
}

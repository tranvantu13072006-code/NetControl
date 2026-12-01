import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const maxBytes = 64 * 1024;
const deviceKinds = new Set(['switch', 'router', 'access-point', 'device', 'unknown']);
const isLabel = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
const invalid = { status: 'invalid' };

export function validateMissionTopology(input, catalog) {
  if (!Array.isArray(input?.devices) || input.devices.length > 32 ||
      !Array.isArray(input.links) || input.links.length > 128) return invalid;

  const endpoints = new Set(['server', ...catalog.map(machine => `machine:${machine.machineId}`)]);
  const devices = [];
  for (const entry of input.devices) {
    if (typeof entry?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(entry.id) ||
        !isLabel(entry.label) || !deviceKinds.has(entry.kind)) return invalid;
    const id = `device:${entry.id}`;
    if (endpoints.has(id)) return invalid;
    endpoints.add(id);
    devices.push({ id, label: entry.label.trim(), kind: entry.kind });
  }

  const links = [];
  const pairs = new Set();
  for (const entry of input.links) {
    if (!endpoints.has(entry?.from) || !endpoints.has(entry?.to) || entry.from === entry.to) return invalid;
    const key = JSON.stringify([entry.from, entry.to].sort());
    if (pairs.has(key)) return invalid;
    pairs.add(key);
    links.push({ from: entry.from, to: entry.to });
  }
  return devices.length || links.length ? { status: 'declared', devices, links } : { status: 'unavailable' };
}

export async function readMissionTopology(path, catalog) {
  if (!path) return { status: 'unavailable' };
  if (!isAbsolute(path)) return invalid;
  try {
    const file = await open(path, 'r');
    try {
      const stats = await file.stat();
      if (!stats.isFile() || stats.size > maxBytes) return invalid;
      const buffer = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > maxBytes) return invalid;
      return validateMissionTopology(JSON.parse(buffer.toString('utf8', 0, bytesRead)), catalog);
    } finally {
      await file.close();
    }
  } catch {
    return invalid;
  }
}

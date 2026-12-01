import assert from 'node:assert/strict';
import test from 'node:test';
import { readMissionTopology, validateMissionTopology } from '../src/missionTopology.js';

const catalog = [{ machineId: 'PC-07' }, { machineId: 'QA_LEGACY_01' }];
const device = { id: 'test-switch', label: 'QA Switch', kind: 'switch', address: 'unpublished' };
const links = [
  { from: 'server', to: 'device:test-switch' },
  { from: 'device:test-switch', to: 'machine:PC-07' },
];

test('missing and empty topology remain available as logical-only view inputs', async () => {
  assert.deepEqual(await readMissionTopology(undefined, catalog), { status: 'unavailable' });
  assert.deepEqual(validateMissionTopology({ devices: [], links: [] }, catalog), { status: 'unavailable' });
});

test('valid topology exposes declared identities and relationships with no telemetry or unrelated config fields', () => {
  assert.deepEqual(validateMissionTopology({ devices: [device], links }, catalog), {
    status: 'declared', devices: [{ id: 'device:test-switch', label: 'QA Switch', kind: 'switch' }], links,
  });
});

test('malformed topology rejects bad labels, bad types, duplicate nodes, and ambiguous or unknown links', async () => {
  const cases = [
    {},
    { devices: [{ ...device, label: ' ' }], links },
    { devices: [{ ...device, kind: 'telemetry' }], links },
    { devices: [device, device], links },
    { devices: [device], links: [{ from: 'server', to: 'server' }] },
    { devices: [device], links: [{ from: 'server', to: 'machine:pc-07' }] },
    { devices: [device], links: [...links, { from: links[0].to, to: links[0].from }] },
    { devices: [device], links: [...links, { from: 'unqualified', to: 'machine:PC-07' }] },
  ];
  for (const input of cases) assert.deepEqual(validateMissionTopology(input, catalog), { status: 'invalid' });
  assert.deepEqual(await readMissionTopology('relative-config.json', catalog), { status: 'invalid' });
});

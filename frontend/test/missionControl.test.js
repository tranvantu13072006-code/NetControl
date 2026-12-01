import assert from 'node:assert/strict';
import test from 'node:test';
import { Raycaster, Vector3 } from 'three';
import { standardMachineIds } from '../../shared/roomPlan.js';
import { declaredGraph, logicalGraph } from '../src/mission-control/graph.js';
import { buildMissionModel, filterMissionRows, initialFilters, machineKey, missionClientStates, missionIncidents, missionSessionLabel, roomPositions } from '../src/mission-control/model.js';
import { hasLiveAgentTelemetry } from '../src/mission-control/agentPresentation.js';
import { buildRoomScene, disposeRoomScene } from '../src/mission-control/roomScene.js';

const now = 500;
const serverNow = 1_000_000;
const clock = { serverTimeMs: serverNow, monotonicAt: now };
const machine = (machineId, status = 'online', customers = [{ userId: '1' }]) => ({ machineId, displayName: `Máy trạm ${machineId}`, status, customers });
const active = minutes => ({ status: 'active', username: 'qa_customer', expiresAt: serverNow + minutes * 60_000 });
const sources = {
  snapshot: { serverInstanceId: 'first', observedAt: serverNow - 20, machines: [
    machine('PC-01'), machine('PC-07'), machine('PC-11'), machine('PC-14', 'offline'),
    machine('PC-16', 'offline'), machine('PC-21', 'online', []), machine('PC-22'), machine('pc-24'), machine('QA_TECH'),
  ] },
  sessionSnapshot: { verified: true, serverInstanceId: 'first', serverNow, sessions: {
    'PC-07': active(35), 'PC-11': active(7), 'PC-14': active(20), 'PC-22': active(0),
  } },
  clock, now, connectionStatus: 'ready',
};
const row = (model, machineId) => model.rowByKey.get(machineKey(machineId));

test('both views use thirty exactly keyed positions and preserve technical IDs separately', () => {
  const model = buildMissionModel(sources);
  const graph = logicalGraph(model, 'all');
  assert.deepEqual(roomPositions.map(position => position.machineId), standardMachineIds);
  assert.equal(new Set(roomPositions.map(position => `${position.x}/${position.z}`)).size, 30);
  assert.deepEqual(graph.nodes.filter(node => node.data.row).map(node => node.data.row), model.standard);
  assert.equal(row(model, 'PC-30').position.slot, 'C10');
  assert.equal(row(model, 'pc-24').position, null);
  assert.equal(row(model, 'PC-24').registered, false);
  assert.deepEqual(logicalGraph(model, 'technical').nodes.filter(node => node.data.row).map(node => node.data.row), model.technical);
  assert.equal(graph.edges.filter(edge => edge.data.kind === 'member').length, 7);
});

test('presence, current session, and expiry are independent verified signals', () => {
  const model = buildMissionModel(sources);
  const states = ['PC-01', 'PC-07', 'PC-11', 'PC-14', 'PC-16', 'PC-21', 'PC-22', 'PC-24'].map(id => row(model, id).status);
  assert.deepEqual(states, ['available', 'busy', 'soon', 'disconnected', 'offline', 'browser', 'unknown', 'unregistered']);
  assert.equal(row(model, 'PC-22').session.status, 'active');
  assert.equal(row(model, 'PC-22').awaitingExpiry, true);
  assert.deepEqual(model.counts, { available: 1, active: 4, offline: 2, disconnected: 1 });
  assert.equal(row(model, 'PC-07').observedAt, serverNow - 20);
  assert.equal(model.sessionVerifiedAt, serverNow);
  assert.deepEqual(missionIncidents(model).map(group => [group.status, group.rows[0].machineId]), [
    ['disconnected', 'PC-14'], ['soon', 'PC-11'], ['unknown', 'PC-22'],
  ]);
});

test('both views retain the session label when the Client is offline and suppress expired Agent samples', () => {
  const model = buildMissionModel(sources);
  const retained = row(model, 'PC-14');
  assert.equal(missionSessionLabel(retained), 'Có phiên');
  assert.equal(missionClientStates[retained.state.presence].label, 'Client chưa kết nối');
  assert.equal(missionSessionLabel(row(model, 'PC-11')), 'Sắp hết giờ');
  const data = { freshness: 'fresh', telemetry: { cpuPct: 37 } };
  assert.equal(hasLiveAgentTelemetry(data, 'online'), true);
  assert.equal(hasLiveAgentTelemetry(data, 'offline'), false);
  assert.equal(hasLiveAgentTelemetry({ ...data, freshness: 'stale' }, 'online'), false);
  assert.equal(hasLiveAgentTelemetry(null, 'online'), false);
});

test('an inspection hold retains the current session and removes an idle station from readiness', () => {
  const operation = { id:'19', state:'INSPECTING', category:'LAG' };
  const snapshot = { ...sources.snapshot, machines:sources.snapshot.machines.map(machine =>
    ['PC-01','PC-07'].includes(machine.machineId) ? {...machine,operation} : machine) };
  const model = buildMissionModel({...sources,snapshot});
  assert.equal(row(model,'PC-07').session.status,'active');
  assert.equal(row(model,'PC-07').status,'busy');
  assert.deepEqual(row(model,'PC-07').operation,operation);
  assert.equal(model.counts.available,0);
  assert.deepEqual(filterMissionRows(model.standard,{...initialFilters,status:'available'}),[]);
});

test('search and filters preserve exact machine identity across graph scopes', () => {
  const { rows } = buildMissionModel(sources);
  const search = params => filterMissionRows(rows, { ...initialFilters, ...params }).map(row => row.machineId);
  assert.deepEqual(search({ query: ' pc 7 ' }), ['PC-07']);
  assert.deepEqual(search({ query: 'PC-1' }), ['PC-01']);
  assert.deepEqual(search({ query: 'qa_tech', zone: 'technical' }), ['QA_TECH']);
  assert.deepEqual(search({ zone: 'B', status: 'disconnected' }), ['PC-14']);
  assert.equal(search({ zone: 'C', status: 'disconnected' }).length, 0);
});

test('stale, refreshing, and mismatched boot snapshots withhold earlier private session data', () => {
  for (const overrides of [
    { connectionStatus: 'stale' }, { connectionStatus: 'syncing' }, { connectionStatus: 'offline', snapshot: null },
    { sessionSnapshot: { ...sources.sessionSnapshot, verified: false } },
    { snapshot: { ...sources.snapshot, serverInstanceId: 'second' } },
  ]) {
    const model = buildMissionModel({ ...sources, ...overrides });
    assert.equal(model.verified, false);
    assert.equal(model.counts, null);
    assert.equal(row(model, 'PC-07').status, 'unknown');
    assert.equal(row(model, 'PC-07').session, null);
    assert.equal(row(model, 'PC-07').observedAt, null);
    assert.equal(missionIncidents(model).length, 0);
  }
  const restarted = buildMissionModel({ ...sources,
    snapshot: { ...sources.snapshot, serverInstanceId: 'second' },
    sessionSnapshot: { ...sources.sessionSnapshot, serverInstanceId: 'second', sessions: {} },
  });
  assert.equal(row(restarted, 'PC-07').status, 'available');
});

test('declared graph renders only provided links and never invents switches in logical mode', () => {
  const model = buildMissionModel(sources);
  const { nodes, edges } = declaredGraph(model, {
    devices: [{ id: 'device:s1', label: 'QA Switch', kind: 'switch' }],
    links: [{ from: 'server', to: 'device:s1' }, { from: 'device:s1', to: 'machine:PC-07' }],
  });
  assert.deepEqual(nodes.map(node => node.id), ['server', 'device:s1', 'machine:PC-07']);
  assert.deepEqual(edges.map(edge => [edge.source, edge.target]), [['server', 'device:s1'], ['device:s1', 'machine:PC-07']]);
  assert.ok(logicalGraph(model, 'all').nodes.every(node => node.data.kind !== 'device'));
});

test('the instanced geometry can pick every canonical machine position exactly once', () => {
  const room = buildRoomScene();
  try {
    room.scene.updateMatrixWorld(true);
    assert.equal(room.monitors.count, 30);
    assert.equal(room.indicators.count, 30);
    assert.equal(room.hitMesh.count, 30);
    roomPositions.forEach(({ x, z }, index) => {
      const ray = new Raycaster(new Vector3(x, 4, z), new Vector3(0, -1, 0));
      assert.equal(ray.intersectObject(room.hitMesh)[0]?.instanceId, index);
    });
  } finally { disposeRoomScene(room.scene); }
});

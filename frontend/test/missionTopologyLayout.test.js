import assert from 'node:assert/strict';
import test from 'node:test';
import { declaredGraph, graphEmphasis, logicalGraph } from '../src/mission-control/graph.js';
import { buildMissionModel, machineKey, zoneKey } from '../src/mission-control/model.js';

const machine = machineId => ({ machineId });
const model = buildMissionModel({
  snapshot: { machines: ['PC-01', 'PC-07', 'PC-11', 'QA-TECH'].map(machine) },
});

test('logical bays share a rail across their facing rows and route only registered machines to it', () => {
  const graph = logicalGraph(model, 'all');
  const frame = graph.nodes.find(node => node.id === 'frame:A');
  const stations = graph.nodes.filter(node => node.data.row && node.data.zone === 'A');
  const connections = graph.edges.filter(edge => edge.data.kind === 'member' && edge.source === zoneKey('A'));

  assert.equal(stations.length, 10);
  assert.deepEqual(stations.map(node => node.data.lower), [false, false, false, false, false, true, true, true, true, true]);
  assert.equal(frame.data.rails.size, 1);
  assert.deepEqual(connections.map(edge => edge.target), ['machine:PC-01', 'machine:PC-07']);
  for (const edge of connections) {
    const station = stations.find(node => node.id === edge.target);
    assert.equal(frame.position.y + [...frame.data.rails.keys()][0], edge.data.railY);
    if (station.data.lower) assert.ok(station.position.y > edge.data.railY);
    else assert.ok(station.position.y + station.initialHeight < edge.data.railY);
  }
});

test('logical selection emphasizes the selected PC membership and its server scope', () => {
  const graph = logicalGraph(model, 'all');
  const selection = graphEmphasis(graph, machineKey('PC-07'));
  const routes = graph.edges.filter(edge => selection.edges.has(edge.id));

  assert.deepEqual([...selection.nodes].sort(), ['machine:PC-07', 'server', 'zone:A']);
  assert.deepEqual(routes.map(edge => edge.data.kind), ['scope', 'member']);
  assert.deepEqual([...graphEmphasis(graph, machineKey('PC-08')).edges], []);
  assert.deepEqual([...graphEmphasis(graph, null).nodes], []);
});

test('declared device emphasis uses the configuration adjacency without adding logical paths', () => {
  const graph = declaredGraph(model, {
    devices: [
      { id: 'device:s1', label: 'Switch 1', kind: 'switch' },
      { id: 'device:s2', label: 'Switch 2', kind: 'switch' },
    ],
    links: [
      { from: 'server', to: 'device:s1' },
      { from: 'device:s1', to: 'device:s2' },
      { from: 'device:s2', to: 'machine:PC-07' },
    ],
  });
  const selection = graphEmphasis(graph, machineKey('PC-07'));

  assert.deepEqual([...selection.nodes].sort(), ['device:s2', 'machine:PC-07']);
  assert.equal(selection.edges.size, 1);
  assert.equal(graph.edges.every(edge => edge.data.kind === 'declared'), true);
});

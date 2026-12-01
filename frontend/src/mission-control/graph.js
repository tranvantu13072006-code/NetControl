import { zones } from '../components/roomLayout.js';
import { zoneKey } from './model.js';

const bayWidth = 318;
const bayGap = 20;
const frameTop = 142;
const frameInset = 18;
const mastOffset = 8;
const headerHeight = 55;
const firstRowTop = 89;
const rowGap = 34;
const bankGap = 19;
const columns = 5;
const stationWidth = 52;
const stationHeight = 62;
const stationStep = 57.5;
const bankHeight = stationHeight * 2 + rowGap + bankGap;
const serverWidth = 268;
const serverHeight = 72;

function node(id, kind, x, y, width, height, data = {}) {
  return {
    id, type: kind === 'frame' ? 'frame' : 'entity', position: { x, y },
    initialWidth: width, initialHeight: height, style: { width, height },
    data: { kind, ...data },
  };
}

function edge(from, to, kind, data = {}, sourceHandle) {
  return { id: JSON.stringify([from, to]), source: from, target: to, sourceHandle, type: 'relationship', data: { kind, ...data } };
}

export function logicalGraph(model, scope) {
  const groups = scope === 'technical'
    ? [{ id: 'technical', label: 'Máy ngoài quy hoạch', rows: model.technical }]
    : zones.filter(zone => scope === 'all' || scope === zone.id)
      .map(zone => ({ ...zone, rows: model.standard.filter(row => row.position.zone === zone.id) }));
  const width = groups.length ? groups.length * (bayWidth + bayGap) - bayGap : bayWidth;
  const ports = groups.filter(group => group.rows.length).map(group => group.id);
  const nodes = [node('server', 'server', (width - serverWidth) / 2, 6, serverWidth, serverHeight, {
    label: 'NetControl Server', ports,
  })];
  const edges = [];
  groups.forEach((group, index) => {
    if (!group.rows.length) return;
    const x = index * (bayWidth + bayGap);
    const id = zoneKey(group.id);
    const rowCount = Math.ceil(group.rows.length / columns);
    const lastBank = Math.floor((rowCount - 1) / 2);
    const lastRowTop = firstRowTop + lastBank * bankHeight + ((rowCount - 1) % 2) * (stationHeight + rowGap);
    const height = lastRowTop + stationHeight + (rowCount % 2 ? 28 : 17);
    const rails = new Map();
    nodes.push(node(id, 'zone', x + frameInset, frameTop + 15, bayWidth - frameInset * 2, headerHeight, {
      zone: group.id, icon: group.icon, label: group.label, registered: group.rows.filter(row => row.registered).length,
      total: group.rows.length, catalogReady: model.catalogReady,
    }));
    edges.push(edge('server', id, 'scope', { zone: group.id }, group.id));
    group.rows.forEach((row, seat) => {
      const column = seat % columns;
      const bank = Math.floor(seat / (columns * 2));
      const lower = Math.floor(seat / columns) % 2 === 1;
      const stationX = frameInset + column * stationStep;
      const bankTop = firstRowTop + bank * bankHeight;
      const railY = bankTop + stationHeight + rowGap / 2;
      nodes.push(node(row.key, 'machine', x + stationX,
        frameTop + bankTop + (lower ? stationHeight + rowGap : 0), stationWidth, stationHeight, {
          row, zone: group.id, lower,
        }));
      if (!row.registered) return;
      const portX = stationX + stationWidth / 2;
      rails.set(railY, Math.max(rails.get(railY) ?? 0, portX));
      edges.push(edge(id, row.key, 'member', {
        zone: group.id, railX: x + mastOffset, railY: frameTop + railY,
      }));
    });
    nodes.push({
      ...node(`frame:${group.id}`, 'frame', x, frameTop, bayWidth, height, {
        zone: group.id, rails, mastOffset, mastTop: 15 + headerHeight / 2, armWidth: frameInset - mastOffset,
      }),
      zIndex: -1, style: { width: bayWidth, height, pointerEvents: 'none' },
    });
  });
  return { nodes, edges };
}

export function declaredGraph(model, topology) {
  const linked = new Set(topology.links.flatMap(({ from, to }) => [from, to]));
  const machineRows = model.rows.filter(row => row.registered && linked.has(row.key));
  const deviceColumns = Math.min(4, Math.max(topology.devices.length, 1));
  const machineColumns = Math.min(7, Math.max(machineRows.length, 1));
  const width = Math.max(serverWidth, deviceColumns * 178 + (deviceColumns - 1) * 18, machineColumns * 72 + (machineColumns - 1) * 14);
  const nodes = [node('server', 'server', (width - serverWidth) / 2, 6, serverWidth, serverHeight, {
    label: 'NetControl Server', declared: true,
  })];

  function laneX(index, length, columnCount, size, gap) {
    const columnsInRow = Math.min(columnCount, length - Math.floor(index / columnCount) * columnCount);
    return (width - (columnsInRow * size + (columnsInRow - 1) * gap)) / 2 + index % columnCount * (size + gap);
  }
  topology.devices.forEach((device, index) => {
    nodes.push(node(device.id, 'device', laneX(index, topology.devices.length, deviceColumns, 178, 18),
      132 + Math.floor(index / deviceColumns) * 90, 178, 62, { device, declared: true }));
  });
  const start = 136 + Math.ceil(topology.devices.length / deviceColumns) * 90;
  machineRows.forEach((row, index) => nodes.push(node(row.key, 'machine', laneX(index, machineRows.length, machineColumns, 72, 14),
    start + Math.floor(index / machineColumns) * 88, 72, stationHeight, { row, declared: true })));
  const keys = new Set(nodes.map(entry => entry.id));
  const edges = topology.links.filter(({ from, to }) => keys.has(from) && keys.has(to))
    .map(({ from, to }) => edge(from, to, 'declared'));
  return { nodes, edges };
}

export function graphEmphasis(graph, selection) {
  const edges = new Set();
  const nodes = new Set();
  if (!selection) return { edges, nodes };
  nodes.add(selection);
  const member = graph.edges.find(edge => edge.data.kind === 'member' && edge.target === selection);
  for (const edge of graph.edges) {
    const direct = edge.source === selection || edge.target === selection;
    const sameScope = member && edge.data.kind === 'scope' && edge.target === member.source;
    if (!direct && !sameScope) continue;
    edges.add(edge.id);
    nodes.add(edge.source);
    nodes.add(edge.target);
  }
  return { edges, nodes };
}

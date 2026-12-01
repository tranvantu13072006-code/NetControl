import { useEffect, useMemo, useRef } from 'react';
import {
  BaseEdge, Handle, Position, ReactFlow, ReactFlowProvider, getBezierPath, getViewportForBounds,
  useReactFlow, useStore,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { declaredGraph, graphEmphasis, logicalGraph } from './graph.js';
import { missionClientStates, missionSessionLabel, missionStates } from './model.js';
import { MissionIcon } from './MissionIcon.jsx';
import { ViewportControls } from './ViewportControls.jsx';
import { agentDisplay, noAgentDevices } from './agentPresentation.js';
import './topology.css';

const deviceKinds = {
  switch: 'Switch', router: 'Router', 'access-point': 'Điểm truy cập', device: 'Thiết bị khai báo', unknown: 'Chưa rõ loại thiết bị',
};

function FrameNode({ data }) {
  const { zone, rails, mastOffset, mastTop, armWidth, related } = data;
  return <div className="mc-graph-frame" data-zone={zone} data-related={related} aria-hidden="true">
    {rails.size > 0 && <><span className="mc-graph-mast" style={{
      left: mastOffset, top: mastTop, height: Math.max(...rails.keys()) - mastTop,
    }} /><span className="mc-graph-rail" style={{ left: mastOffset, top: mastTop, width: armWidth }} /></>}
    {[...rails].map(([top, right]) => <span className="mc-graph-rail" key={top} style={{
      top, left: mastOffset, width: right - mastOffset,
    }} />)}
  </div>;
}

function NodePorts({ kind, declared, ports, lower, row }) {
  if (declared) return <>
    <Handle type="target" position={Position.Top} />
    <Handle type="source" position={Position.Bottom} />
  </>;
  if (kind === 'server') return ports.map((zone, index) => <Handle key={zone} id={zone} type="source"
    position={Position.Bottom} style={{ left: `${50 + (index - (ports.length - 1) / 2) * 17}%` }} />);
  if (kind === 'zone') return <>
    <Handle type="target" position={Position.Top} />
    <Handle type="source" position={Position.Left} />
  </>;
  return row?.registered ? <Handle type="target" position={lower ? Position.Top : Position.Bottom} /> : null;
}

function EntityNode({ id, data }) {
  const { kind, row, device, selected, dimmed, context } = data;
  const state = row && missionStates[row.status];
  const client = row && missionClientStates[row.state.presence];
  const agent = data.agent ? agentDisplay(data.agent) : null;
  const zoneName = data.zone === 'technical' ? data.label : `Cụm ${data.zone}`;
  const label = row?.machineId ?? device?.label ?? (kind === 'zone' ? zoneName : data.label);
  const description = state?.label ?? (device ? deviceKinds[device.kind] : kind === 'server' ? 'Máy chủ ứng dụng'
    : data.zone === 'technical' ? 'Danh mục riêng' : data.label);
  const accessible = [label, row ? missionSessionLabel(row) : description, row?.state.previousSession, client?.label,
    agent?.label, data.agent?.simulated && 'Mô phỏng QA', row?.operation && 'Chờ kiểm tra · Chặn phiên mới'].filter(Boolean).join(' · ');
  const icon = row ? 'machines' : kind === 'zone' ? data.icon ?? 'layers' : device?.kind === 'unknown' ? 'unknown' : kind;
  return <>
    <NodePorts {...data} />
    <button className="mc-node nopan nodrag" type="button" data-kind={kind} data-zone={data.zone} data-dimmed={dimmed}
      data-context={context}
      data-status={row?.status} data-node-id={id} style={state ? { '--mc-status': state.color } : undefined}
      data-operational-state={row?.operation?.state}
      disabled={dimmed} aria-pressed={selected} aria-label={accessible} title={accessible}
      data-client-presence={row?.state.presence} data-session-usage={row?.state.usage}
      data-agent-presence={data.agent?.presence} data-agent-loss={data.agent?.activeLoss || undefined}
      onClick={() => data.select(id)}>
      <span className="mc-node-icon"><MissionIcon name={icon} size={kind === 'machine' ? 27 : kind === 'server' ? 26 : 20} /></span>
      <span className="mc-node-copy">
        <strong>{label}</strong>
        {!row && <small>{description}</small>}
      </span>
      {row && <span className="mc-node-status" aria-hidden="true">{state.symbol}</span>}
      {client && row.registered && <span className="mc-client-pin" aria-hidden="true">{client.symbol}</span>}
      {agent && <span className="mc-agent-pin" style={{ '--mc-agent-tone': agent.color }} aria-hidden="true">{agent.symbol}</span>}
      {row?.operation && <span className="mc-operation-pin support-marker" aria-hidden="true">⚠</span>}
      {kind === 'zone' && <span className="mc-node-count">{data.catalogReady ? data.registered : '—'}{data.zone !== 'technical' && `/${data.total}`}</span>}
    </button>
  </>;
}

function RelationshipEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }) {
  const { kind, selected, dimmed, affected, railX, railY } = data;
  const middleY = (targetY + sourceY) / 2;
  let path;
  if (kind === 'member') {
    const origin = selected ? `M ${sourceX},${sourceY} H ${railX} V ${railY} H ${targetX}` : `M ${targetX},${railY}`;
    path = `${origin} V ${targetY}`;
  } else if (kind === 'declared') {
    path = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })[0];
  } else {
    path = `M ${sourceX},${sourceY} C ${sourceX},${middleY} ${targetX},${middleY} ${targetX},${targetY}`;
  }
  return <BaseEdge id={id} path={path} interactionWidth={0} data-zone={data.zone}
    className={`mc-edge mc-edge-${kind}${dimmed ? ' is-dimmed' : ''}${selected ? ' is-selected' : ''}${affected ? ' is-affected' : ''}`} />;
}

const nodeTypes = { frame: FrameNode, entity: EntityNode };
const edgeTypes = { relationship: RelationshipEdge };
const fitOptions = { padding: { top: '22px', bottom: '64px', left: '20px', right: '20px' }, maxZoom: 1.37 };
const minZoom = 0.11;
const motion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;

function frameNodes(api, ids, { width, height }, maxZoom, duration) {
  if (!api.viewportInitialized || !width || !height || !ids.length) return false;
  const bounds = api.getNodesBounds(ids);
  if (!bounds.width || !bounds.height) return false;
  const viewport = getViewportForBounds(bounds, width, height, minZoom, maxZoom, fitOptions.padding);
  api.setViewport(viewport, { duration });
  return true;
}

function fitMap(api, size, duration = motion()) {
  frameNodes(api, api.getNodes().map(node => node.id), size, fitOptions.maxZoom, duration);
}

function locateNode(api, key, size, duration = motion()) {
  const entity = api.getNode(key);
  if (!entity || entity.data.dimmed) return false;
  const zone = entity.data.kind === 'zone';
  const ids = zone ? [`frame:${entity.data.zone}`, key] : [key];
  return frameNodes(api, ids, size, zone ? 1.38 : 1.58, duration);
}

function GraphControls({ selected, request, canLocate }) {
  const api = useReactFlow();
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  const previousFrame = useRef(null);
  const anchor = useRef(null);
  useEffect(() => {
    if (!api.viewportInitialized || !width || !height) return;
    const previous = previousFrame.current;
    previousFrame.current = { width, height, request };
    const locating = request && request !== previous?.request;
    const resized = previous && (previous.width !== width || previous.height !== height);
    if (locating) anchor.current = request.key;
    if (anchor.current !== selected) anchor.current = null;
    if (!locating && !resized) return;
    // Opening or closing the inspector can resize the map after the locate request.
    if (anchor.current && locateNode(api, anchor.current, { width, height }, resized ? 0 : motion())) return;
    anchor.current = null;
    if (resized) fitMap(api, { width, height }, 0);
  }, [width, height, request, selected, api]);
  function zoom(change) {
    anchor.current = null;
    change({ duration: motion() });
  }
  function fit() {
    anchor.current = null;
    fitMap(api, { width, height });
  }
  function locate() {
    if (locateNode(api, selected, { width, height })) anchor.current = selected;
  }
  return <ViewportControls zoomIn={() => zoom(api.zoomIn)} zoomOut={() => zoom(api.zoomOut)}
    fit={fit} fitLabel="Vừa sơ đồ" locate={locate} canLocate={canLocate} />;
}

function TopologyCanvas({ nodes, edges, selection, locateRequest, canLocate }) {
  const api = useReactFlow();
  function onFocusCapture(event) {
    const button = event.target;
    const key = button.dataset.nodeId;
    if (!key || !button.matches(':focus-visible')) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    if (target.left < bounds.left + 8 || target.right > bounds.right - 8 ||
        target.top < bounds.top + 8 || target.bottom > bounds.bottom - 56) locateNode(api, key, bounds);
  }

  return <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={fitOptions}
    minZoom={minZoom} maxZoom={2.5} nodesDraggable={false} nodesConnectable={false} nodesFocusable={false}
    edgesFocusable={false} edgesReconnectable={false} elementsSelectable={false}
    zoomOnScroll={false} zoomOnDoubleClick={false} panOnDrag preventScrolling={false}
    proOptions={{ hideAttribution: true }} onFocusCapture={onFocusCapture}>
    <GraphControls selected={selection} request={locateRequest} canLocate={canLocate} />
  </ReactFlow>;
}

export default function TopologyView({ model, scope, topology, matching, selection, locateRequest, onSelect, agents = noAgentDevices }) {
  const graph = useMemo(() => topology ? declaredGraph(model, topology) : logicalGraph(model, scope), [model, scope, topology]);
  const emphasis = useMemo(() => graphEmphasis(graph, selection), [graph, selection]);
  const hasContext = graph.nodes.some(node => node.id === selection);
  const nodes = graph.nodes.map(node => {
    if (node.type === 'frame') return { ...node, data: { ...node.data, related: emphasis.nodes.has(`zone:${node.data.zone}`) } };
    const dimmed = node.data.row ? !matching.has(node.id) : false;
    const context = !hasContext ? undefined : emphasis.nodes.has(node.id) ? 'related' : 'background';
    return { ...node, zIndex: selection === node.id ? 4 : 2,
      data: { ...node.data, agent: agents.get(node.data.row?.machineId), select: onSelect, dimmed, context, selected: selection === node.id } };
  });
  const edges = graph.edges.map(edge => {
    const source = model.rowByKey.get(edge.source), target = model.rowByKey.get(edge.target);
    const affected = edge.data.kind === 'member' && target?.status === 'disconnected';
    const dimmed = [source, target].some(row => row && !matching.has(row.key));
    const selected = emphasis.edges.has(edge.id) && !dimmed;
    return { ...edge, zIndex: selected || affected ? 1 : 0, data: { ...edge.data, affected, selected, dimmed } };
  });
  const canLocate = !!selection && nodes.some(node => node.id === selection && !node.data.dimmed);
  return <div className="mc-stage mc-network" aria-label={topology ? 'Sơ đồ mạng khai báo' : 'Sơ đồ mạng logic'}>
    <ReactFlowProvider>
      <TopologyCanvas nodes={nodes} edges={edges} selection={selection} locateRequest={locateRequest} canLocate={canLocate} />
    </ReactFlowProvider>
  </div>;
}

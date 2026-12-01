import { useEffect, useRef, useState } from 'react';
import { createTwinRenderer } from './twinRenderer.js';
import { missionClientStates, missionSessionLabel, missionStates } from './model.js';
import { roomZones } from './roomScene.js';
import { ViewportControls } from './ViewportControls.jsx';
import { agentDisplay, noAgentDevices } from './agentPresentation.js';
import {roomDesign} from '../../../shared/roomLayout.js';
import './twin.css';

function SeatLabel({ row, selection, agent }) {
  const status = missionStates[row.status];
  const client = missionClientStates[row.state.presence];
  const trust = agent && agentDisplay(agent);
  return <span data-seat-label={row.machineId} hidden data-selected={row.key === selection} data-status={row.status}
    data-client-presence={row.state.presence} data-session-usage={row.state.usage}
    data-agent-presence={agent?.presence} data-agent-loss={agent?.activeLoss || undefined}
    data-operational-state={row.operation?.state}
    className="mc-twin-seat" style={{ '--mc-status': status.color }}>
    <span className="mc-twin-seat-id"><span className="mc-twin-symbol">{status.symbol}</span>{row.machineId}
      {row.operation && <span className="support-marker" title="Chờ kiểm tra · Chặn phiên mới">⚠</span>}
      {trust && <span className="mc-agent-pin" style={{ '--mc-agent-tone': trust.color }}>{trust.symbol}</span>}</span>
    <span className="mc-twin-seat-state"><strong>{missionSessionLabel(row)}</strong><span>{client.label}</span></span>
  </span>;
}

export default function TwinView({ rows, matching, zone, selection, locateRequest, onSelect, fallback, agents = noAgentDevices }) {
  const host = useRef(null), canvas = useRef(null), labels = useRef(null), renderer = useRef(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [failed, setFailed] = useState(false);
  const [facility,setFacility]=useState(null);

  useEffect(() => {
    if (failed) return;
    try {
      renderer.current = createTwinRenderer({
        host: host.current, canvas: canvas.current, labels: labels.current,
        onSelect: key => select.current(key), onFacility:setFacility, onUnavailable: () => setFailed(true),
      });
    } catch {
      setFailed(true);
    }
    return () => { renderer.current?.dispose(); renderer.current = null; };
  }, [failed]);
  useEffect(() => { renderer.current?.update(rows, matching, selection); }, [rows, matching, selection]);
  useEffect(() => { renderer.current?.updateAgents(agents, matching); }, [agents, matching]);
  useEffect(() => { renderer.current?.focusZone(zone); }, [zone]);
  useEffect(() => { if (locateRequest) renderer.current?.focus(locateRequest.machineId); }, [locateRequest]);
  useEffect(()=>{if(facility)renderer.current?.focusFacility(facility);},[facility]);
  useEffect(()=>{const result=renderer.current?.showDesignRoute(rows.find(row=>row.key===selection)?.machineId,facility);if(result?.ok)renderer.current?.reset();},[selection,facility]);

  if (failed) return fallback;
  const selected = rows.find(row => row.key === selection && matching.has(row.key));
  return <div className="mc-stage mc-twin" ref={host} aria-label="Mô hình phòng máy 3D">
    <canvas ref={canvas} aria-hidden="true" />
    <div className="mc-twin-labels" ref={labels} aria-hidden="true">
      {roomZones.map(zone => <span key={zone.id} data-zone-label={zone.id} hidden
        className="mc-twin-zone" style={{ '--mc-zone': zone.color }}>Cụm {zone.id}</span>)}
      {roomDesign.facilities.map(item=><span key={item.id} data-facility-label={item.id} hidden className="mc-twin-facility">{item.name}</span>)}
      {rows.map(row => <SeatLabel key={row.key} row={row} selection={selection} agent={agents.get(row.machineId)} />)}
    </div>
    <span className="mc-orbit-hint">Kéo để xoay · Cuộn để thu phóng</span>
    <div className="mc-facility-controls" role="group" aria-label="Tiện ích trong thiết kế phòng"><span>Phòng ảo · {roomDesign.version}</span>{roomDesign.facilities.map(item=><button key={item.id} type="button" aria-pressed={facility===item.id} onClick={()=>setFacility(item.id)}>{item.name}</button>)}{facility&&<button type="button" onClick={()=>setFacility(null)}>Xóa tuyến</button>}
      {facility&&<small>{selected?.position?'Tuyến đi trong phòng mô phỏng đã kiểm tra vật cản.':'Chọn máy để xem tuyến đi trong phòng mô phỏng.'}</small>}</div>
    <ViewportControls zoomIn={() => renderer.current?.zoom(1.25)} zoomOut={() => renderer.current?.zoom(.8)}
      rotate={direction => renderer.current?.rotate(direction)} fit={() => renderer.current?.reset()} fitLabel="Toàn phòng"
      locate={() => renderer.current?.focus(selected.machineId)} canLocate={!!selected} />
  </div>;
}

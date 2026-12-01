import { Icon } from './Workspace.jsx';
import { classifyMachine, seatsPerZone, zones } from './roomLayout.js';

export function ZoneHeading({ zone, registered, online, catalogReady, showDescription = false }) {
  return <div className="zone-heading">
    <span className="zone-emblem"><Icon name={zone.icon} size={21} /></span>
    <div className="zone-heading-copy"><strong>Cụm {zone.id} · {zone.name}</strong>
      <span className="zone-tier-label">{zone.label}</span>
      {showDescription && <small>{zone.use}</small>}
    </div>
    <div className="zone-heading-count"><span>{catalogReady ? registered : '—'} máy / {seatsPerZone} vị trí</span>
      {online != null && <small className="zone-connected">{online} đang kết nối</small>}</div>
  </div>;
}

export function ZoneFilters({ value, onChange }) {
  return <div className="zone-filters" role="group" aria-label="Lọc theo phân khu và hạng khu vực">
    <button type="button" aria-pressed={value === 'all'} onClick={() => onChange('all')}>Tất cả cụm</button>
    {zones.map(zone => <button type="button" key={zone.id} data-zone-tier={zone.zoneTier} aria-pressed={value === zone.id}
      onClick={() => onChange(zone.id)}><Icon name={zone.icon} size={15} />{zone.id} · {zone.label}</button>)}
    <button type="button" aria-pressed={value === 'unassigned'} onClick={() => onChange('unassigned')}>Chưa phân khu</button>
  </div>;
}

export function MachineZoneLabel({ machineId, verified = true }) {
  if (!verified) return null;
  const { zone, slotId } = classifyMachine(machineId);
  return zone ? <span className="machine-zone-label" data-zone-tier={zone.zoneTier} title={`Phân hạng khu vực · ${zone.label}`}>
    <Icon name={zone.icon} size={15} /> {slotId} · {zone.name}
  </span> : <span className="machine-zone-label">Chưa phân loại</span>;
}

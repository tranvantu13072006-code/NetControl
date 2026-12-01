import { Icon } from './Workspace.jsx';
import { machinePresentation } from './machinePresentation.js';
import { workstationLabels } from './operationsPresentation.js';
import { groupMachines, placeMachines, seatsPerZone, slotAt, zones } from './roomLayout.js';
import { ZoneHeading } from './MachineZones.jsx';

const legend = [
  ['available', workstationLabels.available], ['active', workstationLabels.busy], ['warning', 'Sắp hết giờ'],
  ['disconnected', workstationLabels.disconnected], ['renewal', 'Gia hạn chờ'], ['offline', workstationLabels.offline], ['stale', 'Lỗi đồng bộ'],
  ['unknown', 'Chưa xác minh'], ['empty', 'Trống'],
];


export function RoomMap({ machines, matching, sessions, catalogReady, reliable, sessionReliable, refreshing,
  stale, clock, now, pendingRenewals, pendingOrders, highlightMatches, selectedId, onSelect }) {
  const positions = placeMachines(machines);
  const groups = groupMachines(machines);
  const visible = new Set(matching.map(machine => machine.machineId));

  function renderSeat(machine, seat) {
    if (!machine) {
      return <div className={`room-seat ${catalogReady ? 'room-seat-empty' : 'room-seat-waiting'}`} key={seat} data-seat={seat}
        title={`${seat} · ${catalogReady ? 'Chưa cấu hình' : 'Chờ dữ liệu'}`}><strong>{seat}</strong><span aria-hidden="true">—</span></div>;
    }
    const id = machine.machineId;
    if (!visible.has(id)) return <div className="room-seat room-seat-filtered" key={seat} data-seat={seat} title="Máy nằm ngoài bộ lọc">
      <span className="room-seat-monitor"><Icon name="machines" size={19} /></span>
      <strong className="machine-id-text">{id}</strong><span className="room-seat-caption">Ngoài bộ lọc</span>
    </div>;

    const session = sessions?.[id];
    const renewal = pendingRenewals.has(id);
    const order = pendingOrders.has(id);
    const state = machinePresentation(machine, session, { reliable, sessionReliable, clock, now, pendingRenewal: renewal });
    const { occupancy } = state;
    const tone = stale ? 'stale' : occupancy === 'disconnected' ? 'disconnected' : state.tone;
    const signal = state.urgency ? 'Sắp hết giờ' : renewal ? 'Gia hạn chờ' : order ? 'Có đơn chờ' : null;
    const selected = id === selectedId;
    return <button type="button" key={seat} className={`room-seat tone-${tone} room-state-${occupancy}${highlightMatches ? ' room-seat-match' : ''}`}
      data-machine-id={id} data-seat={seat} aria-expanded={selected} aria-controls={selected ? 'machine-detail-panel' : undefined}
      title={[id, state.usageLabel, state.previousSession, state.presenceLabel].filter(Boolean).join(' · ')}
      onClick={() => onSelect(id)}>
      <strong className="machine-id-text">{id}</strong>
      <small className="room-seat-caption">{seat}</small>
      <span className="room-seat-status">{stale ? 'Lỗi đồng bộ' : machine.operation && occupancy === 'available' ? state.usageLabel : workstationLabels[occupancy]}</span>
      {machine.operation && <span className="support-marker">⚠ Chờ kiểm tra</span>}
      {!stale && signal && <span className="room-seat-signal">{signal}</span>}
    </button>;
  }

  return <>
    <ul className="room-legend" aria-label="Chú giải sơ đồ">{legend.map(([tone, label]) =>
      <li className={`tone-${tone}`} key={tone}><span aria-hidden="true" />{label}</li>
    )}</ul>
    <section className="room-plan" aria-label="Sơ đồ phòng máy theo vị trí logic">
      <div className="room-front">
        <span className="room-entry">Cửa vào</span>
        <span className="room-orientation">Đầu phòng</span>
        <span className="room-desk"><Icon name="overview" size={16} /> Quầy quản lý</span>
      </div>
      <div className="room-floor">
        {zones.map((zone, zoneIndex) => {
          const first = zoneIndex * seatsPerZone;
          const registered = groups[zone.id];
          return <section className="room-zone zone-surface" key={zone.id} aria-label={`Cụm ${zone.id}`} data-zone-tier={zone.zoneTier}>
            <header><ZoneHeading zone={zone} catalogReady={catalogReady} registered={registered.length}
              online={null} /></header>
            <div className="room-benches">{positions.slice(first, first + 6).map((machine, index) => renderSeat(machine, slotAt(first + index)))}</div>
            <div className="room-cross-aisle" aria-hidden="true" />
            <div className="room-benches">{positions.slice(first + 6, first + seatsPerZone).map((machine, index) => renderSeat(machine, slotAt(first + 6 + index)))}</div>
          </section>;
        })}
      </div>
      <p className="room-aisle-label">Lối đi dọc giữa các khu · lối đi ngang giữa các dãy</p>
    </section>
  </>;
}

import { useEffect, useRef } from 'react';
import { roomTotals } from '../../../shared/roomStatus.js';
import { RoomMap } from './RoomMap.jsx';
import { MachineCard } from './MachineCard.jsx';
import { machinePresentation } from './machinePresentation.js';
import { sessionUrgency } from './sessionPresentation.js';
import { classifyMachine, groupMachines, seatCount } from './roomLayout.js';
import { ZoneFilters } from './MachineZones.jsx';
import { clientConnectionLabels, ownerConnectionLabels, workstationLabels as occupancyLabels } from './operationsPresentation.js';

export const initialMachineFilters = { query: '', zone: 'all', connection: 'all', usage: 'all', occupancy: 'all', alert: 'all' };

export function MachineWorkspace({ machines, sessions, clock, catalogReady, reliable, sessionReliable, displayReliable,
  refreshing, connection, visible, thresholdNow, workQueue, command, handoff, customers, packages,
  monitoring, filters, setFilters, view, setView, selectedId, detailOpen, onSelect, onClose }) {
  const searchRef = useRef(null);
  const detailHeading = useRef(null);
  const opener = useRef(null);
  const selectedMachine = machines.find(machine => machine.machineId === selectedId);
  const showDetails = visible && detailOpen && selectedId != null;
  const groups = groupMachines(machines);
  const zoneFilter = filters.zone ?? 'all';
  useEffect(() => {
    if (!showDetails) return;
    const frame = requestAnimationFrame(() => {
      detailHeading.current?.focus({ preventScroll: true });
      detailHeading.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [showDetails, selectedId]);

  const { queue, loading, error } = workQueue;
  const queueReady = reliable && !loading && !error && !!queue;
  const pendingRenewals = new Set(queueReady ? queue.extensions.extensions.map(row => row.currentMachineId) : []);
  const pendingOrders = new Set(queueReady ? queue.orders.orders.map(row => row.currentMachineId) : []);
  const search = filters.query.trim().toLocaleLowerCase('vi');
  const stateFor = machine => {
    const session = sessions?.[machine.machineId];
    return machinePresentation(machine, session, { reliable: reliable && !refreshing, sessionReliable,
      clock, now: thresholdNow, pendingRenewal: pendingRenewals.has(machine.machineId) });
  };
  const statuses = new Map(machines.map(machine => [machine.machineId, stateFor(machine)]));
  const isAttention = machine => {
    const state = statuses.get(machine.machineId);
    return connection.status === 'stale' || state.occupancy === 'disconnected' || Boolean(state.urgency || machine.operation) || pendingRenewals.has(machine.machineId) || pendingOrders.has(machine.machineId);
  };
  const standardMachines = machines.filter(machine => classifyMachine(machine.machineId).zone);
  const totals = roomTotals(standardMachines.map(machine => statuses.get(machine.machineId).occupancy));
  const matching = machines.filter(machine => {
    const session = sessions?.[machine.machineId];
    const customer = displayReliable ? session?.username || '' : '';
    const text = `${machine.machineId} ${machine.displayName} ${customer}`.toLocaleLowerCase('vi');
    if (!text.includes(search)) return false;
    if (zoneFilter !== 'all' && (classifyMachine(machine.machineId).zone?.id ?? 'unassigned') !== zoneFilter) return false;
    const { presence, occupancy } = statuses.get(machine.machineId);
    if (filters.connection !== 'all' && presence !== filters.connection) return false;
    const occupancyFilter = filters.occupancy ?? 'all';
    if (occupancyFilter !== 'all' && !(occupancyFilter === 'attention' ? isAttention(machine) : occupancy === occupancyFilter)) return false;
    if (filters.usage !== 'all') {
      if (!displayReliable) return false;
      if (filters.usage === 'idle' ? session?.status === 'active' : session?.status !== filters.usage) return false;
    }
    if (filters.alert === 'soon') return !!sessionUrgency(session, clock, thresholdNow, displayReliable);
    if (filters.alert === 'renewal') return pendingRenewals.has(machine.machineId);
    if (filters.alert === 'order') return pendingOrders.has(machine.machineId);
    if (filters.alert === 'sync') return connection.status === 'stale';
    if (filters.alert === 'disconnected') return occupancy === 'disconnected';
    return true;
  });
  const updateFilter = field => event => setFilters(previous => ({ ...previous, [field]: event.target.value }));
  function selectMachine(id) {
    opener.current = document.activeElement;
    onSelect(id);
  }
  function closeDetails() {
    onClose();
    const previous = opener.current;
    opener.current = null;
    if (previous?.isConnected && previous.getClientRects().length) previous.focus({ preventScroll: true });
    else searchRef.current?.focus({ preventScroll: true });
  }
  const matchingStandard = matching.filter(machine => classifyMachine(machine.machineId).zone);
  const matchingOutside = groupMachines(matching).unassigned;
  function machineTable(rows, caption) {
    if (!rows.length) return <p className="zone-empty">{catalogReady ? 'Không có máy phù hợp.' : 'Chờ danh mục máy từ Server.'}</p>;
    return <div className="ops-machine-table-wrap"><table className="ops-machine-table" aria-label={caption}>
      <thead><tr>{['Máy', 'Cụm', 'Kết nối', 'Sử dụng', 'Phiên', 'Thao tác'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(machine => {
        const { machineId, displayName } = machine;
        const placement = classifyMachine(machineId);
        const state = statuses.get(machineId);
        const selected = showDetails && selectedId === machineId;
        return <tr key={machineId} data-machine-id={machineId} className={selected ? 'is-selected' : ''}>
          <th scope="row"><strong className="machine-id-text" title={machineId}>{machineId}</strong>{displayName && displayName !== machineId && <small className="machine-id-text" title={displayName}>{displayName}</small>}</th>
          <td data-label="Cụm"><span className="ops-zone" data-zone-tier={placement.zone?.zoneTier}>{placement.zone ? `${placement.zone.id} · ${placement.slotId}` : 'Ngoài quy hoạch'}</span></td>
          <td data-label="Kết nối">{state.presenceLabel}{state.usage === 'active' && ownerConnectionLabels[state.owner] && <small>{ownerConnectionLabels[state.owner]}</small>}</td>
          <td data-label="Sử dụng"><span className={`ops-machine-state room-state-${state.occupancy}`}><i aria-hidden="true" />{machine.operation && state.occupancy === 'available' ? state.usageLabel : occupancyLabels[state.occupancy]}</span>
            {machine.operation && <small className="support-marker">⚠ Chờ kiểm tra</small>}</td>
          <td data-label="Phiên">{state.usageLabel}{state.previousSession && <small className="ops-previous-session">{state.previousSession}</small>}</td>
          <td><button type="button" aria-label={`Xem chi tiết ${machineId}`} aria-expanded={selected} aria-controls={selected ? 'machine-detail-panel' : undefined} onClick={() => selectMachine(machineId)}>Chi tiết</button></td>
        </tr>;
      })}</tbody>
    </table></div>;
  }
  const classification = selectedMachine ? classifyMachine(selectedMachine.machineId) : null;

  return <div className="machines-workspace">
    <section className="surface machines-controls" aria-label="Tìm và lọc máy">
      <div className="section-heading">
        <div><h2>Phòng máy trực tiếp</h2><p className="history-note">Phân hạng khu vực theo quy hoạch</p></div>
        <div className="room-view-switch" role="group" aria-label="Chế độ hiển thị máy">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>Theo máy</button>
          <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>Theo sơ đồ</button>
        </div>
      </div>
      <dl className="machine-summary-counts">
        <div><dt>PC chuẩn</dt><dd>{catalogReady ? `${standardMachines.length}/${seatCount}` : '—'}</dd></div>
        <div><dt>Ngoài quy hoạch</dt><dd>{catalogReady ? groups.unassigned.length : '—'}</dd></div>
        <div><dt>Tổng bản ghi</dt><dd>{catalogReady ? machines.length : '—'}</dd></div>
        <div><dt>Phiên đang chạy</dt><dd>{sessionReliable ? totals.active : '—'}</dd></div>
        <div><dt>Đang sử dụng</dt><dd>{sessionReliable ? totals.busy : '—'}</dd></div>
        <div><dt>Mất kết nối · Còn phiên</dt><dd>{sessionReliable ? totals.disconnected : '—'}</dd></div>
      </dl>
      <div className="machine-map-filters ops-primary-filters">
        <label>Tìm máy hoặc khách hàng<input ref={searchRef} type="search" value={filters.query} placeholder="Ví dụ PC-01" onChange={updateFilter('query')} /></label>
        <label>Trạng thái<select value={filters.occupancy} onChange={updateFilter('occupancy')}><option value="all">Mọi trạng thái</option>{['available','busy','offline','disconnected','browser','unknown'].map(id => <option key={id} value={id}>{occupancyLabels[id]}{sessionReliable ? ` (${totals[id]})` : ''}</option>)}<option value="attention">Cần chú ý</option></select></label>
      </div>
      <details className="ops-advanced"><summary>Bộ lọc nâng cao{(zoneFilter !== 'all' || filters.connection !== 'all' || filters.usage !== 'all' || filters.alert !== 'all') ? ' · đang dùng' : ''}</summary>
      <ZoneFilters value={zoneFilter} onChange={zone => setFilters(previous => ({ ...previous, zone }))} />
      <div className="machine-map-filters">
        <label>Kết nối<select value={filters.connection} onChange={updateFilter('connection')}><option value="all">Mọi kết nối Client</option>{Object.entries(clientConnectionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Phiên sử dụng<select value={filters.usage} onChange={updateFilter('usage')}><option value="all">Mọi phiên</option><option value="active">Đang sử dụng</option><option value="idle">Không có phiên đang dùng</option><option value="expired">Hết hạn</option><option value="ended">Đã kết thúc</option></select></label>
        <label>Cảnh báo<select value={filters.alert} onChange={updateFilter('alert')}><option value="all">Mọi cảnh báo</option><option value="soon">Sắp hết giờ · ≤10 phút</option><option value="renewal">Gia hạn chờ</option><option value="order">Có đơn chờ</option><option value="disconnected">Mất kết nối · Còn phiên</option><option value="sync">Lỗi đồng bộ</option></select></label>
      </div>
      </details>
      <div className="machine-filter-result"><p className="history-note" role="status">{catalogReady ? `${matching.length}/${machines.length} máy phù hợp` : 'Đang chờ danh mục máy từ máy chủ'}{refreshing ? ' · Bản xác minh gần nhất' : ''}.</p>
        {Object.entries(initialMachineFilters).some(([key, value]) => (filters[key] ?? value) !== value) && <button type="button" className="text-button" onClick={() => setFilters(initialMachineFilters)}>Xóa bộ lọc</button>}</div>
      {['renewal', 'order'].includes(filters.alert) && <p className="history-note">{queueReady ? 'Cảnh báo dựa trên các mục hàng chờ đã tải.' : 'Chưa xác minh được hàng chờ.'}</p>}
    </section>
    <div className={`machines-layout${showDetails ? ' has-details' : ''}`}>
      {selectedId != null && <aside hidden={!showDetails} className="surface machine-detail-panel" id="machine-detail-panel" aria-labelledby="machine-detail-heading"
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.target.closest('.end-confirm, .transfer-confirm')) {
            event.preventDefault();
            closeDetails();
          }
        }}>
        <div className="section-heading"><h2 ref={detailHeading} tabIndex={-1} id="machine-detail-heading">Chi tiết {selectedId}</h2><button type="button" className="text-button" onClick={closeDetails}>Đóng chi tiết</button></div>
        {selectedMachine ? <MachineCard key={selectedId} compact selected machine={selectedMachine} reliable={reliable}
          session={sessions?.[selectedId]} clock={clock} sessionReliable={sessionReliable} refreshing={refreshing}
          command={command} handoff={handoff} customers={customers} packages={packages} machines={machines} sessions={sessions}
          agent={monitoring?.available ? monitoring.devices.get(selectedId) ?? { presence: 'unenrolled' } : null} /> :
          <p className="history-note">Chưa xác minh được thông tin máy này.</p>}
        {classification && <details className="machine-classification">
          <summary>Thông tin máy và phân khu</summary><dl>
            <div><dt>Machine ID</dt><dd>{selectedId}</dd></div>
            <div><dt>Vị trí</dt><dd>{classification.slotId ?? 'Ngoài quy hoạch'}</dd></div>
            <div><dt>Phân khu</dt><dd>{classification.zone?.id ?? 'Chưa phân khu'}</dd></div>
            <div><dt>Hạng khu vực</dt><dd>{classification.zone?.name ?? 'Chưa phân loại'}</dd></div>
            <div><dt>Cấu hình khai báo</dt><dd>{selectedMachine?.workstation?.configuration ?? 'Chưa khai báo'}</dd></div>
            <div><dt>Nguồn phân loại</dt><dd>{classification.zone ? 'Quy hoạch theo mã PC' : 'Chưa có dữ liệu phân khu'}</dd></div>
          </dl>
        </details>}
      </aside>}
      <section className="surface machines-visual" aria-label={view === 'map' ? 'Sơ đồ phòng máy' : 'Danh sách máy'}>
        {view === 'map' && zoneFilter !== 'unassigned' ? <>
          <RoomMap machines={standardMachines} matching={matchingStandard} sessions={sessions} catalogReady={catalogReady} reliable={reliable && !refreshing}
            sessionReliable={sessionReliable} refreshing={refreshing} stale={connection.status === 'stale'} clock={clock}
            now={thresholdNow} pendingRenewals={pendingRenewals} pendingOrders={pendingOrders} highlightMatches={!!search}
            selectedId={showDetails ? selectedId : null} onSelect={selectMachine} />
        </> : zoneFilter !== 'unassigned' && machineTable(matchingStandard, 'PC chuẩn')}
        {(zoneFilter === 'unassigned' || (zoneFilter === 'all' && groups.unassigned.length > 0)) && <details className="ops-outside" open={zoneFilter === 'unassigned' || Boolean(search)}>
          <summary>Máy ngoài quy hoạch / máy kỹ thuật · {groups.unassigned.length}</summary>
          {machineTable(matchingOutside, 'Máy ngoài quy hoạch')}
        </details>}
      </section>
    </div>
  </div>;
}

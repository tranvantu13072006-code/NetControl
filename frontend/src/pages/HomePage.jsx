import { useState } from 'react';
import { roomLabels as labels, roomState, roomTotals } from '../../../shared/roomStatus.js';
import { Brand, Icon } from '../components/Workspace.jsx';
import { classifyMachine, seatsPerZone, standardMachineIds, zones } from '../components/roomLayout.js';
import { usePublicRoom } from '../components/usePublicRoom.js';

const statuses = Object.keys(labels);

export function roomRows(machines, verified) {
  const lookup = new Map(machines.map(machine => [machine.machineId, machine]));
  return standardMachineIds.map(machineId => {
    const record = lookup.get(machineId);
    return { machineId, placement: classifyMachine(machineId), registered: Boolean(record),
      state: !verified ? 'unknown' : record ? roomState(record.connection, record.occupancy) : 'unregistered' };
  });
}

export function HomeMachineGrid({ rows, verified, query = '', zone = 'all', status = 'all', onReset }) {
  const matches = row => row.machineId.toLowerCase().includes(query.trim().toLowerCase()) && (status === 'all' || row.state === status);
  if (!rows.some(row => (zone === 'all' || row.placement.zone.id === zone) && matches(row))) return <div className="room-no-results" role="status">
    <p>Không có PC phù hợp.</p>{onReset && <button type="button" onClick={onReset}>Xóa bộ lọc</button>}
  </div>;
  return <div className="live-room-grid">
    {zones.filter(item => (zone === 'all' || item.id === zone) && rows.some(row => row.placement.zone.id === item.id && matches(row))).map(item => {
      const grouped = rows.filter(row => row.placement.zone.id === item.id);
      const filtered = grouped.filter(matches);
      const totals = roomTotals(grouped.map(row => row.state));
      return <section className="zone-surface live-room-zone" key={item.id} data-zone-tier={item.zoneTier} aria-label={`Cụm ${item.id} · ${item.name}`}>
        <header><span className="zone-emblem"><Icon name={item.icon} /></span><div><h2>Cụm {item.id} · {item.name}</h2><small>{verified ? grouped.filter(row => row.registered).length : '—'}/{seatsPerZone} PC đăng ký</small></div></header>
        <p className="zone-occupancy">{['available', 'busy', 'offline', ...(totals.disconnected ? ['disconnected'] : []), ...(totals.browser ? ['browser'] : [])].map(key => <span key={key}>{labels[key]} <strong>{verified ? totals[key] : '—'}</strong></span>)}</p>
        <div className="live-room-seats">{filtered.map(row => {
          const label = labels[row.state];
          const className = `live-room-seat room-state-${row.state}`;
          const body = <><span><strong>{row.machineId}</strong><small>{row.placement.slotId}</small></span><span className="live-room-state"><i aria-hidden="true" />{label}</span></>;
          return verified && row.registered ? <a key={row.machineId} className={className} href={`/client/${row.machineId}`} aria-label={`Truy cập ${row.machineId} · ${label}`}>{body}</a> :
            <div key={row.machineId} className={className}>{body}</div>;
        })}</div>
        <p className="zone-info">Giá theo gói giờ chung · Phần cứng chưa xác minh</p>
      </section>;
    })}
  </div>;
}

export function HomePage() {
  const { data, status, refresh } = usePublicRoom();
  const [query, setQuery] = useState('');
  const [zone, setZone] = useState('all');
  const [filter, setFilter] = useState('all');
  const verified = status === 'ready';
  const rows = roomRows(data?.machines ?? [], verified);
  const totals = roomTotals(rows.map(row => row.state));
  const reset = () => { setQuery(''); setZone('all'); setFilter('all'); };
  return <main className="workspace-theme home-gateway live-room-home" data-theme="admin">
    <header className="home-topbar"><div className="home-wrap">
      <Brand />
      <nav aria-label="Điều hướng trang chủ"><a href="#may-tram">Máy trạm</a><a className="button primary-button" href="/admin">Đăng nhập Admin <Icon name="arrow" size={17} /></a></nav>
    </div></header>
    <section className="home-wrap live-room-main" id="may-tram" aria-labelledby="live-room-title">
      <div className="live-room-heading"><div><h1 id="live-room-title">Sơ đồ phòng máy</h1><p>Trạng thái dựa trên kết nối trình duyệt. Thiết bị vật lý chưa được xác thực.</p></div><button type="button" onClick={refresh}>Làm mới</button></div>
      <dl className="live-room-kpis" aria-label="Tổng quan PC chuẩn">
        <div><dt>PC chuẩn</dt><dd>{verified ? `${data.machines.length}/${standardMachineIds.length}` : `—/${standardMachineIds.length}`}</dd></div>
        <div><dt>Phiên đang chạy</dt><dd>{verified ? totals.active : '—'}</dd></div>
        {['available', 'busy', 'offline', 'disconnected'].map(state => <div className={`room-state-${state}`} key={state}><dt>{labels[state]}</dt><dd>{verified ? totals[state] : '—'}</dd></div>)}
      </dl>
      <div className="live-room-toolbar">
        <label>Tìm mã máy<input type="search" value={query} maxLength={32} placeholder="Ví dụ: PC-02" onChange={event => setQuery(event.target.value)} /></label>
        <label>Trạng thái<select value={filter} onChange={event => setFilter(event.target.value)}><option value="all">Mọi trạng thái</option>{statuses.map(state => <option key={state} value={state}>{labels[state]}</option>)}</select></label>
        <label>Phân khu<select value={zone} onChange={event => setZone(event.target.value)}><option value="all">Mọi cụm</option>{zones.map(item => <option key={item.id} value={item.id}>Cụm {item.id}</option>)}</select></label>
        {(query || zone !== 'all' || filter !== 'all') && <button type="button" className="text-button" onClick={reset}>Đặt lại</button>}
      </div>
      <p className="live-room-sync" role="status">{verified ? `Server xác nhận lúc ${new Date(data.observedAt).toLocaleTimeString('vi-VN')}` : status === 'loading' ? 'Đang tải trạng thái phòng máy…' : status === 'offline' ? 'Mất kết nối mạng. Trạng thái máy chưa xác minh.' : 'Chưa xác minh được trạng thái phòng máy. Chọn Làm mới để thử lại.'}</p>
      <HomeMachineGrid rows={rows} verified={verified} query={query} zone={zone} status={filter} onReset={reset} />
      <ul className="live-room-legend" aria-label="Chú giải trạng thái">{statuses.filter(state => state !== 'unregistered' || totals[state]).map(state => <li key={state} className={`room-state-${state}`}><i aria-hidden="true" />{labels[state]}</li>)}</ul>
    </section>
  </main>;
}

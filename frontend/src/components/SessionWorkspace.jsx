import { useEffect, useRef, useState } from 'react';
import { SessionClock } from './SessionClock.jsx';
import { MachineCard } from './MachineCard.jsx';
import { money } from './auth.js';

export function SessionWorkspace({ machines, sessions, clock, reliable, sessionReliable, refreshing, command, handoff, customers, packages, onOpenMachine }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null), [visited, setVisited] = useState([]);
  const heading = useRef(null);
  const triggers = useRef(new Map());
  useEffect(() => { if (selected) { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block:'nearest' }); } }, [selected]);
  const active = machines.filter(machine => sessions?.[machine.machineId]?.status === 'active');
  const matching = active.filter(machine => {
    const session = sessions[machine.machineId];
    return `${session.sessionId} ${machine.machineId} ${session.username || ''}`.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'));
  });
  function select(id) { setSelected(id); setVisited(previous => [...new Set([...previous, id])]); }
  return <div className="session-workspace">
    <section className="surface session-list" aria-label="Phiên đang hoạt động">
      <div className="section-heading"><div><h2>Phiên đang hoạt động</h2><p className="history-note">{sessionReliable || refreshing ? `${active.length} phiên${refreshing ? ' · bản gần nhất' : ''}` : 'Chờ Server xác minh'}</p></div><button className="primary-button" onClick={() => onOpenMachine()}>Mở phiên</button></div>
      <label className="session-search">Tìm phiên, Customer hoặc máy<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Session ID, PC-01, Customer…" /></label>
      <div className="session-list-rows">{matching.map(machine => {
        const session = sessions[machine.machineId], displayable = sessionReliable || refreshing;
        return <article className="session-list-row" key={session.sessionId}>
          <div><span className="field-caption">Session / máy</span><strong>#{session.sessionId}</strong><span>{machine.machineId}</span><small>{displayable ? session.username || 'Phiên legacy' : 'Chờ xác minh Customer'}</small></div>
          <div><span className="field-caption">Gói & giá</span><strong>{displayable ? session.packageName || 'Phiên legacy' : 'Chờ đồng bộ'}</strong><span>{displayable ? money(session.priceVnd) : '—'}</span></div>
          <div><span className="field-caption">Deadline Server{refreshing ? ' · bản gần nhất' : ''}</span><time dateTime={displayable ? new Date(session.expiresAt).toISOString() : undefined}>{displayable ? new Date(session.expiresAt).toLocaleString('vi-VN') : 'Chưa xác minh'}</time><SessionClock session={session} clock={clock} reliable={sessionReliable} refreshing={refreshing} /></div>
          <button ref={element => { if (element) triggers.current.set(machine.machineId, element); else triggers.current.delete(machine.machineId); }} onClick={() => select(machine.machineId)} aria-expanded={selected === machine.machineId}>Chuyển / kết thúc<span className="visually-hidden"> phiên #{session.sessionId}</span></button>
        </article>;
      })}</div>
      {!matching.length && <p className="empty-state">{!sessionReliable && !refreshing ? 'Chờ xác minh dữ liệu phiên từ Server.' : active.length ? 'Không có phiên phù hợp với từ khóa.' : 'Chưa có phiên đang dùng. Chọn Mở phiên để cấp thời gian.'}</p>}
    </section>
    <div className="session-detail-region" hidden={!selected}><div className="section-heading"><h2 ref={heading} tabIndex={-1}>Thao tác phiên · {selected}</h2><button onClick={() => { triggers.current.get(selected)?.focus(); setSelected(null); }}>Đóng chi tiết</button></div>
      {visited.map(id => { const machine = machines.find(value => value.machineId === id); return machine ? <div key={id} hidden={selected !== id}><MachineCard machine={machine} reliable={reliable} session={sessions?.[id]} clock={clock} sessionReliable={sessionReliable} refreshing={refreshing} command={command} handoff={handoff} customers={customers} packages={packages} machines={machines} sessions={sessions} /></div> : null; })}
    </div>
    <p className="history-note">Chuyển máy giữ nguyên Session ID, deadline, gói và giá. Thao tác được Server kiểm tra; xem phiên đã kết thúc tại Lịch sử.</p>
  </div>;
}

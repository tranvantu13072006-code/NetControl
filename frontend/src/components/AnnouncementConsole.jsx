import { useEffect, useRef, useState } from 'react';
import { api } from './auth.js';

export function AnnouncementConsole({ auth, machines, connection, command }) {
  const [scope, setScope] = useState('selected'), [selected, setSelected] = useState([]);
  const [text, setText] = useState(''), [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const [result, setResult] = useState(null), [history, setHistory] = useState([]), [before, setBefore] = useState(null);
  const [refresh, setRefresh] = useState(0), [page, setPage] = useState(null), [loading, setLoading] = useState(false);
  const alive = useRef(false), draft = useRef(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    if (!connection.transportConnected) return;
    setLoading(true);
    api(`/api/admin/announcements${page ? `?before=${page}` : ''}`, { token: auth.token }).then(value => {
      if (!cancelled) {
        setHistory(previous => page ? [...new Map([...previous, ...value.announcements].map(item => [item.announcementId, item])).values()] : value.announcements);
        setBefore(value.nextBefore);
      }
    }).catch(() => { if (!cancelled) setError('Không tải được nhật ký thông báo.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [auth.token, connection.transportConnected, refresh, page]);
  const targets = scope === 'broadcast' ? machines.filter(machine => machine.status === 'online').map(machine => machine.machineId) : selected;
  function edit() { setConfirm(false); setResult(null); }
  async function send(event) {
    event.preventDefault();
    if (pending || !connection.transportConnected || !text.trim() || !targets.length) return;
    if (scope === 'broadcast' && !confirm) { setConfirm(true); return; }
    const payload = { scope, text: text.trim(), ...(scope === 'selected' ? { machineIds: [...selected].sort() } : {}) };
    const signature = JSON.stringify(payload);
    if (draft.current?.signature !== signature) draft.current = { signature, payload: { ...payload, requestId: crypto.randomUUID() } };
    setPending(true); setError('');
    try {
      const saved = await command('announcement:send', draft.current.payload);
      if (alive.current) { setResult(saved); setText(''); setConfirm(false); draft.current = null; setPage(null); setRefresh(value => value + 1); }
    } catch (cause) { if (alive.current) setError(cause.message); }
    finally { if (alive.current) setPending(false); }
  }
  return <section className="announcement-console" aria-label="Gửi thông báo hệ thống">
    <h2>Thông báo tới máy trạm</h2>
    <p className="history-note">Chỉ dùng nội dung chung, không nhạy cảm. Máy từ URL đang là mô phỏng localhost.</p>
    <form onSubmit={send} className="chat-form">
      <label>Phạm vi <select aria-label="Phạm vi thông báo" disabled={pending} value={scope} onChange={event => { setScope(event.target.value); edit(); }}><option value="selected">Nhóm máy được chọn</option><option value="broadcast">Tất cả máy Online</option></select></label>
      {scope === 'selected' && <fieldset disabled={pending}><legend>Chọn máy nhận thông báo</legend>{machines.map(machine => <label key={machine.machineId}><input type="checkbox" checked={selected.includes(machine.machineId)} onChange={event => { setSelected(previous => event.target.checked ? [...previous, machine.machineId] : previous.filter(id => id !== machine.machineId)); edit(); }} />{machine.machineId} ({machine.status === 'online' ? 'Online' : 'Offline'})</label>)}</fieldset>}
      <p className="history-note">Xem trước: {targets.join(', ') || 'Chưa có máy mục tiêu'}{scope === 'broadcast' && ' · Server chốt danh sách Online khi nhận lệnh.'}</p>
      <label htmlFor="announcement-text">Nội dung thông báo</label><textarea id="announcement-text" rows={3} maxLength={2000} disabled={pending} value={text} onChange={event => { setText(event.target.value); edit(); }} />
      {confirm && <p role="status">Xác nhận gửi thông báo chung tới tất cả máy Online?</p>}
      <div><small>{text.length}/2000 ký tự</small><button disabled={pending || !connection.transportConnected || !text.trim() || !targets.length}>{pending ? 'Đang gửi…' : scope === 'broadcast' ? confirm ? 'Xác nhận broadcast' : 'Xem trước broadcast' : 'Gửi tới nhóm máy'}</button></div>
      {confirm && <button type="button" onClick={() => setConfirm(false)} disabled={pending}>Hủy broadcast</button>}
    </form>
    {error && <p className="session-error" role="alert">{error}</p>}
    {result && <p className="transfer-message" role="status">Server đã lưu #{result.announcementId}. Máy mục tiêu: {result.targets.join(', ') || 'Không có'}. {result.emitted === null ? 'Chưa xác định kết quả phát; không tự phát lại.' : `Server đã phát tới: ${result.emitted.join(', ') || 'Không có máy Online'}.`} Chưa xác nhận Client nhận/đọc.</p>}
    <div className="section-heading"><h3>Nhật ký thông báo</h3><button className="text-button" disabled={loading || !connection.transportConnected} onClick={() => { setPage(null); setRefresh(value => value + 1); }}>Tải lại nhật ký</button></div>
    <ol className="announcement-history">{history.map(item => <li key={item.announcementId}><strong>#{item.announcementId} · {item.scope === 'broadcast' ? 'Broadcast' : 'Nhóm máy'} · {item.adminName}</strong><small>{new Date(item.sentAt).toLocaleString('vi-VN')} · Mục tiêu: {item.targets.join(', ') || 'Không có'}</small><p>{item.text}</p><small>{item.emitted === null ? 'Kết quả phát chưa xác định' : `Server đã phát: ${item.emitted.join(', ') || 'Không có máy Online'}`} · Chưa xác nhận nhận/đọc</small></li>)}</ol>
    {before && <button className="text-button" disabled={loading} onClick={() => setPage(before)}>Thông báo cũ hơn</button>}
  </section>;
}

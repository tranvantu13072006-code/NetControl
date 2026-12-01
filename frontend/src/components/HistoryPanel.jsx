import { useEffect, useRef, useState } from 'react';
import { api } from './auth.js';
import { CustomerSessionHistory, SessionHistory } from './SessionHistory.jsx';
import { TransferHistory } from './TransferHistory.jsx';

export function HistoryPanel({ auth, connection, revision, visible, admin = false }) {
  const [data, setData] = useState({ sessions: [], transfers: [], nextBefore: null, nextTransferBefore: null });
  const [error, setError] = useState(''), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState('all');
  const alive = useRef(false), generation = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false; generation.current++;
    if (!visible || !connection.transportConnected) return;
    setLoading(true);
    Promise.all([api(admin ? '/api/admin/history' : '/api/history', { token: auth.token }), admin ? api('/api/admin/transfers', { token: auth.token }) : Promise.resolve({ transfers: [] })])
      .then(([sessions, transfers]) => { if (!cancelled) { setData({ ...sessions, ...transfers }); setError(''); } })
      .catch(() => { if (!cancelled) setError('Chưa tải được lịch sử. Hãy thử làm mới khi Server kết nối.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [auth.token, admin, connection.transportConnected, revision, visible, refresh]);
  async function more(before, transfer = false) {
    const current = generation.current;
    if (loading) return;
    setLoading(true);
    try {
      const value = await api(`${transfer ? '/api/admin/transfers' : admin ? '/api/admin/history' : '/api/history'}?before=${before}`, { token: auth.token });
      if (!alive.current || generation.current !== current) return;
      const field = transfer ? 'transfers' : 'sessions', key = transfer ? 'transferId' : 'sessionId';
      setData(previous => ({ ...previous, [field]: [...new Map([...previous[field], ...value[field]].map(item => [item[key], item])).values()], [transfer ? 'nextTransferBefore' : 'nextBefore']: value[transfer ? 'nextTransferBefore' : 'nextBefore'] }));
    } catch { if (alive.current && generation.current === current) setError('Chưa tải được trang tiếp theo.'); }
    finally { if (alive.current && generation.current === current) setLoading(false); }
  }
  if (!admin) return <section className="client-history" aria-busy={loading}>
    <header className="client-section-intro"><div><h1>Lịch sử chơi</h1><p>Các phiên sử dụng và giá gói đã ghi nhận.</p></div>
      <button className="text-button" disabled={loading || !connection.transportConnected} onClick={() => setRefresh(v => v + 1)}>{loading ? 'Đang tải…' : 'Làm mới lịch sử'}</button>
    </header>
    {loading && !data.sessions.length ? <p className="history-note" role="status">Đang tải lịch sử phiên…</p>
      : <CustomerSessionHistory sessions={data.sessions} filter={filter} onFilter={setFilter} nextBefore={!loading && data.nextBefore} loadMore={more} error={error} />}
  </section>;
  return <section className="surface" aria-busy={loading}>
    <div className="section-heading"><h2>Lịch sử phiên sử dụng</h2><button className="text-button" disabled={loading || !connection.transportConnected} onClick={() => setRefresh(v => v + 1)}>{loading ? 'Đang tải…' : 'Làm mới lịch sử'}</button></div>
    {loading && !data.sessions.length ? <p className="history-note" role="status">Đang tải lịch sử phiên…</p> : <SessionHistory sessions={data.sessions} nextBefore={!loading && data.nextBefore} loadMore={more} error={error} />}
    <p className="history-note">Giá gói cố định, giữ nguyên khi kết thúc sớm. Chi phí ghi nhận chưa đồng nghĩa đã thanh toán.</p>
    <div className="section-heading"><h2>Lịch sử chuyển máy</h2></div><TransferHistory transfers={data.transfers} nextBefore={!loading && data.nextTransferBefore} loadMore={before => more(before, true)} />
  </section>;
}

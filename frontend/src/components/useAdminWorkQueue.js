import { useEffect, useState } from 'react';
import { api } from './auth.js';

export function useAdminWorkQueue({ token, connected, includeMachines, includeTransfers, subscribeOrders, subscribeExtensions }) {
  const [counts, setCounts] = useState(null);
  const [countsError, setCountsError] = useState('');
  const [queue, setQueue] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => subscribeOrders(() => setRevision(value => value + 1)), [subscribeOrders]);
  useEffect(() => subscribeExtensions(() => setRevision(value => value + 1)), [subscribeExtensions]);
  useEffect(() => {
    if (!connected) { setCounts(null); return; }
    let cancelled = false;
    api('/api/admin/orders/work-queue', { token }).then(result => {
      if (!cancelled) { setCounts(result); setCountsError(''); }
    }).catch(() => {
      if (!cancelled) { setCounts(null); setCountsError('Chưa tải được số công việc đang chờ.'); }
    });
    return () => { cancelled = true; };
  }, [token, connected, revision]);
  useEffect(() => {
    if (!includeMachines || !connected) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      api('/api/orders?status=pending', { token }),
      api('/api/extensions?status=pending', { token }),
      includeTransfers ? api('/api/orders?queue=transfers', { token }) : null,
    ]).then(([orders, extensions, transfers]) => {
      if (!cancelled) setQueue({ orders, extensions, transfers });
    }).catch(() => {
      if (cancelled) return;
      setQueue(null);
      setError('Chưa tải được hàng chờ. Mở Đơn hàng hoặc Gia hạn để kiểm tra.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token, connected, includeMachines, includeTransfers, revision]);

  return { counts: connected ? counts : null, countsError, queue, loading, error };
}

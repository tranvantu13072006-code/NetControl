import { useCallback, useEffect, useState } from 'react';

export async function api(path, { token, method = 'GET', body, signal } = {}) {
  const response = await fetch(`${import.meta.env.VITE_SERVER_URL || ''}${path}`, {
    method, signal, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.message || 'Không thực hiện được yêu cầu.');
    error.code = result.code;
    throw error;
  }
  return result;
}

export function useAuth(scope, context) {
  const key = `netcontrol:auth:${scope}`;
  const [token, setToken] = useState(() => sessionStorage.getItem(key) || null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState('');
  const clear = useCallback(() => {
    sessionStorage.removeItem(key);
    setToken(null); setUser(null); setLoading(false);
  }, [key]);
  useEffect(() => {
    let cancelled = false;
    if (!token) { setLoading(false); return; }
    setLoading(true);
    api('/api/auth/me', { token }).then(result => {
      if (cancelled) return;
      if (result.user.role !== context) { clear(); setError('Tài khoản không phù hợp giao diện này.'); }
      else setUser(result.user);
    }).catch(cause => {
      if (cancelled) return;
      if (cause.code === 'UNAUTHENTICATED') clear();
      setError(cause.code ? cause.message : 'Không kết nối được Server. Hãy tải lại trang khi Backend hoạt động.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token, context, clear]);
  const login = async body => {
    const result = await api('/api/auth/login', { method: 'POST', body: { ...body, context } });
    sessionStorage.setItem(key, result.token);
    setError(''); setUser(result.user); setToken(result.token);
  };
  const logout = async () => {
    await api('/api/auth/logout', { token, method: 'POST' });
    clear();
  };
  return { token, user, loading, error, login, logout, clear };
}

export const money = value => value === null || value === undefined ? 'Chưa ghi nhận' : `${new Intl.NumberFormat('vi-VN').format(value)} VNĐ`;

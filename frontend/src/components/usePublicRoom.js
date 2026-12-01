import { useEffect, useRef, useState } from 'react';
import { plannedMachine } from '../../../shared/roomPlan.js';
import { api } from './auth.js';

export function validRoomSnapshot(snapshot) {
  if (typeof snapshot?.verified !== 'boolean' || !Number.isFinite(snapshot.observedAt) || !Array.isArray(snapshot.machines)) return false;
  const seen = new Set();
  return snapshot.machines.every(row => {
    const placement = plannedMachine(row?.machineId);
    if (!placement || seen.has(row.machineId) || placement.zone !== row.zone || placement.slot !== row.slot ||
        !['online', 'offline', 'browser', 'unknown'].includes(row.connection) || !['active', 'idle', 'unknown'].includes(row.occupancy)) return false;
    seen.add(row.machineId);
    return true;
  });
}

export function usePublicRoom() {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading');
  const reload = useRef(() => {});
  useEffect(() => {
    let current = true, streamVersion = 0, expiry, request, stream, verifiedAt;
    function unverified(value = 'stale') {
      clearTimeout(expiry);
      setStatus(value);
    }
    function accept(snapshot) {
      if (!validRoomSnapshot(snapshot) || !snapshot.verified) { unverified(); return; }
      verifiedAt = performance.now();
      setData(snapshot);
      setStatus('ready');
      clearTimeout(expiry);
      expiry = setTimeout(unverified, 45_000);
    }
    async function refresh() {
      request?.abort();
      if (navigator.onLine === false) { unverified('offline'); return; }
      const controller = new AbortController();
      request = controller;
      const version = streamVersion;
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const snapshot = await api('/api/public/room', { signal: controller.signal });
        if (current && request === controller && streamVersion === version) accept(snapshot);
      } catch {
        if (current && request === controller && streamVersion === version) unverified(navigator.onLine === false ? 'offline' : 'stale');
      } finally { clearTimeout(timeout); }
    }
    function offline() { streamVersion += 1; unverified('offline'); }
    function revisit() {
      if (document.visibilityState === 'visible' && verifiedAt !== undefined && performance.now() - verifiedAt >= 45_000) {
        unverified();
        refresh();
      }
    }
    if (typeof EventSource === 'function') {
      stream = new EventSource(`${import.meta.env.VITE_SERVER_URL || ''}/api/public/room/events`);
      stream.addEventListener('room', event => {
        if (!current) return;
        streamVersion += 1;
        try { accept(JSON.parse(event.data)); } catch { unverified(); }
      });
      stream.onerror = () => { if (current) unverified(navigator.onLine === false ? 'offline' : 'stale'); };
    }
    reload.current = refresh;
    window.addEventListener('online', refresh);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', revisit);
    refresh();
    return () => {
      current = false;
      clearTimeout(expiry);
      request?.abort();
      stream?.close();
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', revisit);
    };
  }, []);
  return { data, status, refresh: () => reload.current() };
}

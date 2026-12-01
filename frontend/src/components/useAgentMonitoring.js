import { useEffect, useMemo, useState } from 'react';
import { api } from './auth.js';
import { noAgentDevices } from '../mission-control/agentPresentation.js';

const empty = { available: false, devices: [] };

export function useAgentMonitoring({ auth, connection, subscribeAgent }) {
  const [view, setView] = useState(empty);
  useEffect(() => {
    if (!connection.transportConnected) return;
    let alive = true, inFlight = false, changed = false;
    const lifecycle = new AbortController();
    async function load() {
      if (inFlight) { changed = true; return; }
      inFlight = true;
      try {
        const result = await api('/api/admin/agent-devices', { token: auth.token,
          signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(5000)]) });
        if (alive) setView(previous => previous.generation === connection.generation && previous.token === auth.token &&
          previous.available === result.available && JSON.stringify(previous.devices) === JSON.stringify(result.devices)
          ? previous : { ...result, generation: connection.generation, token: auth.token });
      } catch {
        if (alive) setView(empty);
      } finally {
        inFlight = false;
        if (alive && changed) { changed = false; load(); }
      }
    }
    const unsubscribe = subscribeAgent?.(load);
    load();
    const fallback = setInterval(load, 15_000);
    return () => { alive = false; lifecycle.abort(); unsubscribe?.(); clearInterval(fallback); };
  }, [connection.transportConnected, connection.generation, auth.token, subscribeAgent]);
  const ready = connection.transportConnected && view.available &&
    view.generation === connection.generation && view.token === auth.token;
  const devices = useMemo(() => ready ? new Map(view.devices.map(row => [row.machineId, row])) : noAgentDevices, [ready, view.devices]);
  return { available: ready, devices };
}

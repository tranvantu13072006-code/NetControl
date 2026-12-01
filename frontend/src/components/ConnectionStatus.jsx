import { connectionLabel } from './connectionController.js';
export function ConnectionStatus({ connection, onSync }) {
  const label = connectionLabel(connection);
  const canSync = connection.transportConnected && ['ready','stale'].includes(connection.status);
  return (
    <div className={`connection-status ${connection.status === 'ready' ? 'is-online' : 'is-unavailable'} connection-${connection.status}`} role="status" aria-live="polite" title={connection.message}>
      <span className="status-dot" />
      {label}
      {onSync && <button type="button" className="text-button" aria-disabled={!canSync} onClick={() => { if (canSync) onSync(); }}>Đồng bộ lại</button>}
    </div>
  );
}

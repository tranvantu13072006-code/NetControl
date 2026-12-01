// Uses a monotonic anchor from the Server/RTT handshake, never the client's wall clock.
export function remainingSeconds(session, clock, monotonicNow) {
  if (!session || session.status !== 'active') return 0;
  if (!clock) return null;
  const serverNow = clock.serverTimeMs + monotonicNow - clock.monotonicAt;
  return Math.max(0, Math.ceil((session.expiresAt - serverNow) / 1000));
}

export function formatRemaining(seconds) {
  if (seconds === null) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

import { remainingSeconds } from './sessionTime.js';

// Presentation only: deadlines still come from the Server's monotonic clock anchor.
export function sessionUrgency(session, clock, now, reliable) {
  if (!reliable || !clock || session?.status !== 'active') return null;
  const seconds = remainingSeconds(session, clock, now);
  if (seconds <= 0 || seconds > 600) return null;
  return seconds <= 300 ? 'critical' : 'soon';
}

export function sessionProgress(session, clock, now, reliable) {
  if (!reliable || !clock || session?.status !== 'active' || !Number.isSafeInteger(session.startedAt) || !Number.isSafeInteger(session.expiresAt)) return null;
  const duration=session.expiresAt-session.startedAt, serverNow=clock.serverTimeMs+now-clock.monotonicAt;
  if (duration<=0 || !Number.isFinite(serverNow)) return null;
  return Math.max(0,Math.min(100,(session.expiresAt-serverNow)/duration*100));
}
export function nextThresholdDelay(sessions,clock,now,reliable) {
  if (!reliable || !clock) return null;
  const serverNow=clock.serverTimeMs+now-clock.monotonicAt;
  const delays=Object.values(sessions||{}).filter(s=>s?.status==='active').flatMap(s=>[s.expiresAt-600000,s.expiresAt-300000,s.expiresAt]).map(t=>t-serverNow).filter(t=>t>0);
  return delays.length?Math.min(2147483647,Math.min(...delays)+1):null;
}

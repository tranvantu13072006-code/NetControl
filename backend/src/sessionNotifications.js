import { notification } from './notifications.js';
import { sessionOwnerConnection } from '../../shared/roomStatus.js';

export function observeSessionNotifications({ sessions, machines, notifications, pool, serverInstanceId }) {
  const emitted = new Map(), offlineSince = new Map();
  let timer, running = Promise.resolve(), closed = false, syncFailure = null;

  function schedule(delay = 100) {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = running.then(check).catch(() => schedule(5000));
    }, Math.min(Math.max(delay, 100), 2 ** 31 - 1)).unref();
  }

  async function send(event) {
    const identity = `${event.recipient}/${event.eventId}`;
    if (emitted.has(identity)) return;
    const saved = await notifications.record(pool, event);
    emitted.set(identity, Date.now());
    await notifications.publish(saved);
  }

  async function check() {
    if (closed) return;
    const now = Date.now();
    if (!sessions.isHealthy()) {
      if (!syncFailure) {
        syncFailure = notification('system.sync', serverInstanceId, 0, {}, { at: now, key: String(now) });
        await notifications.publish(syncFailure);
      }
      return;
    }
    if (syncFailure) {
      const saved = await notifications.record(pool, syncFailure);
      if (saved?.id) await notifications.publish(saved);
      syncFailure = null;
    }
    const snapshot = sessions.snapshot(), presence = new Map(machines.snapshot().machines.map(machine => [machine.machineId, machine]));
    const active = new Set();
    let next = Infinity;
    for (const session of Object.values(snapshot.sessions)) {
      if (!session?.userId) continue;
      const { sessionId, machineId, expiresAt, userId } = session;
      if (session.status === 'expired' && expiresAt >= now - 120_000) {
        await send(notification('session.expired', sessionId, userId, { machineId }, { at: expiresAt }));
      }
      if (session.status !== 'active' || expiresAt <= now) continue;
      active.add(sessionId);
      const remaining = expiresAt - now, deadlineKey = String(expiresAt);
      if (remaining <= 600_000) await send(notification('session.near', sessionId, 0, { machineId, minutes: 10 }, { key: deadlineKey }));
      else next = Math.min(next, remaining - 600_000);
      if (remaining <= 300_000) await send(notification('session.near', sessionId, userId, { machineId, minutes: 5 }, { key: deadlineKey }));
      else next = Math.min(next, remaining - 300_000);
      if (sessionOwnerConnection(presence.get(machineId),session,true) === 'disconnected') {
        const since = offlineSince.get(sessionId) ?? now;
        offlineSince.set(sessionId, since);
        if (now - since >= 5000) await send(notification('session.disconnected', sessionId, 0, { machineId }, { key: deadlineKey }));
        else next = Math.min(next, 5000 - (now - since));
      } else offlineSince.delete(sessionId);
    }
    for (const id of offlineSince.keys()) if (!active.has(id)) offlineSince.delete(id);
    for (const [id, at] of emitted) if (at < now - 7 * 86_400_000) emitted.delete(id);
    if (next !== Infinity) schedule(next);
  }

  return { schedule: () => schedule(), async close() { closed = true; clearTimeout(timer); await running; } };
}

import { plannedMachine } from '../../shared/roomPlan.js';

export function registerPublicRoom(app, { machines, sessions, checkDatabase }) {
  const subscribers = new Set();
  let timer, heartbeat, pendingCheck;

  function verifyDatabase() {
    pendingCheck ??= Promise.resolve().then(checkDatabase).then(() => true, () => false).finally(() => { pendingCheck = undefined; });
    let timeout;
    return Promise.race([pendingCheck, new Promise(resolve => { timeout = setTimeout(() => resolve(false), 3000); })])
      .finally(() => clearTimeout(timeout));
  }

  async function snapshot() {
    const available = await verifyDatabase();
    const state = sessions.snapshot();
    const verified = available && sessions.isHealthy();
    return {
      verified,
      observedAt: state.serverNow,
      machines: machines.publicSnapshot({ customerPresence: true }).flatMap(({ machineId, status }) => {
        const placement = plannedMachine(machineId);
        if (!placement) return [];
        const session = state.sessions[machineId];
        const occupancy = !verified || (session?.status === 'active' && Number(session.expiresAt) <= state.serverNow)
          ? 'unknown' : session?.status === 'active' ? 'active' : 'idle';
        return [{ machineId, zone: placement.zone, slot: placement.slot, connection: verified ? status : 'unknown', occupancy }];
      }),
    };
  }

  let publishing = false;
  let dirty = false;
  function schedule() {
    if (!subscribers.size) return;
    dirty = true;
    if (timer || publishing) return;
    timer = setTimeout(async () => {
      timer = undefined;
      publishing = true;
      dirty = false;
      try {
        const event = `event: room\ndata: ${JSON.stringify(await snapshot())}\n\n`;
        for (const response of subscribers) {
          if (response.writableLength > 65536) response.destroy();
          else if (response.destroyed || response.writableEnded) subscribers.delete(response);
          else response.write(event);
        }
      } finally {
        publishing = false;
        if (dirty) schedule();
      }
    }, 75);
  }

  app.get('/api/public/room', async (_request, response) => {
    const state = await snapshot();
    response.status(state.verified ? 200 : 503).json(state);
  });
  app.get('/api/public/room/events', (_request, response) => {
    response.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    response.write('retry: 3000\n\n');
    subscribers.add(response);
    heartbeat ??= setInterval(schedule, 30_000);
    response.on('close', () => {
      subscribers.delete(response);
      if (!subscribers.size) { clearInterval(heartbeat); heartbeat = undefined; }
    });
    schedule();
  });
  return { schedule, close() {
    clearTimeout(timer);
    clearInterval(heartbeat);
    for (const response of subscribers) response.end();
    subscribers.clear();
  } };
}

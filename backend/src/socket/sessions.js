import { SessionError } from '../db/sessions.js';
import { AccessError } from '../auth.js';
import { randomUUID } from 'node:crypto';

export function registerSessionSockets(io, sessions, auth, machines, {
  serverInstanceId = randomUUID(), checkDatabase = async () => {}, onRoomChange = () => {},
  notifications, handoffAvailable = false, handoffUnavailable = false, assertSource,
} = {}) {
  const envelope = (state, admin = false) => ({ ...state, serverInstanceId, verified: sessions.isHealthy?.() !== false,
    ...(admin && handoffAvailable ? { handoffOperations: true } : {}),
    ...(admin && handoffUnavailable ? { handoffUnavailable: true } : {}) });
  const snapshot = socket => {
    const state = sessions.snapshot(socket.data.role === 'admin' ? undefined : socket.data.machineId);
    if (socket.data.role !== 'admin') {
      const machineId = socket.data.machineId;
      const session = state.sessions[machineId];
      if (session?.userId && session.userId !== socket.data.user?.userId) {
        state.sessions[machineId] = null;
        if (session.status === 'active' && socket.data.user?.role === 'customer') state.occupied = true;
      }
      const workstation = socket.data.user?.role === 'customer' ? machines.workstationFor?.(machineId) : null;
      if (workstation) state.workstation = workstation;
      const handoff = sessions.handoffFor?.(machineId, socket.data.user?.userId, state.serverNow);
      if (handoff) return envelope({ ...state, handoff: { ...handoff, userId: socket.data.user.userId } });
    }
    return envelope(state, socket.data.role === 'admin');
  };
  sessions.onChange(() => {
    io.to('admins').emit('sessions:state', envelope(sessions.snapshot(), true));
    for (const socket of io.sockets.sockets.values()) if (socket.data.role === 'client') socket.emit('sessions:state', snapshot(socket));
    onRoomChange();
  });
  io.on('connection', socket => {
    const admin = socket.data.role === 'admin';
    socket.emit('sessions:state', snapshot(socket));
    // Snapshot stays cached; authenticated sync checks token once per minute/reconnect.
    socket.on('sessions:sync', async ack => {
      if (typeof ack !== 'function') return;
      try {
        if (socket.data.token) await auth.authenticate(socket.data.token);
        else await checkDatabase();
        if (sessions.isHealthy?.() === false) return ack({ code: 'DATABASE_UNAVAILABLE', serverInstanceId });
        ack(snapshot(socket));
      } catch (error) {
        if (error instanceof AccessError) socket.disconnect(true);
        else ack({ code: 'DATABASE_UNAVAILABLE', serverInstanceId });
      }
    });
    for (const [event, method] of [['session:start', 'start'], ['session:end', 'end'], ['session:transfer', 'transfer']]) {
      socket.on(event, async (payload, ack) => {
        if (typeof ack !== 'function') return;
        if (!admin) return ack({ ok: false, code: 'FORBIDDEN', message: 'Chỉ Admin được quản lý phiên.' });
        try {
          const user = await auth.authenticate(socket.data.token);
          if (user.role !== 'admin') throw new AccessError(403, 'FORBIDDEN', 'Chỉ Admin được quản lý phiên.');
          if (method === 'transfer') {
            const {session, operation} = await sessions.transfer(payload, { adminUserId: user.userId,
              assertDestination: (machineId, userId, reader) => machines.assertDestination(machineId, userId,
                { authenticate: token => auth.authenticate(token,reader) }), assertSource, notifications });
            if (operation?.status === 'rejected') return ack({ ok: false, ...operation.result, operation });
            return ack({ ok: true, session, ...(operation ? { operation } : {}) });
          }
          const session = method === 'start'
            ? await sessions.start(payload, { assertPresent: (machineId, userId) => machines.assertDestination(machineId, userId, auth, true) })
            : await sessions[method](payload);
          ack({ ok: true, session });
        } catch (error) {
          const expected = error instanceof SessionError || error instanceof AccessError;
          ack({ ok: false, code: expected ? error.code : 'DATABASE_UNAVAILABLE',
            message: expected ? error.message : 'Không cập nhật được phiên. Hãy đồng bộ lại trước khi thử tiếp.' });
        }
      });
    }
  });
}

import { SessionError } from '../db/sessions.js';
import { AccessError } from '../auth.js';

export function registerMachineSockets(io, catalog, serverInstanceId) {
  // A Set per machine prevents an old/disconnected tab from clearing another tab.
  const connections = new Map(catalog.map(machine => [machine.machineId, new Set()]));
  const workstations = new Map(catalog.filter(machine => machine.workstation)
    .map(({ machineId, workstation }) => [machineId, { kind: workstation.kind, zone: workstation.zone, configuration: workstation.configuration }]));
  let revision = 0;
  let operations = new Map();
  let onRoomChange = () => {};

  function customersAt(machineId) {
    return [...connections.get(machineId)].map(id => io.sockets.sockets.get(id)?.data.user)
      .filter(user => user?.role === 'customer').map(user => ({ userId: user.userId, username: user.username }))
      .filter((user, index, all) => all.findIndex(value => value.userId === user.userId) === index);
  }

  function snapshot() {
    return {
      revision,
      serverInstanceId,
      observedAt: Date.now(),
      machines: catalog.map(machine => ({
        ...machine,
        status: connections.get(machine.machineId).size ? 'online' : 'offline',
        connections: connections.get(machine.machineId).size,
        customers: customersAt(machine.machineId),
        ...(operations.has(machine.machineId) ? { operation: operations.get(machine.machineId) } : {}),
      })),
    };
  }

  function publicSnapshot({ customerPresence = false } = {}) {
    return catalog.map(({ machineId }) => ({
      machineId,
      status: !connections.get(machineId).size ? 'offline' : !customerPresence || customersAt(machineId).length ? 'online' : 'browser',
    }));
  }

  function publish() {
    revision += 1;
    io.to('admins').emit('machines:state', snapshot());
    onRoomChange();
  }

  io.use((socket, next) => {
    const { role, machineId } = socket.handshake.auth || {};
    let code;
    if (role !== 'admin' && role !== 'client') code = 'INVALID_ROLE';
    else if (role === 'client' && (typeof machineId !== 'string' || !connections.has(machineId))) {
      code = 'UNKNOWN_MACHINE';
    }
    if (code) {
      const error = new Error(code === 'UNKNOWN_MACHINE' ? 'Máy trạm chưa được đăng ký.' : 'Vai trò kết nối không hợp lệ.');
      error.data = { code };
      return next(error);
    }
    socket.data.role = role;
    socket.data.machineId = role === 'client' ? machineId : null;
    next();
  });

  io.on('connection', socket => {
    if (socket.data.role === 'admin') {
      socket.join('admins');
      // Also sent on every reconnect: Admin never depends on previous events.
      socket.emit('machines:state', snapshot());
      return;
    }
    const ids = connections.get(socket.data.machineId);
    ids.add(socket.id);
    publish();
    socket.on('disconnect', () => {
      if (ids.delete(socket.id)) publish();
    });
  });

  async function assertDestination(machineId, userId, auth, starting = false) {
    const ids = connections.get(machineId);
    const offline = () => new SessionError(starting ? 'MACHINE_OFFLINE' : 'DESTINATION_OFFLINE', starting ? 'Máy chưa kết nối. Hãy mở Client trên máy được chọn.' : 'Máy đích phải Online.');
    if (!ids?.size) throw offline();
    const verified = [];
    for (const id of [...ids]) {
      const socket = io.sockets.sockets.get(id);
      if (!socket?.connected || socket.data.user?.userId !== userId || !socket.data.token) continue;
      try {
        const user = await auth.authenticate(socket.data.token);
        if (user.role === 'customer' && user.userId === userId) verified.push({ socket, expiresAt: user.expiresAt });
      } catch (error) { if (!(error instanceof AccessError)) throw error; }
    }
    const check = () => {
      if (!ids.size) throw offline();
      if (!verified.some(({ socket, expiresAt }) => socket.connected && ids.has(socket.id) && expiresAt > Date.now())) {
        throw new SessionError('CUSTOMER_NOT_PRESENT', starting ? 'Khách được chọn cần đăng nhập trên máy này trước khi bắt đầu tính giờ.' : 'Customer của phiên cần đăng nhập trên máy đích.');
      }
    };
    check();
    return check;
  }
  return { snapshot, publicSnapshot, assertDestination, workstationFor: id => workstations.get(id),
    updateOperations(rows) {
      const changed = operations.size !== rows.length ||
        rows.some(row => JSON.stringify(operations.get(row.machineId)) !== JSON.stringify(row));
      if (changed) { operations = new Map(rows.map(row => [row.machineId,row])); publish(); }
    },
    onChange(callback) { onRoomChange = callback; } };
}

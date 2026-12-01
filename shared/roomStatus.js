export const roomLabels = { available: 'Rảnh', busy: 'Đang sử dụng', disconnected: 'Mất kết nối · Còn phiên', offline: 'Offline', browser: 'Khách đang xem', unknown: 'Chưa xác minh', unregistered: 'Chưa đăng ký' };

export function operationalConnection(machine, verified) {
  if (!verified) return 'unknown';
  return machine.status === 'online' && Array.isArray(machine.customers) && !machine.customers.length ? 'browser' : machine.status;
}

export function sessionOwnerConnection(machine, session, verified) {
  if (!verified) return 'unknown';
  if (session?.status !== 'active' || !session.userId) return 'none';
  if (machine?.status === 'offline') return 'disconnected';
  if (!Array.isArray(machine?.customers)) return 'unknown';
  return machine.customers.some(customer => customer.userId === session.userId) ? 'connected' : 'disconnected';
}

export function roomState(connection, occupancy) {
  if (connection === 'browser') return occupancy === 'active' ? 'disconnected' : occupancy === 'idle' ? 'browser' : 'unknown';
  if (!['online', 'offline'].includes(connection) || !['active', 'idle'].includes(occupancy)) return 'unknown';
  if (occupancy === 'active') return connection === 'offline' ? 'disconnected' : 'busy';
  return connection === 'online' ? 'available' : 'offline';
}

export function roomTotals(states) {
  const counts = Object.fromEntries(Object.keys(roomLabels).map(key => [key, 0]));
  for (const state of states) if (Object.hasOwn(counts, state)) counts[state]++;
  return { ...counts, active: counts.busy + counts.disconnected };
}

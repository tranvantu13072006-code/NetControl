const amount = value => Number.isSafeInteger(value) ? `${new Intl.NumberFormat('vi-VN').format(value)} VNĐ` : null;

export function canOpenHandoff(handoff, target) {
  return Boolean(target?.id && target.eventId && handoff?.toMachineId === target.id && handoff.eventId === target.eventId);
}

export function isFreshNotification(event, now) {
  return Number.isFinite(event?.createdAt) && event.createdAt >= now - 120_000 && event.createdAt <= now + 5000;
}

export function notificationSignal(event, description) {
  if (event.type === 'system.sync' || event.type === 'agent.contact_lost' || event.type === 'session.disconnected') return 'Sự cố';
  if (description.severity === 'action') return 'Yêu cầu';
  if (description.sound === 'done') return 'Đã xử lý';
  return 'Hoạt động';
}

export function describeNotification({ type, entityId, eventId, data = {}, preview }, { handoff, historical = false } = {}) {
  const order = `Đơn #${entityId}`, extension = `Gia hạn #${entityId}`;
  const machine = data.machineId;
  const orderSummary = [machine, data.itemCount && `${data.itemCount} món`, amount(data.amount), data.demo && 'DEMO'];
  const extensionSummary = [machine, data.minutes && `+${data.minutes} phút`, amount(data.amount), data.method === 'cash' ? 'Tiền mặt' : data.method === 'bank_transfer' ? 'Chuyển khoản' : null, data.demo && 'DEMO'];
  const types = {
    'order.created': ['orders', 'action', 'order', `Đơn hàng mới #${entityId}`, orderSummary, 'Xem đơn'],
    'order.transfer': historical ? ['finance', 'info', 'pending', `Đã báo chuyển khoản · ${order}`, orderSummary, 'Xem thanh toán']
      : ['finance', 'action', 'pending', `Có chuyển khoản cần đối chiếu · ${order}`, [...orderSummary, 'Chờ xác nhận'], 'Đối chiếu ngay'],
    'order.accepted': ['orders', 'info', 'done', `${order} đã được tiếp nhận`, orderSummary, 'Xem đơn'],
    'order.delivered': ['orders', 'success', 'done', `${order} đã được giao`, orderSummary, 'Xem đơn'],
    'order.cancelled': ['orders', 'warning', 'pending', `${order} đã hủy`, orderSummary, 'Xem lý do'],
    'order.paid': ['finance', 'success', 'done', data.demo ? `Đã xác nhận thanh toán DEMO · ${order}` : `Thanh toán ${order.toLowerCase()} đã được xác nhận`, orderSummary, 'Xem thanh toán'],
    'support.request': ['messages', 'info', 'message', `Tin nhắn mới từ ${machine || data.sender || 'Customer'}`, [data.sender, preview], 'Trả lời'],
    'support.reply': ['messages', 'info', 'message', 'Admin đã trả lời tin nhắn', [preview], 'Xem tin nhắn'],
    'support.contact': ['support', 'action', 'pending', 'Customer cần nhân viên hỗ trợ', [machine], 'Mở hàng đợi'],
    'support.incident': ['machines', 'action', 'warning', 'Máy có báo cáo sự cố', [machine], 'Xem yêu cầu'],
    'support.transfer': ['machines', 'action', 'pending', 'Có yêu cầu chuyển máy', [machine, data.targetId && '→ '+data.targetId], 'Duyệt yêu cầu'],
    'support.order': ['orders', 'action', 'pending', `Nhắc xử lý đơn #${data.orderId}`, [machine], 'Mở hàng đợi'],
    'direct.message': ['messages', 'info', 'message', `Tin nhắn từ ${data.sender || 'Customer'}`, [preview], 'Xem tin nhắn'],
    'announcement.sent': ['announcements', 'info', 'message', 'Thông báo từ quản trị viên', [preview], 'Đọc thông báo'],
    'extension.created': ['extensions', 'action', 'pending', `Yêu cầu gia hạn mới #${entityId}`, extensionSummary, 'Xem yêu cầu'],
    'extension.transfer': historical ? ['finance', 'info', 'pending', `Đã báo chuyển khoản · ${extension}`, extensionSummary, 'Xem yêu cầu']
      : ['finance', 'action', 'pending', `Có chuyển khoản cần đối chiếu · ${extension}`, [...extensionSummary, 'Chờ xác nhận'], 'Đối chiếu ngay'],
    'extension.confirmed': ['extensions', 'success', 'done', 'Gia hạn thành công', extensionSummary, 'Xem yêu cầu'],
    'extension.cancelled': ['extensions', 'warning', 'pending', `${extension} đã hủy`, ['Xem lý do và liên hệ Admin nếu cần.'], 'Xem yêu cầu'],
    'extension.expired': ['extensions', 'warning', 'pending', `${extension} đã hết hạn`, ['Liên hệ Admin nếu đã chuyển khoản.'], 'Xem yêu cầu'],
    'session.near': ['sessions', 'warning', 'pending', 'Phiên sắp hết giờ', [machine, `Còn tối đa ${data.minutes} phút`], 'Xem phiên'],
    'session.expired': ['sessions', 'warning', 'pending', 'Phiên đã hết hạn', [machine, 'Liên hệ Admin để dùng tiếp.'], 'Xem phiên'],
    'session.transfer': ['machines', 'info', 'done', 'Phiên đã chuyển máy', [data.fromMachineId && `${data.fromMachineId} → ${machine}`], 'Mở máy đích'],
    'session.disconnected': ['machines', 'warning', 'warning', 'Client mất kết nối khi còn phiên', [machine], 'Xem máy'],
    'agent.contact_lost': ['machines', 'warning', 'warning', 'Agent mất liên lạc khi còn phiên', [machine], 'Xem máy'],
    'agent.recovered': ['machines', 'success', 'done', 'Agent đã kết nối lại', [machine], 'Xem máy'],
    'system.sync': ['zap', 'critical', 'warning', 'Server chưa xác minh được phiên', ['Kiểm tra kết nối và trạng thái dữ liệu phiên.'], 'Xem máy'],
  };
  if (!Object.hasOwn(types, type)) return null;
  const [icon, severity, sound, title, details, defaultAction] = types[type];
  const action = type === 'session.transfer' && handoff !== undefined && !canOpenHandoff(handoff, { id: machine, eventId })
    ? 'Xem tổng quan' : defaultAction;
  return { icon, severity, sound, title, summary: details.filter(Boolean).join(' · '), action };
}

export function notificationTarget(event) {
  const { type, entityId, data } = event;
  if (type.startsWith('order.')) return { section: 'orders', id: entityId, payment: ['order.transfer','order.paid'].includes(type) };
  if (type.startsWith('extension.')) return { section: 'extensions', id: entityId };
  if (type === 'announcement.sent') return { section: 'announcement', id: entityId };
  if (type.startsWith('support.')) return { section: 'messages', id: data.conversationId,
    ...(['support.request','support.reply'].includes(type) ? {messageId:entityId} : {}) };
  if (type === 'direct.message') return { section: 'direct', id: data.conversationId, messageId: entityId, sender: data.sender };
  if (type === 'session.transfer') return { section: 'handoff', id: data.machineId, eventId: event.eventId };
  return { section: 'machine', id: data.machineId };
}

export function mergeNotifications(...groups) {
  const events = new Map();
  for (const group of groups) for (const item of group) {
    const existing = events.get(item.eventId);
    events.set(item.eventId, { ...existing, ...item, readAt: item.readAt ?? existing?.readAt ?? null });
  }
  return [...events.values()].sort((a, b) => b.createdAt - a.createdAt || String(b.id ?? '').localeCompare(String(a.id ?? ''), 'en', { numeric: true }));
}

export const maxVisibleNotifications = 2;
export const toastLifetime = 9000;

export function enqueueNotification(queue, event) {
  if (queue.some(item => item.eventId === event.eventId)) return queue;
  // Inbox remains authoritative. Bound the toast backlog during an event burst.
  return [...queue, event].slice(0, 10);
}

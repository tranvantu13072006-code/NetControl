export const adminSections = [
  { id: 'overview', label: 'Tổng quan vận hành', shortLabel: 'Tổng quan', description: 'Chỉ số vận hành, công việc cần xử lý và báo cáo theo kỳ.' },
  { id: 'assistant', icon: 'support', label: 'Trợ lý NetControl', shortLabel: 'VTuu AI', description: 'Tra cứu có phân quyền; Admin quyết định và xử lý nghiệp vụ.' },
  { id: 'mission-control', icon: 'topology', label: 'Mission Control', description: 'Theo dõi kết nối và phiên sử dụng theo từng máy trạm.' },
  { id: 'machines', label: 'Máy & kết nối', description: 'Sơ đồ phòng, kết nối máy trạm và thao tác theo phiên.' },
  { id: 'sessions', label: 'Phiên & chuyển máy', shortLabel:'Phiên & chuyển', description: 'Cấp gói thời gian, kết thúc và chuyển phiên an toàn.' },
  { id: 'extensions', label: 'Gia hạn thời gian', description: 'Kiểm tra yêu cầu và xác nhận cộng giờ thủ công.' },
  { id: 'history', label: 'Lịch sử', description: 'Tra cứu phiên sử dụng, chi phí gói và các lượt chuyển máy.' },
  { id: 'messages', label: 'Tin nhắn', description: 'Hỗ trợ Customer và gửi thông báo chung tới máy trạm.' },
  { id: 'orders', label: 'Đơn hàng', description: 'Tiếp nhận, chuẩn bị và giao đồ ăn, nước uống.' },
  { id: 'finance', label: 'Chi phí & thu tiền', description: 'Tách chi phí phiên, gia hạn và tiền món; xác nhận thu thủ công.' },
];
export const clientSections = [
  { id: 'overview', label: 'Phiên', icon: 'sessions' },
  { id: 'extensions', label: 'Gia hạn', icon: 'extensions' },
  { id: 'orders', label: 'Dịch vụ', icon: 'orders' },
  { id: 'messages', label: 'Hỗ trợ', icon: 'messages' },
  { id: 'history', label: 'Lịch sử', icon: 'history' },
];

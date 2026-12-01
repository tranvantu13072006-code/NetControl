import { agentStates } from './agentPresentation.js';
import { clientConnectionLabels } from '../components/operationsPresentation.js';

const cases = {
  activeLoss: {
    severity: 'critical', title: 'Mất liên lạc khi phiên đang chạy',
    cause: 'Client, Agent hoặc đường mạng có thể bị gián đoạn. Server vẫn ghi nhận phiên đang chạy.',
    checks: ['Đối chiếu mã PC và thời hạn phiên trên Server.', 'Kiểm tra Client, trạng thái task Agent và kết nối trên máy.'],
    next: 'Nếu gián đoạn kéo dài, mở Quản lý máy để xem các lựa chọn của phiên hiện tại.',
  },
  unverified: {
    severity: 'warning', title: 'Dữ liệu chưa được xác minh',
    cause: 'Kết nối Server, snapshot hoặc xác minh Agent có thể chưa hoàn tất.',
    checks: ['Kiểm tra kết nối Admin với Server.', 'Đồng bộ lại và đối chiếu thời điểm của từng nguồn.'],
    next: 'Đợi Server xác nhận snapshot mới trước khi thao tác trên phiên.',
  },
  clientOnly: {
    severity: 'warning', title: 'Client còn kết nối, Agent mất liên lạc',
    cause: 'Agent có thể đã dừng hoặc không tới được endpoint. Kết nối Client vẫn được ghi nhận riêng.',
    checks: ['Kiểm tra trạng thái task Agent trên đúng PC.', 'Xem cấu hình endpoint, TLS và tình trạng khóa.'],
    next: 'Sau khi Agent gửi heartbeat, đối chiếu lại trạng thái phiên và Client.',
  },
  agentOnly: {
    severity: 'info', title: 'Agent online, Client chưa kết nối',
    cause: 'Client có thể đã đóng, đang mở sai mã máy hoặc chưa kết nối.',
    checks: ['Đối chiếu mã PC với đường dẫn Client.', 'Kiểm tra trình duyệt và tài khoản Customer tại máy.'],
    next: 'Mở trang Client đúng mã máy và kiểm tra trạng thái cập nhật.',
  },
  agentLoss: {
    severity: 'warning', title: 'Agent mất liên lạc',
    cause: 'Agent có thể đã dừng hoặc mất đường kết nối. Trạng thái nguồn điện vẫn chưa xác định.',
    checks: ['Kiểm tra task Agent và kết nối mạng tại PC.', 'Kiểm tra chứng chỉ và trạng thái ghép nối.'],
    next: 'Xác nhận heartbeat mới trong inspector sau khi kết nối phục hồi.',
  },
  stale: {
    severity: 'warning', title: 'Telemetry đã cũ',
    cause: 'Heartbeat hoặc mẫu mới có thể chưa tới Server.',
    checks: ['So sánh thời điểm heartbeat cuối và thời điểm Server nhận mẫu.', 'Kiểm tra kết nối Agent và lỗi thu thập tại máy.'],
    next: 'Chờ mẫu mới trước khi dùng số liệu để đánh giá tài nguyên.',
  },
  rtt: {
    severity: 'warning', title: 'RTT ứng dụng tăng cao',
    cause: 'Độ trễ có thể đến từ đường kết nối hoặc thời gian xử lý tại Server.',
    checks: ['Xem số mẫu và RTT trung vị trong chẩn đoán Agent.', 'So sánh với các máy khác và kiểm tra tải Server.'],
    next: 'Theo dõi cửa sổ đo mới sau khi kiểm tra.',
  },
  recovered: {
    severity: 'info', title: 'Agent đã kết nối lại',
    cause: 'Server đã xác minh Agent và nhận telemetry mới sau gián đoạn.',
    checks: ['Xác nhận heartbeat và telemetry đang cập nhật.', 'Đối chiếu trạng thái Client và phiên đang sử dụng.'],
    next: 'Tiếp tục theo dõi nếu sự cố lặp lại.',
  },
};

export function incidentGuide(row, model, { available = false, state = null, detail = null } = {}) {
  if (row.registered === false) return null;
  const verified = model.verified && row.registered;
  const client = verified ? row.state.presence : 'unknown';
  const sameDevice = available && detail?.machineId === row.machineId &&
    (!state || detail.presence === state.presence);
  const current = sameDevice ? detail : null;
  const agent = available ? state?.presence ?? current?.presence ?? 'unenrolled' : 'unavailable';
  const browserPresent = client === 'online' || client === 'browser';
  const active = verified && !row.awaitingExpiry && row.session?.status === 'active';
  const stale = current?.device?.freshness === 'stale' || agent === 'stale';
  const recovery = current?.events?.find(event => event.type === 'recovered');
  const age = current?.observedAt - recovery?.at;
  const activeRtt = current?.incidents?.some(incident => incident.category === 'high_rtt' && incident.resolvedAt == null);
  const keys = [
    active && (client === 'offline' || client === 'browser' || agent === 'offline') && 'activeLoss',
    (!verified || row.awaitingExpiry || client === 'unknown' || agent === 'unverified') && 'unverified',
    agent === 'offline' && (browserPresent ? 'clientOnly' : 'agentLoss'),
    stale && 'stale',
    agent === 'online' && activeRtt && 'rtt',
    agent === 'online' && current?.device?.freshness === 'fresh' && age >= 0 && age <= 15 * 60_000 && 'recovered',
    client === 'offline' && agent === 'online' && 'agentOnly',
  ].filter(Boolean);
  if (!keys.length) return null;
  return {
    cases: keys.map(key => ({ id: key, ...cases[key] })),
    client: clientConnectionLabels[client] ?? clientConnectionLabels.unknown,
    agent: agentStates[agent]?.label,
    session: row.awaitingExpiry ? 'Chờ Server xác nhận hết hạn' : verified ? row.state.usageLabel : 'Chưa xác minh',
    clientAt: verified ? row.observedAt : null,
    agentAt: current?.device?.lastSeenAt,
    sessionAt: verified ? model.sessionVerifiedAt : null,
  };
}

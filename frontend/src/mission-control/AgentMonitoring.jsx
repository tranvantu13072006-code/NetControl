import { useEffect, useState } from 'react';
import { api } from '../components/auth.js';
import { agentDisplay, agentStates, agentRamPercent, collectAgentSamples, hasLiveAgentTelemetry } from './agentPresentation.js';
import './agent-monitoring.css';

const endpoint = '/api/admin/agent-devices';
const ts = value => Number.isFinite(value) ? new Date(value).toLocaleString('vi-VN') : '—';
const receiptTime = new Intl.DateTimeFormat('vi-VN', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const gib = value => Number.isFinite(value) ? `${number.format(value / 2 ** 30)} GiB` : '—';
const duration = value => Number.isFinite(value) ? `${Math.floor(value / 86400)} ngày ${Math.floor(value / 3600) % 24} giờ ${Math.floor(value / 60) % 60} phút ${value % 60} giây` : '—';
const metric = (value, suffix) => Number.isFinite(value) ? `${number.format(value)} ${suffix}` : '—';

export function AgentBadge({ state }) {
  const badge = agentDisplay(state);
  return <span className="mc-agent-badge" style={{ '--mc-agent-tone': badge.color }} data-agent-presence={state?.presence}>
    <span aria-hidden="true">{badge.symbol}</span>{badge.label}{state?.simulated && ' · Mô phỏng QA'}
  </span>;
}

const eventNames = {
  pairing_issued: 'Đã cấp mã', enrollment_rejected: 'Từ chối yêu cầu ghép nối', enrolled: 'Đã ghép nối',
  authenticated: 'Đã xác thực Agent', revoked: 'Đã thu hồi', replaced: 'Đã thay thiết bị',
  stopped: 'Agent dừng có xác nhận', recovered: 'Đã nối lại Agent',
};
const incidentNames = {
  contact_loss: 'Mất liên lạc Agent', active_session_loss: 'Agent mất liên lạc khi còn phiên',
  presence_difference: 'Trạng thái Client và Agent khác nhau', high_rtt: 'RTT trung vị cao',
};
const evidenceNames = {
  stale: 'Heartbeat quá hạn ngắn', offline: 'Agent báo dừng hoặc heartbeat quá hạn dài',
  server_session_active: 'Phiên vẫn hoạt động trên Server', agent_only: 'Agent online, chưa có Client',
  browser_only: 'Có Client, Agent mất liên lạc', window_median: 'Trung vị vượt ngưỡng trong cửa sổ đo',
};
const severityNames = { critical: 'Ưu tiên cao', warning: 'Cảnh báo', info: 'Theo dõi' };

function Telemetry({ device, presence, samples }) {
  const { inventory, telemetry, quality, freshness } = device;
  const live = hasLiveAgentTelemetry(device, presence);
  const telemetryState = live ? 'fresh' : freshness === 'missing' ? 'missing' : 'stale';
  const ram = agentRamPercent(inventory, telemetry);
  return <>
    <section className="mc-telemetry-signal" data-live={live} data-telemetry-state={telemetryState} aria-label="Tải CPU trong 60 giây gần đây">
      <div><strong>Tải CPU</strong><b>{live ? metric(telemetry.cpuPct, '%') : '—'}</b></div>
      {samples.length > 0 && <div className="mc-telemetry-chart" aria-hidden="true">{samples.map(sample =>
        <i key={sample.at} style={{ '--cpu-height': Math.max(2, sample.cpu) + '%' }} />)}</div>}
      <small>{telemetryState === 'missing' ? 'Chưa nhận được mẫu' : !live
        ? 'Dữ liệu cũ · đang chờ mẫu mới' : samples.length > 1
          ? `${samples.length} mẫu xác minh trong 60 giây gần đây` : 'Đang thu thập mẫu CPU'}</small>
      {live && ram !== null && <div className="mc-ram-signal"><strong>RAM đang dùng</strong><b>{metric(ram, '%')}</b>
        <progress value={ram} max="100" aria-label="Tỷ lệ RAM đang dùng" /></div>}
    </section>
    {live && <dl className="mc-facts mc-agent-facts">
      <div><dt>RAM khả dụng / tổng</dt><dd>{gib(telemetry.freeBytes)} / {gib(inventory?.ramBytes)}</dd></div>
      <div><dt>Đĩa hệ thống khả dụng / tổng</dt><dd>{gib(telemetry.diskFreeBytes)} / {gib(telemetry.diskBytes)}</dd></div>
      <div><dt>Uptime Windows</dt><dd>{duration(telemetry.uptimeSec)}</dd></div>
      {quality && <div><dt>RTT ứng dụng p50</dt><dd>{metric(quality.p50Ms, 'ms')} · {quality.sampleCount} mẫu</dd></div>}
    </dl>}
    <details className="mc-provenance"><summary>Chẩn đoán Agent</summary>
      <dl className="mc-facts">
        <div><dt>Dấu vân tay</dt><dd>{device.fingerprint}</dd></div>
        {inventory && <><div><dt>CPU</dt><dd>{inventory.cpu ?? '—'}{inventory.logical ? ` · ${inventory.logical} luồng` : ''}</dd></div>
          <div><dt>Hệ điều hành</dt><dd>{inventory.os}</dd></div></>}
        <div><dt>Ghép nối lúc</dt><dd>{ts(device.enrolledAt)}</dd></div>
        <div><dt>Phiên bản khóa / kết nối</dt><dd>{device.credentialVersion} / {device.generation ?? '—'}</dd></div>
        <div><dt>Phiên bản Agent</dt><dd>{inventory?.version ?? '—'}</dd></div>
        <div><dt>Khả năng thu thập</dt><dd>{inventory?.capabilities.join(', ') || '—'}</dd></div>
        <div><dt>Server nhận heartbeat</dt><dd>{ts(device.lastSeenAt)}</dd></div>
        <div><dt>Mẫu tại máy / Server nhận</dt><dd>{ts(telemetry?.sampledAt)} / {ts(device.telemetryAt)}</dd></div>
        <div><dt>Lỗi thu thập</dt><dd>{telemetry?.errors.join(', ') || '—'}</dd></div>
        <div><dt>Uptime Agent</dt><dd>{duration(telemetry?.agentSec)}</dd></div>
        <div><dt>RTT ứng dụng p95</dt><dd>{metric(quality?.p95Ms, 'ms')}</dd></div>
        <div><dt>Quá hạn / kết nối lại</dt><dd>{quality?.timeouts ?? '—'} / {quality?.reconnects ?? '—'}</dd></div>
        <div><dt>ACK cuối theo Agent</dt><dd>{ts(quality?.lastAckAt)}</dd></div>
        <div><dt>Lỗi liên lạc cuối</dt><dd>{({ timeout: 'Quá hạn', rejected: 'Backend từ chối', transport: 'Lỗi đường truyền' })[quality?.lastError] ?? '—'}</dd></div>
        {device.stop && <div><dt>Lần dừng</dt><dd>Agent xác nhận dừng</dd></div>}
      </dl>
    </details>
  </>;
}

export function AgentInspector({ machineId, auth, available, visible, state, renderGuide }) {
  const [detail, setDetail] = useState(null);
  const [samples, setSamples] = useState([]);
  const [pairing, setPairing] = useState(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState(null);
  const [revision, update] = useState(0);
  const presence = state?.presence ?? 'unenrolled';
  const path = `${endpoint}/${encodeURIComponent(machineId)}`;
  useEffect(() => {
    if (!available) { setDetail(null); setPairing(null); return; }
    if (!visible) return;
    const lifecycle = new AbortController();
    let timer;
    async function load() {
      try {
        const result = await api(path, { token: auth.token, signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(5000)]) });
        if (!lifecycle.signal.aborted) {
          setDetail(result);
          setSamples(previous => collectAgentSamples(previous,result.device,result.presence));
          if (result.device && result.presence !== 'revoked') setPairing(null);
          setError(previous => previous === 'Chưa xác minh được dữ liệu Agent.' ? '' : previous);
        }
      } catch {
        if (!lifecycle.signal.aborted) {
          setDetail(null);
          setPairing(null);
          setError('Chưa xác minh được dữ liệu Agent.');
        }
      } finally {
        if (!lifecycle.signal.aborted) timer = setTimeout(load, 5000);
      }
    }
    load();
    return () => { lifecycle.abort(); clearTimeout(timer); };
  }, [available, visible, path, auth.token, presence, revision]);

  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(() => { setPairing(null); update(value => value + 1); }, Math.max(0, pairing.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [pairing]);

  async function manage(kind) {
    setAction('working');
    setError('');
    setPairing(null);
    try {
      const result = await api(`${path}/${kind}`, { token: auth.token, method: 'POST', body: {}, signal: AbortSignal.timeout(5000) });
      if (kind === 'pairing') setPairing(result);
      update(value => value + 1);
    } catch (cause) {
      setError(cause.code === 'AGENT_TLS_REQUIRED' ? 'Cần HTTPS để quản lý khóa Agent.' :
        cause.code === 'AGENT_ALREADY_ENROLLED' ? 'Thu hồi Agent hiện tại trước khi thay thiết bị.' : 'Không thực hiện được yêu cầu Agent.');
    } finally { setAction(null); }
  }

  const displayState = available ? state ?? { presence: detail?.presence ?? 'unenrolled' } : { presence: 'unavailable' };
  const canPair = detail && ['unenrolled', 'revoked'].includes(detail.presence);
  const device = available ? detail?.device : null;
  return <>
  <section className="mc-agent-inspector" aria-label="Agent máy trạm">
    <header className="mc-agent-heading"><h4>Agent máy trạm</h4><AgentBadge state={displayState} /></header>
    {error && available && <p role="status" className="mc-agent-error">{error}</p>}
    {device && <><dl className="mc-facts mc-agent-facts mc-agent-receipts">
      <div><dt>Heartbeat cuối</dt><dd>{receipt(device.lastSeenAt)}</dd></div>
      <div><dt>Server nhận mẫu cuối</dt><dd>{receipt(device.telemetryAt)}</dd></div>
    </dl><Telemetry device={device} presence={displayState.presence} samples={samples} /></>}
    {available && detail?.management === 'launcher' && machineId === 'PC-01' &&
      <p className="mc-detail-note">Agent PC-01 được quản lý trong cửa sổ khởi chạy NetControl.</p>}
    {available && detail && detail.management !== 'launcher' && <div className="mc-agent-actions">
      {canPair && <button type="button" disabled={action === 'working'} onClick={() => manage('pairing')}>{detail.pending ? 'Cấp lại mã ghép nối' : 'Cấp mã ghép nối'}</button>}
      {detail.device && !canPair && action !== 'confirm' && <button type="button" disabled={action === 'working'}
        onClick={() => setAction('confirm')}>Thu hồi Agent</button>}
      {action === 'confirm' && <div role="group" aria-label="Xác nhận thu hồi">
        <p>Vô hiệu hóa khóa Agent của {machineId}?</p>
        <button type="button" onClick={() => manage('revoke')}>Xác nhận thu hồi</button>
        <button type="button" onClick={() => setAction(null)}>Hủy</button>
      </div>}
      {(pairing || detail.pending) && canPair && <p>Mã hết hạn {ts((pairing ?? detail.pending).expiresAt)}.</p>}
      {pairing && canPair && <div className="mc-agent-code"><p>Nhập mã một lần trên máy {machineId}.</p><code>{pairing.code}</code>
        <button type="button" onClick={() => setPairing(null)}>Ẩn mã</button></div>}
    </div>}
    {available && (detail?.incidents.length > 0 || detail?.events.length > 0) && <details className="mc-provenance">
      <summary>Sự cố và nhật ký Agent</summary>
      <ul className="mc-agent-history">
        {detail.incidents.map(item => <li key={item.id}><strong>{incidentNames[item.category]}</strong>
          <small>{severityNames[item.severity]} · {evidenceNames[item.evidence]} · {item.resolvedAt ? `Kết thúc ${ts(item.resolvedAt)}` : 'Đang mở'}</small>
          <small>Mở {ts(item.openedAt)} · Cập nhật {ts(item.updatedAt)}</small></li>)}
        {detail.events.map((event, index) => <li key={`${event.at}-${index}`}>{eventNames[event.type] ?? event.type}
          <small>{ts(event.at)}{event.actorId ? ` · Admin #${event.actorId}` : ''}</small></li>)}
      </ul>
    </details>}
  </section>{renderGuide?.({ available, state, detail })}</>;
}

function receipt(value) {
  return Number.isFinite(value)
    ? <time title={ts(value)} dateTime={new Date(value).toISOString()}>{receiptTime.format(value)}</time> : '—';
}

export function AgentOverview({ monitoring, onLocate, rows }) {
  const devices = [...monitoring.devices.values()];
  const realDevices = devices.filter(row => !row.simulated && row.presence !== 'revoked');
  const online = realDevices.filter(row => row.presence === 'online').length;
  const simulated = devices.filter(row => row.simulated && row.presence !== 'revoked').length;
  const loss = devices.filter(row => row.activeLoss);
  return <div className="mc-agent-overview">
    <span>{monitoring.available ? `Agent thật online ${online}/${realDevices.length}`
      : agentStates.unavailable.label}</span>
    {simulated > 0 && <span>Mô phỏng QA {simulated}</span>}
    {loss.map(row => <button key={row.machineId} type="button" onClick={() => {
      const machine = rows.find(item => item.machineId === row.machineId);
      if (machine) onLocate(machine);
    }}>! {row.machineId} · Mất Agent khi còn phiên{row.simulated && ' · Mô phỏng QA'}</button>)}
  </div>;
}

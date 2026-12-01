import { SessionClock } from '../components/SessionClock.jsx';
import { SupportIncidentControls } from '../components/SmartSupport.jsx';
import { describeNotification, notificationTarget } from '../components/notificationModel.js';
import { zones } from '../components/roomLayout.js';
import { missionIncidents, missionStates, zoneKey } from './model.js';
import { MissionIcon } from './MissionIcon.jsx';
import { AgentInspector } from './AgentMonitoring.jsx';
import { IncidentGuide } from './IncidentGuide.jsx';
import { money } from '../components/auth.js';
import { clientConnectionLabels, ownerConnectionLabels, sessionSignals } from '../components/operationsPresentation.js';

const timeFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const eventFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const operationalTypes = new Set(['session.near', 'session.disconnected', 'system.sync', 'order.created', 'order.transfer', 'extension.created', 'extension.transfer',
  'agent.contact_lost', 'agent.recovered']);

export function Status({ value, compact = false }) {
  const state = missionStates[value];
  return <span className={`mc-state${compact ? ' mc-state-compact' : ''}`} style={{ '--mc-status': state.color }}>
    <span aria-hidden="true">{state.symbol}</span>{compact ? state.short : state.label}
  </span>;
}

function TimeStamp({ value, format = timeFormat }) {
  return Number.isFinite(value) && !Number.isNaN(new Date(value).getTime())
    ? <time dateTime={new Date(value).toISOString()}>{format.format(value)}</time> : '—';
}

function MachineDetails({ row, model, clock, onLocate, onOpenMachine }) {
  const { machineId, position, registered, state, status, session, awaitingExpiry, workstation } = row;
  const zone = zones.find(item => item.id === position?.zone);
  const sessionTone = awaitingExpiry || !model.verified ? 'unknown' : state.sessionStatus;
  const signal = sessionSignals[sessionTone];
  return <>
    <div className="mc-inspector-identity">
      <span className="mc-device-mark"><MissionIcon name="machines" size={22} /></span>
      <div><h3 title={machineId}>{machineId}</h3><p>{zone ? `Cụm ${zone.id} · ${position.slot}` : row.displayName}</p></div>
    </div>
    <span className="mc-state" data-session-tone={sessionTone} style={{ '--mc-status': 'var(--session-tone,var(--ops-gray))' }}><span aria-hidden="true">{signal.icon}</span>{signal.label}</span>
    {(awaitingExpiry || state.usage === 'active' || state.previousSession) && <div className="mc-session-block" data-session-tone={sessionTone}>
      {session?.status === 'active' && Number.isFinite(session.expiresAt)
        ? <SessionClock session={session} clock={clock} reliable={model.verified} />
        : <p>{awaitingExpiry ? 'Chờ Server xác nhận hết hạn' : state.previousSession}</p>}
      {session?.status === 'active' && session.username && <p className="mc-session-owner"><span>Customer</span><strong>{session.username}</strong></p>}
    </div>}
    {status === 'disconnected' && <p className="mc-detail-note" data-severity="alert"><MissionIcon name="alert" size={16} />
      Server vẫn giữ phiên. Kiểm tra Client hoặc mở quản lý máy để xử lý phiên.</p>}
    <div className="mc-inspector-actions">
      <button type="button" onClick={() => onLocate(row)}><MissionIcon name="target" size={16} /> Định vị máy</button>
      {registered && <button type="button" className="mc-primary" onClick={() => onOpenMachine(machineId)}>Quản lý máy <MissionIcon name="arrow" size={16} /></button>}
    </div>
    <dl className="mc-facts">
      <div><dt>Vị trí</dt><dd>{zone ? `${position.slot} · ${zone.label}` : 'Ngoài quy hoạch'}</dd></div>
      <div><dt>Kết nối Client</dt><dd>{clientConnectionLabels[state.presence] ?? clientConnectionLabels.unknown}</dd></div>
      {state.usage === 'active' && ownerConnectionLabels[state.owner] && <div><dt>Kết nối chủ phiên</dt><dd>{ownerConnectionLabels[state.owner]}</dd></div>}
      {workstation?.kind === 'logical' && <div><dt>Danh mục</dt><dd>Máy trạm logic</dd></div>}
    </dl>
  </>;
}

function MachineContext({ row, model, events, onOpenNotification }) {
  const { machineId, registered, workstation, observedAt } = row;
  const order = events.find(event => event.data?.machineId === machineId && event.type.startsWith('order.'));
  const renewal = events.find(event => event.data?.machineId === machineId && event.type.startsWith('extension.'));
  return <>
    {(order || renewal) && <details className="mc-provenance">
      <summary>Nghiệp vụ gần đây <MissionIcon name="caret" size={14} /></summary>
      <div className="mc-inspector-actions mc-related-actions">
        {order && <button type="button" onClick={() => onOpenNotification(notificationTarget(order))}>Đơn #{order.entityId}</button>}
        {renewal && <button type="button" onClick={() => onOpenNotification(notificationTarget(renewal))}>Gia hạn #{renewal.entityId}</button>}
      </div>
    </details>}
    <details className="mc-provenance">
      <summary>Xác minh thiết bị <MissionIcon name="caret" size={14} /></summary>
      <dl className="mc-facts">
        <div><dt>Đăng ký</dt><dd>{registered == null ? 'Chưa xác minh' : registered ? 'Đã đăng ký' : 'Chưa đăng ký'}</dd></div>
        {workstation?.configuration && <div><dt>Cấu hình khai báo</dt><dd>{workstation.configuration}</dd></div>}
        {workstation?.suggestedPackage && <div><dt>Gói QA gợi ý</dt><dd>{workstation.suggestedPackage.durationMinutes} phút · {money(workstation.suggestedPackage.priceVnd)}</dd></div>}
        <div><dt>Ghi nhận kết nối</dt><dd><TimeStamp value={observedAt} /></dd></div>
        <div><dt>Snapshot phiên</dt><dd><TimeStamp value={registered ? model.sessionVerifiedAt : null} /></dd></div>
      </dl>
    </details>
  </>;
}

function EntityDetails({ selection, device, model }) {
  if (selection?.startsWith('machine:')) return <><h3>{selection.slice('machine:'.length)}</h3>
    <p>{model.catalogReady ? 'Máy chưa có trong danh mục hiện tại.' : 'Chờ xác minh lại danh mục máy từ Server.'}</p></>;
  if (selection === 'server') return <><h3>NetControl Server</h3><p>Máy chủ ứng dụng quản lý danh mục máy và trạng thái phiên.</p>
    <p className="mc-detail-note">{model.verified ? 'Đã đồng bộ với máy chủ.' : 'Chờ xác minh dữ liệu từ máy chủ.'}</p></>;
  if (device) return <><h3>{device.label}</h3><p>Thiết bị từ cấu hình hạ tầng. Tình trạng thiết bị và đường truyền chưa có dữ liệu đo.</p></>;
  if (selection === zoneKey('technical')) return <><h3>Máy ngoài quy hoạch</h3><p>Các mã đã đăng ký ngoài 30 vị trí thiết kế.</p></>;
  const zone = zones.find(item => zoneKey(item.id) === selection);
  if (zone) return <><h3>Cụm {zone.id}</h3><p>{zone.label} · {zone.use}. Phân cụm theo mã vị trí phòng máy.</p></>;
  if (selection) return <p>Thông tin của lựa chọn này hiện chưa có trong danh mục.</p>;
  return <div className="mc-inspector-empty"><span className="mc-device-mark"><MissionIcon name="target" size={23} /></span>
      <h3>Chọn một máy trạm</h3><p>Xem phiên, kết nối Client và số liệu Agent.</p></div>;
}

export function Inspector({ model, clock, selection, device, expanded, setExpanded, panelRef, onLocate, onOpenMachine, monitoring, auth, onSync,
  visible, events = [], onOpenNotification, supportConnected }) {
  const row = model.rowByKey.get(selection);
  const renderGuide = observations => <IncidentGuide row={row} model={model} monitoring={observations} onOpenMachine={onOpenMachine} onSync={onSync} />;
  return <section className="mc-panel mc-inspector" ref={panelRef} tabIndex={-1} aria-label="Chi tiết thiết bị">
    <button type="button" className="mc-panel-toggle" aria-expanded={expanded} aria-controls="mc-inspector-content" onClick={() => setExpanded(!expanded)}>
      <span><MissionIcon name="target" size={17} /> Chi tiết thiết bị</span><MissionIcon name="close" size={16} />
    </button>
    <div className="mc-inspector-content" id="mc-inspector-content" hidden={!expanded}>
      {row ? <MachineDetails row={row} model={model} clock={clock} onLocate={onLocate} onOpenMachine={onOpenMachine} />
        : <EntityDetails selection={selection} device={device} model={model} />}
      {row?.operation && <SupportIncidentControls key={'hold:'+row.operation.id} row={row.operation} auth={auth} connected={supportConnected} />}
      {row && (row.registered && monitoring ? <AgentInspector key={row.machineId} machineId={row.machineId} auth={auth}
        available={monitoring.available} visible={visible} state={monitoring.devices.get(row.machineId)} renderGuide={renderGuide} /> : renderGuide())}
      {row && <MachineContext key={`context:${row.machineId}`} row={row} model={model} events={events} onOpenNotification={onOpenNotification} />}
    </div>
  </section>;
}

export function Incidents({ model, events, connection, onLocate, onOpenNotification, onClose }) {
  const groups = missionIncidents(model);
  const recent = events.filter(event => operationalTypes.has(event.type)).slice(0, 4);
  return <section className="mc-panel mc-incidents" id="mc-signals" tabIndex={-1} aria-labelledby="mc-incidents-heading">
    <div className="mc-panel-heading"><h2 id="mc-incidents-heading"><MissionIcon name="live" size={18} /> Tín hiệu vận hành</h2>
      <button type="button" title="Đóng tín hiệu" aria-label="Đóng tín hiệu" onClick={onClose}><MissionIcon name="close" size={16} /></button></div>
    {!model.verified && <p className="mc-detail-note" data-severity="alert">
      <MissionIcon name="alert" size={17} />{connection.status === 'offline' ? 'Mất kết nối Server. Trạng thái máy chưa xác minh.'
        : connection.status === 'stale' ? 'Dữ liệu đã cũ. Đồng bộ lại để xem cảnh báo hiện tại.' : 'Đang chờ dữ liệu đã xác minh.'}</p>}
    {model.verified && !groups.length && <p className="mc-detail-note">Chưa phát hiện cảnh báo máy từ snapshot hiện tại.</p>}
    {!!groups.length && <div className="mc-incident-groups">
      {groups.map(({ status, label, rows }) => <details key={status} data-status={status} open={status === 'disconnected' || status === 'soon' ? true : undefined}>
        <summary style={{ '--mc-status': missionStates[status].color }}><span aria-hidden="true">{missionStates[status].symbol}</span>
          <strong>{label}</strong><small>{rows.length}</small><MissionIcon name="caret" size={14} /></summary>
        <ul>{rows.map(row => <li key={row.key}><button type="button" aria-label={`Định vị ${row.machineId} · ${label}`}
          onClick={() => onLocate(row)}><strong>{row.machineId}</strong><MissionIcon name="target" size={15} /></button></li>)}</ul>
      </details>)}
    </div>}
    <details className="mc-recent">
      <summary>Thông báo gần đây <MissionIcon name="caret" size={14} /></summary>
      {recent.length ? <ul>{recent.map(event => {
        const notice = describeNotification(event, { historical: true });
        const target = notificationTarget(event);
        return <li key={event.eventId}><button type="button" onClick={() => onOpenNotification(target)}>
          <span><strong>{notice.title}</strong><small>{event.data?.machineId && `${event.data.machineId} · `}<TimeStamp value={event.createdAt} format={eventFormat} /></small></span>
          <MissionIcon name="arrow" size={15} />
        </button></li>;
      })}</ul> : <p>Chưa có thông báo vận hành trong hộp thư đã tải.</p>}
    </details>
  </section>;
}

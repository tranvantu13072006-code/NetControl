import { Icon } from './Workspace.jsx';
import { useEffect, useState } from 'react';
import { api } from './auth.js';
import { AnalyticsPanel } from './AnalyticsPanel.jsx';
import { clientConnectionLabels, operationsSummary, recentOperations, sessionSignals } from './operationsPresentation.js';
import { agentDisplay } from '../mission-control/agentPresentation.js';
import { groupMachines, zones } from './roomLayout.js';
import { describeNotification, notificationTarget } from './notificationModel.js';

const activityTime = new Intl.DateTimeFormat('vi-VN', { hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit' });

function RoomOverview({ rows, openMachines, selectedId }) {
  const groups = groupMachines(rows);
  return <section className="surface ops-preview" aria-labelledby="ops-preview-title">
    <header className="overview-heading"><h2 id="ops-preview-title">Phòng máy</h2>
      <button type="button" className="text-button" onClick={() => openMachines('all')}>Mở quản lý máy <Icon name="arrow" size={16} /></button></header>
    <div className="ops-preview-zones">{zones.map(zone => <section key={zone.id} aria-label={'Cụm ' + zone.id}>
      <h3><Icon name={zone.icon} size={16} /> Cụm {zone.id} <small>{zone.label}</small></h3>
      <div className="ops-preview-seats">{groups[zone.id].map(row => {
        const signal = sessionSignals[row.status];
        const label = [row.machineId, signal.label, row.previousSession, clientConnectionLabels[row.client],
          row.agent?.simulated ? 'Agent mô phỏng QA' : row.agent && agentDisplay(row.agent).label,
          row.clientIncident && 'Cần kiểm tra Client', row.operation && 'Chờ kiểm tra · Chặn phiên mới'].filter(Boolean).join(' · ');
        return <button key={row.machineId} type="button" data-session-tone={row.status} aria-label={label}
          aria-pressed={selectedId === row.machineId} title={label} onClick={() => openMachines('all', row.machineId)}>
          <span aria-hidden="true">{signal.icon}</span>{row.machineId.slice(3)}
          {(row.clientIncident || row.agentIncident || row.operation) && <i className="ops-seat-alert" aria-hidden="true">!</i>}
        </button>;
      })}</div>
      {!groups[zone.id].length && <p className="history-note">Chưa có máy xác minh.</p>}
    </section>)}</div>
    <ul className="ops-legend" aria-label="Trạng thái phiên">{Object.entries(sessionSignals).map(([key, signal]) =>
      <li key={key} data-session-tone={key}><span aria-hidden="true">{signal.icon}</span> {signal.label}</li>)}</ul>
  </section>;
}

function RecentActivity({ events, openNotification, auth, connected, visible, revision }) {
  const [history,setHistory] = useState([]);
  useEffect(() => {
    if (!auth?.token || !connected || !visible) return;
    const controller = new AbortController();
    const options = { token:auth.token, signal:controller.signal };
    Promise.all([api('/api/admin/history',options), api('/api/admin/transfers',options)])
      .then(([{sessions},{transfers}]) => {
        if (controller.signal.aborted) return;
        const moved = new Set(transfers.map(row=>row.sessionId));
        setHistory([
          ...sessions.filter(row => !moved.has(row.sessionId)).map(row => ({ id:'start:'+row.sessionId,
            at:Number(row.startedAt), title:'Đã mở phiên #'+row.sessionId, summary:row.machineId,
            target:{section:'machine',id:row.machineId}, icon:'sessions', severity:'info' })),
          ...transfers.map(row => ({ id:'move:'+row.transferId, at:Number(row.transferredAt),
            title:'Đã chuyển phiên #'+row.sessionId, summary:row.fromMachineId+' → '+row.toMachineId,
            target:{section:'machine',id:row.toMachineId}, icon:'machines', severity:'success' })),
        ]);
      })
      .catch(() => { if (!controller.signal.aborted) setHistory([]); });
    return () => controller.abort();
  },[auth?.token, connected, visible, revision]);
  const notices = events.filter(event => /^(order|extension|session|agent|system)\./.test(event.type)).flatMap(event => {
    const description = describeNotification(event, { historical: true });
    return description ? [{ ...description, at:event.createdAt, id:event.eventId, type:event.type, target:notificationTarget(event) }] : [];
  });
  const items = recentOperations([...notices, ...history], Date.now());
  return <section className="surface ops-activity" aria-labelledby="ops-activity-title"><h2 id="ops-activity-title">Hoạt động gần đây</h2>
    {!items.length && <p className="history-note">Các sự kiện vận hành sẽ xuất hiện ở đây.</p>}
    <ol>{items.map(item => <li key={item.id} data-severity={item.severity}>
      <button type="button" onClick={() => openNotification(item.target)}>
        <Icon name={item.icon} size={17} /><span><strong>{item.title}</strong>
          {(item.summary || item.repetitions > 1) && <small>{item.summary}{item.repetitions > 1 && ` · ${item.repetitions} lần`}</small>}</span>
        <time dateTime={new Date(item.at).toISOString()}>{activityTime.format(item.at)}</time>
      </button>
    </li>)}</ol>
  </section>;
}

export function AdminOverview({ auth, machines, sessionSnapshot, clock, reliable, sessionReliable,
  refreshing, connection, subscribeOrders, subscribeExtensions, visible, workQueue, openMachines,
  openQueue, openOrder, thresholdNow, monitoring, selectedId, events = [], openNotification = () => {} }) {
  const { counts, countsError, queue, loading, error } = workQueue;
  const sessions = sessionSnapshot?.sessions;
  const summary = operationsSummary({ machines, sessions, reliable, sessionReliable, clock, now:thresholdNow, monitoring, counts });
  const presence = summary.rows.map(row => row.client);
  const online = presence.filter(value => value === 'online').length;
  const browser = presence.filter(value => value === 'browser').length;
  const offline = presence.filter(value => value === 'offline').length;
  const nearing = summary.rows.filter(row => row.status === 'soon').length;
  const disconnected = summary.rows.filter(row => row.clientIncident);
  const agentIssues = summary.rows.filter(row=>row.agentIncident);
  const held = summary.rows.filter(row=>row.operation);
  const recent = loading || error || !connection.transportConnected ? null : queue;
  const firstOrder = recent?.orders?.orders?.[0], firstTransfer = recent?.transfers?.orders?.[0], firstRenewal = recent?.extensions?.extensions?.[0];
  const orderHint = row => row && `${row.currentMachineId || row.machineAtOrder} · ${new Date(row.createdAt).toLocaleTimeString('vi-VN', { hour:'2-digit', minute:'2-digit' })}`;
  const metrics = [
    ['Máy đã đăng ký', summary.total, reliable
      ? `Danh mục logic · Client ${online} đăng nhập, ${browser} khách, ${offline} chưa kết nối` : 'Chờ xác minh kết nối', 'machines'],
    ['Phiên đang chạy', summary.active, refreshing ? 'Bản xác minh gần nhất' : 'Theo thời hạn trên Server', 'sessions'],
    ['Máy không có phiên', summary.idle, 'Theo phiên trên Server', 'overview'],
    ['Agent xác minh', summary.agents, monitoring?.available ? 'Agent Windows đang liên lạc' : 'Chưa xác minh giám sát', 'target'],
    ['Cần chú ý', summary.attention, 'Lượt tiếp nhận, đối chiếu, gia hạn và máy có cảnh báo', 'announcements'],
  ];
  const attention = <section className="surface overview-attention" aria-labelledby="overview-attention-title">
    <h2 id="overview-attention-title">Cần xử lý</h2>
    <div className="work-queue">
      <button className="queue-shortcut queue-orders" onClick={() => firstOrder ? openOrder(firstOrder.orderId) : openQueue('orders', 'pending')}><Icon name="orders" /><span><strong>Đơn chờ tiếp nhận</strong>{firstOrder && <small>#{firstOrder.orderId} · {orderHint(firstOrder)}</small>}</span><b>{counts?.pending ?? '—'}</b><Icon name="arrow" size={16} /></button>
      <button className="queue-shortcut queue-transfers" onClick={() => firstTransfer ? openOrder(firstTransfer.orderId) : openQueue('orders', 'transfers')}><Icon name="finance" /><span><strong>Chuyển khoản chờ đối chiếu</strong>{firstTransfer && <small>#{firstTransfer.orderId} · {orderHint(firstTransfer)}</small>}</span><b>{counts?.transfers ?? '—'}</b><Icon name="arrow" size={16} /></button>
      <button className="queue-shortcut queue-renewals" onClick={() => openQueue('extensions')}><Icon name="extensions" /><span><strong>Gia hạn chờ duyệt</strong>{firstRenewal && <small>#{firstRenewal.extensionId} · {firstRenewal.currentMachineId || firstRenewal.username} · {new Date(firstRenewal.createdAt).toLocaleTimeString('vi-VN', { hour:'2-digit', minute:'2-digit' })}</small>}</span><b>{counts?.renewals ?? '—'}</b><Icon name="arrow" size={16} /></button>
      <button className="queue-shortcut queue-expiry" onClick={() => openMachines('soon')}><Icon name="sessions" /><span><strong>Phiên sắp hết giờ</strong><small>Còn tối đa 10 phút</small></span><b>{sessionReliable && reliable ? nearing : '—'}</b><Icon name="arrow" size={16} /></button>
      <button className="queue-shortcut queue-disconnected" onClick={() => openMachines('disconnected', disconnected[0]?.machineId)}><Icon name="machines" /><span><strong>Mất Client · Còn phiên</strong>{disconnected[0] && <small>{disconnected[0].machineId}</small>}</span><b>{sessionReliable && reliable ? disconnected.length : '—'}</b><Icon name="arrow" size={16} /></button>
      {agentIssues.length > 0 && <button className="queue-shortcut queue-critical" onClick={() => openMachines('all',agentIssues[0].machineId)}>
        <Icon name="target" /><span><strong>Agent cần kiểm tra</strong><small>{agentIssues[0].machineId}</small></span><b>{agentIssues.length}</b><Icon name="arrow" size={16} />
      </button>}
      {held.length > 0 && <button className="queue-shortcut queue-critical" onClick={() => openMachines('all',held[0].machineId)}>
        <Icon name="machines" /><span><strong>Máy chờ kiểm tra</strong><small>{held[0].machineId} · Chặn phiên mới</small></span><b>{held.length}</b><Icon name="arrow" size={16} />
      </button>}
      {connection.status === 'stale' && <button className="queue-shortcut queue-critical" onClick={() => openMachines('sync')}><Icon name="announcements" /><span><strong>Lỗi đồng bộ</strong><small>Cần xác minh trạng thái phòng máy</small></span><Icon name="arrow" size={16} /></button>}
    </div>
    {counts?.preparing > 0 && <div className="ops-in-progress">
      <h3>Đang xử lý</h3>
      <button className="queue-shortcut" onClick={() => openQueue('orders','preparing')}>
        <Icon name="orders" /><span><strong>Đơn đang chuẩn bị</strong></span><b>{counts.preparing}</b><Icon name="arrow" size={16} />
      </button>
    </div>}
    {countsError && <p className="session-error" role="alert">{countsError}</p>}
  </section>;
  return <div className="overview-workspace">
    <section className="ops-command-summary"><div><span>NETCONTROL · TRỰC VẬN HÀNH</span><h2>Nắm phòng máy. Xử lý đúng việc.</h2><p>{summary.attention===null?'Đang xác minh các tín hiệu vận hành.':`${summary.attention} tín hiệu cần chú ý · ${summary.active??'—'} phiên đang chạy. Ưu tiên cảnh báo máy và yêu cầu đang chờ.`}</p></div><button type="button" onClick={()=>openMachines('all')}><Icon name="machines"/> Quản lý phòng máy <Icon name="arrow" size={16}/></button></section>
    <div className="room-metrics ops-kpis" aria-label="Chỉ số vận hành">{metrics.map(([label, value, hint, icon]) =>
      <div key={label} className={`metric-${icon}`}><span className="metric-caption"><Icon name={icon} size={17} />{label}</span><strong>{value ?? '—'}</strong><small>{hint}</small></div>
    )}</div>
    <div className="ops-overview-grid">{attention}<RoomOverview rows={summary.rows} openMachines={openMachines} selectedId={selectedId} />
      <RecentActivity events={events} openNotification={openNotification} auth={auth} visible={visible}
        connected={connection.transportConnected} revision={sessionSnapshot?.revision} /></div>
    <AnalyticsPanel auth={auth} connection={connection} visible={visible} revision={sessionSnapshot?.revision}
      subscribeOrders={subscribeOrders} subscribeExtensions={subscribeExtensions} />
  </div>;
}

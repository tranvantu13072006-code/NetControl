import { SessionClock } from './SessionClock.jsx';
import { money } from './auth.js';
import { Icon } from './Workspace.jsx';
import { classifyMachine } from './roomLayout.js';

function SessionFacts({ session, previous, durationFacts }) {
  const duration=Number.isSafeInteger(session.startedAt)&&Number.isSafeInteger(session.expiresAt)&&session.expiresAt>session.startedAt
    ?Math.floor((session.expiresAt-session.startedAt)/60000):null;
  return <dl className="session-facts hero-facts">
    <div><dt>Gói sử dụng</dt><dd>{session.packageName || 'Chưa ghi nhận gói'}</dd></div>
    {session.status==='active'&&<><div><dt>Thời lượng gói ban đầu</dt><dd>{durationFacts?.originalMinutes==null?'Chưa đối chiếu':durationFacts.originalMinutes+' phút'}</dd></div><div><dt>Gia hạn đã xác nhận</dt><dd>{durationFacts?.confirmedExtensionMinutes==null?'Chưa đối chiếu':durationFacts.confirmedExtensionMinutes+' phút'}</dd></div></>}
    <div><dt>Thời lượng theo hạn hiện tại</dt><dd>{duration===null?'Chưa xác minh':`${Math.floor(duration/60)} giờ ${duration%60} phút`}<small>Có thể gồm gia hạn đã xác nhận</small></dd></div>
    <div><dt>Hạn phiên{previous ? ' · bản gần nhất' : ''}</dt><dd>{new Date(session.expiresAt).toLocaleString('vi-VN')}</dd></div>
    <div><dt>Giá gói ghi nhận</dt><dd>{session.packageId ? money(session.priceVnd) : 'Chưa ghi nhận'}</dd></div>
  </dl>;
}

const sessionStates = {
  expired: { title: 'Phiên đã hết hạn', message: 'Máy này đang chờ phiên mới. Liên hệ Admin để cấp giờ.', icon: 'history' },
  ended: { title: 'Phiên đã kết thúc', message: 'Xem lịch sử phiên gần nhất hoặc liên hệ Admin để cấp giờ mới.', icon: 'history' },
  empty: { title: 'Chưa có phiên hoạt động', message: 'Liên hệ Admin để cấp gói thời gian cho tài khoản của bạn trên máy này.', icon: 'machines' },
  occupied: { title: 'Máy đang giữ phiên khác', message: 'Bạn có thể đăng xuất hoặc liên hệ Admin để chọn máy khác.', icon: 'machines' },
  unverified: { title: 'Đang chờ xác minh phiên', message: 'Thông tin phiên sẽ hiển thị sau khi máy chủ xác nhận.', icon: 'announcements' },
  offline: { title: 'Mất kết nối', message: 'Thời gian phiên được giữ trên máy chủ. Hãy chờ kết nối lại.', icon: 'announcements' },
};

export function ClientSession({ session, clock, reliable, refreshing, displayReliable, navigate, handoff, connectionStatus, machineId, occupied, durationFacts }) {
  const known = displayReliable && (reliable || refreshing);
  const { zone } = classifyMachine(machineId);
  const snapshotState = known ? refreshing ? 'previous' : 'verified' : 'unverified';
  if (known && session?.status === 'active') {
    return <section className="session-stage session-active-stage" aria-labelledby="client-session-title" data-snapshot-state={snapshotState}>
      <div className="client-session-time">
        <p className="client-kicker"><Icon name="gamepad" size={18} /> Phiên sử dụng</p>
        <h1 id="client-session-title">Thời gian chơi</h1>
        <SessionClock variant="client" session={session} clock={clock} reliable={reliable} refreshing={refreshing} showProgress
          onExtend={() => navigate('extensions')} />
      </div>
      <aside className="client-session-facts" aria-label="Thông tin phiên">
        <div className="client-seat-icon"><Icon name="machines" size={23} /></div>
        <h2>{machineId}</h2>
        <p>{zone?.label} · Phiên #{session.sessionId}</p>
        <SessionFacts session={session} previous={refreshing} durationFacts={durationFacts}/>
      </aside>
    </section>;
  }

  if (known && handoff?.toMachineId) return <section className="session-state-card" aria-labelledby="client-session-title" data-snapshot-state={snapshotState}>
    <span className="session-state-icon"><Icon name="machines" size={24} /></span>
    <div className="session-state-copy"><h2 id="client-session-title">Phiên đã chuyển sang {handoff.toMachineId}</h2><p>Đăng nhập trên máy đích để tiếp tục với thời gian còn lại.</p></div>
    <a className="button primary-button" href={`/client/${encodeURIComponent(handoff.toMachineId)}`}>Mở {handoff.toMachineId}</a>
  </section>;

  const completed = known && ['expired', 'ended'].includes(session?.status);
  const state = !known ? connectionStatus === 'offline' ? 'offline' : 'unverified' : occupied ? 'occupied' : completed ? session.status : 'empty';
  const { title, message, icon } = sessionStates[state];
  return <section className={`session-state-card session-state-${state} client-session-banner`} aria-labelledby="client-session-title" data-snapshot-state={snapshotState}>
    <span className="session-state-icon"><Icon name={icon} size={24} /></span>
    <div className="session-state-copy">
      <p className="client-kicker">Phiên tại {machineId}</p>
      <h1 id="client-session-title">{title}</h1>
      <p>{message}</p>
      {refreshing && <small>Trạng thái từ lần xác minh gần nhất.</small>}
    </div>
    {known && <div className="session-state-actions">
      <button className="primary-button" onClick={() => navigate('messages')}>Liên hệ Admin</button>
      {completed && <button className="text-button" onClick={() => navigate('history')}>Xem lịch sử</button>}
    </div>}
    {completed && <details className="session-more">
      <summary>Chi tiết phiên trước</summary>
      <SessionFacts session={session} previous={refreshing} />
    </details>}
  </section>;
}

export function ClientActions({ navigate, machineId, workstation, onAssistant }) {
  const { zone, slotId } = classifyMachine(machineId);
  return <div className="customer-overview-tools">
    <section className="client-quick" aria-label="Thao tác nhanh"><h2>Thao tác nhanh</h2>
      <div>{[['orders','Đặt món','orders','Đồ ăn và nước uống'],['messages','Hỗ trợ','support','Tra cứu nhanh hoặc nhắn Admin']]
        .map(([id, label, icon, description]) => <button type="button" key={id} onClick={() => navigate(id)}>
          <span className="client-action-icon"><Icon name={icon} size={22} /></span><span><strong>{label}</strong><small>{description}</small></span><Icon name="arrow" size={16} />
        </button>)}{onAssistant&&<button type="button" className="client-vtuu-action" onClick={onAssistant}><span className="client-action-icon">✦</span><span><strong>Khám phá cùng VTuu</strong><small>Tìm máy, tra cứu và xem phòng 3D</small></span><Icon name="arrow" size={16}/></button>}</div>
    </section>
    {zone && <section className="client-pc-profile" aria-label="Cấu hình khai báo"><h2>Máy trạm</h2>
      <div className="client-pc-facts"><span className="client-action-icon"><Icon name={zone.icon} size={21} /></span><div>
        <strong>{slotId} · {zone.label}</strong>
        <p className="history-note">{workstation?.configuration
          ? `Cấu hình khai báo · ${workstation.configuration}` : 'Chưa có cấu hình khai báo.'}</p>
      </div></div>
    </section>}
  </div>;
}

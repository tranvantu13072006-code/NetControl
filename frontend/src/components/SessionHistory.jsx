import { money } from './auth.js';
import { Icon } from './Workspace.jsx';
const statusLabel = { active: 'Đang sử dụng', ended: 'Đã kết thúc', expired: 'Hết hạn' };
export const sessionHistoryFilters = { all: 'Tất cả', ...statusLabel };
const sessionDay = new Intl.DateTimeFormat('vi-VN', { dateStyle:'medium' });
const sessionHour = new Intl.DateTimeFormat('vi-VN', { timeStyle:'short' });

function sessionLength(session) {
  const completedAt = session.endedAt ?? (session.status === 'expired' ? session.expiresAt : null);
  if (!Number.isFinite(completedAt) || !Number.isFinite(session.startedAt)) return null;
  const minutes = Math.max(0, Math.floor((completedAt - session.startedAt) / 60000));
  return minutes > 0 ? `${minutes} phút sử dụng` : 'Dưới 1 phút sử dụng';
}

export function CustomerSessionHistory({ sessions, filter, onFilter, nextBefore, loadMore, error }) {
  const records = filter === 'all' ? sessions : sessions.filter(session => session.status === filter);
  return <div className="client-activity">
    <div className="client-activity-filters segmented" role="group" aria-label="Lọc trạng thái phiên">
      {Object.entries(sessionHistoryFilters).map(([id, label]) => <button type="button" key={id} aria-pressed={id === filter} onClick={() => onFilter(id)}>{label}</button>)}
    </div>
    {error && <p className="session-error" role="alert">{error}</p>}
    {records.length > 0 && <ol className="client-activity-list">{records.map(session => <li key={session.sessionId}>
      <details className="client-activity-record"><summary>
        <span className="client-activity-marker"><Icon name="gamepad" size={21} /></span>
        <span className="client-activity-machine"><strong>{session.machineId}</strong><small>{session.packageName || 'Chưa gắn gói'}</small></span>
        <span className="client-activity-date">
          <time dateTime={new Date(session.startedAt).toISOString()}>{sessionDay.format(session.startedAt)} · {sessionHour.format(session.startedAt)}</time>
          {sessionLength(session) && <small>{sessionLength(session)}</small>}
        </span>
        <span className="client-activity-status" data-status={session.status}>{statusLabel[session.status]}</span>
        <span className="client-activity-price"><strong>{session.legacy ? '—' : money(session.priceVnd)}</strong><small>Giá gói</small></span>
      </summary>
      <dl className="client-activity-details">
        <div><dt>Mã phiên</dt><dd>#{session.sessionId}</dd></div>
        <div><dt>Bắt đầu</dt><dd>{new Date(session.startedAt).toLocaleString('vi-VN')}</dd></div>
        <div><dt>{session.endedAt ? 'Kết thúc' : 'Hạn phiên'}</dt><dd>{new Date(session.endedAt ?? session.expiresAt).toLocaleString('vi-VN')}</dd></div>
        {sessionLength(session) && <div><dt>Thời lượng</dt><dd>{sessionLength(session)}</dd></div>}
        {!session.legacy && <div><dt>Thanh toán gói</dt><dd>Chưa có xác nhận thu trong lịch sử phiên.</dd></div>}
      </dl>
      </details>
    </li>)}</ol>}
    {!records.length && !error && <div className="empty-state client-empty"><Icon name="history" size={24} /><p>{filter === 'all'
      ? 'Chưa có phiên sử dụng.' : nextBefore ? 'Chưa thấy phiên phù hợp trong phần đã tải.' : 'Chưa có phiên ở trạng thái này.'}</p></div>}
    {nextBefore && <button type="button" className="text-button" onClick={() => loadMore(nextBefore)}>Xem các phiên trước</button>}
  </div>;
}
export function SessionHistory({ sessions, nextBefore, loadMore, error }) {
  return <div className="history-section">
    {error && <p className="session-error" role="alert">{error}</p>}
    <div className="history-scroll"><table className="history-table"><thead><tr><th>Phiên / máy</th><th>Tài khoản / gói</th><th>Bắt đầu / kết thúc</th><th>Trạng thái</th><th>Chi phí gói</th></tr></thead>
      <tbody>{sessions.map(session => <tr key={session.sessionId}>
        <td>#{session.sessionId}<small>{session.machineId}</small></td>
        <td>{session.username || 'Legacy Phase 2A'}<small>{session.packageName || 'Chưa gắn gói'}</small></td>
        <td>{new Date(session.startedAt).toLocaleString('vi-VN')}<small>{session.endedAt ? new Date(session.endedAt).toLocaleString('vi-VN') : 'Chưa kết thúc'}</small></td>
        <td>{statusLabel[session.status]}</td><td>{money(session.priceVnd)}{!session.legacy && <small>Chưa xác nhận thanh toán</small>}</td>
      </tr>)}</tbody></table></div>
    {!sessions.length && !error && <p className="history-empty">Chưa có phiên sử dụng.</p>}
    {nextBefore && <button className="text-button" onClick={() => loadMore(nextBefore)}>Xem các phiên trước</button>}
  </div>;
}

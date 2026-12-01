import { useEffect, useState } from 'react';
import { remainingSeconds, formatRemaining } from './sessionTime.js';
import { sessionUrgency, sessionProgress } from './sessionPresentation.js';

export function SessionClock({ session, clock, reliable, refreshing=false, onExtend, showProgress=false, variant='default' }) {
  const [, setTick] = useState(0);
  const active = session?.status === 'active';
  const displayable = !!clock && (reliable || refreshing);
  useEffect(() => {
    if (!displayable || !active) return;
    const timer = setInterval(() => setTick(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [displayable, active, clock]);
  const now = performance.now();
  const seconds = remainingSeconds(session, clock, now);
  const urgency = sessionUrgency(session, clock, now, displayable);
  const progress=showProgress?sessionProgress(session,clock,now,displayable):null;
  const label = refreshing ? 'Đang kiểm tra lại' : !reliable ? 'Chờ đồng bộ' : active ? 'Đang sử dụng' : session?.status === 'expired' ? 'Hết hạn' : 'Rảnh';
  const readout = <><span className="session-label">{label}</span>
    <strong className="session-clock" aria-label={refreshing ? 'Thời gian ước tính từ lần xác minh gần nhất' : 'Thời gian còn lại'}>{displayable ? formatRemaining(seconds) : '—'}</strong>
    <small>{refreshing ? 'Ước tính từ lần xác minh gần nhất' : !reliable ? 'Đồng bộ khi kết nối lại' : active && seconds === 0 ? 'Chờ Server xác nhận hết hạn' : active ? 'Thời gian còn lại' : session?.status === 'expired' ? 'Liên hệ Admin để cấp phiên mới' : session ? 'Phiên trước đã kết thúc' : 'Chưa có phiên sử dụng'}</small></>;
  const client = variant === 'client';
  return <div data-snapshot-state={refreshing ? 'previous' : reliable ? 'verified' : 'unverified'} className={`session-info ${displayable && active ? 'session-active' : ''} ${urgency ? 'time-' + urgency : ''} ${client ? 'clock-client' : ''}`}>
    {readout}
    {progress!==null&&<div className="session-progress"><progress max="100" value={progress} aria-label="Tỷ lệ thời gian còn lại theo hạn phiên"/><small>{Math.round(progress)}% thời lượng còn lại</small></div>}
    {/* Only the threshold text is live; ticking digits never announce each second. */}
    {urgency && <p className="time-warning" role={onExtend ? 'status' : undefined} aria-live={onExtend ? 'polite' : undefined}>{refreshing && 'Ước tính · '}{urgency === 'critical' ? 'Sắp hết giờ · Còn tối đa 5 phút' : 'Lưu ý thời gian · Còn tối đa 10 phút'}</p>}
    {onExtend && (!client || (active && displayable && seconds > 0)) &&
      <button className="primary-button clock-extension" disabled={client && !reliable} onClick={onExtend}>{client ? 'Gia hạn ngay' : 'Gia hạn thời gian'}</button>}
  </div>;
}

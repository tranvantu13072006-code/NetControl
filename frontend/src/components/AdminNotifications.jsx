import { useCallback, useEffect, useRef, useState } from 'react';
import { money } from './auth.js';
import { Icon } from './Workspace.jsx';

export const orderAlertKey = alert => `${alert.kind}:${alert.orderId}`;
const alertTitle = alert => alert.kind === 'created' ? 'Đơn hàng mới' : alert.demo ? 'Khách báo chuyển khoản DEMO' : 'Khách báo chuyển khoản';

export function useAdminOrderAlerts(subscribe) {
  const seen = useRef(new Set());
  const [alerts, setAlerts] = useState([]);
  const [toasts, setToasts] = useState([]);
  useEffect(() => subscribe(alert => {
    if (!alert || !['created', 'transfer_reported'].includes(alert.kind) || !/^[1-9]\d{0,19}$/.test(alert.orderId)) return;
    const key = orderAlertKey(alert);
    if (seen.current.has(key)) return;
    seen.current.add(key);
    setAlerts(previous => [alert, ...previous].slice(0, 30));
    setToasts(previous => [alert, ...previous].slice(0, 3));
  }), [subscribe]);
  const dismissToast = useCallback(key => setToasts(previous => previous.filter(alert => orderAlertKey(alert) !== key)), []);
  return { alerts, toasts, dismissToast };
}

function OrderAlert({ alert, onOpen }) {
  const date = new Date(alert.createdAt);
  return <>
    <div className="order-alert-copy">
      <strong>{alertTitle(alert)} #{alert.orderId}</strong>
      <span>{alert.machineId} · {alert.username} · {money(alert.totalVnd)}</span>
      <small>{alert.itemCount} món · Đặt lúc {date.toLocaleString('vi-VN')}</small>
    </div>
    <button type="button" onClick={() => onOpen(alert.orderId)}>Xem đơn ngay</button>
  </>;
}

function Toast({ alert, onOpen, onDismiss }) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const timer = useRef(null);
  useEffect(() => {
    if (!hover && !focused) {
      timer.current = setTimeout(() => onDismiss(orderAlertKey(alert)), 9000);
      return () => clearTimeout(timer.current);
    }
  }, [alert, hover, focused, onDismiss]);
  return <div className={`order-toast alert-${alert.kind}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocus={() => setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    <OrderAlert alert={alert} onOpen={id => { onDismiss(orderAlertKey(alert)); onOpen(id); }} />
    <button className="order-toast-close" type="button" aria-label={`Đóng thông báo đơn #${alert.orderId}`} onClick={() => onDismiss(orderAlertKey(alert))}>×</button>
  </div>;
}

export function AdminNotificationPanel({ alerts, counts, expiring, onOpen, onQueue, onMachines }) {
  return <>
    <h3>Việc đang chờ</h3>
    <div className="notification-queues">
      <button type="button" onClick={() => onQueue('orders', 'pending')}>Đơn chờ tiếp nhận <strong>{counts?.pending ?? '—'}</strong></button>
      <button type="button" className="alert-transfer_reported" onClick={() => onQueue('orders', 'transfers')}>Chuyển khoản chờ đối chiếu <strong>{counts?.transfers ?? '—'}</strong></button>
      <button type="button" className="notification-renewal" onClick={() => onQueue('extensions')}>Gia hạn chờ duyệt <strong>{counts?.renewals ?? '—'}</strong></button>
      {expiring != null && <button type="button" className="notification-expiry" onClick={() => onMachines('soon')}>Phiên sắp hết giờ <strong>{expiring}</strong></button>}
    </div>
    <h3>Sự kiện trong lần đăng nhập này</h3>
    {!alerts.length ? <p className="history-note">Chưa có thông báo mới.</p> : <ol className="notification-events">
      {alerts.map(alert => <li key={orderAlertKey(alert)} className={`alert-${alert.kind}`}>
        <OrderAlert alert={alert} onOpen={onOpen} />
      </li>)}
    </ol>}
  </>;
}

export function AdminNotifications({ alerts, toasts, dismissToast, counts, expiring, onOpen, onQueue, onMachines }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const root = useRef(null);
  function closeAnd(run) { setOpen(false); run(); }
  useEffect(() => {
    if (!open) return;
    function closeOutside(event) { if (!root.current?.contains(event.target)) setOpen(false); }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  return <>
    <div ref={root} className="admin-notifications" onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    }}>
      <button ref={trigger} className="notification-trigger" type="button" aria-label="Thông báo Admin"
        aria-expanded={open} aria-controls="admin-notification-panel" onClick={() => setOpen(value => !value)}>
        <Icon name="bell" />
      </button>
      <section className="surface notification-panel" aria-label="Trung tâm thông báo" id="admin-notification-panel" hidden={!open}>
        <AdminNotificationPanel alerts={alerts} counts={counts} expiring={expiring}
          onOpen={id => closeAnd(() => onOpen(id))} onQueue={(...args) => closeAnd(() => onQueue(...args))}
          onMachines={filter => closeAnd(() => onMachines(filter))} />
      </section>
    </div>
    <p className="visually-hidden" role="status" aria-atomic="true">{alerts[0] && `${alertTitle(alerts[0])} #${alerts[0].orderId} · ${alerts[0].machineId} · ${money(alerts[0].totalVnd)}`}</p>
    <div className="admin-order-toasts" aria-label="Thông báo đơn realtime">
      {toasts.map(alert => <Toast key={orderAlertKey(alert)} alert={alert} onOpen={onOpen} onDismiss={dismissToast} />)}
    </div>
  </>;
}

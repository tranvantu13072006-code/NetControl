import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { money } from './auth.js';
import { Feedback } from './Feedback.jsx';
import { FoodMenu } from './FoodMenu.jsx';
import { isVietQrImageUrl } from './BankTransferDetails.jsx';
import { OrderPayment, orderPaymentLabel, paymentLabels } from './OrderPayment.jsx';
import { Icon } from './Workspace.jsx';

const recentLimit = 3;
const pageSize = 8;
const shortDate = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const quickFilters = { all: 'Tất cả', active: 'Đang xử lý', unpaid: 'Cần thanh toán' };
export const fulfillmentLabels = { pending: 'Chờ tiếp nhận', accepted: 'Đang chuẩn bị', delivered: 'Đã giao', cancelled: 'Đã hủy' };
const needsPayment = order => order.status !== 'cancelled' && order.paymentStatus === 'unpaid';

export function hasOrderQr(order) {
  return needsPayment(order) && order.paymentMethod === 'bank_transfer' &&
    (order.paymentMode === 'demo' || (order.paymentMode === 'live' && isVietQrImageUrl(order.qrUrl)));
}

export function prioritizeOrders(orders, filter, latestId) {
  const rank = order => {
    if (order.orderId === latestId) return 0;
    if (needsPayment(order) || (order.status !== 'cancelled' && order.paymentStatus === 'pending_confirmation')) return 1;
    if (['pending', 'accepted'].includes(order.status)) return 2;
    return 3;
  };
  return orders.filter(order => filter === 'active' ? ['pending', 'accepted'].includes(order.status)
    : filter === 'unpaid' ? needsPayment(order) : true).sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt);
}

export function CompactOrderCard({ order, onOpen }) {
  const first = order.items[0];
  return <li className="client-order-card">
    <div className="client-order-card-heading"><strong>Đơn #{order.orderId}</strong><strong>{money(order.totalVnd)}</strong></div>
    <p className="client-order-subtitle"><span>{first ? `${first.name} ×${first.quantity}${order.items.length > 1 ? ` · +${order.items.length - 1} món` : ''}` : 'Đơn dịch vụ'}</span><time dateTime={new Date(order.createdAt).toISOString()}>{shortDate.format(order.createdAt)}</time></p>
    <div className="client-order-card-footer"><div className="client-order-states">
      <span className={`order-status ${order.status}`}>{fulfillmentLabels[order.status]}</span>
      <span className={`payment-badge ${order.paymentStatus}`}>{orderPaymentLabel(order)}</span>
    </div><div className="client-order-card-actions">
      <button type="button" className="text-button" aria-label={`Chi tiết đơn #${order.orderId}`} onClick={event => onOpen(order.orderId, 'details', event.currentTarget)}>Chi tiết</button>
      {hasOrderQr(order) && <button type="button" aria-label={`Xem QR đơn #${order.orderId}`} onClick={event => onOpen(order.orderId, 'payment', event.currentTarget)}>Xem QR</button>}
    </div></div>
  </li>;
}

export function OrderDrawerContent({ order, view, onView, connected, busy, onReport }) {
  const payment = view === 'payment';
  const qrAvailable = hasOrderQr(order);
  return <>
    <div className="drawer-order-meta"><span className={`order-status ${order.status}`}>{fulfillmentLabels[order.status]}</span>
      <p>{new Date(order.createdAt).toLocaleString('vi-VN')} · Máy {order.machineAtOrder} · Phiên #{order.sessionId}</p></div>
    {payment ? <button className="text-button" type="button" onClick={() => onView('details')}>‹ Xem chi tiết đơn</button> : <>
      {order.currentMachineId && order.currentMachineId !== order.machineAtOrder && <p className="history-note">Máy hiện tại {order.currentMachineId}</p>}
      <ul className="order-lines">{order.items.map(item => <li key={item.productId}>
        <span>{item.name} × {item.quantity}<small>{money(item.unitPriceVnd)}/món</small></span><strong>{money(item.lineTotalVnd)}</strong>
      </li>)}</ul>
      {order.cancellationReason && <p className="history-note">Lý do hủy: {order.cancellationReason}</p>}
    </>}
    {(!payment || !qrAvailable) && <p className="order-total">Tổng tiền món <strong>{money(order.totalVnd)}</strong></p>}
    <OrderPayment order={order} connected={connected} busy={busy} showTransfer={payment} onReport={onReport} />
    {!payment && qrAvailable && <button className="primary-button" type="button" onClick={() => onView('payment')}>Xem QR thanh toán</button>}
  </>;
}

function OrderDrawer({ id, order, view, onView, onClose, connected, busy, onReport, detailError, transportConnected, confirmation, notice, actionError }) {
  const drawer = useRef(null);
  const heading = useRef(null);
  useLayoutEffect(() => {
    const dialog = drawer.current;
    dialog.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, [view]);
  function close() { drawer.current?.close(); onClose(); }
  return <dialog ref={drawer} className="client-order-drawer" aria-labelledby="client-drawer-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h3 id="client-drawer-title" ref={heading} tabIndex={-1}>{view === 'payment' ? 'Thanh toán' : 'Chi tiết'} · Đơn #{id}</h3>
      <button type="button" onClick={close}>Đóng</button></header>
    <div className="client-order-drawer-body">
      {detailError && <p className="session-error" role="alert">{detailError}</p>}
      {!detailError && !order && <p role="status">{transportConnected ? 'Đang tải chi tiết đơn…' : 'Đang chờ kết nối để tải chi tiết đơn.'}</p>}
      {actionError && <p className="session-error" role="alert">{actionError}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {order && <OrderDrawerContent order={order} view={view} onView={onView} connected={connected && !detailError} busy={busy} onReport={onReport} />}
      {confirmation}
    </div>
  </dialog>;
}

export function ClientOrders({ auth, connected, transportConnected, active, command, orders, before, loading, error, notice,
  onDismissNotice, onCreated, onRefresh, onMore, filters, onFilter, detail, detailId, detailError, detailView, detailVerified,
  onOpen, onView, onClose, onReport, confirmation, busy, visible, latestId, listHeading }) {
  const [section, setSection] = useState('shop');
  const [quick, setQuick] = useState('all');
  const [limit, setLimit] = useState(recentLimit);
  useEffect(() => { if (detailId) setSection('history'); }, [detailId]);
  const matches = prioritizeOrders(orders, quick, latestId);
  const expanded = limit > recentLimit;

  async function more() {
    if (matches.length <= limit && before) await onMore();
    setLimit(value => value === recentLimit ? pageSize : value + pageSize);
  }

  return <section className="order-panel client-services" aria-label="Dịch vụ máy trạm">
    <header className="client-section-intro"><div><h1>Đồ ăn & nước uống</h1><p>Chọn món và theo dõi đơn giao tại máy.</p></div>
      <div className="client-service-switch client-switch" role="group" aria-label="Dịch vụ">
        <button type="button" aria-pressed={section === 'shop'} onClick={() => setSection('shop')}><Icon name="orders" size={18} /> Mua đồ ăn / nước uống</button>
        <button type="button" aria-pressed={section === 'history'} onClick={() => setSection('history')}><Icon name="history" size={18} /> Đơn hàng của bạn</button>
      </div>
    </header>
    {!detailId && error && <p className="session-error" role="alert">{error}</p>}
    {!detailId && notice && <Feedback text={notice} onDismiss={onDismissNotice} />}
    <div hidden={section !== 'shop'}><FoodMenu auth={auth} connected={connected} active={active} command={command} onCreated={(order, estimate) => {
      setSection('history'); setQuick('all'); setLimit(recentLimit); onCreated(order, estimate);
    }} /></div>
    <section className="client-order-history" aria-labelledby="client-orders-list" hidden={section !== 'history'}>
      <div className="section-heading"><h3 id="client-orders-list" tabIndex={-1} ref={listHeading}>Đơn hàng của bạn</h3>
        <button type="button" className="text-button" disabled={!connected || loading} onClick={onRefresh}>Làm mới đơn</button></div>
      <div className="client-order-quick" role="group" aria-label="Lọc nhanh đơn hàng">{Object.entries(quickFilters).map(([id, label]) =>
        <button type="button" key={id} aria-pressed={id === quick} onClick={() => { setQuick(id); setLimit(recentLimit); }}>{label}</button>)}</div>
      <details className="client-order-advanced"><summary>Bộ lọc</summary><div className="order-filters">
        <label>Tiến độ đơn<select value={filters.status} onChange={event => { onFilter('status', event.target.value); setLimit(recentLimit); }}>
          <option value="">Tất cả tiến độ</option>{Object.entries(fulfillmentLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Trạng thái thu tiền<select value={filters.payStatus} onChange={event => { onFilter('payStatus', event.target.value); setLimit(recentLimit); }}>
          <option value="">Tất cả thanh toán</option>{Object.entries(paymentLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Phương thức<select value={filters.methodFilter} onChange={event => { onFilter('methodFilter', event.target.value); setLimit(recentLimit); }}>
          <option value="">Tất cả phương thức</option><option value="cash">Tiền mặt</option><option value="bank_transfer">Chuyển khoản</option><option value="unknown">Chưa xác định · đơn cũ</option>
        </select></label>
      </div></details>
      {!transportConnected && <p className="history-note" role="status">Mất kết nối. Trạng thái đơn sẽ được kiểm tra lại khi có kết nối.</p>}
      {loading && transportConnected && <p className="history-note" role="status">Đang tải đơn…</p>}
      {!loading && !matches.length && !error && <p className="empty-state">{before ? 'Chưa thấy đơn phù hợp trong phần đã tải.' : 'Chưa có đơn phù hợp.'}</p>}
      <ol className="client-order-list" aria-busy={loading}>{matches.slice(0, limit).map(order => <CompactOrderCard key={order.orderId} order={order} onOpen={onOpen} />)}</ol>
      {(matches.length > limit || before) && <button className="text-button" type="button" disabled={loading || (matches.length <= limit && !connected)} onClick={more}>{expanded ? 'Xem thêm đơn' : 'Xem tất cả'}</button>}
      {expanded && <button className="text-button" type="button" onClick={() => setLimit(recentLimit)}>Thu gọn</button>}
    </section>
    {detailId && visible && <OrderDrawer key={detailId} id={detailId} order={detail} view={detailView} onView={onView} onClose={onClose}
      connected={connected && detailVerified} busy={busy} onReport={onReport} detailError={detailError} transportConnected={transportConnected}
      confirmation={confirmation} notice={notice} actionError={error} />}
  </section>;
}

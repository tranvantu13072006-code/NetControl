import { money } from './auth.js';
import { BankTransferDetails, isVietQrImageUrl } from './BankTransferDetails.jsx';

export const paymentLabels = { unpaid: 'Chưa thu tiền', pending_confirmation: 'Chờ xác nhận chuyển khoản', paid: 'Đã thanh toán' };
export const methodLabel = method => ({ cash: 'Tiền mặt', bank_transfer: 'Chuyển khoản' })[method] || 'Chưa xác định phương thức';
export function orderPaymentLabel(order) {
  if (order.paymentMode === 'live') return { unpaid: 'Chưa thanh toán', pending_confirmation: 'Chờ đối chiếu', paid: 'Đã xác nhận thanh toán' }[order.paymentStatus];
  if (order.paymentMode !== 'demo') return paymentLabels[order.paymentStatus];
  return {
    unpaid: 'DEMO · Chưa xác nhận',
    pending_confirmation: 'DEMO · Chờ Admin xác nhận',
    paid: 'DEMO · Đã xác nhận mô phỏng',
  }[order.paymentStatus];
}

export function transferReportReceipt({ orderId, paymentMode }) {
  return `Đã báo chuyển khoản${paymentMode === 'demo' ? ' mô phỏng' : ''} cho đơn #${orderId}.`;
}

const date = value => new Date(value).toLocaleString('vi-VN');
export function OrderTransferDetails({ order, connected, showQr, payable }) {
  return <BankTransferDetails mode={order.paymentMode} amount={order.totalVnd} reference={order.paymentReference}
    bankName={order.bankName} accountNumber={order.accountNumber} accountName={order.accountName}
    qrUrl={order.qrUrl} connected={connected} showQr={showQr} payable={payable} transactionId={order.orderId} />;
}

export function OrderPayment({ order, admin, busy, connected, onReport, onConfirm, showTransfer = true }) {
  const bank = order.paymentMethod === 'bank_transfer';
  const demo = order.paymentMode === 'demo';
  const open = order.paymentStatus !== 'paid' && order.status !== 'cancelled';
  const bankUnavailable = bank && (order.paymentMode === 'error' || (order.paymentMode === 'live' && !isVietQrImageUrl(order.qrUrl)));
  return <div className="order-payment-block">
    <div className="payment-heading"><strong>Thanh toán tiền món</strong><span className={`payment-badge ${order.paymentStatus}`}>{orderPaymentLabel(order)}</span></div>
    <p className="payment-method">{methodLabel(order.paymentMethod)}</p>
    {order.paymentStatus === 'paid' && <p className="history-note">Xác nhận bởi {order.paymentConfirmedName || `Admin #${order.paymentConfirmedBy}`} · {date(order.paidAt)}</p>}
    {order.status === 'cancelled' && <p className={order.paymentStatus === 'paid' ? 'notice notice-warning' : 'history-note'}>
      {order.paymentStatus === 'paid' ? (demo ? 'Đơn DEMO đã hủy. Lịch sử xác nhận mô phỏng được lưu.' : 'Đơn đã hủy có tiền đã thu. Cần xử lý hoàn tiền thủ công.') : 'Đơn đã hủy, không tính vào số tiền chưa thu.'}
    </p>}
    {showTransfer && bank && open && <OrderTransferDetails order={order} connected={connected} showQr={!admin} payable={order.paymentStatus === 'unpaid'} />}
    {bank && !open && order.paymentReference && <p className="history-note">Tham chiếu <code>{order.paymentReference}</code></p>}
    {order.paymentStatus === 'pending_confirmation' && <p className="history-note">
      {demo ? 'Customer đã báo chuyển khoản mô phỏng. Đang chờ Admin xác nhận.' : 'Customer đã báo chuyển khoản. Admin đang chờ đối chiếu giao dịch. Vui lòng chờ kết quả trước khi thao tác tiếp.'}
    </p>}
    {bankUnavailable && open && order.paymentStatus === 'pending_confirmation' &&
      <p className="notice notice-warning">Thông tin nhận tiền đã lưu không hợp lệ. Liên hệ Admin để xử lý thủ công.</p>}
    {showTransfer && !admin && bank && open && order.paymentStatus === 'unpaid' && (demo || order.paymentMode === 'live') &&
      <button type="button" disabled={busy || !connected || bankUnavailable} onClick={() => onReport(order)}>
        {demo ? 'Báo chuyển khoản mô phỏng' : 'Tôi đã chuyển khoản'} #{order.orderId}
      </button>}
    {admin && open && <button type="button" className="payment-action" disabled={busy || !connected || bankUnavailable} onClick={() => onConfirm(order)}>
      {demo ? 'Xác nhận chuyển khoản DEMO' : order.paymentMethod === 'cash' ? 'Xác nhận đã thu tiền mặt'
        : bank ? 'Đối chiếu và xác nhận chuyển khoản' : 'Chọn phương thức và xác nhận thu'} #{order.orderId}
    </button>}
    {!!order.paymentEvents?.length && <details className="payment-audit"><summary>Lịch sử đối chiếu ({order.paymentEvents.length})</summary>
      <ul>{order.paymentEvents.map(event => <li key={event.eventId}>
        {event.eventType === 'payment_confirmed' ? (demo ? 'Admin xác nhận mô phỏng' : 'Admin xác nhận đã thu')
          : (demo ? 'Customer báo mô phỏng' : 'Customer báo đã chuyển')} · {event.actorName} · {money(event.amountVnd)} · {date(event.occurredAt)}
      </li>)}</ul>
    </details>}
  </div>;
}

import { useState } from 'react';
import { api, money } from './auth.js';
import { LiveQr } from './BankTransferDetails.jsx';

const labels = { order: 'Đơn hàng', extension: 'Yêu cầu gia hạn' };

export function VietQrPreviewResult({ record }) {
  return <section className="bank-transfer" aria-label="Kết quả xem trước VietQR">
    <h2>{labels[record.kind]} #{record.id}</h2>
    <div className="bank-transfer-layout">
      <dl className="bank-transfer-facts">
        <div><dt>Ngân hàng</dt><dd>{record.bankName}</dd></div>
        <div><dt>Người nhận</dt><dd>{record.accountName}</dd></div>
        <div><dt>Số tiền đã lưu</dt><dd className="bank-transfer-amount">{money(record.amountVnd)}</dd></div>
        <div><dt>Nội dung chuyển khoản</dt><dd><code>{record.reference}</code></dd></div>
      </dl>
      <LiveQr key={record.qrUrl} url={record.qrUrl} reference={record.reference} preview />
    </div>
  </section>;
}

export function VietQrPreview({ auth }) {
  const [kind, setKind] = useState('order');
  const [id, setId] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function load(event) {
    event.preventDefault();
    if (loading) return;
    setResult(null);
    setError('');
    const recordId = id.trim();
    if (!/^[1-9]\d{0,19}$/.test(recordId)) {
      setError('Nhập mã bản ghi bằng số, ví dụ 123.');
      return;
    }
    setLoading(true);
    try {
      setResult(await api(`/api/admin/vietqr-preview/${kind}/${recordId}`, { token: auth.token }));
    } catch (cause) {
      if (cause.code === 'UNAUTHENTICATED') auth.clear();
      else setError(cause.code ? cause.message : 'Không kết nối được API xem trước. Kiểm tra Backend localhost.');
    } finally { setLoading(false); }
  }

  function clearResult() { setResult(null); setError(''); }

  return <section className="surface order-panel vietqr-preview" aria-label="Xem trước VietQR MB Bank">
    <p className="notice notice-warning"><strong>XEM TRƯỚC — CHƯA XÁC NHẬN THANH TOÁN</strong></p>
    <p>Quét bằng ứng dụng ngân hàng để kiểm tra thông tin. Không cần xác nhận chuyển tiền.</p>
    <form onSubmit={load}>
      <label>Loại bản ghi <select value={kind} disabled={loading} onChange={event => { setKind(event.target.value); setId(''); clearResult(); }}>
        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>{kind === 'order' ? 'Mã đơn hàng' : 'Mã gia hạn'} <input inputMode="numeric" maxLength={20} required value={id} disabled={loading}
        onChange={event => { setId(event.target.value); clearResult(); }} /></label>
      <button type="submit" className="primary-button" disabled={loading}>Xem trước QR</button>
    </form>
    {loading && <p role="status">Đang đọc bản ghi từ Server…</p>}
    {error && <p className="session-error" role="alert">{error}</p>}
    {result && <VietQrPreviewResult record={result} />}
  </section>;
}

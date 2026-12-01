import { useEffect, useState } from 'react';
import { renderSVG } from 'uqr';
import { money } from './auth.js';

export function demoTransferText(amount, reference, transactionId) {
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 2000000000 || !/^NC(?:ORD|EXT)[0-9A-F]{20}$/.test(reference)) return null;
  const kind = reference.startsWith('NCORD') ? 'Don hang' : 'Gia han';
  const transaction = /^[1-9]\d{0,19}$/.test(transactionId) ? `${kind} #${transactionId}` : kind;
  return ['NETCONTROL DEMO', 'KHONG CHUYEN TIEN', transaction, `So tien mo phong: ${amount} VND`, `Tham chieu: ${reference}`].join('\n');
}

const liveQrTimeoutMs = 10_000;

export function isVietQrImageUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.origin === 'https://img.vietqr.io' && !url.username && !url.password &&
      /^\/image\/\d{6}-[A-Za-z0-9]{1,19}-compact2\.svg$/.test(url.pathname);
  } catch { return false; }
}

export function LiveQr({ url, reference, preview = false }) {
  const [status, setStatus] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (status !== 'loading') return;
    const timer = setTimeout(() => setStatus('timeout'), liveQrTimeoutMs);
    return () => clearTimeout(timer);
  }, [status, attempt]);

  const failed = status === 'error' || status === 'timeout';
  return <figure className="bank-transfer-live-qr">
    {failed ? <div className="bank-transfer-qr-placeholder">
      <p role="alert">{status === 'timeout' ? 'Ảnh VietQR tải quá lâu.' : 'Không tải được ảnh VietQR.'} {preview ? 'Hãy thử tải lại để tiếp tục kiểm tra.' : 'Bạn có thể thử lại hoặc dùng thông tin chuyển khoản bên cạnh.'}</p>
      <button type="button" onClick={() => { setAttempt(value => value + 1); setStatus('loading'); }}>Thử tải lại QR</button>
    </div> : <>
      {status === 'loading' && <p role="status">Đang tải ảnh VietQR…</p>}
      <img key={attempt} className="vietqr-image" data-qr-status={status} src={url} width="540" height="640"
        alt={`VietQR ${reference}`} referrerPolicy="no-referrer"
        onLoad={() => setStatus(current => current === 'loading' ? 'ready' : current)}
        onError={() => setStatus(current => current === 'loading' ? 'error' : current)} />
    </>}
  </figure>;
}

export function BankTransferDetails({ mode, amount, reference, bankName, accountNumber, accountName,
  qrUrl, payable, connected, transactionId, showQr = true }) {
  const [copyStatus, setCopyStatus] = useState('');
  const demo = mode === 'demo';
  const live = mode === 'live';
  const canPay = live && payable && connected && isVietQrImageUrl(qrUrl);
  const demoText = demo && payable && connected && showQr ? demoTransferText(amount, reference, transactionId) : null;
  const demoQr = demoText && `data:image/svg+xml,${encodeURIComponent(renderSVG(demoText, { border: 4 }))}`;

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus(`Đã sao chép ${label}.`);
    } catch {
      setCopyStatus('Chưa sao chép được. Hãy chọn và sao chép nội dung trực tiếp.');
    }
  }

  return <section className="bank-transfer" aria-label="Thông tin chuyển khoản">
    {demo && <p className="notice bank-transfer-demo"><strong>DEMO · Mô phỏng VietQR</strong><br />Không chuyển tiền thật. Admin xác nhận mô phỏng.</p>}
    {live && payable && showQr && <p className="notice bank-transfer-live"><strong>CHUYỂN KHOẢN NGÂN HÀNG · VietQR LIVE</strong></p>}
    <div className="bank-transfer-layout">
      <div>
        <dl className="bank-transfer-facts">
          <div><dt>{demo ? 'Số tiền mô phỏng' : 'Số tiền'}</dt><dd className="bank-transfer-amount">{money(amount)}</dd></div>
          <div><dt>Nội dung tham chiếu</dt><dd><code>{reference || 'Chưa ghi nhận'}</code></dd></div>
          <div><dt>Người nhận</dt><dd>{demo ? 'NetControl Demo' : accountName || 'Chưa ghi nhận'}</dd></div>
          <div><dt>Ngân hàng</dt><dd>{demo ? 'Mô phỏng' : bankName || 'Chưa ghi nhận'}</dd></div>
          <div><dt>Số tài khoản</dt><dd>{demo ? 'Không có tài khoản ngân hàng' : accountNumber || 'Chưa ghi nhận'}</dd></div>
        </dl>
        {canPay && showQr && <div className="payment-copy">
          <button type="button" onClick={() => copy(accountNumber, 'số tài khoản')}>Sao chép số tài khoản</button>
          <button type="button" onClick={() => copy(String(amount), 'số tiền')}>Sao chép số tiền</button>
          <button type="button" onClick={() => copy(reference, 'nội dung')}>Sao chép nội dung</button>
          {copyStatus && <small role="status">{copyStatus}</small>}
        </div>}
      </div>
      {demoQr && <figure className="bank-transfer-demo-qr">
        <img src={demoQr} width="180" height="180" alt={`QR văn bản mô phỏng ${reference}`} />
        <figcaption>QR MÔ PHỎNG — KHÔNG CHUYỂN TIỀN</figcaption>
      </figure>}
      {demo && payable && connected && showQr && !demoQr && <p className="bank-transfer-qr-placeholder">Thông tin mô phỏng chưa đủ để tạo QR.</p>}
      {canPay && showQr && <LiveQr key={qrUrl} url={qrUrl} reference={reference} />}
    </div>
    {payable && !connected && <p className="history-note">Đang chờ đồng bộ với Server. Tải lại trạng thái trước khi thao tác.</p>}
    {payable && connected && !demo && !canPay && <p className="notice notice-warning">VietQR chưa khả dụng. Liên hệ Admin để đối chiếu trước khi chuyển tiền.</p>}
    {canPay && showQr && <p className="history-note">Quét VietQR bằng ứng dụng ngân hàng. Kiểm tra đúng người nhận, số tiền và nội dung chuyển khoản trước khi xác nhận giao dịch.</p>}
  </section>;
}

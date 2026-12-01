import { useEffect, useRef, useState } from 'react';
import { api, money } from './auth.js';
import { remainingSeconds } from './sessionTime.js';
import { Feedback } from './Feedback.jsx';
import { methodLabel } from './OrderPayment.jsx';
import { BankTransferDetails, isVietQrImageUrl } from './BankTransferDetails.jsx';
import { Icon } from './Workspace.jsx';

const labels = { pending: 'Chờ Admin xác nhận', confirmed: 'Admin đã xác nhận thủ công', cancelled: 'Đã hủy', expired: 'Yêu cầu hết hạn' };
const date = value => new Date(value).toLocaleString('vi-VN');
const liveTransfer = row => row.paymentMode === 'live' && row.paymentMethod !== 'cash';
function extensionLabel(row) {
  if (liveTransfer(row)) {
    if (row.status === 'pending') return row.transferReportedAt ? 'Chờ đối chiếu' : 'Chờ xác nhận thanh toán';
    if (row.status === 'confirmed') return 'Đã xác nhận thanh toán';
  }
  return labels[row.status];
}
function PaymentDetails({ row, connected, showQr }) {
  const payable = row.status === 'pending' && !!row.currentMachineId;
  return <div className="extension-payment">
    <strong>{row.packageName} · +{row.durationMinutes} phút · {money(row.amountVnd)}</strong>
    <p>Phương thức <strong>{methodLabel(row.paymentMethod)}</strong></p>
    {row.paymentMethod === 'cash' ? <>
      <p>Mã yêu cầu <code>{row.transferReference}</code></p>
      {payable && <p className="notice">{row.paymentMode === 'demo' ? 'DEMO · Admin mô phỏng xác nhận tiền mặt.' : 'Thanh toán tiền mặt cho Admin để xác nhận cộng giờ.'}</p>}
    </> : <BankTransferDetails mode={row.paymentMode} amount={row.amountVnd} reference={row.transferReference}
      bankName={row.bankName} accountNumber={row.accountNumber} accountName={row.accountName}
      qrUrl={row.qrUrl} payable={payable && !row.transferReportedAt} connected={connected} showQr={showQr} transactionId={row.extensionId} />}
    <small>Tạo: {date(row.createdAt)} · Hạn yêu cầu: {date(row.expiresAt)}</small>
  </div>;
}

// Presentation only: the newest result remains visible after Admin confirmation.
export function ExtensionRecords({ rows, admin, loading, before, connected, more, createdId, createdHeading, busy, onReport }) {
  const renderRow = row => <li key={row.extensionId}><div className="section-heading"><strong ref={row.extensionId === createdId ? createdHeading : undefined} tabIndex={row.extensionId === createdId ? -1 : undefined}>Gia hạn #{row.extensionId}{admin && ` · ${row.username}`}</strong><span className={`order-status ${row.status}`}>{extensionLabel(row)}{row.paymentMode === 'demo' ? ' · DEMO' : ''}</span></div>
      <p className="renewal-record-summary">{row.packageName} · +{row.durationMinutes} phút · {money(row.amountVnd)} · {methodLabel(row.paymentMethod)}</p>
      <details className="renewal-record-details"><summary>{row.status === 'pending' && row.paymentMethod !== 'cash' ? 'Xem QR và hướng dẫn thanh toán' : 'Chi tiết yêu cầu'}</summary>
      <PaymentDetails row={row} connected={connected} showQr={!admin} />
      {liveTransfer(row) && row.status === 'pending' && (row.transferReportedAt
        ? <p className="history-note" role="status">Đã báo Admin đối chiếu. Thời lượng được cộng sau khi Admin xác nhận.</p>
        : !admin && row.currentMachineId && <button type="button" disabled={busy || !connected || !isVietQrImageUrl(row.qrUrl)}
          onClick={() => onReport(row)}>Tôi đã chuyển khoản #{row.extensionId}</button>)}
      <p className="history-note">Máy hiện tại: {row.currentMachineId || 'Phiên đã kết thúc/hết hạn; nếu đã chuyển tiền cần liên hệ Admin để xử lý thủ công.'}</p>
      {row.status === 'confirmed' && <p>Đã cộng {row.durationMinutes} phút · Deadline {date(row.originalSessionDeadline)} → {date(row.newSessionDeadline)}<br /><small>Admin #{row.confirmedBy} · {date(row.appliedAt)} · Xác nhận thủ công{row.paymentMode === 'demo' ? ', chỉ mô phỏng' : ', không xác minh bởi ngân hàng'}</small></p>}
      {row.cancellationReason && <p>Lý do hủy: {row.cancellationReason}</p>}
      {row.status === 'expired' && <p className="history-note">Không tự cộng giờ. Nếu đã chuyển tiền, liên hệ Admin để xử lý thủ công.</p>}
      </details>
    </li>;
  const current = admin ? [] : rows.filter((row, index) => index === 0 || row.status === 'pending');
  const history = admin ? rows : rows.filter((row, index) => index !== 0 && row.status !== 'pending');
  return <>
    {current.length > 0 && <section className="renewal-current" aria-label="Trạng thái gia hạn gần nhất"><h3>Yêu cầu gần nhất & đang chờ</h3><ol className="order-list">{current.map(renderRow)}</ol></section>}
    <details className="renewal-history"><summary>{admin ? 'Lịch sử gia hạn' : 'Gia hạn trước đó'}</summary>
      {!history.length && <p className="history-note">{loading ? 'Đang tải…' : 'Chưa có gia hạn trước đó trong trang này.'}</p>}
      <ol className="order-list">{history.map(renderRow)}</ol>
      {before && <button className="text-button" disabled={loading || !connected} onClick={() => more()}>Gia hạn cũ hơn</button>}
    </details>
  </>;
}

export function ExtensionPanel({ auth, connection, session, clock, displaySession, displayClock, refreshing=false, sessionRevision, command, subscribeExtensions, request }) {
  const admin = auth.user.role === 'admin', connected = connection.status === 'ready', transportConnected = connection.transportConnected;
  const [packages, setPackages] = useState([]), [packageId, setPackageId] = useState(''), [payment, setPayment] = useState(null);
  const [rows, setRows] = useState([]), [before, setBefore] = useState(null), [pendingRows, setPendingRows] = useState([]), [pendingBefore, setPendingBefore] = useState(null);
  const [refresh, setRefresh] = useState(0), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [selected, setSelected] = useState(null), [checked, setChecked] = useState(false), [reason, setReason] = useState('');
  const [method,setMethod]=useState('bank_transfer'),[review,setReview]=useState(false);
  const reviewRef = useRef(null);
  const [createdId, setCreatedId] = useState(null), createdHeading = useRef(null);
  const confirmationRef=useRef(null);
  const requestedHeading = useRef(null);
  const [requested, setRequested] = useState(null), [requestError, setRequestError] = useState('');
  const alive = useRef(false), generation = useRef(0), draft = useRef(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(()=>{if(selected)confirmationRef.current?.focus();},[selected]);
  useEffect(() => { if (createdId) createdHeading.current?.focus(); }, [createdId]);
  useEffect(() => { if (review) reviewRef.current?.focus(); }, [review]);
  useEffect(() => subscribeExtensions(() => setRefresh(value => value + 1)), [subscribeExtensions]);
  useEffect(() => {
    if (!request?.id || !transportConnected) return;
    const controller = new AbortController();
    api(`/api/extensions/${request.id}`, { token: auth.token, signal: controller.signal }).then(({ extension }) => {
      if (!controller.signal.aborted) { setRequested(extension); setRequestError(''); }
    }).catch(cause => {
      if (!controller.signal.aborted) setRequestError(cause.code === 'EXTENSION_NOT_FOUND' ? 'Yêu cầu không còn khả dụng hoặc tài khoản này không có quyền xem.' : 'Chưa mở được yêu cầu. Chọn Làm mới gia hạn để thử lại.');
    });
    return () => controller.abort();
  }, [auth.token, request, transportConnected, refresh]);
  useEffect(() => { if (request) requestedHeading.current?.focus(); }, [request]);
  useEffect(() => {
    let cancelled = false; generation.current += 1;
    if (!transportConnected) return;
    setLoading(true);
    Promise.all([api('/api/extensions', { token: auth.token }), api('/api/extensions/config', { token: auth.token }), admin ? api('/api/extensions?status=pending', { token: auth.token }) : api('/api/packages', { token: auth.token })])
      .then(([history, config, data]) => {
        if (cancelled) return;
        setRows(history.extensions); setBefore(history.nextBefore); setPayment(config.payment);
        if (admin) { setPendingRows(data.extensions); setPendingBefore(data.nextBefore); }
        else { setPackages(data.packages); setPackageId(previous => data.packages.some(pack => pack.packageId === previous) ? previous : (data.packages[0]?.packageId || '')); }
      }).catch(() => { if (!cancelled) setError('Không tải được yêu cầu gia hạn.'); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [transportConnected, auth.token, admin, refresh, sessionRevision]);
  async function more(pendingList = false) {
    const current = generation.current;
    setLoading(true);
    try {
      const page = await api(`/api/extensions?before=${pendingList ? pendingBefore : before}${pendingList ? '&status=pending' : ''}`, { token: auth.token });
      if (!alive.current || current !== generation.current) return;
      const merge = previous => [...new Map([...previous, ...page.extensions].map(row => [row.extensionId, row])).values()];
      if (pendingList) { setPendingRows(merge); setPendingBefore(page.nextBefore); } else { setRows(merge); setBefore(page.nextBefore); }
    } catch { if (alive.current) setError('Không tải được trang gia hạn tiếp theo.'); }
    finally { if (alive.current) setLoading(false); }
  }
  async function create(event) {
    event.preventDefault(); if (busy || !connected) return;
    if(!review){setReview(true);return;}
    if (draft.current?.packageId !== packageId || draft.current?.paymentMethod !== method) draft.current = { packageId, paymentMethod:method, requestId: crypto.randomUUID() };
    setBusy(true); setError(''); setNotice('');
    try {
      const row = await command('extension:create', draft.current);
      if (alive.current) {
        setRows(previous => [row, ...previous.filter(item => item.extensionId !== row.extensionId)]);
        setCreatedId(row.extensionId);
        setNotice(`Đã lưu yêu cầu #${row.extensionId}. Xem trạng thái hiện tại bên dưới.`);
        draft.current = null; setReview(false); setRefresh(value => value + 1);
      }
    } catch (cause) { if (alive.current) { setError(cause.message); setRefresh(value => value + 1); } }
    finally { if (alive.current) setBusy(false); }
  }
  async function change(confirming) {
    if (busy || !connected || !selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const row = await command(confirming ? 'extension:confirm' : 'extension:cancel', { extensionId: selected.extensionId, ...(confirming ? { paymentChecked: checked } : { reason: reason.trim() }) });
      if (alive.current) { setNotice(`Yêu cầu #${row.extensionId}: ${labels[row.status]}${row.paymentMode === 'demo' ? ' (DEMO)' : ''}.`); setSelected(null); setRefresh(value => value + 1); }
    } catch (cause) { if (alive.current) { setError(cause.message); setRefresh(value => value + 1); } }
    finally { if (alive.current) setBusy(false); }
  }
  async function report(row) {
    if (busy || !connected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await command('extension:report-transfer', { extensionId: row.extensionId });
      if (alive.current) setNotice(`Đã báo chuyển khoản yêu cầu #${row.extensionId}. Chờ Admin đối chiếu.`);
    } catch (cause) {
      if (alive.current) setError(cause.message);
    } finally {
      if (alive.current) { setRefresh(value => value + 1); setBusy(false); }
    }
  }
  const active = connected && clock && session?.status === 'active' && remainingSeconds(session, clock, performance.now()) > 0;
  const packageChoice = packages.find(pack => pack.packageId === packageId);
  const visibleSession = refreshing ? displaySession : session;
  return <section className={`order-panel extension-panel${admin ? '' : ' client-renewal'}`} aria-label={admin ? 'Quản lý gia hạn' : 'Gia hạn thời gian'}>
    <div className={admin ? 'section-heading' : 'client-section-intro'}>
      {admin ? <h2>Yêu cầu gia hạn thời gian</h2> : <div><h1>Gia hạn thời gian</h1><p>Chọn gói và phương thức thanh toán. Admin xác nhận trước khi cộng giờ.</p></div>}
      <button className="text-button" disabled={!connected || loading} onClick={() => setRefresh(value => value + 1)}>Làm mới gia hạn</button>
    </div>
    {request && <section className="extension-confirm" aria-labelledby="requested-extension">
      <h3 id="requested-extension" tabIndex={-1} ref={requestedHeading}>Chi tiết gia hạn #{request.id}</h3>
      {requestError && <p role="alert">{requestError}</p>}
      {requested?.extensionId === request.id ? <>
        <p>{extensionLabel(requested)} · {requested.packageName} · {money(requested.amountVnd)}</p>
        {requested.cancellationReason && <p>Lý do hủy: {requested.cancellationReason}</p>}
        <PaymentDetails row={requested} connected={connected} showQr={!admin} />
        {admin && requested.status === 'pending' && <button type="button" disabled={busy || !connected} onClick={() => {
          setSelected(requested); setChecked(false); setReason('');
        }}>Mở xác nhận gia hạn #{requested.extensionId}</button>}
      </> : !requestError && <p role="status">{transportConnected ? 'Đang tải yêu cầu…' : 'Đang chờ kết nối.'}</p>}
    </section>}
    {admin && <p className="history-note">Thời gian được cộng vào phiên sau khi Admin xác nhận.</p>}
    {payment && <p className={payment.mode === 'error' ? 'session-error' : 'notice'} role={payment.mode === 'error' ? 'alert' : undefined}>{payment.message}</p>}
    {!admin && <form className="renewal-flow" onSubmit={create}>
      <fieldset disabled={busy || !connected} className="renewal-packages">
        <legend>Gói gia hạn</legend>
        <div className="renewal-choices">{packages.map(pack => <label className="renewal-option" key={pack.packageId}>
          <input type="radio" name="renewal-package" value={pack.packageId} checked={packageId === pack.packageId}
            onChange={() => { setPackageId(pack.packageId); setReview(false); }} />
          <span className="renewal-duration">+{pack.durationMinutes} <small>phút</small></span>
          <span className="renewal-package-name">{pack.name}</span>
          <strong>{money(pack.priceVnd)}</strong>
        </label>)}</div>
        {!packages.length && <p className="history-note" role="status">{loading ? 'Đang tải gói…' : 'Chưa có gói gia hạn khả dụng.'}</p>}
      </fieldset>
      <fieldset disabled={busy || !connected} className="renewal-method"><legend>Phương thức thanh toán</legend>
        {[['cash','Tiền mặt','finance'],['bank_transfer','Chuyển khoản','transfer']].map(([id,label,icon])=><label key={id}>
          <input type="radio" name="renewal-method" value={id} checked={method===id} onChange={()=>{setMethod(id);setReview(false);}} />
          <Icon name={icon} size={18} />{label}
        </label>)}
      </fieldset>
      <aside className="renewal-checkout" aria-label="Tóm tắt gia hạn">
        <h2>Yêu cầu của bạn</h2>
        <div className="renewal-context">
          <Icon name="sessions" size={18} />
          <div><strong>{(connected || refreshing) && visibleSession ? `Phiên #${visibleSession.sessionId} · ${visibleSession.machineId}` : 'Chưa có phiên để gia hạn'}</strong>
            <small>{refreshing ? 'Đang xác minh lại phiên' : !connected ? 'Thao tác đang khóa trong khi đồng bộ.' : active ? `Hạn phiên ${date(session.expiresAt)}` : 'Cần phiên còn thời gian và kết nối máy chủ.'}</small>
          </div>
        </div>
        {packageChoice && <div className="renewal-total"><span>+{packageChoice.durationMinutes} phút <small>{methodLabel(method)}</small></span><strong>{money(packageChoice.priceVnd)}</strong></div>}
        {review && <div className="cart-review" role="group" tabIndex={-1} ref={reviewRef} aria-label="Xem lại yêu cầu gia hạn">
          <strong>Xác nhận lựa chọn</strong><p>Chưa thu tiền và chưa cộng giờ. Admin phải xác nhận yêu cầu.</p>
          <button type="button" className="text-button" onClick={()=>setReview(false)}>Chỉnh lại yêu cầu</button>
        </div>}
        <button className="primary-button" disabled={busy || !active || !packageId || !payment || payment.mode === 'error'}>
          {busy ? 'Đang gửi…' : review ? 'Gửi yêu cầu gia hạn' : 'Xem lại yêu cầu'}
        </button>
      </aside>
    </form>}
    {error && <p className="session-error" role="alert">{error}</p>}{notice && <Feedback text={notice} onDismiss={()=>setNotice('')}/>}
    {admin && <><h3>Đang chờ xác nhận ({pendingRows.length}{pendingBefore ? '+' : ''})</h3><ol className="order-list">{pendingRows.map(row => <li key={row.extensionId}><strong>#{row.extensionId} · {row.username} · Phiên #{row.sessionId}</strong><p>{row.packageName} · +{row.durationMinutes} phút · {money(row.amountVnd)} · {row.currentMachineId || 'Phiên đã kết thúc/hết hạn; cần xử lý thủ công'}</p><code>{row.transferReference}</code>{row.transferReportedAt && <p className="notice notice-warning">Customer báo chuyển khoản · Chờ đối chiếu</p>}<p><button disabled={busy || !connected} onClick={() => { setSelected(row); setChecked(false); setReason(''); }}>Xử lý gia hạn #{row.extensionId}</button></p></li>)}</ol>{!pendingRows.length && <p className="history-note">Không có yêu cầu chờ xác nhận.</p>}{pendingBefore && <button disabled={loading || !connected} onClick={() => more(true)}>Yêu cầu chờ tiếp theo</button>}</>}
    {selected && <div ref={confirmationRef} tabIndex={-1} onKeyDown={e=>{if(e.key==='Escape'&&!busy)setSelected(null);}} className="extension-confirm" role="dialog" aria-modal="false" aria-label={`Xác nhận gia hạn ${selected.extensionId}`}>
      <h3>Xác nhận yêu cầu #{selected.extensionId} · {selected.username}</h3><p>Phiên #{selected.sessionId} · {selected.currentMachineId || 'Cần kiểm tra trạng thái phiên'}</p><PaymentDetails row={selected} connected={connected} showQr={false} />
      <label className="extension-checkbox"><input type="checkbox" checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />{selected.paymentMode === 'demo' ? 'Tôi xác nhận mô phỏng DEMO, không có tiền thật.' : selected.paymentMethod==='cash'?'Tôi đã nhận đủ tiền mặt cho đúng yêu cầu này.':'Tôi đã đối chiếu nhận đủ tiền, đúng mã tham chiếu bằng công cụ ngân hàng bên ngoài.'}</label>
      <button className="primary-button" disabled={busy || !connected || !checked || !selected.currentMachineId ||
        (liveTransfer(selected) && !isVietQrImageUrl(selected.qrUrl))} onClick={() => change(true)}>Xác nhận và cộng giờ #{selected.extensionId}</button>
      <label>Lý do hủy <input maxLength={200} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /></label><button disabled={busy || !connected || !reason.trim()} onClick={() => change(false)}>Hủy yêu cầu #{selected.extensionId}</button><button disabled={busy} onClick={() => setSelected(null)}>Đóng xác nhận</button>
    </div>}
    <ExtensionRecords rows={rows} admin={admin} loading={loading} before={before} connected={connected} more={more} createdId={createdId} createdHeading={createdHeading} busy={busy} onReport={report} />
  </section>;
}

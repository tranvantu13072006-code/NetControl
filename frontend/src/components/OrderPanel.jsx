import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, money } from './auth.js';
import { remainingSeconds } from './sessionTime.js';
import { Feedback } from './Feedback.jsx';
import { OrderPayment, OrderTransferDetails, methodLabel, orderPaymentLabel, paymentLabels, transferReportReceipt } from './OrderPayment.jsx';
import { ClientOrders, fulfillmentLabels as labels, hasOrderQr } from './ClientOrders.jsx';

const queues={pending:'Chờ tiếp nhận',transfers:'Chờ đối chiếu',preparing:'Đang chuẩn bị',all:'Tất cả đơn'};
const today=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10);
export function DeliveryConfirmation({ order, busy, connected, error, onClose, onConfirm }) {
 const ref = useRef(null);
 useEffect(() => {
  const dialog = ref.current;
  dialog.showModal();
  return () => { if (dialog.open) dialog.close(); };
 }, []);
 return <dialog ref={ref} className="ops-delivery-dialog" aria-labelledby="delivery-title" onCancel={event=>{event.preventDefault();if(!busy)onClose();}}>
  <h3 id="delivery-title">Xác nhận đã giao đơn #{order.orderId}</h3>
  <p>{order.username} · {order.currentMachineId || `Đặt tại ${order.machineAtOrder}`}</p>
  <p>Xác nhận khi khách đã nhận món. Trạng thái thu tiền được xử lý riêng.</p>
  {error && <p className="session-error" role="alert">{error}</p>}
  <div className="order-actions"><button type="button" autoFocus disabled={busy} onClick={onClose}>Quay lại</button>
  <button type="button" className="primary-button" disabled={busy || !connected} onClick={onConfirm}>{busy ? 'Đang lưu…' : 'Xác nhận đã giao'}</button></div>
 </dialog>;
}

export function OrderPanel({auth,connection,session,clock,sessionRevision,command,subscribeOrders,orderRequest,counts,customers=[],visible=true}){
 const admin=auth.user.role==='admin',connected=connection.status==='ready',transportConnected=connection.transportConnected;
 const active=connected&&clock&&session?.status==='active'&&remainingSeconds(session,clock,performance.now())>0;
 const [orders,setOrders]=useState([]),[before,setBefore]=useState(null),[summary,setSummary]=useState(null);
 const [date,setDate]=useState(today),[allDates,setAllDates]=useState(false),[status,setStatus]=useState(''),[payStatus,setPayStatus]=useState(''),[methodFilter,setMethodFilter]=useState(''),[customerFilter,setCustomerFilter]=useState('');
 const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [cancelId,setCancelId]=useState(null),[reason,setReason]=useState(''),[confirmation,setConfirmation]=useState(null),[checked,setChecked]=useState(false),[confirmMethod,setConfirmMethod]=useState('');
 const [checkout, setCheckout] = useState(null), [checkoutId, setCheckoutId] = useState(null), [checkoutError, setCheckoutError] = useState('');
 const [detailView, setDetailView] = useState('details'), [latestId, setLatestId] = useState(null);
 const [detailVerified, setDetailVerified] = useState(false);
 const [queueView, setQueueView] = useState(admin ? 'pending' : 'all');
 const [showStats, setShowStats] = useState(false), [statsDate, setStatsDate] = useState(today);
 const [delivery, setDelivery] = useState(null);
 const checkoutHeading = useRef(null), listHeading = useRef(null), detailTrigger = useRef(null);
 const restoreFocus = useRef(null), actionInFlight = useRef(false);
 const alive=useRef(false),generation=useRef(0),confirmationHeading=useRef(null);
 const query=new URLSearchParams(queueView !== 'all' ? {queue:queueView} : { ...(admin&&!allDates?{date}:{}),...(status?{status}:{}),...(payStatus?{paymentStatus:payStatus}:{}),...(methodFilter?{paymentMethod:methodFilter}:{}),...(admin&&customerFilter?{customerId:customerFilter}:{}) }).toString();
 const listEnabled = !admin || visible;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{
  if (!orderRequest) return;
  setConfirmation(null);setCancelId(null);setCheckoutError('');
  const id = orderRequest.orderId ?? orderRequest.id;
  if (id) {
   setCheckout(null); setDetailVerified(false); setDetailView(orderRequest.payment ? 'payment' : 'details');
   if (admin && orderRequest.payment) setQueueView('transfers');
   setCheckoutId(id);setRefresh(value=>value+1);
  }
  else {setQueueView(orderRequest.view);setCheckoutId(null);listHeading.current?.focus();}
 },[admin, orderRequest]);
 useEffect(()=>subscribeOrders(()=>setRefresh(v=>v+1)),[subscribeOrders]);
 useEffect(()=>{if(confirmation)confirmationHeading.current?.focus();},[confirmation]);
 useEffect(() => { if (visible && checkoutId) checkoutHeading.current?.focus(); }, [checkoutId, visible, orderRequest]);
 useLayoutEffect(() => {
  if (checkoutId || !restoreFocus.current) return;
  const target = restoreFocus.current.trigger;
  restoreFocus.current = null;
  (target?.isConnected && target.getClientRects().length ? target : listHeading.current)?.focus();
 }, [checkoutId]);
 useEffect(() => {
  if (!transportConnected) { setDetailVerified(false); return; }
  if (!visible || !checkoutId) return;
  let cancelled = false;
  api('/api/orders/' + checkoutId, { token: auth.token })
   .then(({ order }) => {
    if (!cancelled) { setCheckout(order); setCheckoutError(''); setDetailVerified(true); }
   })
   .catch(cause => {
    if (cancelled) return;
    if (cause.code === 'UNAUTHENTICATED') auth.clear?.();
    else setCheckoutError(cause.code === 'ORDER_NOT_FOUND' ? 'Đơn không còn khả dụng hoặc tài khoản này không có quyền xem.' : admin ? 'Chưa tải được chi tiết mới nhất. Hãy chọn Làm mới đơn.' : 'Chưa tải được chi tiết mới nhất. Đóng và mở lại đơn để thử lại.');
   });
  return () => { cancelled = true; };
 }, [admin, visible, checkoutId, transportConnected, auth.token, auth.clear, refresh]);
 useEffect(()=>{
  let cancelled=false;generation.current++;
  if(!listEnabled||!transportConnected)return;
  setLoading(true);setError('');
  api('/api/orders?'+query,{token:auth.token})
   .then(history=>{if(!cancelled){setOrders(history.orders);setBefore(history.nextBefore);}})
   .catch(()=>{if(!cancelled){setOrders([]);setBefore(null);setError('Chưa tải được đơn. Kết nối lại và bấm làm mới.');}})
   .finally(()=>{if(!cancelled)setLoading(false);});
  return()=>{cancelled=true;};
 },[auth.token,listEnabled,transportConnected,query,refresh,sessionRevision]);
 useEffect(()=>{
  if(!admin||!visible||!transportConnected||!showStats)return;
  let cancelled=false;
  setSummary(null);
  api('/api/admin/orders/summary?date='+statsDate,{token:auth.token})
   .then(stats=>{if(!cancelled)setSummary(stats);}).catch(()=>{if(!cancelled)setSummary(null);});
  return()=>{cancelled=true;};
 },[admin,visible,transportConnected,showStats,auth.token,statsDate,refresh]);
 async function more(){const current=generation.current;setLoading(true);try{const page=await api('/api/orders?'+query+'&before='+before,{token:auth.token});if(!alive.current||generation.current!==current)return;setOrders(previous=>[...new Map([...previous,...page.orders].map(row=>[row.orderId,row])).values()]);setBefore(page.nextBefore);}catch{if(alive.current&&generation.current===current)setError('Chưa tải được trang đơn tiếp theo.');}finally{if(alive.current&&generation.current===current)setLoading(false);}}
 async function action(event,payload,message){
  if(actionInFlight.current||!connected)return;actionInFlight.current=true;setBusy(true);setError('');setNotice('');
  try{const saved=await command(event,payload);if(alive.current){setCheckout(previous=>previous?.orderId===saved.orderId?saved:previous);setNotice(message(saved));setCancelId(null);setReason('');setConfirmation(null);setDelivery(null);setRefresh(v=>v+1);}}
  catch(cause){if(alive.current){setError(cause.message+' Kiểm tra trạng thái mới nhất trước khi thử lại cùng đơn.');setRefresh(v=>v+1);}}
  finally{actionInFlight.current=false;if(alive.current)setBusy(false);}
 }
 const change=(order,status)=>action('order:update',{orderId:order.orderId,expectedStatus:order.status,status,...(status==='cancelled'?{reason:reason.trim()}:{})},saved=>`Đơn #${saved.orderId}: ${labels[saved.status]}. ${orderPaymentLabel(saved)}.`);
 function openConfirm(order,type){setConfirmation({order,type});setChecked(false);setConfirmMethod(order.paymentMethod||'');}
 const confirm=()=>confirmation.type==='report'?action('order:report-transfer',{orderId:confirmation.order.orderId},transferReportReceipt):action('order:confirm-payment',{orderId:confirmation.order.orderId,paymentMethod:confirmMethod,paymentChecked:checked},saved=>`Đơn #${saved.orderId} · ${orderPaymentLabel(saved)}.`);
 const metrics=summary?[['Số đơn đặt',summary.orderCount],['Giá trị đơn hợp lệ',money(summary.validVnd)],['Tổng xác nhận gồm DEMO',money(summary.receivedVnd)],['Chưa ghi nhận thu',money(summary.outstandingVnd)],['Chờ đối chiếu CK',summary.pendingTransfers],['Giá trị xác nhận của đơn hủy',money(summary.cancelledPaidVnd)]]:[];
 const report = confirmation?.type === 'report';
 const demo = confirmation?.order.paymentMode === 'demo';
 const atCheckout = !!confirmation && confirmation.order.orderId === checkoutId;
 const dialog = confirmation && <div className="payment-confirmation" role="group" aria-label="Xác nhận thanh toán đơn">
  <h3 ref={confirmationHeading} tabIndex={-1}>{report ? 'Báo chuyển khoản' : demo ? 'Xác nhận mô phỏng' : 'Xác nhận đã nhận tiền'} · Đơn #{confirmation.order.orderId}</h3>
  <p>Customer <strong>{confirmation.order.username}</strong> · Tổng <strong>{money(confirmation.order.totalVnd)}</strong></p>
  {confirmation.order.paymentMethod ? <p>{methodLabel(confirmation.order.paymentMethod)}</p> :
    <label>Phương thức thực tế<select value={confirmMethod} onChange={e=>{setConfirmMethod(e.target.value);setChecked(false);}}>
      <option value="">Chọn phương thức đã nhận</option><option value="cash">Tiền mặt</option><option value="bank_transfer">Chuyển khoản</option>
    </select></label>}
  {!report && confirmation.order.paymentMethod === 'bank_transfer' && <OrderTransferDetails order={confirmation.order} connected={connected} showQr={false} />}
  {report ? <p className="notice notice-warning">{demo ? 'Gửi thông báo mô phỏng để Admin xác nhận trong DEMO.' : 'Sau khi gửi thông báo, đơn sẽ chờ Admin đối chiếu.'}</p> :
    <label className="payment-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/>
      {demo ? 'Tôi xác nhận mô phỏng DEMO. Không có tiền thật.' : confirmMethod==='cash' ? 'Tôi đã nhận đủ tiền mặt cho đúng đơn này.' : 'Tôi đã đối chiếu số tiền và mã tham chiếu với giao dịch nhận được trong ứng dụng ngân hàng.'}
    </label>}
  <div className="order-actions"><button className="primary-button" disabled={busy || !connected || (!admin && !detailVerified) || (atCheckout && !!checkoutError) || (!report && (!checked || !confirmMethod))} onClick={confirm}>
    {report ? (demo ? 'Gửi thông báo DEMO' : 'Báo đã chuyển khoản') : (demo ? 'Xác nhận DEMO' : 'Xác nhận đã thu tiền')}
  </button><button disabled={busy} onClick={()=>setConfirmation(null)}>Đóng xác nhận</button></div>
 </div>;
 const stats = admin && <details className="order-summary" open={showStats} onToggle={event=>setShowStats(event.currentTarget.open)}><summary>Thống kê tiền món</summary><div className="section-heading"><h3>Tiền món theo ngày đặt đơn</h3><label>Ngày thống kê<input type="date" aria-label="Ngày thống kê" min="2020-01-01" max="2099-12-31" value={statsDate} onChange={e=>setStatsDate(e.target.value||today())}/></label></div>
 <p className="history-note">Phạm vi: đơn được tạo ngày {statsDate}, múi giờ Việt Nam (UTC+7). Tổng từ Backend, không giới hạn 50 đơn. Đây không phải dòng tiền thu theo ngày thanh toán, không gồm gói giờ/gia hạn.</p>
 <div className="order-metrics">{metrics.map(([label,value],index)=><div className={'order-metric metric-'+index} key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
 {summary?.demoConfirmedVnd > 0 && <p className="history-note">Trong tổng xác nhận có {money(summary.demoConfirmedVnd)} mô phỏng DEMO.</p>}
 {!summary&&<p className="history-note">{loading?'Đang tính thống kê…':'Chưa xác minh được thống kê.'}</p>}
 <p className="history-note">Số đơn gồm đơn hủy. Giá trị hợp lệ/chưa thu loại đơn hủy; đã thu vẫn giữ tiền xác nhận của đơn hủy, không giả định hoàn tiền. Đơn cũ chưa có bằng chứng thu vẫn được ghi nhận chưa thu.</p></details>;
 const detail = checkout?.orderId === checkoutId ? checkout : null;
 function closeDetail() {
  if (atCheckout) setConfirmation(null);
  setCancelId(null); setCheckoutId(null); setCheckout(null); setCheckoutError(''); setDetailVerified(false);
  restoreFocus.current = { trigger: detailTrigger.current };
  detailTrigger.current = null;
 }
 function openClientDetail(id, view, trigger) {
  detailTrigger.current = trigger; setDetailView(view); setCheckout(null); setCheckoutId(id); setCheckoutError(''); setDetailVerified(false); setConfirmation(null);
 }
 function createClientOrder(order, estimate) {
  setLatestId(order.orderId);
  setOrders(previous => [order, ...previous.filter(item => item.orderId !== order.orderId)]);
  setStatus(''); setPayStatus(''); setMethodFilter('');
  if (hasOrderQr(order)) {
   openClientDetail(order.orderId, 'payment', null);
   setCheckout(order); setDetailVerified(true);
  } else requestAnimationFrame(() => listHeading.current?.focus());
  setNotice(`Đã lưu đơn #${order.orderId}.${order.totalVnd !== estimate ? ` Server chốt ${money(order.totalVnd)} thay cho ước tính ${money(estimate)}.` : ''}`);
  setRefresh(value => value + 1);
 }
 if (!admin) return <ClientOrders auth={auth} connected={connected} transportConnected={transportConnected} active={!!active} command={command}
  orders={orders} before={before} loading={loading} error={error} notice={notice} onDismissNotice={() => setNotice('')}
  onCreated={createClientOrder} onRefresh={() => setRefresh(value => value + 1)} onMore={more}
  filters={{ status, payStatus, methodFilter }} onFilter={(key, value) => ({ status: setStatus, payStatus: setPayStatus, methodFilter: setMethodFilter })[key](value)}
  detail={detail} detailId={checkoutId} detailError={checkoutError} detailView={detailView} detailVerified={detailVerified} onOpen={openClientDetail}
  onView={setDetailView} onClose={closeDetail} onReport={row => openConfirm(row, 'report')} confirmation={atCheckout ? dialog : null}
  busy={busy} visible={visible} latestId={latestId} listHeading={listHeading} />;
 const renderOrder = (order, inDetail = false) => <li key={order.orderId}><div className="order-card-top"><div><strong>Đơn #{order.orderId}{admin&&` · ${order.username}`}</strong><small>{new Date(order.createdAt).toLocaleString('vi-VN')} · Phiên #{order.sessionId}</small></div><span className={`order-status ${order.status}`}>{labels[order.status]}</span></div>
 <p className="history-note">Máy đặt: <strong>{order.machineAtOrder}</strong> · Hiện tại: {order.currentMachineId||'Phiên đã kết thúc/hết hạn; cần liên hệ Customer trước khi giao.'}</p>
 {inDetail ? <ul className="order-lines">{order.items.map(item=><li key={item.productId}><span>{item.name} × {item.quantity}<small>{money(item.unitPriceVnd)}/món</small></span><strong>{money(item.lineTotalVnd)}</strong></li>)}</ul> :
 <p className="history-note">{order.items[0] ? `${order.items[0].name} × ${order.items[0].quantity}` : 'Chưa có dòng món'}{order.items.length > 1 ? ` · +${order.items.length - 1} món` : ''} <button type="button" className="text-button" onClick={()=>{setCheckoutId(order.orderId);setCheckoutError('');}}>Chi tiết đơn #{order.orderId}</button></p>}
 <p className="order-total">Tổng tiền món <strong>{money(order.totalVnd)}</strong></p>
 {order.cancellationReason&&<p className="history-note">Lý do hủy: {order.cancellationReason}</p>}
 {admin&&['pending','accepted'].includes(order.status)&&<div className="order-fulfillment"><small>Giao món</small><div className="order-actions">{order.status==='pending'&&<button disabled={!connected||busy||(inDetail&&!!checkoutError)} onClick={()=>change(order,'accepted')}>Xác nhận đơn #{order.orderId}</button>}{order.status==='accepted'&&<button disabled={!connected||busy||(inDetail&&!!checkoutError)} onClick={()=>{setError('');setDelivery(order);}}>Đã giao đơn #{order.orderId}</button>}<button disabled={!connected||busy||(inDetail&&!!checkoutError)} onClick={()=>{setCancelId(order.orderId);setReason('');}}>Hủy đơn #{order.orderId}</button>
 {cancelId===order.orderId&&<div>{order.paymentStatus==='paid'&&<p className="notice notice-warning">Đơn đã có tiền xác nhận. Hủy không hoàn tiền; phải xử lý thủ công.</p>}<label>Lý do hủy<input aria-label={`Lý do hủy đơn ${order.orderId}`} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={!connected||busy||!reason.trim()||(inDetail&&!!checkoutError)} onClick={()=>change(order,'cancelled')}>Xác nhận hủy #{order.orderId}</button><button disabled={busy} onClick={()=>setCancelId(null)}>Bỏ hủy</button></div>}</div></div>}
 {!inDetail && order.orderId === checkoutId ? <p className="history-note">{orderPaymentLabel(order)} · <a href="#order-checkout-title">Xem chi tiết thanh toán</a></p> :
  <OrderPayment order={order} admin={admin} showTransfer={inDetail} connected={connected && (!inDetail || !checkoutError)} busy={busy} onConfirm={row=>openConfirm(row,'confirm')} onReport={row=>openConfirm(row,'report')}/>}
 </li>;
 return <section className="order-panel order-workspace" aria-label="Quản lý đơn món">
 <div className="section-heading"><h2>Đơn hàng & thu tiền món</h2><div className="order-heading-actions"><button type="button" className="text-button" disabled={loading||!connected} onClick={()=>setRefresh(v=>v+1)}>Làm mới đơn</button></div></div>
 {admin && <div className="order-queue-controls" role="group" aria-label="Hàng đợi đơn hàng">{Object.entries(queues).map(([key,label])=><button type="button" key={key} aria-pressed={queueView===key} onClick={()=>setQueueView(key)}>{label}{key!=='all' && <strong>{counts?.[key] ?? '—'}</strong>}</button>)}</div>}
 {error&&<p className="session-error" role="alert">{error}</p>}{notice&&<Feedback text={notice} onDismiss={()=>setNotice('')}/>}
 {delivery && visible && <DeliveryConfirmation order={delivery} busy={busy} connected={connected} error={error} onClose={()=>setDelivery(null)} onConfirm={()=>change(delivery,'delivered')} />}
 {checkoutId && <section className="order-checkout" aria-labelledby="order-checkout-title">
   <div className="section-heading"><h3 id="order-checkout-title" tabIndex={-1} ref={checkoutHeading}>Chi tiết đơn #{checkoutId}</h3>
     <button type="button" onClick={closeDetail}>Đóng chi tiết đơn</button></div>
   {checkoutError && <p className="session-error" role="alert">{checkoutError}</p>}
   {!detail && !checkoutError && <p role="status">{transportConnected ? 'Đang tải chi tiết đơn…' : 'Đang chờ kết nối để tải chi tiết đơn.'}</p>}
   {detail && <ol className="order-list">{renderOrder(detail,true)}</ol>}
   {atCheckout && dialog}
 </section>}
 <div className="section-heading order-list-heading"><h3 tabIndex={-1} ref={listHeading}>{queues[queueView]}</h3>{queueView==='all'&&<div className="order-date-controls"><label className="all-order-dates"><input type="checkbox" checked={allDates} onChange={e=>setAllDates(e.target.checked)}/>Danh sách mọi ngày</label>{!allDates && <label>Ngày đặt<input type="date" min="2020-01-01" max="2099-12-31" value={date} onChange={e=>setDate(e.target.value||today())}/></label>}</div>}</div>
 {queueView==='all' && <div className="order-filters">{admin&&<label>Customer<select aria-label="Lọc Customer" value={customerFilter} onChange={e=>setCustomerFilter(e.target.value)}><option value="">Mọi Customer</option>{customers.map(c=><option key={c.userId} value={c.userId}>{c.username}</option>)}</select></label>}<label>Tiến độ đơn<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Tất cả tiến độ</option>{Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>Trạng thái thu tiền<select value={payStatus} onChange={e=>setPayStatus(e.target.value)}><option value="">Tất cả thanh toán</option>{Object.entries(paymentLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>Phương thức<select value={methodFilter} onChange={e=>setMethodFilter(e.target.value)}><option value="">Tất cả phương thức</option><option value="cash">Tiền mặt</option><option value="bank_transfer">Chuyển khoản</option><option value="unknown">Chưa xác định · đơn cũ</option></select></label></div>}
 {loading&&<p className="history-note" role="status">Đang tải đơn…</p>}
 {!loading&&!error&&!orders.length&&<div className="empty-state">Chưa có đơn phù hợp với phạm vi/bộ lọc này.</div>}
 {!atCheckout && dialog}
 <ol className="order-list" aria-busy={loading}>{!loading && orders.filter(order=>!admin||order.orderId!==checkoutId).map(order=>renderOrder(order))}</ol>{before&&<button className="text-button" disabled={loading||!connected} onClick={more}>Đơn cũ hơn</button>}
 {stats}
 </section>;
}

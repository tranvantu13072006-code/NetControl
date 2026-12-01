import { useEffect, useId, useRef, useState } from 'react';
import { api, money } from './auth.js';
import { Icon } from './Workspace.jsx';
import './smart-support.css';

export const supportCaseLabels = {
  BOT_ACTIVE:'Hỗ trợ tự động sẵn sàng', WAITING_ADMIN:'Đang chờ nhân viên',
  ADMIN_ACTIVE:'Nhân viên đang hỗ trợ', RESOLVED:'Hội thoại đã giải quyết', CLOSED:'Hội thoại đã đóng',
};
export const incidentLabels = {
  OPEN:'Đã báo sự cố', ACKNOWLEDGED:'Đã tiếp nhận', INSPECTING:'Đang kiểm tra',
  RESOLVED:'Đã xử lý', DISMISSED:'Đã bác báo cáo',
};
const transferLabels = { PENDING:'Chờ duyệt', COMMITTED:'Đã chuyển', REJECTED:'Đã từ chối', FAILED:'Chuyển thất bại' };
const issueLabels = { LAG:'Giật / lag', INTERNET:'Kết nối mạng', PERIPHERAL:'Thiết bị ngoại vi', MESSAGE:'Tin nhắn', TRANSFER:'Đổi máy', ORDER:'Đơn hàng' };
const actionLabels = {
  REPORT_MACHINE_LAG:'Máy giật / lag', REQUEST_PC_CHANGE:'Đổi máy', CHECK_ORDER_STATUS:'Kiểm tra đơn',
  FOLLOW_UP_ORDER:'Nhắc đơn', CHECK_SESSION_TIME:'Thời gian còn lại', REQUEST_SESSION_EXTENSION:'Gia hạn phiên',
  REPORT_INTERNET_ISSUE:'Lỗi mạng', REPORT_PERIPHERAL_ISSUE:'Lỗi thiết bị', VIEW_MACHINE_PRICING:'Cấu hình máy',
  CHECK_PAYMENT_STATUS:'Thanh toán', FAQ:'Câu hỏi thường gặp', CONTACT_ADMIN:'Gặp nhân viên',
};
export const supportReplyTemplates = ['Đã tiếp nhận. Nhân viên sẽ kiểm tra máy.', 'Máy đích chưa đủ điều kiện chuyển phiên.',
  'Đơn hàng của bạn đang được xử lý.', 'Vui lòng xác nhận máy muốn chuyển.'];
const primaryActions = ['REPORT_MACHINE_LAG','REQUEST_PC_CHANGE','CHECK_SESSION_TIME','CHECK_ORDER_STATUS',
  'REQUEST_SESSION_EXTENSION','REPORT_INTERNET_ISSUE','REPORT_PERIPHERAL_ISSUE','CONTACT_ADMIN'];
const issueActions = new Set(['REPORT_MACHINE_LAG','REPORT_INTERNET_ISSUE','REPORT_PERIPHERAL_ISSUE']);
const sessionActions = new Set([...issueActions,'REQUEST_PC_CHANGE','REQUEST_SESSION_EXTENSION','SUBMIT_TRANSFER']);
const actionIcons = {
  REPORT_MACHINE_LAG:'zap', REPORT_INTERNET_ISSUE:'wifi', REPORT_PERIPHERAL_ISSUE:'peripheral',
  REQUEST_PC_CHANGE:'transfer', CHECK_SESSION_TIME:'sessions', CHECK_ORDER_STATUS:'orders',
  REQUEST_SESSION_EXTENSION:'extensions', CONTACT_ADMIN:'support', VIEW_MACHINE_PRICING:'machines',
  CHECK_PAYMENT_STATUS:'finance', FOLLOW_UP_ORDER:'bell', FAQ:'question',
};
const dateTime = value => new Date(value).toLocaleString('vi-VN');
const terminal = state => ['RESOLVED','DISMISSED'].includes(state);

export function useSupportData(path, auth, connection, subscribe, fetchWhileOffline = false) {
  const [data,setData] = useState(null), [error,setError] = useState('');
  const [version,setVersion] = useState(0);
  const reload = useRef(()=>setVersion(value=>value+1)).current;
  useEffect(()=>{
    if (!path || !connection.transportConnected) return;
    return subscribe?.(reload);
  },[path,connection.transportConnected,subscribe,reload]);
  useEffect(()=>{
    if (!path || (!fetchWhileOffline && !connection.transportConnected)) return;
    const controller = new AbortController();
    const timer = setTimeout(()=>{
      api(path,{token:auth.token,signal:controller.signal})
        .then(value=>{ if (!controller.signal.aborted) { setData(value); setError(''); } })
        .catch(()=>{ if (!controller.signal.aborted) setError('Không tải được trạng thái hỗ trợ.'); });
    },45);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[path,auth.token,connection.transportConnected,connection.generation,version,fetchWhileOffline]);
  return {data,error,reload};
}

export function CustomerSupport({ auth,machineId,connection,sessionState,navigate,state,loadError,reload }) {
  const [pending,setPending] = useState(false), [error,setError] = useState('');
  const [feedback,setFeedback] = useState('');
  const [confirm,setConfirm] = useState(null), [detail,setDetail] = useState('');
  const [faqOpen,setFaqOpen] = useState(false), [tier,setTier] = useState('');
  const request = useRef(null);
  const busy = useRef(false);
  const hintId = useId(), faqId = useId();
  const live = connection.transportConnected && state?.enabled === true && !loadError;
  const active = sessionState === 'active';
  const message = state?.entries?.[0];
  const canRun = action => live && !pending && (active || !sessionActions.has(action));
  useEffect(() => {
    if (!active) setConfirm(previous => sessionActions.has(previous?.action) ? null : previous);
  }, [active]);
  async function run(action, fields = {}) {
    if (!canRun(action) || busy.current) return;
    const body = {action,machineId,...fields};
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key,id:crypto.randomUUID() };
    busy.current = true;
    setPending(true); setError(''); setFeedback('');
    try {
      const result = await api('/api/support/action',{token:auth.token,method:'POST',body:{...body,requestId:request.current.id},signal:AbortSignal.timeout(8000)});
      request.current = null;
      setFeedback(result.reason);
      setConfirm(null); setDetail('');
      reload();
      if (result.destination === 'extensions') navigate('extensions');
    } catch (cause) { setError(cause.message || 'Chưa xác nhận được thao tác.'); }
    finally { busy.current = false; setPending(false); }
  }
  function choose(action, fields = {}) {
    if (action === 'FAQ') { setFaqOpen(true); return; }
    if (!canRun(action)) return;
    if (issueActions.has(action) || action === 'FOLLOW_UP_ORDER') { setConfirm({action,fields}); setDetail(''); return; }
    run(action,action === 'REQUEST_PC_CHANGE' && tier ? {tier,...fields} : fields);
  }
  const buttons = actions => actions.map(action=><button className="quick-action" type="button" key={action} disabled={!canRun(action)}
    data-tone={issueActions.has(action) ? 'incident' : action === 'CONTACT_ADMIN' ? 'staff' : undefined}
    aria-describedby={!active && sessionActions.has(action) ? hintId : undefined}
    onClick={()=>choose(action, action === 'FOLLOW_UP_ORDER' && message?.orderId ? {orderId:message.orderId} : {})}>
    <Icon name={actionIcons[action]} size={18} /><span>{actionLabels[action]}</span>
  </button>);
  const recentIncidents = state?.incidents?.filter(row=>!terminal(row.state)) ?? [];
  const transfer = state?.transfers?.[0];
  const transferPending = state?.transfers?.some(row => row.state === 'PENDING' && row.sourceId === machineId);
  const status = loadError || (state?.code === 'SUPPORT_MIGRATION_REQUIRED'
    ? 'Hỗ trợ tự động chưa được cập nhật trên máy chủ. Bạn vẫn có thể nhắn Admin bên dưới.'
    : state?.enabled === false ? 'Hỗ trợ tự động chưa khả dụng. Bạn vẫn có thể nhắn Admin bên dưới.'
    : !connection.transportConnected ? 'Đang chờ kết nối để sử dụng hỗ trợ tự động.'
    : !state ? 'Đang tải hỗ trợ tự động…' : '');
  return <section className="support-customer" id="client-quick-actions" tabIndex={-1} aria-label="Hỗ trợ tự động NetControl">
    <h4><Icon name="zap" size={18} /> Thao tác nhanh</h4>
    {status && <div className="support-actions"><p className="history-note" role="status">{status}</p>
      {loadError && <button className="text-button" type="button" onClick={reload}>Tải lại hỗ trợ</button>}</div>}
    {!active && <p className="history-note" id={hintId}>{sessionState === 'checking' ? 'Đang xác minh phiên tại máy này.'
      : 'Cần phiên đang chạy tại máy này để báo sự cố, đổi máy hoặc gia hạn.'}</p>}
    {feedback && <p className="support-feedback" role="status">{feedback}</p>}
    <div className="support-action-grid">{buttons(primaryActions)}
      <button className="quick-action quick-faq" type="button" aria-expanded={faqOpen} aria-controls={faqId}
        onClick={()=>setFaqOpen(open=>!open)}><Icon name="question" size={18} /><span>{actionLabels.FAQ}</span></button>
    </div>
    <div className="support-faq-control" id={faqId} hidden={!faqOpen}>
      {state?.faq?.length > 0 ? <label>Chủ đề hỗ trợ<select defaultValue="" onChange={event=>{
        if (event.target.value) run('FAQ',{faq:event.target.value});
        event.target.value = '';
      }} disabled={!canRun('FAQ')}>
        <option value="">Chọn chủ đề</option>{state.faq.map(row=><option key={row.id} value={row.id}>{row.question}</option>)}</select></label>
        : <p className="history-note">{live ? 'Chưa có chủ đề hỗ trợ.' : 'Chủ đề hỗ trợ sẽ hiện khi dịch vụ khả dụng.'}</p>}
    </div>
    <details><summary>Thao tác khác</summary>
      <div className="support-action-grid">{buttons(['VIEW_MACHINE_PRICING','CHECK_PAYMENT_STATUS','FOLLOW_UP_ORDER'])}</div>
      <label>Cụm máy ưu tiên<select value={tier} onChange={event=>setTier(event.target.value)}>
        <option value="">Mọi cụm</option>{['A','B','C'].map(value=><option key={value}>{value}</option>)}</select>
      </label>
    </details>
    {confirm && (active || !sessionActions.has(confirm.action)) && <div className="support-card" role="group" aria-label="Xác nhận yêu cầu">
      <strong>{actionLabels[confirm.action]}{issueActions.has(confirm.action) && ` · ${machineId}`}</strong>
      {issueActions.has(confirm.action) && <><p>Máy sẽ chờ kiểm tra trước khi cấp phiên mới.</p>
        <label>Triệu chứng (tùy chọn)<input value={detail} maxLength={280} onChange={event=>setDetail(event.target.value)} /></label></>}
      <div className="support-actions"><button className="primary-button" type="button" disabled={!canRun(confirm.action)}
        onClick={()=>run(confirm.action,{...confirm.fields,...(detail.trim() ? {detail:detail.trim()} : {})})}>Gửi yêu cầu</button>
        <button type="button" onClick={()=>setConfirm(null)} disabled={pending}>Hủy</button></div>
    </div>}
    {pending && <p role="status">Đang xử lý yêu cầu…</p>}
    {error && <p className="session-error" role="alert">{error}</p>}
    {message?.choices?.length > 0 && <div className="support-actions" aria-label="Thao tác được gợi ý">{buttons(message.choices)}</div>}
    {message?.package && <p>Gói {message.package.minutes} phút · {money(message.package.price)}</p>}
    {active && !!message?.candidates?.length && <><button className="text-button" type="button" disabled={!canRun('REQUEST_PC_CHANGE')}
      onClick={()=>choose('REQUEST_PC_CHANGE')}>Kiểm tra lại máy đích</button><ul className="support-candidates" aria-label="Máy thay thế">
      {message.candidates.map(row=><li key={row.machineId} className="support-card">
        <strong><Icon name="machines" size={17} /> {row.machineId}{row.zone && ` · Cụm ${row.zone}`}</strong>
        <small>{row.readiness === 'TRANSFER_READY' ? 'Sẵn sàng gửi yêu cầu' : 'Máy phù hợp · Chờ xác minh Client'}</small>
        <p>{row.logical ? 'Vị trí logic · ' : ''}{row.reason}</p>
        {row.configuration && <small>Cấu hình khai báo · {row.configuration}</small>}
        {row.priceVnd !== null && <small>Gói tham chiếu {money(row.priceVnd)}. Giá phiên hiện tại được giữ.</small>}
        <button type="button" disabled={!canRun('SUBMIT_TRANSFER') || row.readiness !== 'TRANSFER_READY' || transferPending}
          onClick={()=>run('SUBMIT_TRANSFER',{targetId:row.machineId,...(tier ? {tier} : {})})}>Yêu cầu chuyển sang {row.machineId}</button>
      </li>)}
    </ul></>}
    {recentIncidents.map(row=><p className="support-hold" key={row.id}>⚠ {row.machineId} · {incidentLabels[row.state]} · Chặn phiên mới</p>)}
    {transfer && <p role="status">Chuyển {transfer.sourceId} → {transfer.targetId} · {transferLabels[transfer.state]}
      {transfer.state === 'FAILED' && ' · Hãy tìm lại máy hoặc gặp nhân viên.'}</p>}
  </section>;
}

export function SupportIncidentControls({ row, auth, connected, onChanged }) {
  const [resolution,setResolution] = useState('');
  const [error,setError] = useState(''), [pending,setPending] = useState(false);
  const busy = useRef(false);
  async function setState(state) {
    if (!connected || busy.current) return;
    busy.current = true; setPending(true); setError('');
    try {
      await api('/api/admin/support/incidents/'+row.id,{token:auth.token,method:'POST',body:{state,resolution:resolution.trim()}});
      setResolution(''); onChanged?.();
    } catch (cause) { setError(cause.message); }
    finally { busy.current = false; setPending(false); }
  }
  const options = row.state === 'OPEN' ? [['ACKNOWLEDGED','Tiếp nhận'],['INSPECTING','Bắt đầu kiểm tra']]
    : row.state === 'ACKNOWLEDGED' ? [['INSPECTING','Bắt đầu kiểm tra']] : [['RESOLVED','Xử lý xong']];
  return <article className="support-card support-incident" data-incident-state={row.state} aria-label={'Sự cố '+row.machineId}>
    <strong>{row.machineId} · {issueLabels[row.category] ?? 'Sự cố máy'}</strong>
    <p className={terminal(row.state) ? '' : 'support-hold'}>{!terminal(row.state) && '⚠ Chặn phiên mới · '}{incidentLabels[row.state]}</p>
    <p>{row.description}</p><small>{dateTime(row.reportedAt)}{row.adminId && ` · Admin #${row.adminId}`}</small>
    {row.resolution && <p>Ghi chú xử lý · {row.resolution}</p>}
    {!terminal(row.state) && <>
      <label>Ghi chú xử lý<input value={resolution} onChange={event=>setResolution(event.target.value)} maxLength={280} /></label>
      <div className="support-actions">{[...options,['DISMISSED','Bác báo cáo']].map(([state,label])=>
        <button type="button" key={state} disabled={!connected || pending || (terminal(state) && !resolution.trim())} onClick={()=>setState(state)}>{label}</button>)}</div>
    </>}
    {error && <p className="session-error" role="alert">{error}</p>}
  </article>;
}

const emptyFaq = {id:'',topic:'',question:'',answer:'',enabled:false,version:0};
function FaqEditor({ rows, disabled, send }) {
  const [draft,setDraft] = useState(emptyFaq);
  const set = (key,value) => setDraft(previous=>({...previous,[key]:value}));
  return <details><summary>Quản lý FAQ</summary>
    <label>Chủ đề đang soạn<select value={draft.version ? draft.id : ''} onChange={event=>setDraft(rows.find(row=>row.id===event.target.value) ?? emptyFaq)}>
      <option value="">Thêm câu hỏi mới</option>{rows.map(row=><option value={row.id} key={row.id}>{row.question}</option>)}</select></label>
    <form className="support-faq-form" onSubmit={async event=>{
      event.preventDefault();
      const { id, topic, question, answer, enabled, version } = draft;
      const saved = await send('/faq/'+encodeURIComponent(id),{topic,question,answer,enabled:Boolean(enabled),version},'PUT');
      if (saved) setDraft(previous=>({...previous,version:saved.version}));
    }}>
      <label>Mã FAQ<input required pattern="[a-z0-9-]+" maxLength={48} value={draft.id} readOnly={draft.version>0} onChange={event=>set('id',event.target.value)} /></label>
      <label>Nhóm<input required maxLength={50} value={draft.topic} onChange={event=>set('topic',event.target.value)} /></label>
      <label>Câu hỏi<input required maxLength={130} value={draft.question} onChange={event=>set('question',event.target.value)} /></label>
      <label>Câu trả lời<textarea required maxLength={300} value={draft.answer} onChange={event=>set('answer',event.target.value)} /></label>
      <label><input type="checkbox" checked={Boolean(draft.enabled)} onChange={event=>set('enabled',event.target.checked)} /> Công bố cho Customer</label>
      <button type="submit" disabled={disabled}>Lưu FAQ</button>
    </form>
  </details>;
}

export function AdminSupportDesk({ auth,connection,subscribeSupport,onChat }) {
  const {data,error,reload} = useSupportData('/api/admin/support',auth,connection,subscribeSupport);
  const [filter,setFilter] = useState('pending'), [saving,setSaving] = useState(false), [actionError,setActionError] = useState('');
  const [offlineRequest,setOfflineRequest] = useState(null);
  const busy = useRef(false);
  const connected = connection.transportConnected;
  async function send(path,body,method='POST') {
    if (!connected || busy.current) return null;
    busy.current = true; setSaving(true); setActionError('');
    try {
      const result = await api('/api/admin/support'+path,{token:auth.token,method,body});
      reload();
      if (result.state === 'FAILED') setActionError(result.message || 'Yêu cầu chuyển máy thất bại. Kiểm tra lại nguồn và máy đích.');
      return result;
    } catch (cause) { setActionError(cause.message); return null; }
    finally { busy.current = false; setSaving(false); }
  }
  if (!data?.enabled) return error ? <p className="session-error" role="alert">{error}</p> : null;
  const cases = data.cases.filter(row=>filter==='all' || (filter==='pending' ? row.state==='WAITING_ADMIN' : row.state==='ADMIN_ACTIVE'));
  const openIncidents = data.incidents.filter(row=>filter==='all' || !terminal(row.state));
  const transfers = data.transfers.filter(row=>filter==='all' || row.state==='PENDING');
  return <section className="surface support-desk" aria-label="Hàng đợi Smart Support">
    <header className="overview-heading"><h2>Hàng đợi hỗ trợ</h2>
      <label>Hiển thị <select aria-label="Lọc hàng đợi hỗ trợ" value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="pending">Cần xử lý</option><option value="active">Đang hỗ trợ</option><option value="all">Tất cả</option></select></label>
    </header>
    {(error || actionError) && <p className="session-error" role="alert">{error || actionError}</p>}
    {!cases.length && !openIncidents.length && !transfers.length && <p className="history-note">Chưa có yêu cầu trong mục này.</p>}
    <div className="support-desk-grid">
      {cases.map(row=><article className="support-card" key={'case-'+row.customerId} aria-label={'Hội thoại '+row.username}>
        <strong>{row.username}{row.machineId && ` · ${row.machineId}`}</strong>
        <p>{supportCaseLabels[row.state]}{row.category && ` · ${issueLabels[row.category] ?? row.category}`}</p>
        <small>{dateTime(row.waitingSince ?? row.updatedAt)}{row.sessionId && ` · Phiên #${row.sessionId}`}</small>
        <div className="support-actions">
          <button type="button" onClick={()=>onChat(row.customerId)}>Mở hội thoại</button>
          {row.state==='WAITING_ADMIN' && <button type="button" disabled={saving || !connected} onClick={async()=>{
            if (await send('/cases/'+row.customerId,{state:'ADMIN_ACTIVE'})) onChat(row.customerId);
          }}>Tiếp quản</button>}
          {row.state==='ADMIN_ACTIVE' && row.adminId===auth.user.userId && <button type="button" disabled={saving || !connected}
            onClick={()=>send('/cases/'+row.customerId,{state:'RESOLVED'})}>Hoàn tất hội thoại</button>}
          {row.state==='RESOLVED' && <button type="button" disabled={saving || !connected}
            onClick={()=>send('/cases/'+row.customerId,{state:'CLOSED'})}>Đóng hội thoại</button>}
          {['RESOLVED','CLOSED'].includes(row.state) && <button type="button" disabled={saving || !connected}
            onClick={()=>send('/cases/'+row.customerId,{state:'BOT_ACTIVE'})}>Cho phép tự động lại</button>}
        </div>
      </article>)}
      {openIncidents.map(row=><SupportIncidentControls key={'incident-'+row.id} row={row} auth={auth} connected={connected} onChanged={reload} />)}
      {transfers.map(row=><article className="support-card" key={row.id} aria-label={'Yêu cầu chuyển '+row.targetId}>
        <strong>Chuyển {row.sourceId} → {row.targetId}</strong><p>{transferLabels[row.state]} · Phiên #{row.sessionId}</p>
        <small>{dateTime(row.createdAt)}</small>
        {row.state==='PENDING' && <><label><input type="checkbox" checked={offlineRequest===row.id} disabled={saving || !connected}
          onChange={event=>setOfflineRequest(event.target.checked ? row.id : null)} /> Xác nhận khôi phục phiên logic nếu máy nguồn mất kết nối</label>
          <div className="support-actions">
          <button type="button" disabled={saving || !connected} onClick={()=>send('/transfers/'+row.id,{decision:'approve',recoverOffline:offlineRequest===row.id})}>Duyệt chuyển</button>
          <button type="button" disabled={saving || !connected} onClick={()=>send('/transfers/'+row.id,{decision:'reject'})}>Từ chối chuyển</button>
        </div></>}
      </article>)}
    </div>
    <FaqEditor rows={data.faq} disabled={saving || !connected} send={send} />
    <details><summary>Thống kê hỗ trợ trong 7 ngày</summary>
      <ul>{data.metrics.map(row=><li key={row.route+'-'+row.action}>{row.route} · {actionLabels[row.action] ?? row.action} · {row.total} lượt · {row.meanMs} ms trung bình</li>)}</ul>
    </details>
  </section>;
}

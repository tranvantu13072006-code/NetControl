import { machinePresentation } from './machinePresentation.js';
import { useEffect, useRef, useState } from 'react';
import { Feedback } from './Feedback.jsx';
import { SessionClock } from './SessionClock.jsx';
import { money } from './auth.js';
import { handoffCandidates } from './handoffCandidates.js';
import { agentDisplay } from '../mission-control/agentPresentation.js';
import { ownerConnectionLabels } from './operationsPresentation.js';

export function MachineCard({ machine, reliable, session, clock, sessionReliable, refreshing=false, command, customers, packages, machines, sessions, compact=false, selected=false, handoff, agent }) {
  const [detailOpen, setDetailOpen] = useState(selected);
  useEffect(() => { if (selected) setDetailOpen(true); }, [selected]);
  const [selectedCustomer, setCustomer] = useState('');
  const [selectedPackage, setPackage] = useState('');
  const presentCustomers = (machine.customers ?? []).filter(user => customers.some(customer => customer.userId === user.userId));
  const userId = presentCustomers.some(user => user.userId === selectedCustomer) ? selectedCustomer : presentCustomers[0]?.userId || '';
  const suggestedId = machine.workstation?.suggestedPackage?.packageId;
  const packageId = packages.find(item => item.packageId === selectedPackage)?.packageId ||
    packages.find(item => item.packageId === suggestedId)?.packageId || packages[0]?.packageId || '';
  const pack = packages.find(value => value.packageId === packageId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const active = session?.status === 'active';
  const [transferSession, setTransfer] = useState(null);
  const transferring = active && transferSession === session.sessionId;
  const [selectedTarget, setTarget] = useState('');
  const [recoverOffline, setRecoverOffline] = useState(false);
  const [message, setMessage] = useState('');
  const [ending, setEnding] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const confirmationRef=useRef(null);
  useEffect(()=>{if(ending||transferring)confirmationRef.current?.focus();},[ending,transferring]);
  const busyCustomer=Object.values(sessions||{}).find(s=>s?.status==='active'&&s.userId===userId);
  const closeConfirmation=e=>{if(e.key==='Escape'&&!pending){setEnding(null);setTransfer(null);}};
  const targets = handoff?.enabled ? handoffCandidates({ machineId: machine.machineId, session, machines: machines || [],
    sessions, verified: sessionReliable }) : (machines || []).filter(target => target.machineId !== machine.machineId && target.status === 'online'
    && sessions?.[target.machineId]?.status !== 'active' && session?.userId
    && target.customers?.some(customer => customer.userId === session.userId));
  const selectedMachine = targets.find(target => target.machineId === selectedTarget);
  const targetValid = Boolean(selectedMachine);
  const visual = machinePresentation(machine,session,{reliable,sessionReliable,refreshing,clock});
  const confirmRecovery = visual.owner === 'disconnected' && machine.workstation?.kind === 'logical';
  const transferLocked = !sessionReliable || pending || !!handoff?.record || !!handoff?.busy || !!handoff?.unavailable;
  function openTransfer() {
    setTarget(targets[0]?.machineId || ''); setRecoverOffline(false); setTransfer(session.sessionId); setError('');
  }
  async function transfer() {
    if (transferLocked || !transferring || !targetValid || (confirmRecovery && !recoverOffline)) return;
    setPending(true); setError(''); setMessage('');
    try {
      const request = { sessionId: session.sessionId, fromMachineId: machine.machineId, toMachineId: selectedTarget,
        ...(confirmRecovery && recoverOffline && { recoverOffline:true }) };
      if (handoff?.enabled) await handoff.submit(request);
      else {
        await command('session:transfer', request);
        setMessage(`Đã chuyển phiên #${session.sessionId} sang ${selectedTarget}.`);
      }
      setTransfer(null);
    } catch (cause) { setError(cause.message); }
    finally { setPending(false); }
  }
  async function act() {
    if (pending || !sessionReliable || (!active && (machine.status !== 'online' || !userId || busyCustomer))) return;
    setPending(true);
    setError('');
    setMessage(''); setTransfer(null);
    try {
      await command(active ? 'session:end' : 'session:start', active ? { sessionId: session.sessionId } : { machineId: machine.machineId, userId, packageId });
    } catch (cause) { setError(cause.message); }
    finally { setPending(false); }
  }
  const online = reliable && machine.status === 'online';
  const label = visual.presenceLabel;
  return (
    <article className={`machine-card ${online ? 'machine-online' : ''} ${compact ? 'machine-compact tone-'+visual.tone : ''}`} data-machine-id={machine.machineId}>
      <div className="machine-card-top">
        <svg className="monitor-icon" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect x="5" y="6" width="30" height="21" rx="3" /><path d="M15 34h10M20 27v7" /></svg>
        <span className={`machine-badge ${online ? 'is-online' : ''}`}><span className="status-dot" />{label}</span>
      </div>
      {!compact && <p className="machine-id">{machine.machineId}</p>}
      <h3>{machine.displayName}</h3>
      <p className="machine-customer">{active ? `Đang dùng: ${session.username || 'Phiên cũ Phase 2A'}` : machine.customers?.length ? `Đã đăng nhập: ${machine.customers.map(user => user.username).join(', ')}` : 'Chưa có Customer đăng nhập'}</p>
      <div className="pc-statuses"><span className={`state-badge usage-${visual.sessionStatus}`}>{visual.usageLabel}</span>
        {active && ownerConnectionLabels[visual.owner] && <span className="state-badge">{ownerConnectionLabels[visual.owner]}</span>}
        {machine.operation && <span className="state-badge support-marker">⚠ Chờ kiểm tra · Chặn phiên mới</span>}
        {agent && <span className="state-badge" data-agent-presence={agent.presence}>{agentDisplay(agent).label}{agent.simulated && ' · Mô phỏng QA'}</span>}
      </div>
      {visual.previousSession && <p className="history-note">{visual.previousSession}</p>}
      {visual.usage === 'active' && (compact && !online
        ? <p className="pc-clock-placeholder">Phiên vẫn chạy trên Server</p>
        : <SessionClock session={session} clock={clock} reliable={sessionReliable} refreshing={refreshing} />)}
      {compact && <button className="machine-detail-toggle" aria-expanded={detailOpen} aria-controls={`machine-detail-${machine.machineId}`} onClick={() => setDetailOpen(value => !value)}>{detailOpen ? 'Thu gọn chi tiết' : 'Chi tiết & thao tác'}<span className="visually-hidden"> {machine.machineId}</span></button>}
      <div id={compact ? `machine-detail-${machine.machineId}` : undefined} hidden={compact && !detailOpen} className="machine-detail-content">
      <p className="identity-note">{machine.workstation?.kind === 'logical'
        ? 'Vị trí logic · Xem telemetry Agent trong Mission Control' : 'Logical machine · Chưa xác thực thiết bị vật lý'}</p>
      {(visual.usage === 'active' || visual.previousSession) && <dl className="machine-session-facts"><div><dt>{visual.previousSession ? 'Mã phiên trước' : 'Mã phiên'}</dt><dd>#{session.sessionId}</dd></div><div><dt>Hạn phiên{refreshing ? ' · bản gần nhất' : ''}</dt><dd>{new Date(session.expiresAt).toLocaleString('vi-VN')}</dd></div></dl>}
      {active && <p className="package-summary">{session.packageName || 'Phiên legacy'} · {money(session.priceVnd)}</p>}
      {!active && <button className="text-button setup-session" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Thu gọn thiết lập' : 'Thiết lập phiên'}</button>}
      {!active && expanded && <div className="session-selection">
        <label>Customer<select aria-label={`Customer ${machine.machineId}`} value={userId} onChange={event => setCustomer(event.target.value)} disabled={!sessionReliable || pending}>
          {!presentCustomers.length && <option value="">Chưa có khách đăng nhập tại máy</option>}{presentCustomers.map(user => <option key={user.userId} value={user.userId}>{user.username}</option>)}
        </select></label>
        <label>Gói thời gian<select aria-label={`Gói ${machine.machineId}`} value={packageId} onChange={event => setPackage(event.target.value)} disabled={!sessionReliable || pending}>
          {!packages.length && <option value="">Chưa có gói</option>}{packages.map(pack => <option key={pack.packageId} value={pack.packageId}>{pack.name} · {money(pack.priceVnd)}</option>)}
        </select></label>
        {pack && <small>Chi phí cố định: {money(pack.priceVnd)}</small>}
      </div>}
      {!active&&expanded&&busyCustomer&&<p className="notice notice-warning">Customer đang có phiên #{busyCustomer.sessionId} tại {busyCustomer.machineId}. Dùng Chuyển máy từ máy nguồn thay vì mở phiên thứ hai.</p>}
      {!active&&expanded&&reliable&&(!online || !presentCustomers.length)&&<p className="notice notice-warning">{!online ? 'Mở Client và đăng nhập Customer tại vị trí này để cấp giờ.' : 'Khách cần đăng nhập trên máy này để bắt đầu tính giờ.'}</p>}
      <div className="session-actions">
        {(active || expanded) && <button className={active ? 'end-session' : 'primary-button'} onClick={() => active ? setEnding(session.sessionId) : act()} disabled={!sessionReliable || pending || (!active && (!online || !userId || !packageId || busyCustomer || machine.operation))}>{pending ? 'Đang xử lý…' : active ? 'Kết thúc phiên' : 'Bắt đầu phiên'}</button>}
        {active && <button className="transfer-button" onClick={openTransfer} disabled={transferLocked || !targets.length}>Chuyển máy</button>}
        {active && handoff?.unavailable && <p className="transfer-hint">Server chưa sẵn sàng lưu kết quả chuyển phiên.</p>}
      </div>
      {ending === session?.sessionId && active && <div ref={confirmationRef} tabIndex={-1} onKeyDown={closeConfirmation} className="end-confirm" role="group" aria-label={`Kết thúc phiên ${machine.machineId}`}><strong>Kết thúc phiên #{session.sessionId}?</strong><p>{session.username || 'Customer'} sẽ ngừng sử dụng phiên tại {machine.machineId}. Thời gian còn lại không được hoàn lại tự động.</p><button className="danger-button" disabled={!sessionReliable || pending} onClick={async () => { await act(); setEnding(null); }}>Xác nhận kết thúc</button><button disabled={pending} onClick={() => setEnding(null)}>Giữ phiên</button></div>}
      {active && !targets.length && <p className="transfer-hint">{!session.userId?'Phiên legacy chưa có Customer nên chưa thể chuyển.':!(machines||[]).some(m=>m.machineId!==machine.machineId&&m.status==='online')?'Chưa có máy đích Online. Mở Client máy đích trước.':`Cần máy Online rảnh và đăng nhập đúng Customer ${session.username}. Máy bận hoặc tài khoản khác không hợp lệ.`}</p>}
      {active && transferring && <div ref={confirmationRef} tabIndex={-1} onKeyDown={closeConfirmation} className="transfer-confirm" role="group" aria-label={`Xác nhận chuyển phiên ${machine.machineId}`}>
        <label>Máy đích<select aria-label={`Máy đích ${machine.machineId}`} value={selectedTarget} onChange={event => setTarget(event.target.value)} disabled={transferLocked}>
          {!targetValid && <option value={selectedTarget} disabled>Máy đã chọn hiện không đủ điều kiện</option>}
          {targets.map(target => <option key={target.machineId} value={target.machineId}>{target.machineId} · {target.displayName}{handoff?.enabled && ` · ${target.zone ? 'Cụm ' + target.zone : 'Ngoài quy hoạch'}`}</option>)}
        </select></label>
        {handoff?.enabled && <p>Ưu tiên cùng cụm khi đủ điều kiện. {selectedMachine?.workstation?.configuration
          ? `Cấu hình khai báo: ${selectedMachine.workstation.configuration}.` : 'Cấu hình phần cứng chưa được khai báo trong danh mục.'}</p>}
        <p>Chuyển phiên #{session.sessionId} của {session.username} từ {machine.machineId} sang {selectedTarget || 'máy đích'}? Giữ nguyên thời gian còn lại và giá {money(session.priceVnd)}.</p>
        {confirmRecovery && <label><input type="checkbox" checked={recoverOffline} onChange={event=>setRecoverOffline(event.target.checked)} />
          Xác nhận khôi phục phiên logic từ máy nguồn mất kết nối. Sự cố vẫn mở.</label>}
        <button onClick={transfer} disabled={transferLocked || !targetValid || (confirmRecovery && !recoverOffline)}>{pending ? 'Đang chuyển…' : 'Xác nhận chuyển'}</button>
        <button className="text-button" onClick={() => setTransfer(null)} disabled={pending}>Hủy</button>
      </div>}
      {message && <Feedback text={message} onDismiss={()=>setMessage('')}/>}
      {error && <p className="session-error" role="alert">{error}</p>}
      {!sessionReliable && <p className="history-note">Thao tác phiên đang khóa. Chờ trạng thái Sẵn sàng sau khi Server xác minh.</p>}
      </div>
      <div className="machine-card-bottom">
        <span>{!reliable ? 'Chờ kết nối lại với Server' : online ? `${machine.connections} kết nối đang hoạt động` : 'Chưa có Client kết nối'}</span>
        <a href={`/client/${encodeURIComponent(machine.machineId)}`} target="_blank" rel="noreferrer" aria-label={`Mở Client ${machine.machineId}`}>↗</a>
      </div>
    </article>
  );
}

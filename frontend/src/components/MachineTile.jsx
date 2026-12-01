import { Icon } from './Workspace.jsx';
import { SessionClock } from './SessionClock.jsx';
import { machinePresentation } from './machinePresentation.js';
import { MachineZoneLabel } from './MachineZones.jsx';

export function MachineTile({machine,session,clock,reliable,sessionReliable,refreshing=false,now,pendingRenewal=false,pendingOrder=false,onSelect,compact=false,selected=false}) {
  const state=machinePresentation(machine,session,{reliable,sessionReliable,refreshing,clock,now,pendingRenewal});
  const showClock=state.presence==='online'&&state.usage==='active';
  return <article className={`pc-tile tone-${state.tone}${compact ? ' pc-tile-compact' : ''}`} data-machine-id={machine.machineId}>
    <div className="pc-tile-heading"><span className="pc-icon"><Icon name="machines" size={26}/></span><div>
      <strong className="machine-id-text" title={machine.machineId}>{compact && machine.displayName ? machine.displayName : machine.machineId}</strong>
      {compact ? <>{machine.displayName && machine.displayName !== machine.machineId && <small className="machine-id-text" title={machine.machineId}>{machine.machineId}</small>}<MachineZoneLabel machineId={machine.machineId} /></> : <small>{machine.displayName}</small>}</div></div>
    <div className="pc-statuses"><span className={`state-badge presence-${state.presence}`}><span aria-hidden="true">{state.presence==='online'?'●':state.presence==='offline'?'○':'?'}</span>{state.presenceLabel}</span><span className={`state-badge usage-${state.sessionStatus}`}>{state.usageLabel}</span></div>
    {state.previousSession && <p className="history-note">{state.previousSession}</p>}
    {(!compact || state.usage==='active') && <p className="pc-customer">{state.usage==='unknown'?'Chờ xác minh Customer':state.usage==='active'?session.username||'Phiên cũ chưa gắn Customer':'Chưa có phiên đang sử dụng'}</p>}
    {state.usage === 'active' && <div className="pc-clock-slot">{showClock
      ? <SessionClock session={session} clock={clock} reliable={sessionReliable && !refreshing} refreshing={refreshing} />
      : <p className="pc-clock-placeholder">Phiên vẫn chạy trên Server</p>}</div>}
    <div className="pc-signals">{pendingRenewal&&<span className="state-badge signal-renewal">↻ Có gia hạn chờ</span>}{pendingOrder&&<span className="state-badge signal-order">Có đơn chờ</span>}{refreshing&&<span className="state-badge">Bản gần nhất</span>}</div>
    <button className="pc-open" onClick={()=>onSelect(machine.machineId)} aria-expanded={selected} aria-controls={selected ? 'machine-detail-panel' : undefined} aria-label={`Xem chi tiết ${machine.machineId}`}>Xem chi tiết <Icon name="arrow" size={16}/></button>
  </article>;
}

import { sessionUrgency } from './sessionPresentation.js';
import { operationalConnection, roomState, sessionOwnerConnection } from '../../../shared/roomStatus.js';
import { clientConnectionLabels, previousSessionLabels, sessionSignals, sessionTone } from './operationsPresentation.js';

export function machinePresentation(machine,session,{reliable,sessionReliable,refreshing=false,clock,now=performance.now(),pendingRenewal=false}={}) {
  const presence=operationalConnection(machine,reliable);
  const displayable=sessionReliable||refreshing;
  const usage=!displayable?'unknown':!session?'idle':['active','expired','ended'].includes(session.status)?session.status:'unknown';
  const urgency=sessionUrgency(session,clock,now,displayable);
  // Accent precedence never changes either independent source category.
  const owner = sessionOwnerConnection(machine,session,reliable && sessionReliable);
  const occupancy = roomState(owner === 'disconnected' ? 'offline' : presence, usage === 'active' ? 'active' : usage === 'unknown' ? 'unknown' : 'idle');
  const tone=occupancy==='unknown'||occupancy==='browser'?'unknown':occupancy==='disconnected'?'warning':urgency?'warning':pendingRenewal?'renewal':occupancy==='busy'?'active':occupancy;
  const sessionStatus = sessionTone(usage, urgency);
  return { presence, owner, usage, urgency, tone, occupancy, sessionStatus,
    presenceLabel: clientConnectionLabels[presence] ?? clientConnectionLabels.unknown,
    usageLabel: sessionSignals[sessionStatus].label,
    previousSession: previousSessionLabels[usage] };
}

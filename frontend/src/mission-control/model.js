import {roomDesign} from '../../../shared/roomLayout.js';
import { machinePresentation } from '../components/machinePresentation.js';
import { clientConnectionLabels, workstationLabels } from '../components/operationsPresentation.js';
import { remainingSeconds } from '../components/sessionTime.js';

export const missionStates = {
  available: { label: workstationLabels.available, short: 'Rảnh', color: '#70e3b5', symbol: '●' },
  busy: { label: workstationLabels.busy, short: 'Đang dùng', color: '#8eb7ff', symbol: '◐' },
  soon: { label: 'Sắp hết giờ', short: 'Sắp hết giờ', color: '#f4c575', symbol: '◷' },
  disconnected: { label: workstationLabels.disconnected, short: 'Còn phiên', color: '#ffa29a', symbol: '!' },
  offline: { label: clientConnectionLabels.offline, short: 'Chưa có Client', color: '#90a2b9', symbol: '○' },
  browser: { label: workstationLabels.browser, short: 'Khách xem', color: '#c3acff', symbol: '◇' },
  unknown: { label: workstationLabels.unknown, short: 'Chưa rõ', color: '#bdcadb', symbol: '?' },
  unregistered: { label: workstationLabels.unregistered, short: 'Chưa đăng ký', color: '#97a7bc', symbol: '–' },
};

export const machineKey = machineId => `machine:${machineId}`;
export const zoneKey = zoneId => `zone:${zoneId}`;
export const initialFilters = { query: '', zone: 'all', status: 'all' };

export const missionClientStates = {
  online: { label: clientConnectionLabels.online, symbol: '■' },
  browser: { label: clientConnectionLabels.browser, symbol: '▣' },
  offline: { label: clientConnectionLabels.offline, symbol: '□' },
  unknown: { label: clientConnectionLabels.unknown, symbol: '?' },
};

export function missionSessionLabel(row) {
  if (row.registered === false) return 'Chưa đăng ký';
  if (row.awaitingExpiry) return 'Chờ xác minh hạn';
  if (row.state.usage === 'active') return row.state.urgency ? 'Sắp hết giờ' : 'Có phiên';
  if (row.state.usage === 'unknown') return 'Phiên chưa rõ';
  return 'Không có phiên';
}

// Coordinates describe the designed room. The keys come from the shared room plan.
export const roomPositions = Object.freeze(roomDesign.seats.map(({machineId,zone,slot,x,z})=>Object.freeze({machineId,zone,slot,x,z})));
const positions = new Map(roomPositions.map(position => [position.machineId, position]));

export function buildMissionModel({ snapshot, sessionSnapshot, clock, connectionStatus, now }) {
  const catalogReady = Array.isArray(snapshot?.machines);
  const verified = connectionStatus === 'ready' && catalogReady && sessionSnapshot?.verified === true &&
    !!sessionSnapshot.serverInstanceId && sessionSnapshot.serverInstanceId === snapshot.serverInstanceId &&
    Number.isFinite(clock?.serverTimeMs) && Number.isFinite(clock?.monotonicAt);
  const records = new Map((catalogReady ? snapshot.machines : [])
    .filter(record => typeof record?.machineId === 'string' && record.machineId.length > 0)
    .map(record => [record.machineId, record]));

  function rowFor(machineId) {
    const position = positions.get(machineId) ?? null;
    const machine = records.get(machineId);
    const registered = catalogReady ? !!machine : null;
    const sessions = sessionSnapshot?.sessions;
    const session = verified && registered && sessions && Object.hasOwn(sessions, machineId) ? sessions[machineId] : null;
    const awaitingExpiry = session?.status === 'active' &&
      (!Number.isFinite(session.expiresAt) || remainingSeconds(session, clock, now) === 0);
    const state = machinePresentation(machine ?? {}, session, {
      reliable: verified && registered, sessionReliable: verified && registered, clock, now,
    });
    const status = registered === false ? 'unregistered'
      : awaitingExpiry ? 'unknown'
      : state.occupancy === 'busy' && state.urgency ? 'soon'
      : state.occupancy;
    return {
      key: machineKey(machineId), machineId, position, registered, session, state, status, awaitingExpiry,
      displayName: machine?.displayName || machineId, workstation: machine?.workstation ?? null,
      operation: verified ? machine?.operation ?? null : null,
      observedAt: verified && registered && Number.isFinite(snapshot.observedAt) ? snapshot.observedAt : null,
    };
  }

  const standard = roomPositions.map(({ machineId }) => rowFor(machineId));
  const technical = [...records.keys()].filter(id => !positions.has(id))
    .sort((a, b) => a.localeCompare(b, 'vi', { numeric: true })).map(rowFor);
  const rows = [...standard, ...technical];
  const registeredStandard = standard.filter(row => row.registered);
  return {
    catalogReady, verified, standard, technical, rows, rowByKey: new Map(rows.map(row => [row.key, row])),
    sessionVerifiedAt: verified && Number.isFinite(sessionSnapshot.serverNow) ? sessionSnapshot.serverNow : null,
    registeredCount: catalogReady ? registeredStandard.length : null,
    counts: verified ? {
      active: registeredStandard.filter(row => row.session?.status === 'active').length,
      available: registeredStandard.filter(row => row.status === 'available' && !row.operation).length,
      offline: registeredStandard.filter(row => row.state.presence === 'offline').length,
      disconnected: registeredStandard.filter(row => row.status === 'disconnected').length,
    } : null,
  };
}

export function filterMissionRows(rows, { query, zone, status }) {
  const search = query.trim().toLocaleLowerCase('vi');
  const shortCode = search.match(/^pc[-\s]?(\d{1,2})$/);
  const canonicalSearch = shortCode ? `pc-${shortCode[1].padStart(2, '0')}` : search;
  return rows.filter(row => {
    const rowZone = row.position?.zone ?? 'technical';
    if (zone !== 'all' && zone !== rowZone) return false;
    if (status !== 'all' && (status !== row.status || (status === 'available' && row.operation))) return false;
    const id = row.machineId.toLocaleLowerCase('vi');
    const name = row.displayName.toLocaleLowerCase('vi');
    return canonicalSearch !== search
      ? id === canonicalSearch || id === search
      : id.includes(search) || name.includes(search);
  });
}

export function missionIncidents(model) {
  if (!model.verified) return [];
  const groups = [
    ['disconnected', 'Mất kết nối khi còn phiên'],
    ['soon', 'Phiên sắp hết giờ'],
    ['unknown', 'Máy cần xác minh'],
  ];
  return groups.map(([status, label]) => ({
    status, label, rows: model.rows.filter(row => row.registered && (row.status === status ||
      (status === 'soon' && row.status === 'disconnected' && row.state.urgency))),
  })).filter(group => group.rows.length);
}
